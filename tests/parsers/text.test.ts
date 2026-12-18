import { describe, expect, it } from 'vitest';
import { tokensToLines } from '../../src/parsers/ocrLines';
import { htmlToLines } from '../../src/parsers/extract';
import { findDate, normalizeText, numbersIn, parseNumber, parsePlanLines, parseQuoteLines, parseQuoteText, toMeters } from '../../src/parsers/text';

describe('מספרים ותאריכים', () => {
  it.each([
    ['1,250.50', 1250.5], ['₪900', 900], ['4200', 4200], ['890.5', 890.5], ['12,345,678', 12345678], ['-50', -50],
    ['60x60', null], ['12/05/2026', null], ['1.2.3', null], ['abc', null], ['1,25', null], ['', null],
  ])('parseNumber(%s) = %s', (token, expected) => {
    expect(parseNumber(token)).toBe(expected);
  });
  it('מספרים בשורה: בלי אחוזים, מטבע ותאריכים', () => {
    expect(numbersIn('ארון 60x60 2 1,200 ש"ח 2,400 ₪').map((n) => n.value)).toEqual([2, 1200, 2400]);
    expect(numbersIn('מע"מ 18% 1,328.58').map((n) => n.value)).toEqual([1328.58]);
    expect(numbersIn('תאריך: 01/12/2026')).toEqual([]);
  });
  it.each([
    ['תאריך: 01/12/2026', '2026-12-01'], ['5.3.26', '2026-03-05'], ['15-02-2024', '2024-02-15'], ['2026-12-18', '2026-12-18'],
    ['31/02/2026', null], ['13/13/2026', null], ['בלי תאריך', null], ['טלפון 03-5551234', null],
  ])('findDate(%s) = %s', (text, expected) => {
    expect(findDate(text)).toBe(expected);
  });
  it('נירמול גרשיים, רווחים וסימני כיווניות', () => {
    expect(normalizeText('  סה״כ\u200f   לתשלום\u00a0 ')).toBe('סה"כ לתשלום');
  });
});

