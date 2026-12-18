// סביבת הניתוח בדפדפן. כל ספרייה נטענת בעצלתיים, מאותו origin בלבד.
import type { ExtractEnv, OcrImage, PdfLib, PdfPage } from './extract';
import { runOcr, TESS_PARAMS, type OcrMode, type Recognize, type TessData } from './ocrLines';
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
const workers = new Map<string, Promise<TessWorker>>();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function getOcrWorker(langs: 'heb+eng' | 'eng'): Promise<TessWorker> {
  let promise = workers.get(langs);
  if (!promise) {
    promise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = (await createWorker(langs.split('+'), 1, {
        workerPath: vendor('tesseract/worker.min.js'),
        corePath: vendor(simdSupported() ? 'tesseract/tesseract-core-simd-lstm.wasm.js' : 'tesseract/tesseract-core-lstm.wasm.js'),
        langPath: new URL(`${base}tessdata`, window.location.origin).href,
        gzip: true,
        workerBlobURL: false,
        cacheMethod: 'none',
      })) as unknown as TessWorker;
      await worker.setParameters(TESS_PARAMS);
      return worker;
    })();
    workers.set(langs, promise);
    promise.catch(() => workers.delete(langs));
  }
  return promise;
}

const recognize: Recognize = async (image, langs) => {
  const worker = await getOcrWorker(langs);
  return (await worker.recognize(image, {}, { blocks: true })).data as TessData;
};

async function ocr(image: OcrImage, mode: OcrMode = 'text'): Promise<SourceLine[]> {
  clearTimeout(idleTimer);
  const input = image instanceof Uint8Array ? new Blob([image as BlobPart]) : image;
  try {
    return await runOcr(recognize, input, mode);
  } finally {
    // משחררים את הזיכרון אחרי דקה בלי שימוש
    idleTimer = setTimeout(() => {
      for (const worker of workers.values()) void worker.then((w) => w.terminate()).catch(() => undefined);
      workers.clear();
    }, 60_000);
  }
}

async function loadPdf(): Promise<{ lib: PdfLib; params: Record<string, unknown> }> {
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

async function rasterize(page: PdfPage): Promise<OcrImage> {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
  return canvas;
}

async function heicToJpeg(data: Uint8Array): Promise<OcrImage> {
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
