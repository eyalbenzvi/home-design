import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { addRoom, fx, localDate, open, saveToFile, uploadQuote, waitForAutosave } from './helpers';

test('1. פרויקט חדש: מילוי פרופיל הבית, שאלה אחת בכל מסך', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'מתחילים מכאן' })).toBeVisible();
  await page.getByRole('link', { name: 'למילוי פרופיל הבית' }).click();

  await expect(page.getByText('שאלה 1 מתוך 4')).toBeVisible();
  await expect(page.locator('.wizard fieldset')).toHaveCount(1);
  await page.getByLabel('בית משופץ').check();
  await page.getByRole('button', { name: 'הבא' }).click();

  await page.getByLabel('שטח הבית (מ"ר)').fill('96,5');
  await page.getByRole('button', { name: 'הבא' }).click();

  await expect(page.getByLabel('גובה התקרה (מטר)')).toHaveValue('2.6');
  await page.getByRole('button', { name: 'הבא' }).click();

  await page.getByLabel('כן, הבית שופץ').check();
  await expect(page.getByText('שאלה 4 מתוך 5')).toBeVisible();
  await page.getByRole('button', { name: 'הבא' }).click();

  await page.getByLabel('צבע', { exact: true }).check();
  await page.getByLabel('ריצוף', { exact: true }).check();
  await page.getByRole('button', { name: 'הקודם' }).click();
  await expect(page.getByLabel('כן, הבית שופץ')).toBeChecked();
  await page.getByRole('button', { name: 'הבא' }).click();
  await page.getByRole('button', { name: 'הבא' }).click();

  const summary = page.locator('.wizard table');
  await expect(summary).toContainText('בית משופץ');
  await expect(summary).toContainText('96.5 מ"ר');
  await expect(summary).toContainText('כן: צבע, ריצוף');
  await page.getByRole('button', { name: 'סיום, ממשיכים לחדרים' }).click();
  await expect(page).toHaveURL(/#\/rooms$/);

  await open(page);
  await expect(page.getByRole('heading', { name: 'מתחילים מכאן' })).toHaveCount(0);
});

test('2. הוספת חדרים, פתחים ומדידה ידנית שמעדכנת את החדר', async ({ page }) => {
  const card = await addRoom(page, 'סלון', 4, 5);
  await expect(card.getByTestId('room-geometry')).toHaveText('שטח: 20 מ"ר, היקף: 18 מ\', נפח: 52 מ"ק');
  await card.getByRole('button', { name: 'הוספת דלת' }).click();
  await card.getByRole('button', { name: 'הוספת חלון' }).click();
  await expect(card.getByLabel('רוחב חלון 1 (מטר)')).toHaveValue('1.2');
  await card.getByLabel('סטטוס').selectOption({ label: 'בתכנון' });
  await expect(card.locator('summary .chip')).toHaveText('בתכנון');

  await page.getByRole('group', { name: 'סוגי חדרים' }).getByRole('button', { name: 'חדר שינה', exact: true }).click();
  await expect(page.getByTestId('room-card')).toHaveCount(2);

  await open(page, 'measure');
  await page.getByLabel('מה מדדתם?').fill('קיר צפוני');
  await page.getByLabel('המידה (מטר)').fill('4.35');
  await page.getByLabel('לאן לשמור?').selectOption({ label: 'רוחב של סלון' });
  await page.getByRole('button', { name: 'שמירה', exact: true }).click();
  await expect(page.getByTestId('measurements')).toContainText('קיר צפוני: 4.35 מטר (סלון)');

  await open(page, 'rooms');
  await expect(page.getByTestId('room-card').first().locator('summary')).toContainText('21.75 מ"ר');
});

