import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, approxEqual, ceilSafe, checkQuoteMath, curtainFabric, curtainRod, daysBetween, fitCheck, measureFromPixels,
  openingsArea, paintLiters, pixelDistance, polygonArea, polygonPerimeter, quoteTotalInclVat, rectArea, rectPerimeter, roomGeometry,
  round, tileBoxes, volume, wallArea, warrantyEnd, linesSum,
} from '../../src/lib/calc';
import type { Quote, QuoteLine } from '../../src/lib/schema';

const line = (id: string, qty: number | null, unitPrice: number | null, total: number | null): QuoteLine => ({
  id, description: `שורה ${id}`, qty, unitPrice, total, confidence: 1, needsReview: false,
});
const quote = (patch: Partial<Quote>): Pick<Quote, 'lines' | 'subtotal' | 'vatAmount' | 'total' | 'vatMode'> => ({
  lines: [], subtotal: null, vatAmount: null, total: null, vatMode: 'unknown', ...patch,
});

describe('עיגול', () => {
  it.each([
    [1.005, 2, 1.01],
    [2.675, 2, 2.68],
    [1.2345, 3, 1.235],
    [10, 2, 10],
    [-1.005, 2, -1.01],
    [0.1 + 0.2, 2, 0.3],
    [1234.5678, 0, 1235],
  ])('round(%f, %i) = %f', (value, digits, expected) => {
    expect(round(value, digits)).toBe(expected);
  });

  it('ceilSafe מתעלם מרעש נקודה צפה', () => {
    expect(0.1 * 3 * 10).not.toBe(3); // 3.0000000000000004
    expect(Math.ceil(0.1 * 3 * 10)).toBe(4);
    expect(ceilSafe(0.1 * 3 * 10)).toBe(3);
    expect(ceilSafe(((50 * 2) / 10) * 1.1)).toBe(11);
    expect(ceilSafe(11.0001)).toBe(12);
    expect(ceilSafe(0)).toBe(0);
    expect(ceilSafe(0.3 / 0.1)).toBe(3); // 2.9999999999999996
  });
});

describe('היקף, שטח ונפח', () => {
  it.each([
    [4, 5, 18, 20],
    [3.2, 4.1, 14.6, 13.12],
    [0, 5, 10, 0],
    [2.55, 2.55, 10.2, 6.5025],
    [10.5, 0.8, 22.6, 8.4],
  ])('חדר %f על %f: היקף %f, שטח %f', (w, l, perimeter, area) => {
    expect(rectPerimeter(w, l)).toBeCloseTo(perimeter, 10);
    expect(rectArea(w, l)).toBeCloseTo(area, 10);
  });

  it('קלט לא תקין מחזיר אפס ולא NaN', () => {
    expect(rectArea(-3, 4)).toBe(0);
    expect(rectPerimeter(Number.NaN, 4)).toBe(0);
    expect(volume(-1, 2.6)).toBe(0);
    expect(rectArea(Number.POSITIVE_INFINITY, 2)).toBe(0);
  });

  it('נפח = שטח כפול גובה', () => {
    expect(volume(20, 2.6)).toBeCloseTo(52, 10);
    expect(volume(13.12, 2.75)).toBeCloseTo(36.08, 10);
    expect(volume(0, 2.6)).toBe(0);
  });
});

