/**
 * Copies the documents saved while STORAGE_MODE=local (.local-storage/) into the S3 documents
 * bucket under the same keys, so records made locally keep their files after switching to
 * STORAGE_MODE=s3. Files already in the bucket are skipped. Nothing local is deleted.
 *
 *   npm run storage:copy-local-to-s3 -- --dry-run
 *   npm run storage:copy-local-to-s3
 *
 * Bucket: DOCS_BUCKET (the DocsBucketName output of the main stack).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../lib/config.ts';
import { LOCAL_ROOT } from '../lib/storage.ts';

const TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

async function main() {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });
  const dryRun = values['dry-run']!;
  if (!config.docsBucket) throw new Error('Set DOCS_BUCKET (the DocsBucketName output of the main stack)');
  const s3 = new S3Client({ region: config.region });
  let copied = 0;
  let skipped = 0;
  try {
    await fs.access(LOCAL_ROOT);
  } catch {
    console.log(`[storage] nothing to copy – ${LOCAL_ROOT} does not exist`);
    return;
  }
  for await (const file of walk(LOCAL_ROOT)) {
    const key = path.relative(LOCAL_ROOT, file).split(path.sep).join('/');
    if (key.startsWith('test-') || path.basename(key).startsWith('.')) continue;
    const exists = await s3.send(new HeadObjectCommand({ Bucket: config.docsBucket, Key: key })).then(() => true, () => false);
    if (exists) {
      skipped++;
      continue;
    }
    copied++;
    console.log(`  ${dryRun ? 'would copy' : 'copy'} ${key}`);
    if (dryRun) continue;
    await s3.send(new PutObjectCommand({ Bucket: config.docsBucket, Key: key, Body: await fs.readFile(file), ContentType: TYPES[path.extname(key).toLowerCase()] ?? 'application/octet-stream' }));
  }
  console.log(`[storage] s3://${config.docsBucket}: ${copied} ${dryRun ? 'to copy' : 'copied'}, ${skipped} already there`);
}

main().catch((e) => {
  console.error('[storage] failed:', (e as Error).message);
  process.exit(1);
});
