import { describe, expect, it } from 'vitest';
import { checkQuoteMath } from '../../src/lib/calc';
import { analyzeQuoteFile } from '../../src/parsers/extract';
import { normalizeText, parsePlanLines, parseQuoteLines, parseQuoteText } from '../../src/parsers/text';
import { nodeEnv } from './nodeEnv';

/**
 * מבנים של מסמכים כפי שהם מגיעים בפועל מספקים ומקבלנים.
 * כל התוכן כאן בדוי: שמות, סכומים ומספרים.
 */
const bytes = (text: string) => new TextEncoder().encode(text);

describe('מבנים מהשטח: הצעות שאינן טבלה מסודרת', () => {
  it('מייל עם שורות "תיאור - סכום ש"ח + מע"מ"', async () => {
    const text = [
      'הצעת מחיר לנגרות - נגריית הדוגמה',
      'הועברה ב-03.02.2025',
      'ארון נעליים, גימור לכה - 7,300 ש"ח + מע"מ',
      'ארון מרפסת, גימור מלמין - 6,100 ש"ח + מע"מ',
      'מדף ספרים, גימור לכה (לא כולל תאורה) - 4,900 ש"ח + מע"מ',
      'הערה: המחירים זהים להצעה הקודמת.',
    ].join('\n');
    const { quote, kind } = await analyzeQuoteFile(bytes(text), nodeEnv());
    expect(kind).toBe('csv');
    expect(quote.lines.map((l) => [l.description, l.qty, l.total])).toEqual([
      ['ארון נעליים, גימור לכה', 1, 7300],
      ['ארון מרפסת, גימור מלמין', 1, 6100],
      ['מדף ספרים, גימור לכה (לא כולל תאורה)', 1, 4900],
    ]);
    expect(quote.vatMode).toBe('excluded');
    expect(quote.date).toBe('2025-02-03');
  });
  it('פסיקים בתוך משפטים אינם הופכים טקסט לטבלה, וקובץ CSV אמיתי נשאר טבלה', async () => {
    const csv = 'תיאור,כמות,מחיר,סה"כ\nכיסא,4,250,1000\nשולחן,1,2450,2450\n';
    const { quote } = await analyzeQuoteFile(bytes(csv), nodeEnv());
    expect(quote.lines.map((l) => l.total)).toEqual([1000, 2450]);
  });
  it('סיכום עם יחידות מידה: המספר שליד ש"ח הוא הסכום, ואפס לא דורס', () => {
    const r = parseQuoteText([
      'תמחור עבודות צנרת 14.03.2025',
      'בית מספר 999',
      'סה"כ מטר צנרת: 41 מטרים',
      'סה"כ לחיוב דייר: 16 מטרים (25 מטרים מסובסדים) - 2,150 ש"ח',
      'סה"כ נקודות נוספות: 0 ש"ח',
      'הערה: נשלחה גם גרסה עם 43 מטרים / 2,300 ש"ח; הגרסה שלמעלה מתוקנת ל-999.',
    ].join('\n'));
    expect(r.total).toBe(2150);
    expect(r.subtotal).toBeNull();
    expect(r.lines).toEqual([]);
    expect(r.supplier).toBe('');
  });
  it('סכום בשורה שאחרי התווית', () => {
    const r = parseQuoteText('סטודיו הדוגמה\nהצעת מחיר לתכנון\nסה"כ עלות העבודה:\n₪ 21,500 + מע"מ');
    expect(r).toMatchObject({ supplier: 'סטודיו הדוגמה', total: 21500, vatMode: 'excluded' });
  });
  it('פרטי הלקוח אינם הספק; החתימה שאחרי "בברכה" כן', () => {
    const r = parseQuoteText([
      'תאריך: 7/3/24', 'לכבוד: משפחת ישראלי', 'כתובת: רחוב הדוגמה 1', "טל': 050-0000000",
      'הצעת מחיר עבור מטבח לפי פירוט מצורף',
      '1 . גוף הארונות מיוצר מסיבית, עומק 60 .',
      'ציפוי פנימי לבחירת הלקוח - לבן/אפור/ אגוז 3040',
      'פריט תיאור עלות כולל מע"מ הערות',
      'מטבח גמר צבע בתנור עם ידיות',
      '14 מ"ר תמונה מצורפת . 61,000 תהיה הפחתה של 2,000 שח',
      '● העברה בנקאית / מזומן (עד 3,000 ש"ח).',
      '● מחיר בתוקף ל 30 יום.',
      'בברכה,', 'נגריית הדוגמה',
    ].join('\n'));
    expect(r.supplier).toBe('נגריית הדוגמה');
    expect(r.validUntil).toBe('2024-04-06');
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ qty: 1, total: 61000, needsReview: true });
    expect(r.lines[0].description).toContain('מטבח גמר צבע בתנור');
  });
});

