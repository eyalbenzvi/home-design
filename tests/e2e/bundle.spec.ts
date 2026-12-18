import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { fx, open, sizeReport, waitForAutosave } from './helpers';

const file = (name: string) => new Uint8Array(readFileSync(fx(name)));
const row = (page: Page, name: string) => page.locator(`[data-testid=bundle-row][data-name="${name}"]`);
const summary = (page: Page) => page.getByTestId('bundle-summary');

/** חבילה בדויה: הצעה, תוכנית, אחריות, קבלה, חוזה, פתק, קובצי מערכת, קובץ פגום, DWG וכפילות. */
function bundleZip(): Buffer {
  return Buffer.from(zipSync({
    'הצעות/quote-valid.pdf': file('quote-valid.pdf'),
    'הצעות/עותק.pdf': file('quote-valid.pdf'),
    'תוכניות/floorplan.pdf': file('floorplan.pdf'),
    'תוכניות/drawing.dwg': file('drawing.dwg'),
    'אחריות מקרר.txt': strToU8('תעודת אחריות\nמקרר דגם בדיקה 400\nתאריך קנייה: 01/06/2026\nאחריות ל-24 חודשים מיום הקנייה'),
    'receipt-1042.txt': strToU8('חנות הדוגמה בע"מ\nחשבונית מס קבלה מספר 1042\nמנורת תקרה 2 180 360\nסה"כ 360\nשולם בכרטיס אשראי'),
    'שיפוץ.txt': strToU8('הסכם לביצוע עבודות שיפוץ\nשנערך ונחתם ביום 01/03/2026\nהואיל והמזמין מעוניין בביצוע עבודות בדירה\nולראיה באו הצדדים על החתום'),
    'notes.txt': strToU8('לזכור להזמין טכנאי גז\nלבדוק לחץ מים'),
    'corrupt.pdf': file('corrupt.pdf'),
    '__MACOSX/._quote-valid.pdf': strToU8('x'),
    '.DS_Store': strToU8('x'),
  }));
}

test('31. חבילת מסמכים: zip וקבצים יחד, כל מסמך מזוהה ונכנס למקומו, דוח, הסרה, כפילויות וביטול', async ({ page }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) problems.push(`בקשה חיצונית: ${r.url()}`);
  });

  await open(page, '');
  // מעלים ישר ממסך הבית, והאפליקציה עוברת לבד למסך הדוח
  await expect(page.getByTestId('home-upload').getByRole('button', { name: /העלאת קבצים או קובץ zip/ })).toBeVisible();

  // zip אחד ועוד קובץ בודד, בבחירה אחת
  await page.getByTestId('bundle-files').setInputFiles([
    { name: 'הבית.zip', mimeType: 'application/zip', buffer: bundleZip() },
    { name: 'quote-no-vat.pdf', mimeType: 'application/pdf', buffer: Buffer.from(file('quote-no-vat.pdf')) },
  ]);
  await expect(page.getByRole('heading', { name: 'חבילת מסמכים', level: 1 })).toBeVisible();
  await expect(summary(page)).toBeVisible({ timeout: 240_000 });
  await expect(summary(page)).toHaveText('נוספו: 2 הצעות מחיר, תוכנית אחת (5 חדרים), תעודת אחריות אחת, קבלה אחת, חוזה אחד, מסמך אחר אחד. 3 קבצים לא נוספו.');

  // כל קובץ זוהה לפי התוכן שלו, גם כששם הקובץ לא אומר כלום
  await expect(row(page, 'quote-valid.pdf')).toHaveAttribute('data-type', 'quote');
  await expect(row(page, 'quote-valid.pdf')).toContainText('נשמרה כהצעת מחיר: 3 שורות, סה"כ 8,709.58 ₪.');
  await expect(row(page, 'floorplan.pdf')).toHaveAttribute('data-type', 'plan');
  await expect(row(page, 'floorplan.pdf')).toContainText('נוספו 5 חדרים לבית');
  await expect(row(page, 'אחריות מקרר.txt')).toContainText('נרשמה אחריות ל-24 חודשים');
  await expect(row(page, 'receipt-1042.txt')).toHaveAttribute('data-type', 'receipt');
  await expect(row(page, 'שיפוץ.txt')).toHaveAttribute('data-type', 'contract');
  await expect(row(page, 'notes.txt')).toHaveAttribute('data-type', 'other');
  // מה שלא נוסף מוסבר
  await expect(row(page, 'עותק.pdf')).toContainText('אותו קובץ מופיע פעמיים בחבילה.');
  await expect(row(page, 'drawing.dwg')).toContainText('קובצי DWG לא נתמכים');
  await expect(row(page, 'corrupt.pdf')).toHaveAttribute('data-status', 'failed');
  // קובצי מערכת לא מופיעים בכלל
  await expect(page.getByTestId('bundle-row')).toHaveCount(10);

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  const report = await sizeReport(page);
  expect(report.overflow).toBeLessThanOrEqual(0);
  expect(report.small).toEqual([]);
  expect(report.tiny).toEqual([]);

  // הכול באמת בפרויקט: הצעות, חדרים, מסמכים ואחריות
  await row(page, 'quote-valid.pdf').getByRole('link', { name: 'לבדיקת ההצעה' }).click();
  await expect(page.getByLabel('שם הספק')).toHaveValue('נגריית הדוגמה בע"מ');
  await open(page, 'quotes');
  await expect(page.getByTestId('quote-card')).toHaveCount(2);
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card')).toHaveCount(5);
  await open(page, 'documents');
  await expect(page.getByTestId('document')).toHaveCount(5);
  await expect(page.getByTestId('warranty')).toHaveCount(1);
  await expect(page.getByTestId('warranty')).toContainText('אחריות מקרר');
  await expect(page.getByTestId('warranty')).toContainText('01/06/2028');

  // הדוח נשאר כשחוזרים למסך. הסרה של קובץ אחד מוציאה רק אותו
  await open(page, 'bundle');
  await row(page, 'receipt-1042.txt').getByRole('button', { name: /^הסרה/ }).click();
  await expect(row(page, 'receipt-1042.txt')).toHaveAttribute('data-status', 'removed');
  await open(page, 'documents');
  await expect(page.getByTestId('document')).toHaveCount(4);

  // העלאה חוזרת של אותה חבילה: רק הקבלה שהוסרה נוספת, השאר כבר בפרויקט
  await waitForAutosave(page);
  await page.reload();
  await open(page, 'bundle');
  await page.getByTestId('bundle-files').setInputFiles({ name: 'הבית.zip', mimeType: 'application/zip', buffer: bundleZip() });
  await expect(summary(page)).toBeVisible({ timeout: 240_000 });
  await expect(summary(page)).toContainText('נוספו: קבלה אחת.');
  await expect(row(page, 'quote-valid.pdf')).toContainText('הקובץ כבר שמור בפרויקט');
  await open(page, 'quotes');
  await expect(page.getByTestId('quote-card')).toHaveCount(2);

  // ביטול כל הייבוא של הריצה האחרונה מסיר רק את מה שהיא הוסיפה
  await open(page, 'bundle');
  await page.getByRole('button', { name: 'ביטול כל הייבוא' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'הסרה' }).click();
  await open(page, 'documents');
  await expect(page.getByTestId('document')).toHaveCount(4);
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card')).toHaveCount(5);
  expect(problems).toEqual([]);
});