test('3. מדידה מתמונה עם כרטיס ייחוס: ארבע נקודות וחישוב מרחק', async ({ page, context }) => {
  // תמונה בדויה: "כרטיס" ברוחב 200 פיקסלים ועצם ברוחב 1000 פיקסלים
  const maker = await context.newPage();
  await maker.setViewportSize({ width: 1200, height: 600 });
  await maker.setContent('<body style="margin:0;background:#888"><div style="position:absolute;left:100px;top:100px;width:200px;height:126px;background:#fff"></div><div style="position:absolute;left:100px;top:400px;width:1000px;height:40px;background:#124"></div></body>');
  const image = await maker.screenshot();
  await maker.close();

  await open(page, 'measure');
  await page.getByTestId('measure-image').setInputFiles({ name: 'wall.png', mimeType: 'image/png', buffer: image });
  const canvas = page.getByTestId('measure-canvas');
  await expect(page.getByText('שלב 1 מתוך 4')).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const scale = box.width / 1200;
  const click = (x: number, y: number) => canvas.click({ position: { x: x * scale, y: y * scale } });
  await click(100, 163);
  await expect(page.getByText('שלב 2 מתוך 4')).toBeVisible();
  await click(300, 163);
  await click(100, 420);
  await click(1100, 420);

  // 1000 / 200 × 85.6 מ"מ = 0.428 מטר
  const value = Number((await page.getByTestId('measure-result').innerText()).replace(' מטר', ''));
  expect(value).toBeGreaterThan(0.42);
  expect(value).toBeLessThan(0.436);
  await expect(page.getByText('זו הערכה. הדיוק המשוער')).toBeVisible();

  // מעבר ל-A4 משנה את התוצאה: 1000 / 200 × 210 מ"מ = 1.05 מטר
  await page.getByLabel('כרטיס ייחוס').selectOption('a4');
  const a4 = Number((await page.getByTestId('measure-result').innerText()).replace(' מטר', ''));
  expect(a4).toBeGreaterThan(1.03);
  expect(a4).toBeLessThan(1.07);

  await page.getByLabel('מה מדדתם?').first().fill('רוחב ארון');
  await page.getByRole('button', { name: 'שמירת המדידה' }).click();
  await expect(page.getByTestId('measurements')).toContainText('רוחב ארון');
  await expect(page.getByTestId('measurements')).toContainText('מצלמה');
});

test('4. החלטה: אפשרויות, הצבעה לפי שם, הכרעה ופריט קנייה', async ({ page }) => {
  await open(page, 'settings');
  for (const name of ['דנה', 'יואב']) {
    await page.getByLabel('שם להוספה').fill(name);
    await page.getByRole('button', { name: 'הוספת שם' }).click();
  }
  await expect(page.getByRole('list', { name: 'בני המשפחה' }).getByRole('listitem')).toHaveCount(2);

  await open(page, 'decisions');
  await page.getByLabel('על מה מחליטים?').fill('ספה לסלון');
  await page.getByRole('button', { name: 'יצירת החלטה' }).click();
  const card = page.getByTestId('decision-card');
  await card.getByLabel('שם אפשרות 1').fill('ספה אפורה');
  await card.getByLabel('מחיר אפשרות 1 (₪)').fill('4500');
  await card.getByLabel('קישור לאפשרות 1').fill('https://example.com/sofa');
  await card.getByLabel('שם אפשרות 2').fill('ספה כחולה');
  await card.getByLabel('מחיר אפשרות 2 (₪)').fill('5200');
  await card.getByRole('button', { name: 'הוספת אפשרות' }).click();
  await expect(card.getByTestId('decision-option')).toHaveCount(3);
  await expect(card.getByRole('button', { name: 'הוספת אפשרות' })).toBeDisabled();
  await expect(card.getByRole('link', { name: 'פתיחת הקישור' })).toHaveAttribute('href', 'https://example.com/sofa');

  await card.getByLabel('שם המצביע').selectOption('דנה');
  await card.getByRole('button', { name: 'הצבעה לאפשרות 1' }).click();
  await card.getByLabel('שם המצביע').selectOption('יואב');
  await card.getByRole('button', { name: 'הצבעה לאפשרות 2' }).click();
  await card.getByLabel('שם המצביע').selectOption({ label: 'שם אחר' });
  await card.getByLabel('שם חופשי').fill('סבתא');
  await card.getByRole('button', { name: 'הצבעה לאפשרות 1' }).click();
  const counts = card.getByTestId('vote-count');
  await expect(counts.nth(0)).toHaveText('2 קולות: דנה, סבתא');
  await expect(counts.nth(1)).toHaveText('1 קולות: יואב');
  // מי שמצביע שוב מחליף את הקול שלו
  await card.getByRole('button', { name: 'הצבעה לאפשרות 2' }).click();
  await expect(counts.nth(0)).toHaveText('1 קולות: דנה');

  // ההכרעה של הדייר, גם אם הרוב חושב אחרת
  await card.getByRole('button', { name: 'בוחרים באפשרות 1 ומוסיפים לקניות' }).click();
  await expect(card.locator('summary')).toContainText('הוחלט: ספה אפורה');

  await open(page, 'shopping');
  const item = page.getByTestId('shop-item').filter({ hasText: 'ספה לסלון: ספה אפורה' });
  await expect(item).toContainText('4,500 ₪');
  await expect(item).toContainText('מהחלטה');
});