describe('מבנים מהשטח: טבלאות', () => {
  it('מחירון עם עמודת מחיר אחת, ו"מע " מ" שהתפרק בחילוץ', () => {
    expect(normalizeText('מחיר לא כולל מע " מ')).toBe('מחיר לא כולל מע"מ');
    const r = parseQuoteText([
      'סימן חלון תאור שדרוג מחיר לא כולל מע " מ',
      '7b תוספת רשת לחלון מטבח 1,310',
      '9b הגדלת חלון סלון 3,975',
    ].join('\n'));
    expect(r.vatMode).toBe('excluded');
    expect(r.lines.map((l) => [l.description, l.qty, l.total])).toEqual([['7b תוספת רשת לחלון מטבח', 1, 1310], ['9b הגדלת חלון סלון', 1, 3975]]);
  });
  it('הנחה כללית: נקלטת ונכנסת לבדיקת החשבון', () => {
    const r = parseQuoteText([
      'מק"ט פירוט כמות מחיר סכום',
      '06 חזית צבע 20.00 ₪2,500.00 ₪50,000.00',
      '101 מגירה 10.00 ₪500.00 ₪5,000.00',
      'סה"כ חייב במע"מ: ₪55,000.00',
      'הנחה: ₪-1,000.00',
      'לאחר הנחה: ₪54,000.00',
      ':18.00% מע"מ ₪9,720.00',
      'סה"כ: ₪63,720.00',
    ].join('\n'));
    expect(r).toMatchObject({ subtotal: 55000, discount: 1000, vatAmount: 9720, total: 63720, vatRate: 0.18 });
    expect(r.lines.map((l) => l.description)).toEqual(['חזית צבע', 'מגירה']);
    expect(checkQuoteMath({ ...r, lines: r.lines.map((l, i) => ({ ...l, id: String(i) })) }, 0.18)).toEqual([]);
    expect(checkQuoteMath({ ...r, discount: null, lines: r.lines.map((l, i) => ({ ...l, id: String(i) })) }, 0.18)).toHaveLength(1);
  });
  it('כתב שינויים: קוד, מיקום, יחידה, סכומי פרקים וסיכום "עלות כוללת"', () => {
    const r = parseQuoteText([
      'עלות כוללת עבור שינויים מבוקשים לפני מע"מ: 3,909.00 ₪',
      'עלות כוללת עבור שינויים מבוקשים כולל מע"מ 18%: 4,612.62 ₪',
      'קוד תיאור מיקום שינוי כמות יח\' מחיר סה"כ',
      '01.04.001 בניית קיר בעובי 10 קרקע: חדר רחצה מ"ר 8.00 ₪ 300.00 ₪ 2,400.00',
      '01.10.220 בניית נישה שקועה קרקע: חדר רחצה יח\' 1.00 ₪ 809.00 ₪ 809.00',
      'סה"כ לפרק בינוי ₪ 3,209.00',
      'קוד תיאור מיקום שינוי כמות יח\' מחיר סה"כ',
      '08.01.010 נקודת חשמל נוספת סלון יח\' 2.00 ₪ 350.00 ₪ 700.00',
      'סה"כ לפרק חשמל ₪ 700.00',
    ].join('\n'));
    expect(r).toMatchObject({ subtotal: 3909, total: 4612.62, vatRate: 0.18 });
    expect(r.lines.map((l) => [l.qty, l.unitPrice, l.total])).toEqual([[8, 300, 2400], [1, 809, 809], [2, 350, 700]]);
    expect(r.lines.every((l) => !l.needsReview)).toBe(true);
  });
  it('גופן עברי ישן שפוענח כאותיות לטיניות מתוקן', () => {
    expect(normalizeText('שיðויים מבוקשים לפðי')).toBe('שינויים מבוקשים לפני');
    expect(normalizeText('Café')).toBe('Café');
  });
  it('טופס הזמנה: מזהים, טלפונים ושורות אפס לא הופכים לשורות מחיר', () => {
    const r = parseQuoteText([
      'קרמיקה לדוגמה בע"מ',
      'עוסק מורשה: 500000001',
      'מספר תיק במע"מ: 500000001',
      'מספר דירה: 999',
      'מס. דייר: 0500000000',
      'סעיף מק"ט תאור מוצר סטטוס כמות יח \' מחיר הנחה סה"כ',
      'ריצוף סלון 310077 נבחר סטנדרט 61.20 מ"ר 0 0 0 0 0',
      'דקור אמבטיה 520018 אריח לבן 2.10 מ"ר 0 160 10 302 302',
      'ערכת רחצה 777 הוחלף / שודרג 1.00 יח 120 0 0 -120 -120',
      'ארון אמבטיה 100 ס"מ קומפלט',
    ].join('\n'));
    expect(r.supplier).toBe('קרמיקה לדוגמה בע"מ');
    expect(r.lines.map((l) => [l.qty, l.total, l.needsReview])).toEqual([[2.1, 302, true], [1, -120, true]]);
  });
  it('OCR שהשמיט נקודה עשרונית: מתוקן כשהחשבון מסתדר, ומסומן לבדיקה', () => {
    const c = 90;
    const r = parseQuoteLines([
      { text: 'מיזוג הדוגמה בע"מ', confidence: c },
      { text: 'תיאור כמות מחיר סה"כ', confidence: c },
      { text: 'מזגן מיני מרכזי 1.00 13,700.00 13,70000', confidence: c },
      { text: 'תריס 4.00 |62000 248000', confidence: c },
      { text: 'מזגן עילי 2.00 2,450.00 4,900.00', confidence: c },
      { text: 'סה"כ לתשלום 24,898.00', confidence: c },
    ]);
    expect(r.lines.map((l) => [l.qty, l.unitPrice, l.total])).toEqual([[1, 13700, 13700], [4, 620, 2480], [2, 2450, 4900]]);
    expect(r.lines.slice(0, 2).every((l) => l.needsReview)).toBe(true);
    expect(r.total).toBe(24898);
  });
});

describe('מבנים מהשטח: תוכניות', () => {
  it('מידות ושטחים לא סבירים (טעויות OCR) לא משויכים לחדר', () => {
    expect(parsePlanLines([{ text: 'אמבטיה 640 מ"ר' }])).toMatchObject([{ name: 'אמבטיה', area: null, width: null }]);
    expect(parsePlanLines([{ text: 'סלון 450 x 520' }])).toMatchObject([{ name: 'סלון', width: 4.5, length: 5.2 }]);
  });
  it('גיליון עם מספרים בלבד (בלי שמות חדרים) לא מייצר חדרים', () => {
    expect(parsePlanLines(['2', '19', '1', '31', '34'].map((text, i) => ({ text, x: i * 40, y: 10 })))).toEqual([]);
  });
});
