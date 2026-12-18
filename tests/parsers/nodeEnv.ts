// סביבת ניתוח ל-Node, לבדיקות. אותן ספריות כמו בדפדפן: pdf.js, mammoth, xlsx ו-tesseract.js עם tessdata מקומי.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtractEnv, OcrImage, PdfLib } from '../../src/parsers/extract';
import { runOcr, TESS_PARAMS, type OcrMode, type Recognize, type TessData } from '../../src/parsers/ocrLines';
import { sheetRowsWith } from '../../src/parsers/browserEnv';
import type { SourceLine } from '../../src/parsers/text';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIXTURES = join(ROOT, 'tests', 'fixtures');
export const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)));

type Worker = { recognize: (image: unknown, opts?: unknown, output?: unknown) => Promise<{ data: unknown }>; setParameters: (p: unknown) => Promise<unknown>; terminate: () => Promise<unknown> };
const workers = new Map<string, Promise<Worker>>();

function getWorker(langs: 'heb+eng' | 'eng'): Promise<Worker> {
  if (!workers.has(langs)) {
    workers.set(langs, (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = (await createWorker(langs.split('+'), 1, {
        langPath: join(ROOT, 'public', 'tessdata'),
        gzip: true,
        cacheMethod: 'none',
      })) as unknown as Worker;
      await worker.setParameters(TESS_PARAMS);
      return worker;
    })());
  }
  return workers.get(langs)!;
}

const recognize: Recognize = async (image, langs) => {
  const worker = await getWorker(langs);
  return (await worker.recognize(Buffer.from(image as Uint8Array), {}, { blocks: true })).data as TessData;
};

export const nodeOcr = (image: OcrImage, mode: OcrMode = 'text'): Promise<SourceLine[]> => runOcr(recognize, image, mode);

export async function stopOcr(): Promise<void> {
  for (const worker of workers.values()) await (await worker).terminate();
  workers.clear();
}

/**
 * options.scanImage: ב-Node אין canvas לציור עמוד PDF, ולכן בבדיקת PDF סרוק
 * ה"ציור" מחזיר את תמונת המקור שממנה נוצר ה-PDF. הציור האמיתי נבדק בדפדפן (E2E).
 */
export function nodeEnv(options: { ocr?: boolean; scanImage?: Uint8Array } = {}): ExtractEnv {
  return {
    pdf: async () => ({ lib: (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfLib }),
    ocr: options.ocr ? nodeOcr : undefined,
    rasterize: options.scanImage ? async () => options.scanImage as Uint8Array : undefined,
    heicToJpeg: undefined,
    docxToHtml: async (data) => {
      const mammoth = await import('mammoth');
      return (await (mammoth.default ?? mammoth).convertToHtml({ buffer: Buffer.from(data) })).value;
    },
    sheetRows: async (data) => sheetRowsWith(await import('xlsx'), data),
  };
}