describe('shoelace', () => {
  it('מלבן כפוליגון שווה לרוחב כפול אורך', () => {
    const rect = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 5 }, { x: 0, y: 5 }];
    expect(polygonArea(rect)).toBe(20);
    expect(polygonPerimeter(rect)).toBe(18);
  });
  it('הכיוון (עם או נגד השעון) לא משנה', () => {
    const cw = [{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 0 }];
    expect(polygonArea(cw)).toBe(20);
  });
  it('חדר בצורת ר', () => {
    const l = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 5 }, { x: 0, y: 5 }];
    expect(polygonArea(l)).toBe(16);
    expect(polygonPerimeter(l)).toBe(18);
  });
  it('משולש עם מידות עשרוניות', () => {
    expect(polygonArea([{ x: 0, y: 0 }, { x: 3.5, y: 0 }, { x: 0, y: 2.4 }])).toBeCloseTo(4.2, 10);
    expect(polygonPerimeter([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 0, y: 4 }])).toBeCloseTo(12, 10);
  });
  it('פוליגון מוזז לא משנה שטח', () => {
    const l = [{ x: 10.5, y: -3 }, { x: 14.5, y: -3 }, { x: 14.5, y: 0 }, { x: 12.5, y: 0 }, { x: 12.5, y: 2 }, { x: 10.5, y: 2 }];
    expect(polygonArea(l)).toBeCloseTo(16, 10);
  });
  it('פחות משלוש נקודות: שטח אפס', () => {
    expect(polygonArea([])).toBe(0);
    expect(polygonArea([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(0);
    expect(polygonPerimeter([{ x: 0, y: 0 }])).toBe(0);
  });
  it('נקודות על קו ישר: שטח אפס', () => {
    expect(polygonArea([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }])).toBe(0);
  });
});

describe('גאומטריה של חדר', () => {
  const base = { width: null, length: null, polygon: [], height: null };
  it('בלי מידות מחזיר null', () => {
    expect(roomGeometry(base, 2.6)).toBeNull();
    expect(roomGeometry({ ...base, width: 4 }, 2.6)).toBeNull();
    expect(roomGeometry({ ...base, width: 0, length: 3 }, 2.6)).toBeNull();
  });
  it('מלבן עם גובה ברירת מחדל', () => {
    expect(roomGeometry({ ...base, width: 4, length: 5 }, 2.6)).toEqual({ area: 20, perimeter: 18, height: 2.6, volume: 52 });
  });
  it('גובה של החדר גובר על ברירת המחדל', () => {
    expect(roomGeometry({ ...base, width: 4, length: 5, height: 3 }, 2.6)?.volume).toBe(60);
  });
  it('פוליגון גובר על רוחב ואורך', () => {
    const polygon = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 5 }, { x: 0, y: 5 }];
    const geo = roomGeometry({ width: 4, length: 5, polygon, height: null }, 2.5);
    expect(geo?.area).toBe(16);
    expect(geo?.volume).toBe(40);
  });
});

describe('צבע', () => {
  it('שטח קירות = היקף כפול גובה פחות פתחים', () => {
    expect(wallArea(18, 2.6, 0)).toBeCloseTo(46.8, 10);
    expect(wallArea(18, 2.6, 3.4)).toBeCloseTo(43.4, 10);
  });
  it('שטח קירות לא יורד מתחת לאפס', () => {
    expect(wallArea(4, 2, 100)).toBe(0);
  });
  it('שטח פתחים', () => {
    expect(openingsArea([{ width: 0.8, height: 2.05 }, { width: 1.2, height: 1.1 }])).toBeCloseTo(2.96, 10);
    expect(openingsArea([])).toBe(0);
    expect(openingsArea([{ width: -1, height: 2 }])).toBe(0);
  });
  it.each([
    [46.8, 2, 10, 1.1, 11], // 10.296 → 11
    [50, 2, 10, 1.1, 11], // בדיוק 11, בלי קפיצה ל-12
    [43.4, 2, 10, 1.1, 10], // 9.548 → 10
    [100, 1, 12, 1.1, 10], // 9.1667 → 10
    [0, 2, 10, 1.1, 0],
    [0.5, 2, 10, 1.1, 1], // כמות קטנה עדיין ליטר שלם
    [45.45, 2, 10, 1.1, 10], // 9.999 → 10
    [45.46, 2, 10, 1.1, 11], // 10.0012 → 11
  ])('paintLiters(%f מ"ר, %i שכבות, כיסוי %i) = %i', (area, coats, coverage, factor, expected) => {
    expect(paintLiters(area, coats, coverage, factor)).toBe(expected);
  });
  it('כיסוי אפס או שלילי מחזיר אפס ולא אינסוף', () => {
    expect(paintLiters(40, 2, 0)).toBe(0);
    expect(paintLiters(40, 2, -5)).toBe(0);
  });
});

