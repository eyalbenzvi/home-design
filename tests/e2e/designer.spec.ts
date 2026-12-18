import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { addRoom, fx, open, sizeReport, waitForAutosave } from './helpers';

const ready = (page: Page) => expect(page.getByTestId('view3d-stage')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
const item = (page: Page, name: string) => page.locator(`[data-testid=planner-item][data-name="${name}"]`);
const issue = (page: Page, code: string) => page.locator(`[data-testid=layout-issue][data-code="${code}"]`);

/** נקודה בחדר (במטרים) כנקודה על המסך. שולי התוכנית הם חצי מטר מכל צד. */
async function roomPoint(page: Page, w: number, l: number, x: number, z: number) {
  const planner = page.getByTestId('planner');
  await planner.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await planner.boundingBox())!;
  return { x: box.x + ((x + 0.5) / (w + 1)) * box.width, y: box.y + ((z + 0.5) / (l + 1)) * box.height };
}
async function dragTo(page: Page, target: Locator, w: number, l: number, x: number, z: number) {
  await page.getByTestId('planner').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const from = (await target.boundingBox())!;
  const to = await roomPoint(page, w, l, x, z);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
/** מרחקי הרהיט שנבחר מהקירות, במטרים, כפי שהם מוצגים לדייר. */
async function distances(page: Page) {
  const text = (await page.getByTestId('item-distances').textContent()) ?? '';
  const m = text.match(/למעלה ([\d.]+) מ', למטה ([\d.]+) מ', שמאל ([\d.]+) מ', ימין ([\d.]+) מ'/);
  if (!m) throw new Error(`לא נמצאו מרחקים: ${text}`);
  return { n: Number(m[1]), s: Number(m[2]), w: Number(m[3]), e: Number(m[4]) };
}

async function bedroom(page: Page) {
  const card = await addRoom(page, 'חדר שינה', 3.4, 3.8);
  await card.getByRole('button', { name: 'הוספת דלת' }).click();
  await card.getByRole('button', { name: 'הוספת חלון' }).click();
  for (const [name, width, depth] of [['מיטה זוגית', 1.6, 2.0], ['ארון בגדים', 2.0, 0.6], ['שידה', 0.9, 0.45]] as const) {
    await card.getByLabel('שם הפריט').fill(name);
    await card.getByLabel('רוחב הפריט (מטר)', { exact: true }).fill(String(width));
    await card.getByLabel('עומק הפריט (מטר)', { exact: true }).fill(String(depth));
    await card.getByRole('button', { name: 'בדיקת הפריט' }).click();
  }
  await card.getByRole('link', { name: 'הדמיה תלת ממדית של החדר' }).click();
  await ready(page);
}

/** תמונת PNG בדויה בצבע אחיד, נוצרת בזמן הבדיקה. */
function solidPng(r: number, g: number, b: number, size = 64): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0).map((_, i) => [r, g, b][i % 3])]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('28. סידור רהיטים: גרירה, מקלדת, בעיה שמופיעה ונעלמת, ביטול, ושמירה אחרי טעינה מחדש', async ({ page }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) problems.push(`בקשה חיצונית: ${r.url()}`);
  });
  await bedroom(page);
  await expect(page.getByTestId('planner-item')).toHaveCount(3);
  await expect(page.getByTestId('planner-opening')).toHaveCount(2);

  // גרירת הארון אל מול המיטה: הארון והמיטה מתנגשים, והאזור מסומן בתוכנית
  await dragTo(page, item(page, 'ארון בגדים'), 3.4, 3.8, 1.7, 1.9);
  await expect(issue(page, 'overlap')).toHaveCount(1);
  await expect(issue(page, 'overlap')).toContainText('תופסים את אותו מקום');
  await expect(issue(page, 'overlap')).toHaveAttribute('data-level', 'error');
  expect(await page.getByTestId('planner-zone').count()).toBeGreaterThan(0);
  await expect(page.getByTestId('item-panel')).toContainText('הרהיט שנבחר');
  const dragged = await distances(page);
  expect(dragged.w).toBeGreaterThan(0.5);

  // ביטול מחזיר את הארון למקום, וההתנגשות נעלמת
  await page.getByRole('button', { name: 'ביטול הפעולה האחרונה' }).click();
  await expect(issue(page, 'overlap')).toHaveCount(0);

  // מקלדת: חץ מזיז ב-5 ס"מ, Shift וחץ ב-25, R מסובב
  await item(page, 'שידה').focus();
  const before = await distances(page);
  const key = before.s > 0.4 ? 'ArrowDown' : 'ArrowUp';
  await page.keyboard.press(key);
  await expect.poll(async () => Math.abs((await distances(page)).n - before.n)).toBeCloseTo(0.05, 2);
  await page.keyboard.press(`Shift+${key}`);
  await expect.poll(async () => Math.abs((await distances(page)).n - before.n)).toBeCloseTo(0.3, 2);
  const beforeRotation = await item(page, 'שידה').getAttribute('transform');
  await page.keyboard.press('r');
  await expect.poll(() => item(page, 'שידה').getAttribute('transform')).not.toBe(beforeRotation);

  // בסידור האוטומטי השידה עומדת מול הארון: אין מקום לפתוח את דלתות הארון
  await page.getByRole('button', { name: 'סידור אוטומטי' }).click();
  const blocked = issue(page, 'front').filter({ hasText: 'ארון בגדים' });
  await expect(blocked).toContainText('כדי לפתוח את דלתות הארון');
  await expect(blocked).toContainText('צריך 60');
  await blocked.getByRole('button', { name: /^הצגה בתוכנית/ }).click();
  await expect(page.getByTestId('planner-zone')).toHaveCount(1);
  // ההמלצה: להרחיק את מה שעומד מולו. גוררים את השידה לקיר שממול, והבעיה נעלמת
  await dragTo(page, item(page, 'שידה'), 3.4, 3.8, 2.8, 3.6);
  await expect(blocked).toHaveCount(0);
  const moved = await distances(page);
  expect(moved.s).toBeLessThan(0.05);

  // המיקום נשמר: אחרי טעינה מחדש השידה באותו מקום והבעיה לא חוזרת
  await waitForAutosave(page);
  await page.reload();
  await ready(page);
  await expect(issue(page, 'front').filter({ hasText: 'ארון בגדים' })).toHaveCount(0);
  await item(page, 'שידה').focus();
  expect(await distances(page)).toEqual(moved);

  // נגישות לכיסא גלגלים: הבחירה נשמרת בהגדרות הפרויקט
  await page.getByLabel(/לבדוק מעברים לפי כיסא גלגלים/).check();
  await waitForAutosave(page);
  await page.reload();
  await ready(page);
  await expect(page.getByLabel(/לבדוק מעברים לפי כיסא גלגלים/)).toBeChecked();

  // הזזת הדלת בגרירה ושינוי כיוון הפתיחה
  const door = page.getByRole('button', { name: /^דלת ברוחב/ });
  await door.focus();
  await expect(page.getByTestId('opening-panel')).toBeVisible();
  const offsetBefore = await page.getByLabel('מרחק מתחילת הקיר (מטר)').inputValue();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(() => page.getByLabel('מרחק מתחילת הקיר (מטר)').inputValue()).not.toBe(offsetBefore);
  await page.getByRole('button', { name: 'שהדלת תיפתח החוצה' }).click();
  await expect(page.getByRole('button', { name: 'שהדלת תיפתח פנימה' })).toBeVisible();
  await expect(issue(page, 'door')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  const report = await sizeReport(page);
  expect(report.overflow).toBeLessThanOrEqual(0);
  expect(report.small).toEqual([]);
  expect(report.tiny).toEqual([]);
  expect(problems).toEqual([]);
});

