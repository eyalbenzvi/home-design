// פונקציות חישוב טהורות. כל המידות במטרים, אלא אם צוין אחרת.
import type { Opening, Quote, Room } from './schema';

export interface Point { x: number; y: number }

/** עיגול למספר ספרות אחרי הנקודה, בלי שגיאות נקודה צפה כמו 1.005 → 1.00. */
export function round(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON * Math.sign(value)) * f) / f;
}

/** עיגול כלפי מעלה שמתעלם מרעש נקודה צפה (11.000000000000002 נשאר 11). */
export function ceilSafe(value: number): number {
  return Math.ceil(round(value, 9));
}

const valid = (...values: number[]) => values.every((v) => Number.isFinite(v) && v >= 0);

export function rectPerimeter(width: number, length: number): number {
  if (!valid(width, length)) return 0;
  return 2 * (width + length);
}

export function rectArea(width: number, length: number): number {
  if (!valid(width, length)) return 0;
  return width * length;
}

/** שטח פוליגון בנוסחת shoelace. הכיוון (עם או נגד השעון) לא משנה. */
export function polygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

export function polygonPerimeter(points: Point[]): number {
  if (points.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

export function volume(area: number, height: number): number {
  if (!valid(area, height)) return 0;
  return area * height;
}

export interface RoomGeometry { area: number; perimeter: number; height: number; volume: number }

/** גאומטריה של חדר: פוליגון אם קיים (3 נקודות ומעלה), אחרת רוחב × אורך. null אם אין מידות. */
export function roomGeometry(
  room: Pick<Room, 'width' | 'length' | 'polygon' | 'height'>,
  defaultHeight: number,
): RoomGeometry | null {
  const height = room.height && room.height > 0 ? room.height : defaultHeight;
  let area: number;
  let perimeter: number;
  if (room.polygon.length >= 3) {
    area = polygonArea(room.polygon);
    perimeter = polygonPerimeter(room.polygon);
  } else if (room.width && room.length && room.width > 0 && room.length > 0) {
    area = rectArea(room.width, room.length);
    perimeter = rectPerimeter(room.width, room.length);
  } else {
    return null;
  }
  return { area, perimeter, height, volume: volume(area, height) };
}

export function openingsArea(openings: Pick<Opening, 'width' | 'height'>[]): number {
  return openings.reduce((sum, o) => sum + (valid(o.width, o.height) ? o.width * o.height : 0), 0);
}

/** שטח קירות לצביעה = היקף × גובה − שטח פתחים. לא יורד מתחת לאפס. */
export function wallArea(perimeter: number, height: number, openingArea = 0): number {
  if (!valid(perimeter, height)) return 0;
  return Math.max(0, perimeter * height - Math.max(0, openingArea));
}

/** ליטרים = ceil(שטח × שכבות / כיסוי × מקדם פחת). */
export function paintLiters(area: number, coats = 2, coverage = 10, wasteFactor = 1.1): number {
  if (!valid(area, coats) || !(coverage > 0)) return 0;
  return ceilSafe(((area * coats) / coverage) * wasteFactor);
}

/** קופסאות ריצוף = ceil(שטח × (1 + פחת) / מ"ר לקופסה). */
export function tileBoxes(area: number, waste = 0.1, boxArea = 1.44): number {
  if (!valid(area, waste) || !(boxArea > 0)) return 0;
  return ceilSafe((area * (1 + waste)) / boxArea);
}

export function curtainRod(windowWidth: number, extra = 0.4): number {
  if (!valid(windowWidth) || windowWidth === 0) return 0;
  return round(windowWidth + extra, 2);
}

export function curtainFabric(windowWidth: number, foldFactor = 2.0, hem = 0.2): number {
  if (!valid(windowWidth) || windowWidth === 0) return 0;
  return round(windowWidth * foldFactor + hem, 2);
}

export interface FitInput {
  itemWidth: number;
  itemDepth: number;
  /** רוחב נקי של הפתח הרחב ביותר לחדר, או null אם לא הוזנה דלת. */
  doorWidth: number | null;
  roomWidth: number | null;
  roomLength: number | null;
  clearance?: number;
  doorSwing?: number;
}
export interface FitResult { fits: boolean; reasons: ('door' | 'room')[] }

/**
 * פריט לא ייכנס אם רוחב הפתח הנקי קטן מרוחב הפריט + מרווח,
 * או אם עומק הפריט + מרחק פתיחת דלת חורג מהממד הארוך של החדר.
 */
export function fitCheck(input: FitInput): FitResult {
  const clearance = input.clearance ?? 0.1;
  const swing = input.doorSwing ?? 0.9;
  const reasons: FitResult['reasons'] = [];
  if (input.doorWidth !== null && round(input.doorWidth, 4) < round(input.itemWidth + clearance, 4)) reasons.push('door');
  if (input.roomWidth && input.roomLength) {
    const longSide = Math.max(input.roomWidth, input.roomLength);
    if (round(input.itemDepth + swing, 4) > round(longSide, 4)) reasons.push('room');
  }
  return { fits: reasons.length === 0, reasons };
}

/** שוויון בסובלנות: הפרש של עד 1 ש"ח או עד 1%, הגדול מביניהם. */
export function approxEqual(a: number, b: number, tolAbs = 1, tolPct = 0.01): boolean {
  const diff = Math.abs(a - b);
  const tolerance = Math.max(tolAbs, tolPct * Math.max(Math.abs(a), Math.abs(b)));
  return round(diff, 6) <= round(tolerance, 6);
}

export type MathIssue =
  | { kind: 'line'; lineId: string; description: string; expected: number; actual: number }
  | { kind: 'subtotal'; expected: number; actual: number }
  | { kind: 'total'; expected: number; actual: number };

export function linesSum(quote: Pick<Quote, 'lines'>): number {
  return round(
    quote.lines.reduce((sum, l) => sum + (l.total ?? (l.qty !== null && l.unitPrice !== null ? l.qty * l.unitPrice : 0)), 0),
    2,
  );
}

/** בדיקת חשבון להצעת מחיר. מחזירה רשימת אי התאמות (ריקה כשהכול מסתדר). */
export function checkQuoteMath(
  quote: Pick<Quote, 'lines' | 'subtotal' | 'vatAmount' | 'total' | 'vatMode'> & { discount?: number | null },
  vatRate: number,
  tolAbs = 1,
  tolPct = 0.01,
): MathIssue[] {
  const issues: MathIssue[] = [];
  const eq = (a: number, b: number) => approxEqual(a, b, tolAbs, tolPct);
  for (const line of quote.lines) {
    if (line.qty !== null && line.unitPrice !== null && line.total !== null) {
      const expected = round(line.qty * line.unitPrice, 2);
      if (!eq(expected, line.total)) {
        issues.push({ kind: 'line', lineId: line.id, description: line.description, expected, actual: line.total });
      }
    }
  }
  if (quote.lines.length === 0) return issues;
  const sum = linesSum(quote);
  const discount = quote.discount ?? 0;
  if (quote.subtotal !== null) {
    if (!eq(sum, quote.subtotal)) issues.push({ kind: 'subtotal', expected: sum, actual: quote.subtotal });
    if (quote.total !== null) {
      const net = round(quote.subtotal - discount, 2);
      const expected =
        quote.vatAmount !== null
          ? round(net + quote.vatAmount, 2)
          : quote.vatMode === 'excluded'
            ? round(net * (1 + vatRate), 2)
            : net;
      if (!eq(expected, quote.total)) issues.push({ kind: 'total', expected, actual: quote.total });
    }
  } else if (quote.total !== null) {
    const net = round(sum - discount, 2);
    const withVat = round(net * (1 + vatRate), 2);
    const candidates =
      quote.vatAmount !== null ? [round(net + quote.vatAmount, 2)] : quote.vatMode === 'excluded' ? [withVat] : [net, withVat];
    if (!candidates.some((c) => eq(c, quote.total as number))) {
      issues.push({ kind: 'total', expected: candidates[0], actual: quote.total });
    }
  }
  return issues;
}

/** הסכום לתשלום כולל מע"מ, לצורך השוואה בין הצעות. null אם אין מספיק נתונים. */
export function quoteTotalInclVat(
  quote: Pick<Quote, 'lines' | 'subtotal' | 'vatAmount' | 'total' | 'vatMode'> & { discount?: number | null },
  vatRate: number,
): number | null {
  if (quote.total !== null) {
    // סה"כ בלי שורת מע"מ, כשהמחירים לא כוללים מע"מ וגם אין סיכום ביניים: הסה"כ הוא לפני מע"מ
    if (quote.vatMode === 'excluded' && quote.vatAmount === null && quote.subtotal === null) {
      const sum = linesSum(quote);
      if (quote.lines.length > 0 && approxEqual(sum, quote.total)) return round(quote.total * (1 + vatRate), 2);
    }
    return quote.total;
  }
  const gross = quote.subtotal ?? (quote.lines.length ? linesSum(quote) : null);
  if (gross === null) return null;
  const base = round(gross - (quote.discount ?? 0), 2);
  if (quote.vatAmount !== null) return round(base + quote.vatAmount, 2);
  return quote.vatMode === 'excluded' ? round(base * (1 + vatRate), 2) : base;
}

export const REFERENCE_CARDS = {
  credit: { label: 'כרטיס אשראי (85.6 מ"מ)', mm: 85.6 },
  a4: { label: 'דף A4, הצד הקצר (210 מ"מ)', mm: 210 },
} as const;
export type ReferenceKind = keyof typeof REFERENCE_CARDS;

export interface MeasureResult { meters: number; errorMeters: number }

/**
 * מדידה מתמונה: היחס בין אורך העצם בפיקסלים לאורך כרטיס הייחוס בפיקסלים, כפול אורך הכרטיס.
 * הערכת השגיאה מניחה סטייה של 2 פיקסלים בכל סימון, ועוד 2% על פרספקטיבה.
 */
export function measureFromPixels(refPixels: number, objectPixels: number, refMm: number): MeasureResult | null {
  if (!(refPixels > 0) || !(objectPixels > 0) || !(refMm > 0)) return null;
  const meters = (objectPixels / refPixels) * (refMm / 1000);
  const relative = 2 / refPixels + 2 / objectPixels + 0.02;
  return { meters: round(meters, 3), errorMeters: round(meters * relative, 3) };
}

export function pixelDistance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

// ---------- תאריכים (מחרוזות YYYY-MM-DD, בלי אזורי זמן) ----------

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseISO(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** מספר הימים מ-from עד to. שלילי אם to כבר עבר. */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseISO(to) - parseISO(from)) / 86_400_000);
}

export function addDays(date: string, days: number): string {
  return new Date(parseISO(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** הוספת חודשים עם הצמדה לסוף החודש (31 בינואר + חודש = 28 או 29 בפברואר). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export function warrantyEnd(purchaseDate: string, months: number): string {
  return addMonths(purchaseDate, months);
}

export function formatDateHe(date: string | null): string {
  if (!date) return '';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
}

export function formatMoney(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  return `${value.toLocaleString('he-IL', { maximumFractionDigits: 2 })} ₪`;
}

export function formatNum(value: number, digits = 2): string {
  return String(round(value, digits));
}