describe('ניתוח הצעת מחיר מטקסט', () => {
  const text = `ספק: נגריית הדוגמה בע"מ
הצעת מחיר
תאריך: 01/12/2026
תוקף ההצעה: 30 יום
תיאור כמות מחיר סה"כ
1 ארון בגדים 1 4,200 4,200
2 מדפים לחדר ילדים 4 350 1,400
סה"כ לפני מע"מ 5,600
מע"מ (18%) 1,008
סה"כ לתשלום 6,608 ש"ח
לא כולל התקנה. משלוח חינם. אחריות שנתיים.`;
  const q = parseQuoteText(text);
  it('ספק, תאריך ותוקף (30 יום מתאריך ההצעה)', () => {
    expect(q.supplier).toBe('נגריית הדוגמה בע"מ');
    expect(q.date).toBe('2026-12-01');
    expect(q.validUntil).toBe('2026-12-31');
  });
  it('שורות, בלי מספר השורה שבתחילת הטבלה', () => {
    expect(q.lines).toEqual([
      { description: 'ארון בגדים', qty: 1, unitPrice: 4200, total: 4200, confidence: 1, needsReview: false },
      { description: 'מדפים לחדר ילדים', qty: 4, unitPrice: 350, total: 1400, confidence: 1, needsReview: false },
    ]);
  });
  it('סיכומים ומע"מ', () => {
    expect(q).toMatchObject({ subtotal: 5600, vatAmount: 1008, total: 6608, vatMode: 'excluded', vatRate: 0.18 });
  });
  it('תנאים: "לא כולל התקנה" נחשב חסר', () => {
    expect(q.terms).toEqual({ installation: false, delivery: true, warranty: true });
  });
  it('מחירים כוללים מע"מ', () => {
    expect(parseQuoteText('ספק: בדיקה\nתיאור כמות מחיר סה"כ\nשולחן 1 900 900\nהמחירים כוללים מע"מ\nסה"כ 900').vatMode).toBe('included');
  });
  it('עמודות בסדר אחר לפי הכותרת (מחיר לפני כמות)', () => {
    const r = parseQuoteText('תיאור מחיר כמות סה"כ\nכיסא 250 4 1,000');
    expect(r.lines[0]).toMatchObject({ description: 'כיסא', qty: 4, unitPrice: 250, total: 1000, needsReview: false });
  });
  it('שורה שהחשבון בה לא מסתדר מסומנת לבדיקה ידנית', () => {
    const r = parseQuoteText('תיאור כמות מחיר סה"כ\nפנלים 25 40 1,200');
    expect(r.lines[0]).toMatchObject({ qty: 25, unitPrice: 40, total: 1200, needsReview: true });
    expect(r.lines[0].confidence).toBeLessThan(0.7);
  });
  it('שורה עם ביטחון OCR נמוך מסומנת לבדיקה', () => {
    const r = parseQuoteLines([{ text: 'תיאור כמות מחיר סה"כ' }, { text: 'מנורה 2 100 200', confidence: 55 }, { text: 'שולחן 1 900 900', confidence: 93 }]);
    expect(r.lines.map((l) => l.needsReview)).toEqual([true, false]);
    expect(r.lines[0].confidence).toBe(0.55);
  });
  it('שורה עם מחיר בלבד מקבלת כמות 1 ומסומנת לבדיקה', () => {
    const r = parseQuoteText('תיאור כמות מחיר סה"כ\nהובלה 350');
    expect(r.lines[0]).toMatchObject({ description: 'הובלה', qty: 1, total: 350, needsReview: true });
  });
  it('בלי כותרת טבלה מזוהות רק שורות שהחשבון בהן מסתדר', () => {
    const r = parseQuoteText('רחוב הדוגמה 12 דירה 3 קומה 2\nכיסא 4 250 1,000');
    expect(r.lines.map((l) => l.description)).toEqual(['כיסא']);
  });
  it('סה"כ כפי שיוצא מ-OCR (שני יודים במקום גרשיים)', () => {
    const r = parseQuoteText('תיאור כמות מחיר סהייכ\nכיסא 4 250 1,000\nסהייכ לתשלום 1,000');
    expect(r.total).toBe(1000);
    expect(r.lines).toHaveLength(1);
  });
  it('שני "סה"כ" בלי תוספת: הראשון סיכום ביניים והאחרון הסכום הסופי', () => {
    const r = parseQuoteText('תיאור כמות מחיר סה"כ\nכיסא 4 250 1,000\nסה"כ 1,000\nמע"מ 180\nסה"כ 1,180');
    expect(r).toMatchObject({ subtotal: 1000, vatAmount: 180, total: 1180 });
  });
  it('טקסט ריק או לא קשור לא זורק', () => {
    expect(parseQuoteText('').lines).toEqual([]);
    expect(parseQuoteText('שלום עולם\nסתם טקסט').total).toBeNull();
  });
  it('טבלה עם תאים (Excel): לפי עמודות הכותרת, גם כשהסדר שונה', () => {
    const r = parseQuoteLines([
      { text: '', cells: ['סה"כ', 'מחיר ליחידה', 'כמות', 'תיאור'] },
      { text: '', cells: ['1000', '250', '4', 'כיסא 2 מושבים'] },
      { text: '', cells: ['סה"כ לתשלום', '', '', '1000'] },
    ]);
    expect(r.lines).toEqual([{ description: 'כיסא 2 מושבים', qty: 4, unitPrice: 250, total: 1000, confidence: 1, needsReview: false }]);
    expect(r.total).toBe(1000);
  });
});

