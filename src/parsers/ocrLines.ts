// אסימונים עם מיקום (מילים מ-OCR או פריטי טקסט מ-PDF) והרכבתם לשורות. משותף לדפדפן ול-Node.
import { normalizeText, type SourceLine } from './text';

export interface Token {
  text: string;
  x0: number;
  x1: number;
  /** קו עליון, כשהציר גדל כלפי מטה */
  y: number;
  h: number;
  conf?: number;
}

const HEBREW = /[\u0590-\u05ff]/;

/**
 * מקבץ אסימונים לשורות לפי גובה, ומסדר כל שורה לפי כיוון הקריאה (ימין לשמאל כשיש עברית).
 * splitGap: אם ניתן, שורה נחתכת לקטעים נפרדים כשהרווח בין אסימונים גדול מ-splitGap כפול גובה השורה.
 * זה מה שמפריד בין תוויות של חדרים שכנים בתוכנית.
 */
export function tokensToLines(tokens: Token[], opts: { splitGap?: number } = {}): SourceLine[] {
  const rows: { y: number; h: number; tokens: Token[] }[] = [];
  for (const token of [...tokens].sort((a, b) => a.y - b.y)) {
    if (!token.text.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - token.y) <= 0.6 * Math.max(r.h, token.h));
    if (row) row.tokens.push(token);
    else rows.push({ y: token.y, h: token.h || 10, tokens: [token] });
  }
  const lines: SourceLine[] = [];
  for (const row of rows) {
    const rtl = row.tokens.some((t) => HEBREW.test(t.text));
    const sorted = [...row.tokens].sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0));
    const groups: Token[][] = [[]];
    sorted.forEach((token, i) => {
      if (i > 0 && opts.splitGap !== undefined) {
        const prev = sorted[i - 1];
        const gap = rtl ? prev.x0 - token.x1 : token.x0 - prev.x1;
        if (gap > opts.splitGap * row.h) groups.push([]);
      }
      groups[groups.length - 1].push(token);
    });
    for (const group of groups) {
      const text = normalizeText(group.map((t) => t.text).join(' '));
      if (!text) continue;
      const confs = group.map((t) => t.conf).filter((c): c is number => c !== undefined);
      lines.push({
        text,
        x: (Math.min(...group.map((t) => t.x0)) + Math.max(...group.map((t) => t.x1))) / 2,
        y: row.y,
        confidence: confs.length ? confs.reduce((a, b) => a + b, 0) / confs.length : undefined,
      });
    }
  }
  return lines;
}

interface TessWord { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }
export interface TessData {
  text?: string;
  confidence?: number;
  blocks?: { paragraphs?: { lines?: { words?: TessWord[] }[] }[] }[] | null;
}

export function tessWords(data: TessData): Token[] {
  const out: Token[] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) {
          const text = word.text.replace(/[\u200e\u200f]/g, '').trim();
          if (!text) continue;
          out.push({ text, x0: word.bbox.x0, x1: word.bbox.x1, y: word.bbox.y0, h: word.bbox.y1 - word.bbox.y0, conf: word.confidence });
        }
      }
    }
  }
  return out;
}

export type OcrMode = 'text' | 'plan';
export type Recognize = (image: unknown, langs: 'heb+eng' | 'eng') => Promise<TessData>;

/** פרמטרים ל-tesseract: פילוח עמוד אוטומטי. ברירת המחדל של tesseract.js (בלוק יחיד) מפספסת טבלאות. */
export const TESS_PARAMS = { tessedit_pageseg_mode: '3', preserve_interword_spaces: '1' };

const NUMERIC = /^[\d.,:]+$|^[xX×*]$/;
// מילה עם ביטחון נמוך מאוד היא בדרך כלל קו של טבלה או רעש, לא טקסט
const MIN_WORD_CONF = 25;

/**
 * מריץ OCR ומחזיר שורות.
 * במצב 'plan' יש שני מעברים: עברית בשביל שמות החדרים, ואנגלית בלבד בשביל המידות,
 * כי המודל העברי קורא "4.20 x 5.10" לא טוב. התוצאות ממוזגות לפי מיקום.
 */
export async function runOcr(recognize: Recognize, image: unknown, mode: OcrMode = 'text'): Promise<SourceLine[]> {
  const heb = tessWords(await recognize(image, 'heb+eng')).filter((w) => (w.conf ?? 100) >= MIN_WORD_CONF);
  if (mode === 'text') return tokensToLines(heb);
  const eng = tessWords(await recognize(image, 'eng')).filter((w) => (w.conf ?? 100) >= MIN_WORD_CONF);
  const merged = [...heb.filter((w) => HEBREW.test(w.text)), ...eng.filter((w) => NUMERIC.test(w.text))];
  return tokensToLines(merged, { splitGap: 2 });
}
