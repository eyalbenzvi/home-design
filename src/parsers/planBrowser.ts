// קריאת תוכנית בדפדפן: ציור הדף לתמונה, OCR לשמות החדרים, וזיהוי המידות מהקירות.
import { UserError } from '../lib/schema';
import { validateUpload } from '../lib/filetype';
import { heicToJpeg, loadPdf, ocrSparseWords } from './browserEnv';
import { countRoomLabels, detectRooms, detectScale, pixelsPerMeter, type DetectedRoom, type VisionWord } from './planVision';

export interface PlanVisual {
  canvas: HTMLCanvasElement;
  pageNo: number;
  pageCount: number;
  /** רזולוציית הציור. ידועה רק ל-PDF, שבו גודל הדף אמיתי */
  dpi: number | null;
  /** קנה המידה שנמצא כתוב בשרטוט (50 פירושו 1:50) */
  scale: number | null;
  rooms: DetectedRoom[];
  messages: string[];
}

const TARGET_DPI = 220;
const MAX_SIDE = 4400;
const TIME_LIMIT_MS = 100_000;

function newCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

async function renderPdfPage(data: Uint8Array, pageNo: number): Promise<{ canvas: HTMLCanvasElement; dpi: number; pageCount: number }> {
  const { lib, params } = await loadPdf();
  const task = lib.getDocument({ ...params, data: data.slice() });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages));
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(TARGET_DPI / 72, MAX_SIDE / Math.max(base.width, base.height));
    const viewport = page.getViewport({ scale });
    const canvas = newCanvas(viewport.width, viewport.height);
    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    return { canvas, dpi: scale * 72, pageCount: doc.numPages };
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError('corrupt', 'אי אפשר לפתוח את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה.');
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

async function renderImage(blob: Blob): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new UserError('corrupt', 'אי אפשר לפתוח את התמונה. ייתכן שהקובץ פגום.');
  }
  const long = Math.max(bitmap.width, bitmap.height);
  // תמונה קטנה מוגדלת כדי שה-OCR יקרא את הכיתוב, ותמונה ענקית מוקטנת
  const factor = long < 2400 ? Math.min(2, 2400 / long) : Math.min(1, MAX_SIDE / long);
  const canvas = newCanvas(bitmap.width * factor, bitmap.height * factor);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

function rotate(source: HTMLCanvasElement, quarterTurns: 1 | 3): HTMLCanvasElement {
  const canvas = newCanvas(source.height, source.width);
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

function toGray(canvas: HTMLCanvasElement): Uint8Array {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const gray = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  return gray;
}

/** קורא עמוד אחד של תוכנית. לא זורק על תוכנית שלא זוהו בה חדרים: אז מחזיר רשימה ריקה, והדייר מסמן ידנית. */
export async function readPlan(data: Uint8Array, pageNo = 1): Promise<PlanVisual> {
  const kind = validateUpload(data);
  const deadline = Date.now() + TIME_LIMIT_MS;
  const messages: string[] = [];
  let canvas: HTMLCanvasElement;
  let dpi: number | null = null;
  let pageCount = 1;
  if (kind === 'pdf') {
    ({ canvas, dpi, pageCount } = await renderPdfPage(data, pageNo));
  } else if (kind === 'heic') {
    canvas = await renderImage((await heicToJpeg(data)) as Blob);
  } else if (kind === 'png' || kind === 'jpeg' || kind === 'webp') {
    canvas = await renderImage(new Blob([data as BlobPart]));
  } else {
    throw new UserError('unsupported', 'תוכנית אפשר להעלות כקובץ PDF או כתמונה.');
  }

  let words: VisionWord[] = [];
  try {
    words = await ocrSparseWords(canvas, 'heb', deadline);
    // סריקה שצולמה על הצד: מנסים רבע סיבוב לכל כיוון ובוחרים את הכיוון שבו נקראו הכי הרבה שמות חדרים
    if (countRoomLabels(words) < 2) {
      for (const turns of [1, 3] as const) {
        if (Date.now() > deadline - 30_000) break;
        const turned = rotate(canvas, turns);
        const turnedWords = await ocrSparseWords(turned, 'heb', deadline);
        if (countRoomLabels(turnedWords) > Math.max(1, countRoomLabels(words))) {
          canvas = turned;
          words = turnedWords;
          messages.push('התוכנית סובבה כדי שהכיתוב יהיה ישר.');
          break;
        }
      }
    }
    // קנה המידה כתוב בספרות, והמודל האנגלי קורא אותן טוב יותר
    if (detectScale(words) === null && Date.now() < deadline - 20_000) {
      words = [...words, ...(await ocrSparseWords(canvas, 'eng', deadline)).filter((w) => /^[\d:;.,]+$/.test(w.text))];
    }
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    messages.push(err.message);
  }

  const scale = detectScale(words);
  const pxPerMeter = dpi && scale ? pixelsPerMeter(dpi, scale) : null;
  const rooms = detectRooms({ gray: toGray(canvas), width: canvas.width, height: canvas.height }, words, { pxPerMeter });
  if (rooms.length === 0) messages.push('לא זיהינו חדרים אוטומטית. אפשר לסמן כל חדר על התוכנית: לוחצים על "סימון חדר" וגוררים מלבן.');
  return { canvas, pageNo: Math.min(Math.max(1, pageNo), pageCount), pageCount, dpi, scale, rooms, messages };
}
