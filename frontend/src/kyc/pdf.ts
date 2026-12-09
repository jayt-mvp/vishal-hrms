import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PdfPasswordError } from './pdfPassword.ts';

/**
 * Opens a PDF in the browser with pdf.js (Mozilla, open source; the worker is bundled and
 * served by this app – no CDN). Loaded only when a PDF is read (see readDocument.ts).
 *
 * Each page gives the PDF's own text (exact – e-Aadhaar, bank statements and other PDFs made
 * by software have it) and, only when asked for, a picture of the page: a scanned PDF has no
 * text inside, so its pages are drawn and read with OCR.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

export interface PdfPage {
  /** the PDF's own text, line by line ('' for a scan) */
  text: string;
  /** the page drawn as a PNG – only with `images: true` */
  image?: Blob;
}

interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
}

/**
 * pdf.js gives words with positions: put them back into lines. Text side by side with a wide gap
 * (e-Aadhaar: name and DOB on the left, address on the right) is split into columns, and each
 * column is read top to bottom – so "name above the date of birth" and multi-line addresses stay together.
 */
function linesOf(items: TextItemLike[]): string {
  const rows: { y: number; parts: { x: number; end: number; s: string }[] }[] = [];
  for (const it of items) {
    if (!it.str?.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) < 3);
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x, end: x + (it.width || 0), s: it.str });
  }
  // pieces of a row separated by a wide gap are separate pieces of text
  const pieces: { x: number; y: number; s: string }[] = [];
  for (const r of rows) {
    const parts = r.parts.sort((a, b) => a.x - b.x);
    let cur = { x: parts[0].x, end: parts[0].end, s: [parts[0].s] };
    for (const p of parts.slice(1)) {
      if (p.x - cur.end > 25) {
        pieces.push({ x: cur.x, y: r.y, s: cur.s.join(' ') });
        cur = { x: p.x, end: p.end, s: [p.s] };
      } else {
        cur.s.push(p.s);
        cur.end = Math.max(cur.end, p.end);
      }
    }
    pieces.push({ x: cur.x, y: r.y, s: cur.s.join(' ') });
  }
  // columns: pieces starting at (about) the same x; read left column first, each top to bottom
  const cols: { x: number; pieces: typeof pieces }[] = [];
  for (const p of pieces) {
    let col = cols.find((c) => Math.abs(c.x - p.x) < 12);
    if (!col) cols.push((col = { x: p.x, pieces: [] }));
    col.pieces.push(p);
  }
  return cols
    .sort((a, b) => a.x - b.x)
    .flatMap((c) => c.pieces.sort((a, b) => b.y - a.y).map((p) => p.s.replace(/\s+/g, ' ').trim()))
    .filter(Boolean)
    .join('\n');
}

/**
 * The first `maxPages` pages: their text, and with `images` each page drawn `width` px wide
 * (large enough for OCR to read small print).
 */
export async function pdfPages(file: Blob, o: { password?: string; maxPages?: number; width?: number; images?: boolean } = {}): Promise<PdfPage[]> {
  const { maxPages = 2, width = 2400 } = o;
  let pdf: PDFDocumentProxy;
  try {
    pdf = await getDocument({ data: new Uint8Array(await file.arrayBuffer()), password: o.password, isEvalSupported: false }).promise;
  } catch (e) {
    const err = e as { name?: string; code?: number };
    if (err?.name === 'PasswordException') throw new PdfPasswordError(err.code === 2);
    throw new Error('This PDF could not be opened. It may be damaged – try a photo of the document instead.');
  }
  try {
    const out: PdfPage[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
      const page = await pdf.getPage(n);
      const text = linesOf((await page.getTextContent()).items as TextItemLike[]);
      if (!o.images) {
        out.push({ text });
        page.cleanup();
        continue;
      }
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(5, width / base.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not draw the PDF page'))), 'image/png'));
      out.push({ text, image });
      page.cleanup();
    }
    return out;
  } finally {
    void pdf.destroy();
  }
}