describe('ניתוח תוכנית בית', () => {
  it('חדרים עם מידות באותה שורה, כולל המרה מסנטימטרים', () => {
    expect(parsePlanLines([{ text: 'סלון 4.20 x 5.10' }, { text: 'מטבח 300×340' }, { text: 'חדר שינה 3.5 על 4' }])).toEqual([
      { name: 'סלון', type: 'סלון', width: 4.2, length: 5.1, area: null },
      { name: 'מטבח', type: 'מטבח', width: 3, length: 3.4, area: null },
      { name: 'חדר שינה', type: 'חדר שינה', width: 3.5, length: 4, area: null },
    ]);
  });
  it('מידות בשורה שמתחת לכותרת, ושטח במ"ר', () => {
    expect(parsePlanLines([{ text: 'מקלחת' }, { text: '1.80 x 2.20' }, { text: 'מרפסת' }, { text: '12.5 מ"ר' }])).toEqual([
      { name: 'מקלחת', type: 'מקלחת', width: 1.8, length: 2.2, area: null },
      { name: 'מרפסת', type: 'מרפסת', width: null, length: null, area: 12.5 },
    ]);
  });
  it('שיוך לפי מיקום: כל מידה לכותרת הקרובה אליה', () => {
    const rooms = parsePlanLines([
      { text: 'סלון', x: 500, y: 100 }, { text: 'מטבח', x: 100, y: 100 },
      { text: '3.00 x 3.40', x: 100, y: 120 }, { text: '4.20 x 5.10', x: 500, y: 120 },
    ]);
    expect(rooms.map((r) => [r.name, r.width, r.length])).toEqual([['סלון', 4.2, 5.1], ['מטבח', 3, 3.4]]);
  });
  it('סימן x אחרי המספרים, כמו שיוצא מ-OCR מימין לשמאל', () => {
    expect(parsePlanLines([{ text: 'חדר שינה' }, { text: '350 400 x' }])[0]).toMatchObject({ width: 3.5, length: 4 });
  });
  it('שמות כפולים מקבלים מספר רץ, וסוגים מיוחדים ממופים', () => {
    const rooms = parsePlanLines([{ text: 'חדר שינה 3x4' }, { text: 'חדר שינה 3x3' }, { text: 'ממ"ד 3x3' }, { text: 'אמבטיה 2x2' }]);
    expect(rooms.map((r) => [r.name, r.type])).toEqual([['חדר שינה', 'חדר שינה'], ['חדר שינה 2', 'חדר שינה'], ['ממ"ד', 'אחר'], ['אמבטיה', 'מקלחת']]);
  });
  it('בלי כותרות חדרים אין תוצאות', () => {
    expect(parsePlanLines([{ text: 'קנה מידה 1:100' }, { text: '3 x 4' }])).toEqual([]);
  });
  it.each([[4.2, 4.2], [30, 30], [320, 3.2], [3000, 30], [4200, 4.2]])('toMeters(%f) = %f', (v, m) => {
    expect(toMeters(v)).toBe(m);
  });
});

describe('הרכבת שורות מאסימונים עם מיקום', () => {
  const t = (text: string, x0: number, y: number, w = 40) => ({ text, x0, x1: x0 + w, y, h: 20 });
  it('שורה עברית מסודרת מימין לשמאל, ושורות מלמעלה למטה', () => {
    const lines = tokensToLines([t('1,400', 100, 52), t('סה"כ', 500, 10), t('מדפים', 500, 50), t('4', 300, 51), t('350', 200, 50)]);
    expect(lines.map((l) => l.text)).toEqual(['סה"כ', 'מדפים 4 350 1,400']);
  });
  it('שורה באנגלית מסודרת משמאל לימין', () => {
    expect(tokensToLines([t('price', 200, 10), t('Total', 100, 10)])[0].text).toBe('Total price');
  });
  it('splitGap מפריד תוויות רחוקות באותה שורה', () => {
    const tokens = [t('סלון', 500, 10), t('מטבח', 100, 10), t('חדר', 800, 60), t('שינה', 750, 60)];
    expect(tokensToLines(tokens).map((l) => l.text)).toEqual(['סלון מטבח', 'חדר שינה']);
    expect(tokensToLines(tokens, { splitGap: 2 }).map((l) => l.text)).toEqual(['סלון', 'מטבח', 'חדר שינה']);
  });
  it('ביטחון השורה הוא ממוצע המילים', () => {
    expect(tokensToLines([{ ...t('א', 10, 0), conf: 90 }, { ...t('ב', 60, 0), conf: 50 }])[0].confidence).toBe(70);
  });
});

describe('המרת HTML של Word לשורות', () => {
  it('פסקאות וטבלאות, עם תאים', () => {
    const lines = htmlToLines('<p>ספק &quot;בדיקה&quot;</p><table><tr><td><p>תיאור</p></td><td><p>כמות</p></td></tr><tr><td><p>כיסא &amp; שולחן</p></td><td><p>2</p></td></tr></table><p>סוף</p>');
    expect(lines).toEqual([
      { text: 'ספק "בדיקה"' },
      { text: 'תיאור כמות', cells: ['תיאור', 'כמות'] },
      { text: 'כיסא & שולחן 2', cells: ['כיסא & שולחן', '2'] },
      { text: 'סוף' },
    ]);
  });
});