describe('ריצוף', () => {
  it.each([
    [20, 0.1, 1.44, 16], // 15.28 → 16
    [14.4, 0, 1.44, 10], // בדיוק 10 קופסאות
    [13.12, 0.1, 1.44, 11], // 10.02 → 11
    [1.44, 0, 1.44, 1],
    [1.45, 0, 1.44, 2],
    [0, 0.1, 1.44, 0],
    [12, 0.15, 1.2, 12], // 11.5 → 12
    [14.4, 0.1, 1.44, 11], // בדיוק 11, בלי רעש נקודה צפה
  ])('tileBoxes(%f מ"ר, פחת %f, %f לקופסה) = %i', (area, waste, box, expected) => {
    expect(tileBoxes(area, waste, box)).toBe(expected);
  });
  it('ברירות מחדל: פחת 10% ו-1.44 מ"ר לקופסה', () => {
    expect(tileBoxes(20)).toBe(16);
  });
  it('קופסה בגודל אפס מחזירה אפס', () => {
    expect(tileBoxes(20, 0.1, 0)).toBe(0);
  });
});

describe('וילונות', () => {
  it.each([
    [1.2, 1.6, 2.6],
    [2, 2.4, 4.2],
    [0.85, 1.25, 1.9],
    [1.55, 1.95, 3.3],
  ])('חלון %f: מוט %f, בד %f', (width, rod, fabric) => {
    expect(curtainRod(width)).toBe(rod);
    expect(curtainFabric(width)).toBe(fabric);
  });
  it('חלון ברוחב אפס: בלי מוט ובלי בד', () => {
    expect(curtainRod(0)).toBe(0);
    expect(curtainFabric(0)).toBe(0);
  });
  it('קבועים מותאמים', () => {
    expect(curtainRod(1.2, 0.3)).toBe(1.5);
    expect(curtainFabric(1.2, 2.5, 0.1)).toBe(3.1);
  });
});

describe('התאמת פריט', () => {
  const room = { roomWidth: 3, roomLength: 4 };
  it('פריט שעובר בפתח ונכנס בחדר', () => {
    expect(fitCheck({ itemWidth: 0.6, itemDepth: 0.65, doorWidth: 0.8, ...room })).toEqual({ fits: true, reasons: [] });
  });
  it('גבול הפתח: בדיוק רוחב + 0.10 נכנס', () => {
    expect(fitCheck({ itemWidth: 0.7, itemDepth: 0.6, doorWidth: 0.8, ...room }).fits).toBe(true);
  });
  it('סנטימטר אחד מעל הגבול לא נכנס', () => {
    expect(fitCheck({ itemWidth: 0.71, itemDepth: 0.6, doorWidth: 0.8, ...room })).toEqual({ fits: false, reasons: ['door'] });
  });
  it('עומק + פתיחת דלת חורג מהחדר', () => {
    expect(fitCheck({ itemWidth: 0.6, itemDepth: 3.2, doorWidth: 0.9, ...room })).toEqual({ fits: false, reasons: ['room'] });
  });
  it('גבול החדר: עומק + 0.90 שווה לממד הארוך נכנס', () => {
    expect(fitCheck({ itemWidth: 0.6, itemDepth: 3.1, doorWidth: 0.9, ...room }).fits).toBe(true);
  });
  it('שתי הסיבות יחד', () => {
    expect(fitCheck({ itemWidth: 1, itemDepth: 3.5, doorWidth: 0.8, ...room }).reasons).toEqual(['door', 'room']);
  });
  it('בלי דלת ובלי מידות חדר אין מה לבדוק', () => {
    expect(fitCheck({ itemWidth: 2, itemDepth: 5, doorWidth: null, roomWidth: null, roomLength: null }).fits).toBe(true);
  });
  it('מרווח ופתיחת דלת מותאמים', () => {
    expect(fitCheck({ itemWidth: 0.75, itemDepth: 0.6, doorWidth: 0.8, ...room, clearance: 0.05 }).fits).toBe(true);
    expect(fitCheck({ itemWidth: 0.6, itemDepth: 3.5, doorWidth: 0.8, ...room, doorSwing: 0.5 }).fits).toBe(true);
  });
});

