import { strToU8, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classifyDocument, contentKey, decodeZipName, expandBundle, titleFromName, warrantyMonths, type ClassifyInput } from '../../src/lib/bundle';

const fixture = (name: string) => new Uint8Array(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', name)));
const doc = (name: string, text: string, extra: Partial<ClassifyInput> = {}) =>
  classifyDocument({ name, lines: text.split('\n'), priceLines: 0, hasTotal: false, planRooms: 0, drawable: /\.(pdf|png|jpe?g|webp|heic)$/i.test(name), ...extra });

describe('פריסת חבילה', () => {
  const pdf = fixture('quote-valid.pdf');
  const txt = strToU8('קבלה מספר 17\nשולם במזומן');

  it('קבצים בודדים עוברים כמו שהם', () => {
    const out = expandBundle([{ name: 'a.pdf', data: pdf }, { name: 'b.txt', data: txt }]);
    expect(out.files.map((f) => f.name)).toEqual(['a.pdf', 'b.txt']);
    expect(out.skipped).toEqual([]);
  });
  it('zip נפרס, כולל תיקיות, ושם הקובץ הוא בלי הנתיב', () => {
    const zip = zipSync({ 'docs/quotes/offer.pdf': pdf, 'docs/receipt.txt': txt });
    const out = expandBundle([{ name: 'all.zip', data: zip }]);
    expect(out.files.map((f) => f.name).sort()).toEqual(['offer.pdf', 'receipt.txt']);
    expect(out.files.find((f) => f.name === 'offer.pdf')?.from).toBe('docs/quotes/offer.pdf');
  });
  it('קובצי מערכת מסוננים בשקט', () => {
    const zip = zipSync({ '__MACOSX/._offer.pdf': txt, '.DS_Store': txt, 'Thumbs.db': txt, '~$draft.docx': txt, 'offer.pdf': pdf });
    const out = expandBundle([{ name: 'all.zip', data: zip }]);
    expect(out.files.map((f) => f.name)).toEqual(['offer.pdf']);
    expect(out.skipped).toEqual([]);
  });
  it('zip בתוך zip נפרס, ורמה שלישית מדולגת עם הסבר', () => {
    const inner = zipSync({ 'inner.txt': txt });
    const out = expandBundle([{ name: 'outer.zip', data: zipSync({ 'inner.zip': inner, 'a.pdf': pdf }) }]);
    expect(out.files.map((f) => f.name).sort()).toEqual(['a.pdf', 'inner.txt']);
    const deep = expandBundle([{ name: 'top.zip', data: zipSync({ 'mid.zip': zipSync({ 'low.zip': inner }) }) }]);
    expect(deep.files).toEqual([]);
    expect(deep.skipped[0].reason).toContain('zip בתוך zip');
  });
  it('קובץ שמופיע פעמיים נכנס פעם אחת', () => {
    const out = expandBundle([{ name: 'a.pdf', data: pdf }, { name: 'copy.zip', data: zipSync({ 'a-copy.pdf': pdf }) }]);
    expect(out.files).toHaveLength(1);
    expect(out.skipped).toEqual([{ name: 'a-copy.pdf', reason: 'אותו קובץ מופיע פעמיים בחבילה.' }]);
  });
  it('קובץ ריק וקובץ zip פגום מדולגים עם הסבר, והשאר ממשיכים', () => {
    const broken = zipSync({ 'a.txt': txt }).slice(0, 30);
    const out = expandBundle([{ name: 'empty.pdf', data: new Uint8Array() }, { name: 'broken.zip', data: broken }, { name: 'ok.txt', data: txt }]);
    expect(out.files.map((f) => f.name)).toEqual(['ok.txt']);
    expect(out.skipped.map((s) => s.name)).toEqual(['empty.pdf', 'broken.zip']);
  });
  it('יותר מ-80 קבצים: העודפים מדולגים', () => {
    const many = Array.from({ length: 83 }, (_, i) => ({ name: `f${i}.txt`, data: strToU8(`מסמך ${i}`) }));
    const out = expandBundle(many);
    expect(out.files).toHaveLength(80);
    expect(out.skipped).toHaveLength(3);
  });
  it('קובץ Word אינו נפרס כ-zip', () => {
    const out = expandBundle([{ name: 'q.docx', data: fixture('quote-valid.docx') }]);
    expect(out.files.map((f) => f.name)).toEqual(['q.docx']);
  });
  it('שם עברי ב-zip בלי דגל UTF-8: UTF-8, DOS 862 ו-Windows 1255', () => {
    const latin = (bytes: number[]) => String.fromCharCode(...bytes);
    expect(decodeZipName(latin([...new TextEncoder().encode('הצעה.pdf')]))).toBe('הצעה.pdf');
    expect(decodeZipName(latin([0x84, 0x96, 0x92, 0x84, 0x2e, 0x70, 0x64, 0x66]))).toBe('הצעה.pdf');
    expect(decodeZipName(latin([0xe4, 0xf6, 0xf2, 0xe4, 0x2e, 0x70, 0x64, 0x66]))).toBe('הצעה.pdf');
    expect(decodeZipName('plan.pdf')).toBe('plan.pdf');
    expect(decodeZipName('תוכנית.pdf')).toBe('תוכנית.pdf');
  });
  it('חתימת תוכן: זהה לתוכן זהה ושונה לתוכן שונה', () => {
    expect(contentKey(strToU8('abc'))).toBe(contentKey(strToU8('abc')));
    expect(contentKey(strToU8('abc'))).not.toBe(contentKey(strToU8('abd')));
    expect(contentKey(strToU8('ab'))).not.toBe(contentKey(strToU8('ba')));
  });
});

describe('סיווג מסמך', () => {
  it('הצעת מחיר לפי הכותרת וטבלת המחירים', () => {
    const c = doc('scan001.pdf', 'נגריית הדוגמה בע"מ\nהצעת מחיר\nארון 1 4200 4200\nסה"כ 8709', { priceLines: 3, hasTotal: true });
    expect(c.type).toBe('quote');
    expect(c.margin).toBeGreaterThanOrEqual(2);
  });
  it('חשבונית עם טבלת מחירים היא קבלה ולא הצעה', () => {
    expect(doc('doc.pdf', 'חשבונית מס קבלה 1042\nמקרר 1 3900 3900\nסה"כ 3900\nשולם בכרטיס אשראי', { priceLines: 2, hasTotal: true }).type).toBe('receipt');
  });
  it('טבלת מחירים בלי כותרת נחשבת הצעת מחיר', () => {
    expect(doc('IMG_2041.jpg', 'וילונות לדוגמה\nוילון 2 650 1300\nמוט 2 180 360\nסה"כ 1660', { priceLines: 2, hasTotal: true }).type).toBe('quote');
  });
  it('תעודת אחריות', () => {
    expect(doc('x.pdf', 'תעודת אחריות\nמקרר דגם בדיקה\nאחריות ל-24 חודשים מיום הקנייה').type).toBe('warranty');
  });
  it('הצעת מחיר שמזכירה אחריות נשארת הצעה', () => {
    expect(doc('x.pdf', 'הצעת מחיר\nמזגן 2 2400 4800\nסה"כ 6726\nאחריות 36 חודשים', { priceLines: 2, hasTotal: true }).type).toBe('quote');
  });
  it('חוזה', () => {
    expect(doc('x.docx', 'הסכם להזמנת עבודות שיפוץ\nשנערך ונחתם ביום 1.2.2026\nהואיל והמזמין מעוניין בביצוע עבודות\nולראיה באו הצדדים על החתום').type).toBe('contract');
  });
  it('תוכנית לפי שמות חדרים, קנה מידה או שם הקובץ', () => {
    expect(doc('a.pdf', 'סלון\nמטבח\nחדר שינה', { planRooms: 3 }).type).toBe('plan');
    expect(doc('a.pdf', 'תוכנית קומת קרקע\nקנה מידה 1:50').type).toBe('plan');
    expect(doc('תוכנית חשמל.pdf', '').type).toBe('plan');
    expect(doc('floor plan v2.pdf', '120\n340').type).toBe('plan');
  });
  it('שרטוט שרוב הכיתוב בו מספרים נחשב תוכנית', () => {
    const lines = ['320', '415', '90', '210', '1.20', '3.75', '80', '260', '100', '45', '12', '300', 'A', 'B'];
    expect(doc('scan.pdf', lines.join('\n')).type).toBe('plan');
  });
  it('מסמך מלל שמזכיר חדרים אינו תוכנית', () => {
    const prose = Array.from({ length: 10 }, (_, i) => `בסעיף ${i} מוסכם כי הקבלן יבצע את העבודות בסלון ובמטבח לפי המפרט שסוכם בין הצדדים`).join('\n');
    expect(doc('x.pdf', `הסכם שיפוץ\n${prose}`, { planRooms: 3 }).type).toBe('contract');
    expect(doc('x.pdf', `תוכנית עבודה\n${prose.replaceAll('הצדדים', 'כולם')}`, { planRooms: 12 }).type).not.toBe('plan');
  });
  it('קובץ טקסט, Word או Excel אינו תוכנית, גם עם שמות חדרים', () => {
    expect(doc('rooms.txt', 'תוכנית הבית\nסלון\nמטבח\nחדר שינה', { planRooms: 3 }).type).toBe('other');
    expect(doc('rooms.pdf', 'תוכנית הבית\nסלון\nמטבח\nחדר שינה', { planRooms: 3 }).type).toBe('plan');
  });
  it('שרטוט קטן שכולו מספרים נחשב תוכנית', () => {
    expect(doc('a.pdf', ['31', '3', '4', '5', '20', '32', '120', '90'].join('\n')).type).toBe('plan');
    expect(doc('a.pdf', ['31', '3', 'סיכום', 'הערה', 'שלום'].join('\n')).type).toBe('other');
  });
  it('מפרט, סטנדרט ורשימת שדרוגים', () => {
    expect(doc('a.pdf', 'מפרט טכני לדירה\nריצוף 60 על 60\nכלים סניטריים').type).toBe('spec');
    expect(doc('a.pdf', 'סטנדרט דלת חוץ בפרויקט\nדלת כניסה').type).toBe('spec');
    expect(doc('b.txt', 'בחירת גוונים לבית\nקירות: לבן').type).toBe('spec');
    expect(doc('כתב כמויות.xlsx', '').type).toBe('spec');
  });
  it('מסמך שרק מזכיר הצעת מחיר בגוף הטקסט אינו הצעה', () => {
    const lines = ['סיכום מסמכי הבית', 'שורה', 'שורה', 'שורה', 'שורה', 'שורה', 'שורה', 'שורה', 'שורה', 'ראו גם הצעת מחיר של הנגר ותמחור של החשמלאי', 'פריט 1 100 100'];
    expect(doc('index.md', lines.join('\n'), { priceLines: 1 }).type).toBe('other');
  });
  it('תמחור עם סכום כולל נחשב הצעת מחיר', () => {
    expect(doc('a.txt', 'תמחור מתוקן לעבודות גז\nסה"כ 4,200', { hasTotal: true }).type).toBe('quote');
  });
  it('בלי סימן ברור: אחר, עם הסבר', () => {
    const c = doc('notes.txt', 'לזכור לקנות נורות\nלהתקשר לחברת הגז');
    expect(c.type).toBe('other');
    expect(c.reasons[0]).toContain('לא נמצא סימן ברור');
    expect(doc('IMG_1.jpg', '').reasons[0]).toContain('לא נמצא טקסט');
  });
  it('שם הקובץ מכריע כשאין טקסט', () => {
    expect(doc('הצעת_מחיר_מטבח.pdf', '').type).toBe('quote');
    expect(doc('warranty-fridge.pdf', '').type).toBe('warranty');
    expect(doc('חוזה שכירות.pdf', '').type).toBe('contract');
    expect(doc('קבלה 2026.jpg', '').type).toBe('receipt');
  });
  it('זיהוי גבולי מקבל הפרש קטן', () => {
    const c = doc('x.pdf', 'קבלה\nהצעת מחיר');
    expect(c.margin).toBeLessThan(2);
  });
});

describe('תקופת אחריות', () => {
  it.each([
    ['אחריות ל-24 חודשים מיום הקנייה', 24],
    ['תקופת האחריות: 3 שנים', 36],
    ['אחריות לשנה', 12],
    ['האחריות היא לשנתיים', 24],
    ['12 חודשי אחריות', 12],
    ['Warranty: 2 years', 24],
    ['warranty period 18 months', 18],
  ])('%s', (text, months) => {
    expect(warrantyMonths(text)).toBe(months);
  });
  it('בלי תקופה, או מספר שאינו ליד המילה אחריות: null', () => {
    expect(warrantyMonths('תעודת אחריות למקרר')).toBeNull();
    expect(warrantyMonths('המשלוח תוך 14 ימים\n\n\nתעודה')).toBeNull();
    expect(warrantyMonths('שולם ב-12 תשלומים')).toBeNull();
  });
});

describe('שם לתצוגה', () => {
  it('בלי סיומת ובלי קווים תחתונים', () => {
    expect(titleFromName('הצעת_מחיר_מטבח.pdf')).toBe('הצעת מחיר מטבח');
    expect(titleFromName('scan.v2.final.docx')).toBe('scan.v2.final');
    expect(titleFromName('README')).toBe('README');
  });
});

describe('סדר הבדיקה', () => {
  it('קבצים מהירים קודם, ובתוך כל קבוצה הסדר המקורי נשמר', async () => {
    const { orderQueue, expectedCost } = await import('../../src/store/bundleRun');
    const items = [
      { name: 'photo.jpg', data: fixture('quote-photo.jpg') },
      { name: 'a.pdf', data: fixture('quote-valid.pdf') },
      { name: 'notes.txt', data: strToU8('פתק') },
      { name: 'q.docx', data: fixture('quote-valid.docx') },
      { name: 'b.pdf', data: fixture('floorplan.pdf') },
      { name: 'scan.png', data: fixture('floorplan-scan.png') },
    ];
    expect(orderQueue(items).map((i) => i.name)).toEqual(['notes.txt', 'q.docx', 'a.pdf', 'b.pdf', 'photo.jpg', 'scan.png']);
    expect(expectedCost(fixture('quote.heic'))).toBe(2);
    expect(expectedCost(fixture('quote-valid.xlsx'))).toBe(0);
  });
});