test('5. רשימת הקניות מתעדכנת אוטומטית ולא דורסת עריכה ידנית', async ({ page, context, browserName }) => {
  const card = await addRoom(page, 'סלון', 4, 5);
  await card.getByRole('button', { name: 'הוספת חלון' }).click();
  await card.getByLabel('רוחב חלון 1 (מטר)').fill('2');
  await card.getByLabel('ריצוף').check();

  await open(page, 'shopping');
  const qty = (name: string) => page.getByTestId('shop-item').filter({ hasText: name }).getByTestId('shop-qty');
  // קירות: 18 × 2.6 − 2 × 1.1 = 44.6 מ"ר → 44.6 × 2 / 10 × 1.1 = 9.8 → 10 ליטר
  await expect(qty('צבע לקירות: סלון')).toHaveText('10');
  await expect(qty('ריצוף: סלון')).toHaveText('16');
  await expect(qty('מוט וילון: סלון')).toHaveText('2.4');
  await expect(qty('בד וילון: סלון')).toHaveText('4.2');

  // עריכה ידנית של הריצוף
  await page.getByRole('button', { name: 'עריכה: ריצוף: סלון' }).click();
  await page.getByTestId('shop-item').filter({ hasText: 'ריצוף: סלון' }).getByLabel('כמות', { exact: true }).fill('20');
  await expect(page.getByTestId('shop-item').filter({ hasText: 'ריצוף: סלון' })).toContainText('נערך ידנית');

  // פריט ידני
  await page.getByLabel('מה לקנות?').fill('סולם');
  await page.getByRole('button', { name: 'הוספה לרשימה' }).click();

  // שינוי בחדר: הצבע מתעדכן, הריצוף שנערך נשאר, והפריט הידני נשאר
  await open(page, 'rooms');
  await page.getByTestId('room-card').locator('summary').click();
  await page.getByTestId('room-card').getByLabel('רוחב (מטר)', { exact: true }).fill('6');
  await open(page, 'shopping');
  // קירות: 22 × 2.6 − 2.2 = 55 מ"ר → 12.1 → 13 ליטר
  await expect(qty('צבע לקירות: סלון')).toHaveText('13');
  await expect(qty('ריצוף: סלון')).toHaveText('20');
  await expect(page.getByTestId('shop-item').filter({ hasText: 'סולם' })).toBeVisible();

  // קיבוץ לפי קטגוריה
  await page.getByRole('button', { name: 'קטגוריה' }).click();
  await expect(page.getByTestId('shop-group').locator('h2')).toHaveText(['צבע', 'ריצוף', 'וילונות', 'אחר']);

  // העתקת הרשימה
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'העתק רשימה' }).click();
  await expect(page.getByText('הרשימה הועתקה')).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('רשימת קניות: הבית שלנו');
  expect(copied).toContain('[ ] צבע לקירות: סלון: 13 ליטר');
  expect(copied).toContain('[ ] ריצוף: סלון: 20 קופסאות');
});

