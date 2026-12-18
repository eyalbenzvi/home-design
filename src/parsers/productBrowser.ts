// קריאת מוצר מקובץ בדפדפן: טקסט (כולל OCR) דרך מנתח המסמכים, ותמונה וצבע כשהקובץ הוא תמונה.
import { detectFileKind } from '../lib/filetype';
import { browserEnv, toDisplayableImage } from './browserEnv';
import { extractLines } from './extract';
import { dominantColor, parseProductText, type ParsedProduct } from './product';

export interface ProductRead extends ParsedProduct { isImage: boolean; color: string | null; usedOcr: boolean }

const IMAGE_KINDS = ['png', 'jpeg', 'webp', 'heic'];

export async function readProductFile(data: Uint8Array): Promise<ProductRead> {
  const kind = detectFileKind(data);
  const isImage = IMAGE_KINDS.includes(kind);
  let color: string | null = null;
  if (isImage) {
    try {
      const bitmap = await createImageBitmap(await toDisplayableImage(data, kind));
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      // רק מרכז התמונה, שם בדרך כלל נמצא המוצר
      g.drawImage(bitmap, bitmap.width * 0.2, bitmap.height * 0.2, bitmap.width * 0.6, bitmap.height * 0.6, 0, 0, 48, 48);
      color = dominantColor(g.getImageData(0, 0, 48, 48).data);
      bitmap.close();
    } catch {
      color = null;
    }
  }
  const extracted = await extractLines(data, browserEnv);
  const text = extracted.lines.map((l) => (l.cells?.length ? l.cells.join(' ') : l.text)).join('\n');
  return { ...parseProductText(text), isImage, color, usedOcr: extracted.usedOcr };
}
