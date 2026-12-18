// סביבת הניתוח בדפדפן. כל ספרייה נטענת בעצלתיים, מאותו origin בלבד.
import { UserError } from '../lib/schema';
import type { ExtractEnv, OcrImage, PdfLib, PdfPage } from './extract';
import { runOcr, tessWords, TESS_PARAMS, type OcrMode, type Recognize, type TessData } from './ocrLines';
import type { VisionWord } from './planVision';
import type { SourceLine } from './text';

const base = import.meta.env.BASE_URL;
const vendor = (path: string) => new URL(`${base}vendor/${path}`, window.location.origin).href;

function simdSupported(): boolean {
  // מודול WebAssembly מזערי עם פקודת SIMD
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  try {
    return WebAssembly.validate(bytes);
  } catch {
    return false;
  }
}

type TessWorker = {
  recognize: (image: unknown, opts?: unknown, output?: unknown) => Promise<{ data: unknown }>;
  setParameters: (params: unknown) => Promise<unknown>;
  terminate: () => Promise<unknown>;
};
// ---------- מאגר מנועי זיהוי ----------
// כמה מנועים עובדים במקביל, לפי מספר הליבות והזיכרון של המכשיר. כל מנוע תופס עשרות MB, ולכן יש תקרה.

interface PoolEntry { key: string; worker: Promise<TessWorker>; busy: boolean }
const pool: PoolEntry[] = [];
const waiting: (() => void)[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** מספר מנועי הזיהוי שירוצו במקביל במכשיר הזה. */
export function ocrPoolSize(cores = navigator.hardwareConcurrency || 2, memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4): number {
  const byCores = Math.max(1, Math.min(4, cores - 1));
  return memoryGb < 4 ? Math.min(2, byCores) : byCores;
}

function createTessWorker(langs: string, params: Record<string, string>): Promise<TessWorker> {
  return (async () => {
    const { createWorker } = await import('tesseract.js');
    const worker = (await createWorker(langs.split('+'), 1, {
      workerPath: vendor('tesseract/worker.min.js'),
      corePath: vendor(simdSupported() ? 'tesseract/tesseract-core-simd-lstm.wasm.js' : 'tesseract/tesseract-core-lstm.wasm.js'),
      langPath: new URL(`${base}tessdata`, window.location.origin).href,
      gzip: true,
      workerBlobURL: false,
      cacheMethod: 'none',
    })) as unknown as TessWorker;
    await worker.setParameters(params);
    return worker;
  })();
}

function drop(entry: PoolEntry): void {
  const i = pool.indexOf(entry);
  if (i >= 0) pool.splice(i, 1);
  void entry.worker.then((w) => w.terminate()).catch(() => undefined);
}

function release(entry: PoolEntry): void {
  entry.busy = false;
  waiting.shift()?.();
  clearTimeout(idleTimer);
  // משחררים את הזיכרון אחרי דקה בלי שימוש
  idleTimer = setTimeout(() => {
    if (pool.every((e) => !e.busy)) [...pool].forEach(drop);
  }, 60_000);
}

async function acquire(langs: string, params: Record<string, string>): Promise<PoolEntry> {
  const key = `${langs}|${params.tessedit_pageseg_mode}`;
  for (;;) {
    clearTimeout(idleTimer);
    const idle = pool.find((e) => !e.busy && e.key === key);
    if (idle) {
      idle.busy = true;
      return idle;
    }
    if (pool.length >= ocrPoolSize()) {
      // מקום פנוי אצל מנוע בשפה אחרת: מחליפים אותו
      const other = pool.find((e) => !e.busy);
      if (other) drop(other);
    }
    if (pool.length < ocrPoolSize()) {
      const entry: PoolEntry = { key, worker: createTessWorker(langs, params), busy: true };
      pool.push(entry);
      try {
        await entry.worker;
      } catch (err) {
        drop(entry);
        waiting.shift()?.();
        throw err;
      }
      return entry;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
}

/**
 * מריץ זיהוי על מנוע פנוי מהמאגר. אם הזיהוי נתקע, רק המנוע הזה נעצר, ושאר הקבצים שרצים במקביל ממשיכים.
 */
async function recognizeWith(langs: string, params: Record<string, string>, image: unknown, timeoutMs: number, timeoutMessage: string): Promise<TessData> {
  const entry = await acquire(langs, params);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const worker = await entry.worker;
    return await Promise.race([
      worker.recognize(image, {}, { blocks: true }).then((r) => r.data as TessData),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new UserError('ocr-timeout', timeoutMessage));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (timedOut) {
      drop(entry);
      waiting.shift()?.();
    } else {
      release(entry);
    }
  }
}

const TIMEOUT_TEXT = 'זיהוי הטקסט בקובץ נמשך יותר מדי זמן והופסק. אפשר לנסות קובץ קטן או חד יותר, או להזין את הפרטים ידנית.';

async function ocr(image: OcrImage, mode: OcrMode = 'text'): Promise<SourceLine[]> {
  const input = image instanceof Uint8Array ? new Blob([image as BlobPart]) : image;
  const started = Date.now();
  // מגבלת הזמן היא לכל הקובץ: כל מעבר מקבל את מה שנשאר ממנה
  const recognize: Recognize = (img, langs) => recognizeWith(langs, TESS_PARAMS, img, Math.max(1000, OCR_TIMEOUT_MS - (Date.now() - started)), TIMEOUT_TEXT);
  return runOcr(recognize, input, mode);
}

/** מריץ פעולות במקביל, לכל היותר limit בכל רגע, ושומר על סדר התוצאות. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, run));
  return results;
}

/**
 * OCR של טקסט מפוזר (PSM 11), למילים עם מיקום. מתאים לשרטוטים, שבהם הטקסט מפוזר על כל הדף.
 * תמונה גדולה מחולקת לאריחים חופפים, כי tesseract מפספס טקסט קטן בתמונה ענקית. האריחים נקראים במקביל.
 */
export async function ocrSparseWords(canvas: HTMLCanvasElement, langs: 'heb' | 'eng', deadline: number): Promise<VisionWord[]> {
  const params = { tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' };
  const TILE = 1500;
  const OVERLAP = 200;
  const tiles: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y < canvas.height; y += TILE - OVERLAP) {
    for (let x = 0; x < canvas.width; x += TILE - OVERLAP) {
      const w = Math.min(TILE, canvas.width - x);
      const h = Math.min(TILE, canvas.height - y);
      if (w >= 60 && h >= 60) tiles.push({ x, y, w, h });
    }
  }
  const timeout = 'זיהוי הטקסט בתוכנית נמשך יותר מדי זמן והופסק. אפשר לסמן את החדרים על התוכנית ידנית.';
  const found = await mapLimit(tiles, ocrPoolSize(), async ({ x, y, w, h }) => {
    if (Date.now() > deadline) throw new UserError('ocr-timeout', timeout);
    // כל אריח בבד משלו, כדי שאריחים שנקראים במקביל לא ידרסו זה את זה
    const tile = document.createElement('canvas');
    tile.width = w;
    tile.height = h;
    tile.getContext('2d')!.drawImage(canvas, x, y, w, h, 0, 0, w, h);
    const data = await recognizeWith(langs, params, tile, Math.max(1000, deadline - Date.now()), timeout);
    tile.width = tile.height = 0;
    return tessWords(data)
      .filter((t) => (t.conf ?? 0) >= 40)
      .map((t) => ({ text: t.text, conf: t.conf ?? 0, x0: t.x0 + x, x1: t.x1 + x, y0: t.y + y, y1: t.y + t.h + y }));
  });
  return found.flat();
}

export async function loadPdf(): Promise<{ lib: PdfLib; params: Record<string, unknown> }> {
  const [pdfjs, workerUrl] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url').then((m) => m.default),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return {
    lib: pdfjs as unknown as PdfLib,
    params: { wasmUrl: vendor('pdfjs/wasm/'), standardFontDataUrl: vendor('pdfjs/standard_fonts/') },
  };
}

const MAX_RASTER_SIDE = 3200;
/** אחרי הזמן הזה מפסיקים OCR ומבקשים הזנה ידנית, כדי שהמסך לא ייתקע. */
export const OCR_TIMEOUT_MS = 75_000;

async function rasterize(page: PdfPage): Promise<OcrImage> {
  // גיליון שרטוט גדול (A1/A0) בקנה מידה 2 יוצר תמונה ענקית ש-OCR לא מסיים לעבד. מגבילים את הצלע הארוכה
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, MAX_RASTER_SIDE / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}

export async function heicToJpeg(data: Uint8Array): Promise<OcrImage> {
  const { default: heic2any } = await import('heic2any');
  const out = await heic2any({ blob: new Blob([data as BlobPart], { type: 'image/heic' }), toType: 'image/jpeg', quality: 0.9 });
  return Array.isArray(out) ? out[0] : out;
}

async function docxToHtml(data: Uint8Array): Promise<string> {
  const mammoth = await import('mammoth');
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const result = await (mammoth.default ?? mammoth).convertToHtml({ arrayBuffer: buffer });
  return result.value;
}

export async function sheetRowsWith(XLSX: typeof import('xlsx'), data: Uint8Array | string): Promise<string[][]> {
  const wb = typeof data === 'string' ? XLSX.read(data, { type: 'string', raw: true }) : XLSX.read(data, { type: 'array', cellDates: true });
  const rows: string[][] = [];
  for (const name of wb.SheetNames.slice(0, 3)) {
    const sheet = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    for (const row of sheet) {
      rows.push(
        row.map((cell) => {
          if (cell instanceof Date) return `${cell.getDate()}/${cell.getMonth() + 1}/${cell.getFullYear()}`;
          if (typeof cell === 'number') return String(Math.round(cell * 10000) / 10000);
          return String(cell ?? '');
        }),
      );
    }
  }
  return rows;
}

async function sheetRows(data: Uint8Array | string): Promise<string[][]> {
  return sheetRowsWith(await import('xlsx'), data);
}

export const browserEnv: ExtractEnv = { pdf: loadPdf, rasterize, ocr, heicToJpeg, docxToHtml, sheetRows };

/** המרת תמונה (כולל HEIC) ל-Blob שאפשר להציג בדפדפן. */
export async function toDisplayableImage(data: Uint8Array, kind: string): Promise<Blob> {
  if (kind === 'heic') return (await heicToJpeg(data)) as Blob;
  return new Blob([data as BlobPart]);
}
