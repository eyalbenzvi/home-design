import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addRoom, open, waitForAutosave } from './helpers';

const stage = (page: Page) => page.getByTestId('view3d-stage');
const ready = (page: Page) => expect(stage(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });

/** דוגם את מה שמצויר בפועל: כמה גוונים שונים יש בתמונה וחתימה גסה שלה. */
async function sample(page: Page): Promise<{ colors: number; signature: string }> {
  // ממתינים שהציור יתייצב: מספר הפריימים מפסיק לעלות
  await expect.poll(async () => {
    const a = await stage(page).getAttribute('data-frames');
    await page.waitForTimeout(250);
    return a === (await stage(page).getAttribute('data-frames')) && Number(a) > 0;
  }, { timeout: 30_000 }).toBe(true);
  return page.getByTestId('view3d-canvas').evaluate((canvas) => {
    const c = document.createElement('canvas');
    c.width = 48;
    c.height = 32;
    const g = c.getContext('2d')!;
    g.drawImage(canvas as HTMLCanvasElement, 0, 0, 48, 32);
    const data = g.getImageData(0, 0, 48, 32).data;
    const seen = new Set<number>();
    let signature = '';
    for (let i = 0; i < data.length; i += 4) {
      seen.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
      if (i % 64 === 0) signature += (data[i] >> 4).toString(16) + (data[i + 1] >> 4).toString(16) + (data[i + 2] >> 4).toString(16);
    }
    return { colors: seen.size, signature };
  });
}

async function furnish(page: Page) {
  const card = await addRoom(page, 'סלון', 4.4, 5.6);
  await card.getByRole('button', { name: 'הוספת דלת' }).click();
  await card.getByRole('button', { name: 'הוספת חלון' }).click();
  for (const [name, width, depth] of [['ספה', 2.2, 0.95], ['שולחן סלון', 1.1, 0.6], ['ארון', 7, 0.6]] as const) {
    await card.getByLabel('שם הפריט').fill(name);
    await card.getByLabel('רוחב הפריט (מטר)', { exact: true }).fill(String(width));
    await card.getByLabel('עומק הפריט (מטר)', { exact: true }).fill(String(depth));
    await card.getByRole('button', { name: 'בדיקת הפריט' }).click();
  }
  return card;
}

test('25. הדמיה תלת ממדית של חדר: ציור בפועל, מבט מבפנים, שעה ביום, גימור שנשמר ותמונה להורדה', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(m.text());
  });
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) problems.push(`בקשה חיצונית: ${r.url()}`);
  });

  const card = await furnish(page);
  await card.getByRole('link', { name: 'הדמיה תלת ממדית של החדר' }).click();
  // הקמת מנוע התלת ממד בציור בתוכנה (כמו ב-CI) יכולה לקחת יותר מעשר שניות
  await expect(page.locator('main h1')).toHaveText('הדמיה תלת ממדית', { timeout: 60_000 });
  await ready(page);

  // התמונה אינה ריקה: יש בה הרבה גוונים שונים (רצפה, קירות, רהיטים, שמיים)
  const above = await sample(page);
  expect(above.colors).toBeGreaterThan(40);

  // תיאור מילולי ואזהרה על רהיט שאין לו מקום
  await expect(page.getByTestId('view3d-summary')).toContainText('סלון: 4.4 על 5.6 מטר, גובה 2.6 מטר. 1 דלתות ו-1 חלונות. רהיטים: ספה, שולחן סלון, ארון.');
  await expect(page.getByText('לא נמצא מקום פנוי ליד קיר בשביל "ארון"')).toBeVisible();
  await expect(page.getByTestId('view3d-canvas')).toHaveAttribute('aria-label', /הדמיה תלת ממדית\. סלון: 4\.4 על 5\.6 מטר/);

  // מבט מבפנים משנה את התמונה, וגם סיבוב מהכפתורים
  await page.getByRole('button', { name: 'מבט מבפנים' }).click();
  await expect(page.getByRole('button', { name: 'מבט מבפנים' })).toHaveAttribute('aria-pressed', 'true');
  const inside = await sample(page);
  expect(inside.signature).not.toBe(above.signature);
  expect(inside.colors).toBeGreaterThan(40);
  await page.getByRole('button', { name: 'להסתובב שמאלה' }).click();
  const turned = await sample(page);
  expect(turned.signature).not.toBe(inside.signature);
  await page.getByRole('button', { name: 'צעד קדימה' }).focus();
  await page.keyboard.press('Enter');
  expect((await sample(page)).signature).not.toBe(turned.signature);

  // לילה: התמונה משתנה ונשארת לא ריקה
  await page.getByRole('button', { name: 'מבט מלמעלה' }).click();
  const day = await sample(page);
  await page.getByLabel('שעה ביום').selectOption('night');
  const night = await sample(page);
  expect(night.signature).not.toBe(day.signature);
  expect(night.colors).toBeGreaterThan(25);
  await page.getByLabel('שעה ביום').selectOption('noon');

  // גימור: ריצוף, צבע קיר וקיר לחלון משנים את התמונה ונשמרים
  const before = await sample(page);
  await page.getByLabel('ריצוף').selectOption('parquet');
  await page.getByLabel('צבע קירות').selectOption('terracotta');
  await page.getByLabel('חלון 1', { exact: true }).selectOption('e');
  const after = await sample(page);
  expect(after.signature).not.toBe(before.signature);

  // שמירת תמונה: קובץ PNG אמיתי
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'שמירת תמונה' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('הדמיה - סלון.png');
  const bytes = readFileSync(await file.path());
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect(bytes.length).toBeGreaterThan(20_000);

  await waitForAutosave(page);
  await page.reload();
  await ready(page);
  await expect(page.getByLabel('ריצוף')).toHaveValue('parquet');
  await expect(page.getByLabel('צבע קירות')).toHaveValue('terracotta');
  await expect(page.getByLabel('חלון 1', { exact: true })).toHaveValue('e');
  expect((await sample(page)).colors).toBeGreaterThan(40);

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  expect(problems).toEqual([]);
});