test('6. הצעת מחיר: העלאה, תיקון שורה, שמירה ודגל', async ({ page }) => {
  await uploadQuote(page, 'quote-math-error.pdf');
  await expect(page.getByLabel('שם הספק')).toHaveValue('ריצופי הניסיון');
  await expect(page.getByLabel('תאריך ההצעה')).toHaveValue('2026-11-05');
  await expect(page.getByTestId('quote-line')).toHaveCount(3);
  await expect(page.getByText('1 שורות מסומנות לבדיקה ידנית')).toBeVisible();
  await expect(page.getByTestId('quote-line').nth(1)).toContainText('לבדיקה ידנית');
  await expect(page.getByTestId('quote-flags')).toContainText('החשבון בהצעה לא מסתדר');
  await expect(page.getByTestId('quote-flags')).toContainText('כמות כפול מחיר יוצא 1,000 ולא 1,200');

  // תיקון השורה: המחיר ליחידה היה צריך להיות 48
  await page.getByLabel('מחיר יחידה שורה 2').fill('48');
  await expect(page.getByTestId('quote-flags')).toHaveText('לא נמצאו בעיות בהצעה.');
  await expect(page.getByTestId('quote-line').nth(1)).not.toContainText('לבדיקה ידנית');

  // ביטול התנאי "אחריות" מעלה דגל בשפה פשוטה
  await page.getByLabel('אחריות', { exact: true }).uncheck();
  await expect(page.getByTestId('quote-flags')).toContainText('לא מצוינת תקופת אחריות');
  await page.getByRole('button', { name: 'שמירת ההצעה' }).click();

  const card = page.getByTestId('quote-card');
  await expect(card).toContainText('ריצופי הניסיון');
  await expect(card).toContainText('6,265.8 ₪ כולל מע"מ');
  await expect(card.locator('.chip')).toHaveText(['לא מצוינת אחריות']);
  await expect(card.getByRole('button', { name: 'הורדת הקובץ המקורי' })).toBeVisible();

  // הדגל מופיע גם במסך הבית
  await open(page);
  await expect(page.getByRole('list', { name: 'התראות' })).toContainText('בהצעה של ריצופי הניסיון לא מצוינת תקופת אחריות');

  // פתיחה מחדש שומרת על התיקון
  await open(page, 'quotes');
  await page.getByRole('link', { name: 'פתיחה ועריכה: ריצופי הניסיון' }).click();
  await expect(page.getByLabel('מחיר יחידה שורה 2')).toHaveValue('48');
});

test('7. שמירה לקובץ, שינוי, אישור על שינויים שלא נשמרו, וטעינה מחדש', async ({ page }) => {
  await addRoom(page, 'מטבח', 3, 3.4);
  await open(page, 'documents');
  await page.getByTestId('doc-file').setInputFiles(fx('quote-valid.pdf'));
  await expect(page.getByTestId('document')).toHaveCount(1);
  await expect(page.getByTestId('save-state')).toHaveText('יש שינויים שלא נשמרו לקובץ');

  const path = await saveToFile(page);
  const entries = unzipSync(new Uint8Array(readFileSync(path)));
  const names = Object.keys(entries);
  expect(names).toContain('project.json');
  expect(names.filter((n) => n.startsWith('files/'))).toHaveLength(1);
  const saved = JSON.parse(strFromU8(entries['project.json']));
  expect(saved.formatVersion).toBe(2);
  expect(saved.rooms[0]).toMatchObject({ name: 'מטבח', width: 3, length: 3.4 });

  // שינוי אחרי השמירה
  await addRoom(page, 'מחסן', 2, 2);
  await expect(page.getByTestId('save-state')).toHaveText('יש שינויים שלא נשמרו לקובץ');

  // טעינה כשיש שינויים: מופיע אישור, וביטול משאיר הכול במקום
  await page.getByTestId('load-file').setInputFiles(path);
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('יש שינויים שלא נשמרו לקובץ');
  await dialog.getByRole('button', { name: 'חזרה' }).click();
  await expect(page.getByTestId('room-card')).toHaveCount(2);

  // פרויקט חדש: גם כאן אישור
  await open(page);
  await page.getByRole('button', { name: 'פרויקט חדש' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'להמשיך בלי לשמור' }).click();
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card')).toHaveCount(0);

  // טעינה מהקובץ: בלי אישור (אין שינויים), והמצב חוזר בדיוק
  await page.getByTestId('load-file').setInputFiles(path);
  await expect(page.getByText('הפרויקט נטען מהקובץ.')).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByTestId('save-state')).toHaveText('הכול שמור');
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card')).toHaveCount(1);
  await expect(page.getByTestId('room-card').locator('summary')).toContainText('מטבח');
  await open(page, 'documents');
  await expect(page.getByTestId('document').getByRole('button', { name: 'הורדה: quote-valid' })).toBeVisible();

  // המצב שנטען זהה למה שנשמר
  const again = unzipSync(new Uint8Array(readFileSync(await saveToFile(page))));
  const reloaded = JSON.parse(strFromU8(again['project.json']));
  expect({ ...reloaded, updatedAt: '' }).toEqual({ ...saved, updatedAt: '' });
  expect(again[names.find((n) => n.startsWith('files/'))!]).toEqual(entries[names.find((n) => n.startsWith('files/'))!]);
});

