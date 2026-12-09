import { randomUUID } from 'node:crypto';
import { badRequest, forbidden, type ApiRequest } from './http.ts';
import { objectInfo, presignUpload, readObjectStart } from './storage.ts';

/**
 * "Rotate" on a document image (07 Dec 2026): the browser turns the picture 90° clockwise per
 * click and, on "Save rotation", uploads the turned copy as a JPEG. The server cannot redraw
 * images, so it checks that the new file is the same picture turned: an image of exactly the same
 * pixel size, width and height the same or swapped. The old file is kept in storage (only the
 * record points at the new one) and the history / audit trail say who rotated it.
 */

export const ROTATE_MAX_BYTES = 10 * 1024 * 1024;

/** Width × height from a JPEG or PNG header; null for anything else. */
export function imageSize(buf: Buffer): { width: number; height: number } | null {
  // PNG: signature, then the IHDR chunk with width / height
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: walk the markers to the first SOFn frame header
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** Who may save a rotation: those who upload documents, and HO's KYC checkers (07 Dec 2026). */
export function requireRotate(req: ApiRequest, extra: string[] = []): void {
  const p = req.user.permissions as readonly string[];
  if (!['document.upload', 'kyc.verify', ...extra].some((x) => p.includes(x))) throw forbidden('You cannot change this document');
}

const folderOf = (key: string) => key.slice(0, key.lastIndexOf('/') + 1);

/** Step 1: where to upload the turned copy – next to the current file. */
export async function rotateUploadUrl(currentKey: string, currentType: string) {
  if (!currentType.startsWith('image/')) throw badRequest('Only images can be rotated – a PDF keeps its pages as they are');
  const key = `${folderOf(currentKey)}${randomUUID()}.jpg`;
  return { key, ...(await presignUpload(key, 'image/jpeg', ROTATE_MAX_BYTES)) };
}

/** Step 2: check the uploaded copy is the current picture turned; returns its size. */
export async function checkRotatedCopy(currentKey: string, newKey: unknown, turns: unknown): Promise<{ key: string; size: number; turns: 1 | 2 | 3 }> {
  const t = Number(turns);
  if (t !== 1 && t !== 2 && t !== 3) throw badRequest('Rotate by 90°, 180° or 270°');
  const key = String(newKey ?? '');
  if (!key.startsWith(folderOf(currentKey)) || key.includes('..') || !key.endsWith('.jpg') || key === currentKey) throw badRequest('Upload key does not belong to this document');
  const info = await objectInfo(key);
  if (!info) throw badRequest('The rotated copy did not arrive – try again');
  if (info.size > ROTATE_MAX_BYTES) throw badRequest('The rotated copy is too large');
  const [was, now] = await Promise.all([readObjectStart(currentKey), readObjectStart(key)]);
  const a = was && imageSize(was);
  const b = now && imageSize(now);
  if (!b || !now || now[0] !== 0xff || now[1] !== 0xd8) throw badRequest('The rotated copy is not a JPEG image');
  if (!a) throw badRequest('The current file could not be read as an image');
  const same = (a.width === b.width && a.height === b.height) || (a.width === b.height && a.height === b.width);
  if (!same) throw badRequest(`The rotated copy (${b.width}×${b.height}) is not the same picture turned (${a.width}×${a.height})`);
  return { key, size: info.size, turns: t };
}

export const turnLabel = (turns: 1 | 2 | 3) => `${turns * 90}° clockwise`;
/** file name of the turned copy: same name, .jpg */
export const jpgName = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '') + '.jpg';