test('26. הדמיה של כל הבית: כמה חדרים יחד, מעבר לחדר בודד, ובלי גלילה אופקית', async ({ page }) => {
  test.setTimeout(180_000);
  await addRoom(page, 'סלון', 4, 5);
  await addRoom(page, 'חדר שינה', 3.2, 3.6);
  await addRoom(page, 'מטבח', 3, 3);
  await open(page, 'view3d');
  await ready(page);
  await expect(page.getByLabel('מה להציג')).toHaveValue('all');
  await expect(page.getByRole('button', { name: 'מבט מבפנים' })).toBeDisabled();
  await expect(page.getByTestId('view3d-summary').locator('li')).toHaveCount(3);
  await expect(page.getByTestId('view3d-finishes')).toHaveCount(0);
  const house = await sample(page);
  expect(house.colors).toBeGreaterThan(40);

  await page.getByRole('button', { name: 'התקרבות' }).click();
  expect((await sample(page)).signature).not.toBe(house.signature);

  await page.getByLabel('מה להציג').selectOption({ label: 'חדר שינה' });
  await expect(page).toHaveURL(/#\/view3d\/room/);
  await ready(page);
  await expect(page.getByTestId('view3d-summary').locator('li')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'גימור: חדר שינה' })).toBeVisible();
  // חדר שינה מקבל פרקט כברירת מחדל
  await expect(page.getByLabel('ריצוף')).toHaveValue('parquet');
  await expect(page.getByRole('button', { name: 'מבט מבפנים' })).toBeEnabled();
  expect((await sample(page)).signature).not.toBe(house.signature);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await stage(page).boundingBox();
  expect(box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(box!.height).toBeGreaterThanOrEqual(280);
});

test('27. הדמיה בלי חדרים ובדפדפן בלי WebGL: הסבר ברור ותיאור מילולי במקום תמונה', async ({ page }) => {
  await open(page, 'view3d');
  await expect(page.getByText('עדיין אין חדרים להציג')).toBeVisible();
  await expect(stage(page)).toHaveCount(0);

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl2' || type === 'webgl') return null;
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof original;
  });
  await addRoom(page, 'מחסן', 2, 2);
  await waitForAutosave(page);
  await page.reload();
  await open(page, 'view3d');
  await expect(page.getByRole('alert')).toContainText('לא מצליח להציג תלת ממד');
  await expect(page.getByTestId('view3d-summary')).toContainText('מחסן: 2 על 2 מטר');
  await expect(page.getByLabel('ריצוף')).toBeVisible();
});
