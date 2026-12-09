import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config.ts';

/**
 * Document storage. AWS: private S3 bucket + presigned URLs (5 min).
 * Local: files under .local-storage/, served by the local dev server with HMAC-signed URLs.
 */
const s3 = config.storageMode === 's3' ? new S3Client({ region: config.region }) : null;
const EXPIRES = 300;
// repo-root/.local-storage (this file is backend/src/lib/storage.ts)
export const LOCAL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.local-storage');

function localSign(op: 'put' | 'get', key: string, exp: number, contentType = '') {
  return createHmac('sha256', config.hmacSecret).update(`${op}\n${key}\n${exp}\n${contentType}`).digest('hex');
}

export async function presignUpload(key: string, contentType: string, maxBytes: number) {
  if (s3) {
    const url = await getSignedUrl(
      s3,
      // Bucket default encryption (SSE-KMS with the PII key) applies to every upload
      new PutObjectCommand({ Bucket: config.docsBucket, Key: key, ContentType: contentType }),
      { expiresIn: EXPIRES },
    );
    return { url, method: 'PUT' as const, headers: { 'Content-Type': contentType }, maxBytes };
  }
  const exp = Math.floor(Date.now() / 1000) + EXPIRES;
  const q = new URLSearchParams({ exp: String(exp), ct: contentType, max: String(maxBytes), sig: localSign('put', key, exp, contentType) });
  return { url: `/local-storage/${key}?${q}`, method: 'PUT' as const, headers: { 'Content-Type': contentType }, maxBytes };
}

export async function presignDownload(key: string, filename?: string) {
  if (s3) {
    return getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: config.docsBucket,
        Key: key,
        ResponseContentDisposition: filename ? `inline; filename="${filename.replace(/"/g, '')}"` : undefined,
      }),
      { expiresIn: EXPIRES },
    );
  }
  const exp = Math.floor(Date.now() / 1000) + EXPIRES;
  return `/local-storage/${key}?${new URLSearchParams({ exp: String(exp), sig: localSign('get', key, exp) })}`;
}

export async function objectInfo(key: string): Promise<{ size: number; contentType?: string } | null> {
  if (s3) {
    try {
      const h = await s3.send(new HeadObjectCommand({ Bucket: config.docsBucket, Key: key }));
      return { size: h.ContentLength ?? 0, contentType: h.ContentType };
    } catch {
      return null;
    }
  }
  try {
    const st = await fs.stat(localPath(key));
    return { size: st.size };
  } catch {
    return null;
  }
}

/** The first bytes of a stored file (enough for an image header) – null if it is not there. */
export async function readObjectStart(key: string, bytes = 256 * 1024): Promise<Buffer | null> {
  if (s3) {
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket: config.docsBucket, Key: key, Range: `bytes=0-${bytes - 1}` }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch {
      return null;
    }
  }
  try {
    const fh = await fs.open(localPath(key), 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** Removes a stored file (a deleted draft's documents). Missing files are ignored. */
export async function deleteObject(key: string): Promise<void> {
  if (s3) {
    await s3.send(new DeleteObjectCommand({ Bucket: config.docsBucket, Key: key }));
    return;
  }
  await fs.rm(localPath(key), { force: true });
}

// ---- local-only helpers used by src/local/server.ts ----
export function localPath(key: string): string {
  const p = path.resolve(LOCAL_ROOT, key);
  if (!p.startsWith(LOCAL_ROOT + path.sep)) throw new Error('bad key');
  return p;
}

export function verifyLocal(op: 'put' | 'get', key: string, q: URLSearchParams): boolean {
  const exp = Number(q.get('exp'));
  if (!exp || exp < Date.now() / 1000) return false;
  const expected = Buffer.from(localSign(op, key, exp, op === 'put' ? q.get('ct') ?? '' : ''));
  const got = Buffer.from(q.get('sig') ?? '');
  return expected.length === got.length && timingSafeEqual(expected, got);
}