test('8. משימות מהתבנית, תאריך כניסה והמונה לכניסה', async ({ page }) => {
  await open(page, 'timeline');
  await expect(page.getByTestId('movein-counter')).toHaveCount(0);
  await page.getByLabel('תאריך הכניסה לבית').fill(await localDate(page, 10));
  await expect(page.getByTestId('movein-counter')).toContainText('10');
  await expect(page.getByTestId('movein-counter')).toContainText('ימים לכניסה לבית');

  await page.getByRole('button', { name: 'הוספת משימות מהתבנית' }).click();
  await expect(page.getByTestId('task')).toHaveCount(9);
  for (const category of ['חשמל ותקשורת', 'מים', 'ביטוח', 'הובלה', 'ניקיון', 'אספקה', 'כלי בית']) {
    await expect(page.getByTestId('task').filter({ hasText: category }).first()).toBeVisible();
  }
  // לחיצה נוספת לא מכפילה
  await page.getByRole('button', { name: 'הוספת משימות מהתבנית' }).click();
  await expect(page.getByTestId('task')).toHaveCount(9);
  // "הזמנת הובלה" נדרשת 30 יום לפני הכניסה, כלומר כבר באיחור
  await expect(page.getByTestId('task').filter({ hasText: 'הזמנת הובלה' })).toContainText('באיחור');

  await page.getByLabel('מה צריך לעשות?').fill('להזמין מנעולן');
  await page.getByLabel('עד מתי?').fill(await localDate(page, 5));
  await page.getByRole('button', { name: 'הוספת משימה' }).click();
  await expect(page.getByRole('heading', { name: 'משימות (10 פתוחות מתוך 10)' })).toBeVisible();

  await page.getByLabel('בוצע: הזמנת הובלה').check();
  await expect(page.getByRole('heading', { name: 'משימות (9 פתוחות מתוך 10)' })).toBeVisible();

  await open(page);
  await expect(page.getByTestId('movein-counter')).toContainText('10');
  await expect(page.getByRole('list', { name: 'התראות' })).toContainText('נשארו 10 ימים לכניסה ועדיין יש 9 משימות פתוחות.');

  // כניסה רחוקה: אין התראה
  await open(page, 'timeline');
  await page.getByLabel('תאריך הכניסה לבית').fill(await localDate(page, 60));
  await open(page);
  await expect(page.getByTestId('movein-counter')).toContainText('60');
  await expect(page.getByText('הכניסה מתקרבת')).toHaveCount(0);
});

test('9. שמירה אוטומטית: טעינה מחדש של הדף משחזרת הכול מ-IndexedDB', async ({ page }) => {
  await addRoom(page, 'חדר ילדים', 3, 3.2);
  await open(page, 'settings');
  await page.getByLabel('שם הפרויקט').fill('הבית בשכונת הדוגמה');
  await waitForAutosave(page);
  await page.reload();
  await expect(page.locator('.brand-project')).toHaveText('הבית בשכונת הדוגמה');
  await expect(page.getByTestId('save-state')).toHaveText('יש שינויים שלא נשמרו לקובץ');
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card').locator('summary')).toContainText('חדר ילדים');
  await open(page, 'shopping');
  await expect(page.getByTestId('shop-item').filter({ hasText: 'צבע לקירות: חדר ילדים' })).toBeVisible();
});

