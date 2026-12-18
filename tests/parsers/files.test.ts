// ניתוח קובצי הדוגמה (כולם בדויים) שבתיקייה tests/fixtures, עם אותן ספריות שרצות בדפדפן.
import { afterAll, describe, expect, it } from 'vitest';
import { detectFileKind, MAX_UPLOAD_BYTES, validateUpload } from '../../src/lib/filetype';
import { checkQuoteMath } from '../../src/lib/calc';
import { evaluateRules, parseRulesFile } from '../../src/lib/rules';
import { createEmptyProject, UserError, type Quote } from '../../src/lib/schema';
import { analyzePlanFile, analyzeQuoteFile, extractLines } from '../../src/parsers/extract';
import type { ParsedQuote } from '../../src/parsers/text';
import rulesJson from '../../public/rules.json';
import { fixture, nodeEnv, stopOcr } from './nodeEnv';

afterAll(stopOcr);

const rules = parseRulesFile(rulesJson);
const TODAY = '2026-12-18';

function flags(parsed: ParsedQuote): string[] {
  const quote: Quote = {
    id: 'q', fileId: null, notes: '', source: 'file', createdAt: '', ...parsed,
    lines: parsed.lines.map((l, i) => ({ id: `l${i}`, ...l })),
  };
  return evaluateRules({ ...createEmptyProject(), quotes: [quote] }, rules, TODAY).map((a) => a.ruleId);
}

async function rejects(data: Uint8Array, code: string, text: string) {
  const error = await analyzeQuoteFile(data, nodeEnv()).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(UserError);
  expect((error as UserError).code).toBe(code);
  expect((error as UserError).message).toContain(text);
}

const VALID = {
  supplier: 'נגריית הדוגמה בע"מ', date: '2026-12-01', validUntil: '2030-12-31', vatMode: 'excluded', vatRate: 0.18,
  subtotal: 7381, vatAmount: 1328.58, total: 8709.58, terms: { installation: true, delivery: true, warranty: true },
};
const VALID_LINES = [
  { description: 'ארון בגדים שלוש דלתות', qty: 1, unitPrice: 4200, total: 4200 },
  { description: 'מדפים לחדר ילדים', qty: 4, unitPrice: 350, total: 1400 },
  { description: 'שידת מגירות', qty: 2, unitPrice: 890.5, total: 1781 },
];

describe('זיהוי סוג קובץ לפי התוכן', () => {
  it.each([
    ['quote-valid.pdf', 'pdf'], ['quote-scanned.pdf', 'pdf'], ['quote-valid.docx', 'docx'], ['quote-valid.xlsx', 'xlsx'],
    ['quote-image.png', 'png'], ['quote-photo.jpg', 'jpeg'], ['quote.heic', 'heic'], ['quote-expired.csv', 'csv'], ['quote-plain.txt', 'csv'],
    ['corrupt.pdf', 'pdf'], ['not-a-pdf.pdf', 'unknown'], ['drawing.dwg', 'dwg'], ['projects/v1-legacy.homeproj', 'zip'],
  ])('%s מזוהה כ-%s', (name, kind) => {
    expect(detectFileKind(fixture(name))).toBe(kind);
  });
  it('הסיומת לא משנה: קובץ הרצה עם סיומת pdf נדחה', async () => {
    await rejects(fixture('not-a-pdf.pdf'), 'unsupported', 'סוג הקובץ לא נתמך');
  });
  it('DWG נדחה עם המלצה להמיר ל-PDF', async () => {
    await rejects(fixture('drawing.dwg'), 'dwg', 'להמיר את התוכנית ל-PDF');
  });
  it('קובץ פרויקט (ZIP) אינו מסמך לניתוח', async () => {
    await rejects(fixture('projects/v1-legacy.homeproj'), 'unsupported', 'סוג הקובץ לא נתמך');
  });
});

describe('קבצים בעייתיים', () => {
  it('קובץ ריק', async () => {
    await rejects(fixture('empty.pdf'), 'empty', 'הקובץ ריק');
  });
  it('PDF פגום: הודעה ברורה, בלי קריסה', async () => {
    await rejects(fixture('corrupt.pdf'), 'corrupt', 'אי אפשר לפתוח את קובץ ה-PDF');
  });
  it('קובץ גדול מדי (מעל 20MB), נוצר בזיכרון', async () => {
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set([0x25, 0x50, 0x44, 0x46]);
    await rejects(big, 'too-large', 'עד 20MB');
  });
  it('בדיוק 20MB עדיין עובר את בדיקת הגודל', () => {
    const edge = new Uint8Array(MAX_UPLOAD_BYTES);
    edge.set([0x25, 0x50, 0x44, 0x46]);
    expect(validateUpload(edge)).toBe('pdf');
  });
  it('DOCX פגום (ZIP עם word/ אבל בלי מסמך)', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    await rejects(zipSync({ 'word/other.xml': strToU8('<x/>') }), 'corrupt', 'לא הצלחנו לקרוא את הקובץ');
  });
});