test('29. הוספת רהיטים: מהקטלוג, מתיאור מוצר מודבק, מתמונה, ובציור על התוכנית', async ({ page }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin) problems.push(`בקשה חיצונית: ${r.url()}`);
  });
  const card = await addRoom(page, 'סלון', 4, 5);
  await card.getByRole('button', { name: 'הוספת דלת' }).click();
  await card.getByRole('link', { name: 'הדמיה תלת ממדית של החדר' }).click();
  await ready(page);
  await expect(page.getByTestId('layout-summary')).toHaveText('לא נמצאו בעיות בסידור.');

  // מהקטלוג
  const add = page.getByTestId('add-furniture');
  await add.getByRole('button', { name: /^ספה תלת מושבית/ }).click();
  await expect(page.getByTestId('planner-item')).toHaveCount(1);
  await expect(page.getByTestId('item-panel').getByLabel('שם הרהיט')).toHaveValue('ספה תלת מושבית');
  await expect(page.getByTestId('item-panel').getByLabel('רוחב הרהיט (מטר)')).toHaveValue('2.2');

  // מתיאור מוצר מודבק: שם ומידות בסנטימטרים הופכים למטרים
  await add.getByRole('button', { name: /^מוצר משלכם/ }).click();
  await add.getByLabel('או הדביקו כאן את תיאור המוצר').fill('שולחן קפה מעץ אלון\nמידות: רוחב 110 ס"מ, עומק 60 ס"מ, גובה 45 ס"מ');
  await add.getByRole('button', { name: 'קריאת המידות מהטקסט' }).click();
  await expect(add.getByLabel('שם', { exact: true })).toHaveValue('שולחן קפה מעץ אלון');
  await expect(add.getByLabel('רוחב המוצר (מטר)')).toHaveValue('1.1');
  await expect(add.getByLabel('עומק המוצר (מטר)')).toHaveValue('0.6');
  await expect(add.getByLabel('גובה המוצר (מטר)')).toHaveValue('0.45');
  await add.getByRole('button', { name: 'הוספה לחדר' }).click();
  await expect(page.getByTestId('planner-item')).toHaveCount(2);
  await expect(item(page, 'שולחן קפה מעץ אלון')).toHaveCount(1);

  // מתמונה: הצבע נלקח מהתמונה, והתמונה נשמרת עם הרהיט
  await page.getByTestId('product-file').setInputFiles({ name: 'armchair.png', mimeType: 'image/png', buffer: solidPng(40, 90, 160) });
  await expect(add.getByTestId('product-note').filter({ hasText: 'הצבע של הרהיט נלקח מהתמונה.' })).toBeVisible({ timeout: 120_000 });
  await add.getByLabel('שם', { exact: true }).fill('כורסה כחולה');
  await add.getByLabel('רוחב המוצר (מטר)').fill('0.8');
  await add.getByLabel('עומק המוצר (מטר)').fill('0.8');
  await add.getByRole('button', { name: 'הוספה לחדר' }).click();
  await expect(page.getByTestId('planner-item')).toHaveCount(3);
  await expect(page.getByTestId('item-panel').getByRole('img', { name: 'תמונה של כורסה כחולה' })).toBeVisible();
  await expect(page.getByTestId('item-panel').getByLabel('צבע הרהיט')).toContainText('צבע מהתמונה');

  // ציור רהיט ישירות על התוכנית
  await page.getByRole('button', { name: 'ציור רהיט על התוכנית' }).click();
  const from = await roomPoint(page, 4, 5, 2.9, 0);
  const to = await roomPoint(page, 4, 5, 3.9, 0.45);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('planner-item')).toHaveCount(4);
  await expect(page.getByTestId('item-panel').getByLabel('שם הרהיט')).toHaveValue('רהיט חדש');
  expect(Number(await page.getByTestId('item-panel').getByLabel('רוחב הרהיט (מטר)').inputValue())).toBeCloseTo(1, 1);

  // שכפול והסרה
  await page.getByTestId('item-panel').getByRole('button', { name: 'שכפול' }).click();
  await expect(page.getByTestId('planner-item')).toHaveCount(5);
  await page.getByTestId('item-panel').getByRole('button', { name: /^הסרה/ }).click();
  await expect(page.getByTestId('planner-item')).toHaveCount(4);

  // הכול נשמר, והרהיטים מופיעים גם במסך החדרים
  await waitForAutosave(page);
  await page.reload();
  await ready(page);
  await expect(page.getByTestId('planner-item')).toHaveCount(4);
  await item(page, 'כורסה כחולה').focus();
  await expect(page.getByTestId('item-panel').getByRole('img', { name: 'תמונה של כורסה כחולה' })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  const report = await sizeReport(page);
  expect(report.overflow).toBeLessThanOrEqual(0);
  expect(report.small).toEqual([]);
  expect(report.tiny).toEqual([]);
  expect(problems).toEqual([]);
});