describe('סובלנות', () => {
  it.each([
    [100, 101, true], // שקל אחד
    [100, 101.5, false],
    [100, 99, true],
    [10000, 10100, true], // אחוז אחד
    [10000, 10102, false], // 1% מהגדול מבין השניים הוא 101.02
    [10000, 9900, true],
    [0, 1, true],
    [0, 1.5, false],
    [7381, 7381.4, true],
    [0.5, 0.5, true],
  ])('approxEqual(%f, %f) = %s', (a, b, expected) => {
    expect(approxEqual(a, b)).toBe(expected);
  });
  it('סובלנות מותאמת', () => {
    expect(approxEqual(100, 105, 5, 0)).toBe(true);
    expect(approxEqual(100, 105, 0, 0.01)).toBe(false);
  });
});

describe('בדיקת חשבון להצעת מחיר', () => {
  const lines = [line('a', 1, 4200, 4200), line('b', 4, 350, 1400), line('c', 2, 890.5, 1781)];
  it('הצעה תקינה: אין אי התאמות', () => {
    expect(checkQuoteMath(quote({ lines, subtotal: 7381, vatAmount: 1328.58, total: 8709.58, vatMode: 'excluded' }), 0.18)).toEqual([]);
  });
  it('שורה שגויה: כמות כפול מחיר לא שווה לסה"כ', () => {
    const issues = checkQuoteMath(quote({ lines: [line('a', 25, 40, 1200)] }), 0.18);
    expect(issues).toEqual([{ kind: 'line', lineId: 'a', description: 'שורה a', expected: 1000, actual: 1200 }]);
  });
  it('שורה בסובלנות של שקל לא מדווחת', () => {
    expect(checkQuoteMath(quote({ lines: [line('a', 3, 33.33, 100)] }), 0.18)).toEqual([]);
  });
  it('סכום שורות לא תואם לסיכום ביניים', () => {
    const issues = checkQuoteMath(quote({ lines, subtotal: 7500, vatAmount: 1350, total: 8850, vatMode: 'excluded' }), 0.18);
    expect(issues).toEqual([{ kind: 'subtotal', expected: 7381, actual: 7500 }]);
  });
  it('סיכום + מע"מ לא שווה לסה"כ', () => {
    const issues = checkQuoteMath(quote({ lines, subtotal: 7381, vatAmount: 1328.58, total: 9000, vatMode: 'excluded' }), 0.18);
    expect(issues).toEqual([{ kind: 'total', expected: 8709.58, actual: 9000 }]);
  });
  it('בלי שורת מע"מ, מחירים לא כוללים: הסה"כ צריך לכלול 18%', () => {
    expect(checkQuoteMath(quote({ lines, subtotal: 7381, total: 8709.58, vatMode: 'excluded' }), 0.18)).toEqual([]);
    expect(checkQuoteMath(quote({ lines, subtotal: 7381, total: 7381, vatMode: 'excluded' }), 0.18)).toHaveLength(1);
  });
  it('בלי סיכום ביניים: הסה"כ יכול להיות סכום השורות או סכום השורות עם מע"מ', () => {
    expect(checkQuoteMath(quote({ lines, total: 7381 }), 0.18)).toEqual([]);
    expect(checkQuoteMath(quote({ lines, total: 8709.58 }), 0.18)).toEqual([]);
    expect(checkQuoteMath(quote({ lines, total: 8000 }), 0.18)).toHaveLength(1);
  });
  it('שורות עם נתונים חסרים לא נבדקות, והצעה בלי שורות לא מדווחת', () => {
    expect(checkQuoteMath(quote({ lines: [line('a', null, 100, 300)] }), 0.18)).toEqual([]);
    expect(checkQuoteMath(quote({ subtotal: 100, total: 500 }), 0.18)).toEqual([]);
  });
  it('סכום שורות משתמש בכמות כפול מחיר כשאין סה"כ לשורה', () => {
    expect(linesSum({ lines: [line('a', 2, 50, null), line('b', 1, 10, 10)] })).toBe(110);
  });
});