test('10. השוואה בין הצעות מחיר, עד ארבע', async ({ page }) => {
  const manual = async (supplier: string, total: string, vat: string) => {
    await open(page, 'quotes');
    await page.getByRole('button', { name: 'הזנה ידנית' }).click();
    await page.getByLabel('שם הספק').fill(supplier);
    await page.getByLabel('מע"מ', { exact: true }).selectOption(vat);
    await page.getByRole('button', { name: 'הוספת שורה' }).click();
    await page.getByLabel('תיאור שורה 1').fill('מזגן');
    await page.getByLabel('מחיר יחידה שורה 1').fill(total);
    await page.getByLabel('סה"כ שורה 1').fill(total);
    await page.getByLabel('סה"כ לתשלום').fill(total);
    await page.getByRole('button', { name: 'שמירת ההצעה' }).click();
    await expect(page.getByTestId('quote-card').filter({ hasText: supplier })).toBeVisible();
  };
  await manual('ספק א', '1000', 'excluded'); // 1,180 כולל מע"מ
  await manual('ספק ב', '1100', 'included');
  for (const s of ['ספק ג', 'ספק ד', 'ספק ה']) await manual(s, '2000', 'included');

  await expect(page.getByTestId('quote-card').filter({ hasText: 'ספק א' })).toContainText('1,180 ₪ כולל מע"מ');
  for (const s of ['ספק א', 'ספק ב', 'ספק ג', 'ספק ד']) await page.getByLabel(`להשוואה: ${s}`).check();
  await page.getByLabel('להשוואה: ספק ה').click();
  await expect(page.getByText('אפשר להשוות עד ארבע הצעות.')).toBeVisible();
  await expect(page.getByLabel('להשוואה: ספק ה')).not.toBeChecked();

  await page.getByRole('button', { name: /השוואת ההצעות שסומנו \(4 מתוך 4\)/ }).click();
  const table = page.getByTestId('compare-table');
  await expect(table.locator('thead th')).toHaveText(['נושא', 'ספק א', 'ספק ב', 'ספק ג', 'ספק ד']);
  const totals = table.locator('tbody tr').first().locator('td');
  await expect(totals).toHaveText(['1,180 ₪', '1,100 ₪ (הזול ביותר)', '2,000 ₪', '2,000 ₪']);
  await expect(table).toContainText('לא מצוינת התקנה');
});

test('11. מסמכים: העלאה, חיפוש וסינון, ואחריות עם תזכורת 30 יום', async ({ page }) => {
  await open(page, 'documents');
  await page.getByLabel('סוג המסמך').selectOption('קבלה');
  await page.getByTestId('doc-file').setInputFiles(fx('quote-valid.pdf'));
  await page.getByLabel('סוג המסמך').selectOption('תוכנית');
  await page.getByTestId('doc-file').setInputFiles(fx('floorplan.pdf'));
  await expect(page.getByTestId('document')).toHaveCount(2);

  await page.getByLabel('חיפוש לפי שם').fill('floor');
  await expect(page.getByTestId('document')).toHaveCount(1);
  await page.getByLabel('חיפוש לפי שם').fill('');
  await page.getByLabel('סינון לפי סוג').selectOption('קבלה');
  await expect(page.getByTestId('document')).toHaveCount(1);
  await expect(page.getByTestId('document').getByLabel('שם המסמך')).toHaveValue('quote-valid');
  await page.getByLabel('סינון לפי סוג').selectOption('חוזה');
  await expect(page.getByText('אין מסמכים שמתאימים לחיפוש.')).toBeVisible();
  await page.getByLabel('סינון לפי סוג').selectOption('');

  // קובץ שאינו מסמך נתמך נדחה לפי התוכן שלו, לא לפי הסיומת
  await page.getByTestId('doc-file').setInputFiles(fx('not-a-pdf.pdf'));
  await expect(page.getByText('סוג הקובץ לא נתמך.')).toBeVisible();
  await expect(page.getByTestId('document')).toHaveCount(2);

  // אחריות ל-12 חודשים שנקנתה לפני 12 חודשים פחות 20 יום: מסתיימת בעוד כ-20 יום
  const purchase = await page.evaluate(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 1);
    d.setDate(d.getDate() + 20);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.getByLabel('על מה האחריות?').fill('מקרר');
  await page.getByLabel('תאריך הקנייה').fill(purchase);
  await page.getByLabel('תקופת האחריות (חודשים)').fill('12');
  await page.getByRole('button', { name: 'שמירת האחריות' }).click();
  await expect(page.getByTestId('warranty')).toContainText(/מסתיימת בעוד (19|20|21) ימים/);

  await page.getByLabel('על מה האחריות?').fill('תנור');
  await page.getByLabel('תקופת האחריות (חודשים)').fill('36');
  await page.getByRole('button', { name: 'שמירת האחריות' }).click();
  await expect(page.getByTestId('warranty').filter({ hasText: 'תנור' })).toContainText('בתוקף');

  await open(page);
  const alerts = page.getByRole('list', { name: 'התראות' });
  await expect(alerts).toContainText('האחריות על מקרר מסתיימת');
  await expect(alerts).not.toContainText('תנור');
});

