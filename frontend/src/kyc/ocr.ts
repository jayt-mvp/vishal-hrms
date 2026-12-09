import { createWorker, OEM, type Worker } from 'tesseract.js';

/**
 * Text reading with Tesseract (open source, runs in the browser). The engine and English data
 * are served by this app from /ocr/ (see vite.config.ts) – nothing is sent anywhere. The first
 * read downloads about 7 MB once; the browser caches it after that.
 */
let worker: Promise<Worker> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
/** bumped by stopReading(): a read started before it gives up at its next step */
let generation = 0;
/** reads in progress on the loaded engine */
let running = 0;

export class ReadingStopped extends Error {
  constructor() {
    super('Reading was stopped');
  }
}

/**
 * Stops the read in progress (the 15-second limit – 10 s from 05 Dec, 15 s from 07 Dec 2026). Tesseract cannot cancel one
 * picture, so an engine busy reading is shut down; the next read starts a new one (its files are
 * already cached). An engine still starting up is left to finish – the next read reuses it.
 */
export function stopReading() {
  generation++;
  if (!running) return;
  running = 0;
  const w = worker;
  worker = null;
  void w?.then((x) => x.terminate()).catch(() => undefined);
}

function getWorker(): Promise<Worker> {
  worker ??= createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/',
    langPath: '/ocr/',
    workerBlobURL: false,
    gzip: true,
  })
    .then(async (w) => {
      // photos carry no print resolution; telling Tesseract stops its "Estimating resolution" console noise
      await w.setParameters({ user_defined_dpi: '300' });
      return w;
    })
    .catch((e: unknown) => {
      worker = null;
      throw new Error(`The document reader could not start (${(e as Error)?.message ?? e}). Reload the page and try again.`);
    });
  return worker;
}

/** The engine holds ~100 MB while loaded – let it go after a few idle minutes. */
function releaseLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const w = worker;
    worker = null;
    void w?.then((x) => x.terminate()).catch(() => undefined);
  }, 3 * 60 * 1000);
}

/**
 * The picture prepared for reading: phone rotation applied, at most 2400 px on the long side
 * (small scans are enlarged to ~1600 px – Tesseract reads small print badly).
 */
async function prepare(bitmap: ImageBitmap): Promise<HTMLCanvasElement> {
  const long = Math.max(bitmap.width, bitmap.height);
  const s = long > 2400 ? 2400 / long : long < 1600 ? 1600 / long : 1;
  const w = Math.round(bitmap.width * s);
  const h = Math.round(bitmap.height * s);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = 'grayscale(1) contrast(1.15)';
  ctx.drawImage(bitmap, 0, 0, w, h);
  return c;
}

/**
 * Reads the text of a photo – once, as the photo stands (07 Dec 2026: no turning and reading
 * again; a sideways photo is not read – Site HR types the details or uploads it upright).
 */
export async function readText(file: Blob, onProgress?: (msg: string) => void): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This image could not be opened. Try another photo.');
  }
  const mine = generation;
  const check = () => {
    if (generation !== mine) throw new ReadingStopped();
  };
  let counted = false;
  try {
    onProgress?.('Starting the document reader…');
    const w = await getWorker();
    check();
    running++;
    counted = true;
    onProgress?.('Reading the document…');
    const picture = await prepare(bitmap);
    check();
    const { data } = await w.recognize(picture).catch((e: unknown) => {
      check(); // shut down by stopReading()
      throw e;
    });
    check();
    return data.text;
  } finally {
    if (counted && generation === mine) running = Math.max(0, running - 1);
    bitmap.close();
    releaseLater();
  }
}
