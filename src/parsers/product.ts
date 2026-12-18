/**
 * קריאת פרטי מוצר מטקסט: דף מוצר, צילום מסך, תווית או תיאור שהודבק.
 * מחלץ שם ומידות (רוחב, עומק, גובה) ומחזיר אותן במטרים. דטרמיניסטי, בלי AI ובלי רשת.
 */
import { normalizeText } from './text';

export interface ParsedProduct { name: string | null; width: number | null; depth: number | null; height: number | null; /** מה זוהה, לתצוגה */ notes: string[] }

const NUM = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)`;
const UNIT = String.raw`(ס"?מ|ס''מ|סמ|סנטימטר|cm|מ"?מ|מילימטר|mm|מטר|מ'|m)?`;
const SEP = String.raw`\s*(?:[xX×*]|על)\s*`;

type Unit = 'cm' | 'mm' | 'm' | null;
function unitOf(token: string | undefined): Unit {
  if (!token) return null;
  const t = token.toLowerCase();
  if (/^(ס|cm)/.test(t)) return 'cm';
  if (/^(מ"?מ|מילי|mm)/.test(t)) return 'mm';
  return 'm';
}
const num = (token: string) => Number(token.replace(',', '.'));

/** ממיר קבוצת מידות למטרים. בלי יחידה: לפי הגודל, ובאותה יחידה לכל הקבוצה. */
export function dimsToMeters(values: number[], unit: Unit): number[] {
  const max = Math.max(...values);
  const u: Exclude<Unit, null> = unit ?? (max <= 6 ? 'm' : max <= 400 ? 'cm' : 'mm');
  const factor = u === 'm' ? 1 : u === 'cm' ? 0.01 : 0.001;
  return values.map((v) => Math.round(v * factor * 1000) / 1000);
}
const sane = (m: number) => m >= 0.05 && m <= 6;

const LABELS: { key: 'width' | 'depth' | 'height' | 'length'; re: RegExp }[] = [
  { key: 'width', re: new RegExp(String.raw`(?:רוחב|width|\bW)\s*[:=\-]?\s*${NUM}\s*${UNIT}`, 'i') },
  { key: 'depth', re: new RegExp(String.raw`(?:עומק|depth|\bD)\s*[:=\-]?\s*${NUM}\s*${UNIT}`, 'i') },
  { key: 'height', re: new RegExp(String.raw`(?:גובה|height|\bH)\s*[:=\-]?\s*${NUM}\s*${UNIT}`, 'i') },
  { key: 'length', re: new RegExp(String.raw`(?:אורך|length|\bL)\s*[:=\-]?\s*${NUM}\s*${UNIT}`, 'i') },
];
const TRIPLE = new RegExp(`${NUM}\\s*${UNIT}${SEP}${NUM}\\s*${UNIT}(?:${SEP}${NUM}\\s*${UNIT})?`);
const NOT_NAME = /מק"?ט|מחיר|₪|ש"ח|משלוח|במלאי|אחריות|הוסף לסל|לרכישה|www\.|https?:|^\d|מידות|רוחב|עומק|גובה|אורך/i;

export function parseProductText(input: string): ParsedProduct {
  // הנרמול מאחד רווחים, ולכן הוא נעשה לכל שורה בנפרד
  const lines = input.split(/\r?\n+/).map((l) => normalizeText(l).trim()).filter(Boolean);
  const text = lines.join('\n');
  const notes: string[] = [];
  const out: ParsedProduct = { name: null, width: null, depth: null, height: null, notes };

  // 1. מידות עם תווית: "רוחב 200 ס"מ", "W 200", "Height: 85cm"
  const labelled: Partial<Record<'width' | 'depth' | 'height' | 'length', { value: number; unit: Unit }>> = {};
  for (const { key, re } of LABELS) {
    const m = re.exec(text);
    if (m) labelled[key] = { value: num(m[1]), unit: unitOf(m[2]) };
  }
  const found = Object.values(labelled);
  if (found.length >= 2) {
    const unit = found.find((f) => f.unit)?.unit ?? null;
    const keys = Object.keys(labelled) as (keyof typeof labelled)[];
    const meters = dimsToMeters(keys.map((k) => labelled[k]!.value), unit);
    const get = (k: keyof typeof labelled) => (keys.includes(k) ? meters[keys.indexOf(k)] : null);
    // "אורך" הוא הצלע הארוכה: רוחב אם אין רוחב, אחרת עומק
    out.width = get('width') ?? get('length');
    out.depth = get('depth') ?? (get('width') !== null ? get('length') : null);
    out.height = get('height');
    notes.push('המידות נקראו לפי התוויות שבטקסט.');
  }

  // 2. שלשה או זוג: "200x90x85 ס"מ"
  if (out.width === null || out.depth === null) {
    for (const line of lines) {
      const m = TRIPLE.exec(line);
      if (!m) continue;
      const values = [m[1], m[3], m[5]].filter(Boolean).map(num);
      const unit = unitOf(m[6] ?? m[4] ?? m[2]);
      const meters = dimsToMeters(values, unit);
      if (!meters.every(sane)) continue;
      out.width = out.width ?? meters[0];
      out.depth = out.depth ?? meters[1];
      out.height = out.height ?? meters[2] ?? null;
      notes.push(meters.length === 3 ? 'נמצאו שלוש מידות ברצף. הנחנו שהסדר הוא רוחב, עומק, גובה.' : 'נמצאו שתי מידות ברצף. הנחנו שהן רוחב ועומק.');
      break;
    }
  }
  for (const key of ['width', 'depth', 'height'] as const) if (out[key] !== null && !sane(out[key]!)) out[key] = null;
  if (out.width === null && out.depth === null) notes.push('לא נמצאו מידות בטקסט. הזינו אותן ידנית.');

  // 3. שם: השורה הראשונה שנראית כמו שם מוצר
  const name = lines.find((l) => l.length >= 2 && l.length <= 60 && /[\u0590-\u05FFa-zA-Z]{2}/.test(l) && !NOT_NAME.test(l) && !TRIPLE.test(l));
  out.name = name ?? null;
  return out;
}

/**
 * הצבע השולט בתמונת מוצר, בלי הרקע הלבן. data: פיקסלים בפורמט RGBA.
 * מחזיר צבע בפורמט ‎#rrggbb, או null כשאין מספיק פיקסלים צבעוניים.
 */
export function dominantColor(data: ArrayLike<number>): string | null {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let counted = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (data[i + 3] < 128 || (r > 232 && g > 232 && b > 232)) continue;
    counted += 1;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n += 1;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    bins.set(key, bin);
  }
  if (counted < 8) return null;
  const top = [...bins.values()].sort((a, b) => b.n - a.n)[0];
  const hex = (v: number) => Math.round(v / top.n).toString(16).padStart(2, '0');
  return `#${hex(top.r)}${hex(top.g)}${hex(top.b)}`;
}