test('12. ייבוא חדרים מתוכנית PDF, באישור המשתמש', async ({ page }) => {
  await open(page, 'rooms');
  await page.getByTestId('plan-file').setInputFiles(fx('floorplan.pdf'));
  const results = page.getByTestId('plan-results');
  await expect(results.getByRole('checkbox')).toHaveCount(5, { timeout: 30_000 });
  await expect(results).toContainText('מרפסת: 12.5 מ"ר');
  await results.getByLabel(/^מקלחת/).uncheck();
  await results.getByRole('button', { name: 'הוספת החדרים שסומנו' }).click();
  await expect(page.getByTestId('room-card')).toHaveCount(4);
  await expect(page.getByTestId('room-card').filter({ hasText: 'סלון' }).locator('summary')).toContainText('21.42 מ"ר');

  // DWG לא נתמך: הודעה עם המלצה להמיר ל-PDF
  await page.getByTestId('plan-file').setInputFiles(fx('drawing.dwg'));
  await expect(page.getByText('קובצי DWG לא נתמכים. מומלץ להמיר את התוכנית ל-PDF ולהעלות שוב.')).toBeVisible();
});

test('13. פריט שלא ייכנס: בדיקת התאמה בחדר והתראה במסך הבית', async ({ page }) => {
  const card = await addRoom(page, 'חדר שינה', 3, 3.5);
  await card.getByRole('button', { name: 'הוספת דלת' }).click();
  await card.getByLabel('שם הפריט').fill('ארון הזזה');
  await card.getByLabel('רוחב הפריט (מטר)').fill('0.75');
  await card.getByLabel('עומק הפריט (מטר)').fill('2.4');
  await card.getByRole('button', { name: 'בדיקת הפריט' }).click();
  await expect(card.getByText('הפתח צר מדי')).toBeVisible();

  await card.getByLabel('שם הפריט').fill('שידה');
  await card.getByLabel('רוחב הפריט (מטר)').fill('0.5');
  await card.getByLabel('עומק הפריט (מטר)').fill('0.4');
  await card.getByRole('button', { name: 'בדיקת הפריט' }).click();
  await expect(card.getByText('נראה שייכנס')).toBeVisible();

  await open(page);
  await expect(page.getByRole('list', { name: 'התראות' })).toContainText('ארון הזזה בחדר חדר שינה: הפתח צר מדי');
});

test('14. הגדרות: מע"מ, קבועי חישוב, ייצוא ל-JSON ואיפוס', async ({ page }) => {
  await addRoom(page, 'סלון', 4, 5);
  await open(page, 'settings');
  await expect(page.getByLabel('שיעור מע"מ (אחוזים)')).toHaveValue('18');
  await page.getByLabel('שיעור מע"מ (אחוזים)').fill('17');
  await page.getByLabel('מספר שכבות צבע').fill('3');
  await open(page, 'shopping');
  // 46.8 × 3 / 10 × 1.1 = 15.44 → 16 ליטר
  await expect(page.getByTestId('shop-item').filter({ hasText: 'צבע לקירות' }).getByTestId('shop-qty')).toHaveText('16');

  await open(page, 'settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ייצוא ל-JSON' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('הבית שלנו.json');
  const json = JSON.parse(readFileSync(await file.path(), 'utf8'));
  expect(json.settings.vatRate).toBe(0.17);
  expect(json.settings.constants.paintCoats).toBe(3);
  expect(json.rooms).toHaveLength(1);

  await page.getByRole('button', { name: 'איפוס כל הנתונים' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'מחיקת הכול' }).click();
  await expect(page.getByLabel('שיעור מע"מ (אחוזים)')).toHaveValue('18');
  await open(page, 'rooms');
  await expect(page.getByTestId('room-card')).toHaveCount(0);
});