test('30. רהיט שסומן על התוכנית האדריכלית נכנס לחדר במקום שבו צויר, וכל הבית נבדק', async ({ page }) => {
  test.setTimeout(240_000);
  await open(page, 'rooms');
  await page.getByTestId('plan-file').setInputFiles(fx('floorplan-cad.pdf'));
  await expect(page.getByTestId('plan-workspace')).toBeVisible({ timeout: 120_000 });
  const rooms = await page.getByTestId('plan-box').count();

  // מסמנים רהיט של מטר על 60 ס"מ בפינה העליונה של המטבח (4 על 3 מטר)
  await page.getByRole('button', { name: 'סימון רהיט' }).click();
  const kitchen = page.getByTestId('plan-box').filter({ hasText: 'מטבח' });
  await kitchen.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  const box = (await kitchen.boundingBox())!;
  const px = box.width / 4;
  await page.mouse.move(box.x + 2 * px, box.y + 0.02 * px);
  await page.mouse.down();
  await page.mouse.move(box.x + 2.5 * px, box.y + 0.3 * px, { steps: 4 });
  await page.mouse.move(box.x + 3 * px, box.y + 0.62 * px, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('plan-furn')).toHaveCount(1);
  await expect(page.getByTestId('plan-box')).toHaveCount(rooms);
  const row = page.getByTestId('plan-furn-row');
  await expect(row).toContainText('ייכנס לחדר: מטבח.');
  await row.getByLabel('שם הרהיט').fill('ארון מטבח');

  await page.getByRole('button', { name: /הוספת \d+ חדרים לבית/ }).click();
  await expect(page.getByTestId('room-card')).toHaveCount(rooms);

  // בהדמיה: הרהיט בחדר, צמוד לקיר העליון, במידות שסומנו
  const card = page.getByTestId('room-card').filter({ hasText: 'מטבח' });
  await card.locator('summary').click();
  await card.getByRole('link', { name: 'הדמיה תלת ממדית של החדר' }).click();
  await ready(page);
  await expect(item(page, 'ארון מטבח')).toHaveCount(1);
  await item(page, 'ארון מטבח').focus();
  const d = await distances(page);
  expect(d.n).toBeLessThan(0.1);
  expect(d.w).toBeGreaterThan(1.8);
  expect(d.w).toBeLessThan(2.2);
  expect(Number(await page.getByTestId('item-panel').getByLabel('רוחב הרהיט (מטר)').inputValue())).toBeCloseTo(1, 1);
  expect(Number(await page.getByTestId('item-panel').getByLabel('עומק הרהיט (מטר)').inputValue())).toBeCloseTo(0.6, 1);

  // תצוגת כל הבית מציגה את סיכום הבדיקה של כל חדר
  await page.getByLabel('מה להציג').selectOption('all');
  await ready(page);
  await expect(page.getByTestId('house-check').locator('h3')).toHaveCount(rooms);
  await expect(page.getByTestId('house-check')).toContainText('מטבח');
});