describe('סה"כ כולל מע"מ להשוואה', () => {
  const lines = [line('a', 2, 500, 1000)];
  it('סה"כ מפורש מנצח', () => {
    expect(quoteTotalInclVat(quote({ lines, subtotal: 1000, vatAmount: 180, total: 1180, vatMode: 'excluded' }), 0.18)).toBe(1180);
  });
  it('מחירים לא כוללים מע"מ וסה"כ ששווה לסכום השורות: מוסיפים מע"מ', () => {
    expect(quoteTotalInclVat(quote({ lines, total: 1000, vatMode: 'excluded' }), 0.18)).toBe(1180);
  });
  it('בלי סה"כ: מחושב מסיכום הביניים או מהשורות', () => {
    expect(quoteTotalInclVat(quote({ lines, subtotal: 1000, vatMode: 'excluded' }), 0.18)).toBe(1180);
    expect(quoteTotalInclVat(quote({ lines, vatMode: 'included' }), 0.18)).toBe(1000);
    expect(quoteTotalInclVat(quote({ lines, subtotal: 1000, vatAmount: 170 }), 0.18)).toBe(1170);
  });
  it('בלי נתונים מחזיר null', () => {
    expect(quoteTotalInclVat(quote({}), 0.18)).toBeNull();
  });
});

describe('מדידה מתמונה', () => {
  it('כרטיס אשראי של 100 פיקסלים ועצם של 1000 פיקסלים', () => {
    expect(measureFromPixels(100, 1000, 85.6)?.meters).toBe(0.856);
  });
  it('A4 של 420 פיקסלים ועצם של 1600 פיקסלים', () => {
    expect(measureFromPixels(420, 1600, 210)?.meters).toBe(0.8);
  });
  it('הערכת השגיאה גדלה כשכרטיס הייחוס קטן בתמונה', () => {
    const small = measureFromPixels(20, 1000, 85.6)!;
    const large = measureFromPixels(200, 1000, 85.6)!;
    expect(small.errorMeters / small.meters).toBeGreaterThan(large.errorMeters / large.meters);
    expect(large.errorMeters).toBeGreaterThan(0);
  });
  it('קלט לא תקין מחזיר null', () => {
    expect(measureFromPixels(0, 100, 85.6)).toBeNull();
    expect(measureFromPixels(100, 0, 85.6)).toBeNull();
    expect(measureFromPixels(100, 100, 0)).toBeNull();
  });
  it('מרחק בין שתי נקודות', () => {
    expect(pixelDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(pixelDistance({ x: 1.5, y: 2 }, { x: 1.5, y: 2 })).toBe(0);
  });
});

describe('תאריכים', () => {
  it('ימים בין תאריכים', () => {
    expect(daysBetween('2026-12-18', '2026-12-25')).toBe(7);
    expect(daysBetween('2026-12-25', '2026-12-18')).toBe(-7);
    expect(daysBetween('2026-12-18', '2026-12-18')).toBe(0);
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
  });
  it('מעבר שעון קיץ לא משנה את הספירה', () => {
    expect(daysBetween('2026-03-26', '2026-03-28')).toBe(2);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
  });
  it('שנה מעוברת', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
  });
  it('הוספת ימים', () => {
    expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('הוספת חודשים עם הצמדה לסוף החודש', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-18', 12)).toBe('2027-12-18');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
    expect(addMonths('2026-05-15', 0)).toBe('2026-05-15');
  });
  it('סיום אחריות', () => {
    expect(warrantyEnd('2026-01-15', 24)).toBe('2028-01-15');
    expect(warrantyEnd('2024-02-29', 12)).toBe('2025-02-28');
  });
});