describe('PDF עם שכבת טקסט', () => {
  it('הצעה תקינה: כל השדות, בלי דגלים', async () => {
    const started = performance.now();
    const result = await analyzeQuoteFile(fixture('quote-valid.pdf'), nodeEnv());
    const elapsed = performance.now() - started;
    expect(result.kind).toBe('pdf');
    expect(result.usedOcr).toBe(false);
    expect(result.quote).toMatchObject(VALID);
    expect(result.quote.lines).toMatchObject(VALID_LINES);
    expect(result.quote.lines.every((l) => !l.needsReview)).toBe(true);
    expect(checkQuoteMath({ ...result.quote, lines: result.quote.lines.map((l, i) => ({ id: String(i), ...l })) }, 0.18)).toEqual([]);
    expect(flags(result.quote)).toEqual([]);
    expect(elapsed).toBeLessThan(10_000); // ביצועים: ניתוח PDF טיפוסי מתחת ל-10 שניות
  });
  it('הצעה עם שגיאה חשבונית: השורה מסומנת לבדיקה ועולה דגל', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-math-error.pdf'), nodeEnv());
    expect(quote.supplier).toBe('ריצופי הניסיון');
    expect(quote.lines.map((l) => l.needsReview)).toEqual([false, true, false]);
    expect(quote.lines[1]).toMatchObject({ description: 'פנלים תואמים', qty: 25, unitPrice: 40, total: 1200 });
    expect(flags(quote)).toEqual(['quote-math']);
  });
  it('הצעה ללא מע"מ', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-no-vat.pdf'), nodeEnv());
    expect(quote).toMatchObject({ supplier: 'וילונות לדוגמה', vatMode: 'unknown', vatAmount: null, subtotal: null, total: 1660 });
    expect(quote.lines).toHaveLength(2);
    expect(flags(quote)).toEqual(['quote-no-vat']);
  });
  it('הצעה עם תוקף שפג, ועם עבודת חשמל', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-expired.pdf'), nodeEnv());
    expect(quote).toMatchObject({ date: '2024-02-15', validUntil: '2024-03-15', total: 6726 });
    expect(flags(quote).sort()).toEqual(['pro-electric', 'quote-expired']);
  });
});

describe('Word, Excel, CSV וטקסט', () => {
  it('DOCX תקין, עם טבלה', async () => {
    const result = await analyzeQuoteFile(fixture('quote-valid.docx'), nodeEnv());
    expect(result.kind).toBe('docx');
    expect(result.quote).toMatchObject(VALID);
    expect(result.quote.lines).toMatchObject(VALID_LINES);
    expect(flags(result.quote)).toEqual([]);
  });
  it('DOCX בלי התקנה, משלוח ואחריות', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-missing-terms.docx'), nodeEnv());
    expect(quote.terms).toEqual({ installation: false, delivery: false, warranty: false });
    expect(quote.vatMode).toBe('excluded');
    expect(flags(quote)).toEqual(['quote-no-installation', 'quote-no-delivery', 'quote-no-warranty']);
  });
  it('XLSX תקין', async () => {
    const result = await analyzeQuoteFile(fixture('quote-valid.xlsx'), nodeEnv());
    expect(result.kind).toBe('xlsx');
    expect(result.quote).toMatchObject(VALID);
    expect(result.quote.lines).toMatchObject(VALID_LINES);
  });
  it('CSV עם BOM ומירכאות', async () => {
    const { quote, kind } = await analyzeQuoteFile(fixture('quote-expired.csv'), nodeEnv());
    expect(kind).toBe('csv');
    expect(quote).toMatchObject({ supplier: 'מיזוג בדיקה בע"מ', validUntil: '2024-03-15', subtotal: 5700, vatAmount: 1026, total: 6726 });
    expect(quote.lines).toHaveLength(2);
  });
  it('קובץ טקסט פשוט, בלי כותרת טבלה', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-plain.txt'), nodeEnv());
    expect(quote.lines.map((l) => l.total)).toEqual([1300, 360]);
    expect(quote.total).toBe(1660);
  });
});

