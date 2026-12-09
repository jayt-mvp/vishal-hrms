/**
 * Shrinks document photos in the browser before they are uploaded (decided 03 Dec 2026).
 *
 * Gentle on purpose – these are KYC / site records HO must be able to read:
 * - only JPEG and PNG; PDFs and anything else pass through untouched;
 * - longest side at most `maxEdge` px (never enlarged), re-saved as JPEG at `quality`;
 * - nothing else is changed (no crop, filter or greyscale); the browser applies the phone's
 *   rotation, and re-saving drops hidden photo data such as GPS location;
 * - files that are already small and within the size limit are kept as they are, and the
 *   original is kept whenever the result would not be smaller.
 * The server still checks type and size – this is for speed, not a security control.
 */

export interface PreparedFile {
  file: File;
  /** size before compression */
  originalSize: number;
  /** true when the uploaded file is the reduced copy */
  reduced: boolean;
}

export interface CompressOptions {
  /** longest side in px (documents 2000, passport photo 1200) */
  maxEdge?: number;
  /** JPEG quality 0–1 */
  quality?: number;
  /** images up to this size and within maxEdge are uploaded unchanged */
  keepBelowBytes?: number;
  /** the upload accepts PNG (site documents); otherwise a PNG is always turned into a JPEG (KYC) */
  pngAllowed?: boolean;
}

const COMPRESSIBLE = ['image/jpeg', 'image/png'];
/** Larger images are not opened at all (protects phones from running out of memory). */
export const MAX_IMAGE_INPUT_BYTES = 30 * 1024 * 1024;

export const isCompressible = (f: File) => COMPRESSIBLE.includes(f.type);

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be opened. Try another photo or a PDF.'));
    };
    img.src = url;
  });
}

const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

const jpegName = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`;

export async function prepareUpload(file: File, opts: CompressOptions = {}): Promise<PreparedFile> {
  const { maxEdge = 2000, quality = 0.85, keepBelowBytes = 1024 * 1024, pngAllowed = false } = opts;
  const same = { file, originalSize: file.size, reduced: false };
  if (!isCompressible(file)) return same;
  if (file.size > MAX_IMAGE_INPUT_BYTES) throw new Error(`This photo is very large (${Math.round(file.size / 1024 / 1024)} MB). Take it again at a normal camera setting.`);

  const img = await loadImage(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  // already small: keep the original (a JPEG stays byte-for-byte the same)
  const keepable = file.type === 'image/jpeg' || pngAllowed;
  if (scale === 1 && file.size <= keepBelowBytes && keepable) return same;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return same;
  ctx.fillStyle = '#ffffff'; // transparent PNG areas become white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const blob = await toBlob(canvas, quality);
  // keep the original when the copy would not be smaller – unless it is a PNG the upload cannot take
  if (!blob || (keepable && blob.size >= file.size)) return same;
  return { file: new File([blob], jpegName(file.name), { type: 'image/jpeg', lastModified: Date.now() }), originalSize: file.size, reduced: true };
}

export const fmtBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** "reduced from 4.2 MB to 380 KB" – shown after a photo was made smaller ('' when it was not). */
export const reducedNote = (p: PreparedFile) => (p.reduced ? `reduced from ${fmtBytes(p.originalSize)} to ${fmtBytes(p.file.size)}` : '');