test('32. חבילת מסמכים: zip פגום וקובץ לא נתמך מוסברים, ועצירה באמצע שומרת את מה שכבר נוסף', async ({ page }) => {
  test.setTimeout(300_000);
  await open(page, 'bundle');
  await page.getByTestId('bundle-files').setInputFiles([
    { name: 'broken.zip', mimeType: 'application/zip', buffer: bundleZip().subarray(0, 40) },
    { name: 'not-a-pdf.pdf', mimeType: 'application/pdf', buffer: Buffer.from(file('not-a-pdf.pdf')) },
  ]);
  await expect(summary(page)).toHaveText('לא נוסף דבר. 2 קבצים לא נוספו.', { timeout: 60_000 });
  await expect(row(page, 'broken.zip')).toContainText('אי אפשר לפתוח את קובץ ה-zip');
  await expect(row(page, 'not-a-pdf.pdf')).toContainText('סוג הקובץ לא נתמך');
  await expect(page.getByRole('button', { name: 'ביטול כל הייבוא' })).toHaveCount(0);
  await page.getByRole('button', { name: 'ניקוי הרשימה' }).click();
  await expect(page.getByTestId('bundle-row')).toHaveCount(0);

  // עצירה: פתקים מהירים ועוד שבע סריקות ותמונות, שנקראות לאט ותמיד אחרי הפתקים. עוצרים מיד
  const many = Array.from({ length: 10 }, (_, i) => ({ name: `פתק ${i + 1}.txt`, mimeType: 'text/plain', buffer: Buffer.from(strToU8(`פתק מספר ${i + 1}\nלזכור לבדוק את הברז`)) }));
  const slow = ['quote-scanned.pdf', 'quote-photo.jpg', 'quote-image.png', 'quote.heic', 'floorplan-scan.png', 'floorplan-cad.jpg', 'floorplan-cad.pdf'];
  await page.getByTestId('bundle-files').setInputFiles([...slow.map((name) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(file(name)) })), ...many]);
  await page.getByRole('button', { name: 'עצירה' }).click();
  await expect(summary(page)).toBeVisible({ timeout: 240_000 });
  await expect(page.locator('[data-testid=bundle-row][data-status=skipped]').first()).toContainText('הריצה נעצרה לפני הקובץ הזה.');
  const done = await page.locator('[data-testid=bundle-row][data-status=done]').count();
  expect(done).toBeGreaterThanOrEqual(1);
  expect(done).toBeLessThan(17);
  // הקבצים המהירים נבדקים קודם: אם משהו כבר נוסף, הפתקים קודמים להצעה הסרוקה
  const quotes = await page.locator('[data-testid=bundle-row][data-status=done][data-type=quote]').count();
  await open(page, 'documents');
  // ההצעה הסרוקה, אם הספיקה, נשמרת בהצעות המחיר. הפתקים שנבדקו נשמרים במסמכים
  await expect(page.getByTestId('document')).toHaveCount(done - quotes);
});