describe('OCR מקומי (tesseract.js עם public/tessdata)', () => {
  it('תמונת PNG: כל השורות והסיכומים', async () => {
    const result = await analyzeQuoteFile(fixture('quote-image.png'), nodeEnv({ ocr: true }));
    expect(result.usedOcr).toBe(true);
    expect(result.warnings.join(' ')).toContain('OCR');
    expect(result.quote).toMatchObject({ date: '2026-12-01', validUntil: '2030-12-31', subtotal: 7381, vatAmount: 1328.58, total: 8709.58 });
    expect(result.quote.supplier).toContain('נגריית');
    expect(result.quote.lines.map((l) => [l.qty, l.unitPrice, l.total])).toEqual([[1, 4200, 4200], [4, 350, 1400], [2, 890.5, 1781]]);
    expect(result.quote.lines.every((l) => l.confidence < 1 && l.confidence > 0.5)).toBe(true);
  });
  it('תמונת JPEG', async () => {
    const { quote } = await analyzeQuoteFile(fixture('quote-photo.jpg'), nodeEnv({ ocr: true }));
    expect(quote.total).toBe(8709.58);
    expect(quote.lines).toHaveLength(3);
  });
  it('PDF סרוק: אין שכבת טקסט, עובר ל-OCR', async () => {
    const result = await analyzeQuoteFile(fixture('quote-scanned.pdf'), nodeEnv({ ocr: true, scanImage: fixture('quote-image.png') }));
    expect(result.usedOcr).toBe(true);
    expect(result.warnings[0]).toContain('המסמך סרוק');
    expect(result.quote.total).toBe(8709.58);
    expect(result.quote.lines).toHaveLength(3);
  });
  it('PDF סרוק בלי OCR זמין: לא חוסם, מפנה להזנה ידנית', async () => {
    const result = await analyzeQuoteFile(fixture('quote-scanned.pdf'), nodeEnv());
    expect(result.usedOcr).toBe(false);
    expect(result.quote.lines).toEqual([]);
    expect(result.warnings.join(' ')).toContain('להזין את הפרטים ידנית');
  });
  it('HEIC: מזוהה לפי התוכן ועובר המרה ואז OCR', async () => {
    // ההמרה עצמה (heic2any) רצה רק בדפדפן ונבדקת ב-E2E. כאן הממיר מוחלף בתמונת המקור.
    const calls: number[] = [];
    const env = { ...nodeEnv({ ocr: true }), heicToJpeg: async (data: Uint8Array) => { calls.push(data.length); return fixture('quote-image.png'); } };
    const result = await analyzeQuoteFile(fixture('quote.heic'), env);
    expect(result.kind).toBe('heic');
    expect(calls).toEqual([fixture('quote.heic').length]);
    expect(result.quote.total).toBe(8709.58);
  });
  it('HEIC בלי ממיר זמין: לא חוסם', async () => {
    const result = await analyzeQuoteFile(fixture('quote.heic'), nodeEnv());
    expect(result.quote.lines).toEqual([]);
    expect(result.warnings.join(' ')).toContain('ידנית');
  });
});

describe('תוכניות בית', () => {
  it('PDF של תוכנית: חדרים ומידות לפי מיקום', async () => {
    const { rooms, warnings } = await analyzePlanFile(fixture('floorplan.pdf'), nodeEnv());
    expect(warnings).toEqual([]);
    const byName = Object.fromEntries(rooms.map((r) => [r.name, r]));
    expect(Object.keys(byName).sort()).toEqual(['חדר שינה', 'מטבח', 'מקלחת', 'מרפסת', 'סלון']);
    expect([byName['סלון'].width, byName['סלון'].length].sort()).toEqual([4.2, 5.1]);
    expect([byName['מטבח'].width, byName['מטבח'].length].sort()).toEqual([3, 3.4]);
    expect([byName['חדר שינה'].width, byName['חדר שינה'].length].sort()).toEqual([3.5, 4]);
    expect([byName['מקלחת'].width, byName['מקלחת'].length].sort()).toEqual([1.8, 2.2]);
    expect(byName['מרפסת']).toMatchObject({ width: null, area: 12.5 });
  });
  it('תוכנית סרוקה (OCR): מזהה לפחות שלושה חדרים עם מידות נכונות', async () => {
    const { rooms } = await analyzePlanFile(fixture('floorplan-scan.png'), nodeEnv({ ocr: true }));
    const withDims = rooms.filter((r) => r.width && r.length);
    expect(withDims.length).toBeGreaterThanOrEqual(3);
    const living = rooms.find((r) => r.name === 'סלון');
    expect([living?.width, living?.length].sort()).toEqual([4.2, 5.1]);
  });
  it('מסמך בלי חדרים: רשימה ריקה והודעה, בלי שגיאה', async () => {
    const { rooms, warnings } = await analyzePlanFile(fixture('quote-missing-terms.docx'), nodeEnv());
    expect(rooms).toEqual([]);
    expect(warnings.join(' ')).toContain('להוסיף חדרים ידנית');
  });
  it('extractLines מחזיר גם קטעים עם מיקום עבור PDF', async () => {
    const extracted = await extractLines(fixture('floorplan.pdf'), nodeEnv(), 'plan');
    expect(extracted.segments?.some((s) => s.text === 'סלון')).toBe(true);
    expect(extracted.segments?.some((s) => s.text === 'מטבח')).toBe(true);
  });
});
