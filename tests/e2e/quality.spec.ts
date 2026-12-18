import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addRoom, fx, open, uploadQuote, waitForAutosave } from './helpers';

const ROUTES = ['', 'profile', 'rooms', 'view3d', 'measure', 'decisions', 'shopping', 'quotes', 'timeline', 'documents', 'settings'];

/** עוקב אחרי כל בקשת רשת והפרת CSP בדף, כולל בקשות מתוך Workers. */
function watchNetwork(page: Page) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const external: string[] = [];
  const check = (url: string) => {
    if (/^(data|blob|about|chrome-extension):/.test(url)) return;
    if (new URL(url).origin !== origin) external.push(url);
  };
  // אירוע request של ההקשר כולל גם בקשות מ-Workers ומ-Service Worker
  page.context().on('request', (r) => check(r.url()));
  page.on('worker', (w) => check(w.url()));
  return external;
}

async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

test('15. אין בקשות רשת מחוץ ל-origin: כל המסכים, PDF, OCR של תמונה ושל PDF סרוק, HEIC, Word ו-Excel', async ({ page }) => {
  test.setTimeout(240_000);
  const external = watchNetwork(page);
  const csp = await watchCsp(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  for (const route of ROUTES) await open(page, route);
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'self'/);

  for (const file of ['quote-valid.pdf', 'quote-image.png', 'quote-scanned.pdf', 'quote.heic', 'quote-valid.docx', 'quote-valid.xlsx']) {
    await uploadQuote(page, file);
    await expect(page.getByTestId('quote-line').first()).toBeVisible({ timeout: 90_000 });
    await page.getByRole('button', { name: 'שמירת ההצעה' }).click();
  }
  await open(page, 'rooms');
  await page.getByTestId('plan-file').setInputFiles(fx('floorplan-scan.png'));
  await expect(page.getByTestId('plan-results')).toBeVisible({ timeout: 90_000 });

  expect(external, 'בקשות לכתובת חיצונית').toEqual([]);
  expect(await csp(), 'הפרות CSP').toEqual([]);
  expect(errors).toEqual([]);
});

test('16. PWA: אחרי ביקור ראשון האפליקציה נטענת ועובדת בלי רשת, כולל OCR', async ({ page, context }) => {
  test.setTimeout(240_000);
  await open(page);
  // ממתינים ש-Service Worker יסיים לשמור את כל הקבצים ויתפוס שליטה בדף
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cached = () => page.evaluate(async () => {
    let n = 0;
    for (const key of await caches.keys()) n += (await (await caches.open(key)).keys()).length;
    return n;
  });
  await expect.poll(cached, { timeout: 90_000 }).toBeGreaterThan(30);
  await addRoom(page, 'סלון', 4, 5);
  await waitForAutosave(page);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.getByTestId('room-card')).toHaveCount(1);
  for (const route of ROUTES) await open(page, route);

  // ניתוח PDF ו-OCR בלי רשת: הספריות, ה-WASM וקובצי השפה מגיעים מהמטמון
  await uploadQuote(page, 'quote-valid.pdf');
  await expect(page.getByTestId('quote-line').first()).toBeVisible();
  await page.getByRole('button', { name: 'שמירת ההצעה' }).click();
  await uploadQuote(page, 'quote-image.png');
  await expect(page.getByTestId('quote-line').first()).toBeVisible({ timeout: 90_000 });

  const manifest = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
    return (await fetch(href)).json();
  });
  expect(manifest).toMatchObject({ lang: 'he', dir: 'rtl', display: 'standalone' });
  expect(manifest.start_url.startsWith('http')).toBe(false);
});

test('17. נגישות: axe-core בלי הפרות חמורות בכל מסך ראשי, ריק ומלא', async ({ page }) => {
  test.setTimeout(180_000);
  const scan = async (label: string) => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target}`), label).toEqual([]);
  };
  for (const route of [...ROUTES, 'menu']) {
    await open(page, route);
    await scan(`ריק #/${route}`);
  }
  // ממלאים נתונים ובודקים שוב את המסכים שהתוכן בהם משתנה
  await addRoom(page, 'סלון', 4, 5);
  await scan('חדרים עם חדר');
  await uploadQuote(page, 'quote-math-error.pdf');
  await scan('בדיקת הצעה');
  await page.getByRole('button', { name: 'שמירת ההצעה' }).click();
  await scan('הצעות עם הצעה');
  await open(page, 'timeline');
  await page.getByRole('button', { name: /תבנית/ }).first().click();
  await scan('לוח זמנים עם משימות');
  await open(page, 'shopping');
  await scan('קניות עם פריטים');
  await open(page);
  await scan('בית עם התראות');
  // חלון אישור
  await open(page, 'settings');
  await page.getByRole('button', { name: /איפוס/ }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await scan('חלון אישור');
});

test('18. ביצועים: טעינה ראשונית מתחת ל-3 שניות וניתוח PDF רגיל מתחת ל-10 שניות', async ({ page }) => {
  const t0 = Date.now();
  await page.goto('#/');
  await expect(page.locator('main h1')).toBeVisible();
  const load = Date.now() - t0;
  const nav = await page.evaluate(() => {
    const [n] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return Math.round(n.loadEventEnd || n.domContentLoadedEventEnd);
  });

  await open(page, 'quotes');
  const t1 = Date.now();
  await page.getByTestId('quote-file').setInputFiles(fx('quote-valid.pdf'));
  await expect(page.getByTestId('quote-line').first()).toBeVisible({ timeout: 30_000 });
  const pdf = Date.now() - t1;

  test.info().annotations.push({ type: 'מדידה', description: `טעינה ${load}ms (אירוע load ${nav}ms), ניתוח PDF ${pdf}ms` });
  console.log(`[perf ${test.info().project.name}] load=${load}ms navLoad=${nav}ms pdf=${pdf}ms`);
  expect(load).toBeLessThan(3000);
  expect(pdf).toBeLessThan(10_000);
});

test('19. קבצים פגומים ולא נתמכים: הודעה ברורה, בלי קריסה, והזנה ידנית נשארת זמינה', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await open(page, 'quotes');
  const err = page.getByTestId('quote-error');

  await page.getByTestId('quote-file').setInputFiles(fx('corrupt.pdf'));
  await expect(err).toBeVisible();
  await expect(page.getByRole('button', { name: /ידנית/ }).first()).toBeVisible();

  await page.getByTestId('quote-file').setInputFiles(fx('drawing.dwg'));
  await expect(err).toContainText('PDF');

  await page.getByTestId('quote-file').setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(20 * 1024 * 1024 + 1)]) });
  await expect(err).toContainText('20');

  await page.getByTestId('quote-file').setInputFiles({ name: 'x.exe', mimeType: 'application/octet-stream', buffer: Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]) });
  await expect(err).toBeVisible();

  await page.getByTestId('quote-file').setInputFiles(fx('empty.pdf'));
  await expect(err).toContainText('ריק');

  // PDF תקין שאין בו הצעת מחיר: לא חוסם, עוברים למסך הבדיקה ומזינים ידנית
  await page.getByTestId('quote-file').setInputFiles(fx('floorplan.pdf'));
  await expect(page.getByRole('heading', { name: 'בדיקת ההצעה' })).toBeVisible({ timeout: 60_000 });

  // קובצי פרויקט פגומים: הפרויקט הנוכחי לא משתנה
  await addRoom(page, 'מטבח', 3, 3);
  for (const [file, text] of [['corrupt.homeproj', /פגום|אינו קובץ/], ['future-version.homeproj', /גרסה/], ['no-project-json.homeproj', /project\.json/], ['invalid-schema.homeproj', /פגום|תקין/]] as const) {
    await page.getByTestId('load-file').setInputFiles(fx(`projects/${file}`));
    // יש שינויים שלא נשמרו לקובץ, ולכן האפליקציה מבקשת אישור לפני הטעינה
    await page.getByRole('alertdialog').getByRole('button', { name: 'להמשיך בלי לשמור' }).click();
    await expect(page.locator('.toast-error').filter({ hasText: text }).first()).toBeVisible();
    await expect(page.getByTestId('room-card')).toHaveCount(1);
  }
  expect(errors).toEqual([]);
});

test('20. קובץ פרויקט בלי תיקיית files נטען עם אזהרה, וגרסה ישנה עוברת המרה', async ({ page }) => {
  await open(page);
  await page.getByTestId('load-file').setInputFiles(fx('projects/no-files-dir.homeproj'));
  await expect(page.locator('.toast-ok').filter({ hasText: 'הפרויקט נטען' })).toBeVisible();
  await expect(page.locator('.toast-error').filter({ hasText: 'files' })).toBeVisible();
  await page.getByTestId('load-file').setInputFiles(fx('projects/v1-legacy.homeproj'));
  await expect(page.locator('main h1')).toHaveText('בית לדוגמה');
  await open(page, 'settings');
  await expect(page.getByLabel(/מע"מ/).first()).toHaveValue('18');
});

test('21. מסכים צרים 360 ו-430: אין גלילה אופקית, טקסט 17 פיקסלים לפחות וכפתורים 44 לפחות', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile-390', 'בדיקת רוחב מסך של טלפון');
  await addRoom(page, 'סלון', 4, 5);
  await uploadQuote(page, 'quote-valid.pdf');
  await page.getByRole('button', { name: 'שמירת ההצעה' }).click();
  for (const width of [360, 430]) {
    await page.setViewportSize({ width, height: 800 });
    for (const route of [...ROUTES, 'menu']) {
      await open(page, route);
      const report = await page.evaluate(() => {
        const visible = (el: Element) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        };
        const small: string[] = [];
        for (const el of document.querySelectorAll('button, a.btn, nav a, input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select, summary')) {
          if (!visible(el)) continue;
          const r = el.getBoundingClientRect();
          if (r.height < 43.5) small.push(`${el.tagName} "${(el.textContent || (el as HTMLInputElement).name || '').trim().slice(0, 20)}" ${Math.round(r.height)}`);
        }
        const tiny: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const parent = node.parentElement;
          if (!node.textContent?.trim() || !parent || !visible(parent)) continue;
          const size = parseFloat(getComputedStyle(parent).fontSize);
          if (size < 17) tiny.push(`"${node.textContent.trim().slice(0, 20)}" ${size}`);
        }
        return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, small, tiny };
      });
      expect(report.overflow, `גלילה אופקית ב-#/${route} ברוחב ${width}`).toBeLessThanOrEqual(0);
      expect(report.small, `כפתורים נמוכים ב-#/${route} ברוחב ${width}`).toEqual([]);
      expect(report.tiny, `טקסט קטן ב-#/${route} ברוחב ${width}`).toEqual([]);
    }
  }
});

test('22. ניתוב hash: קישור ישיר, כתובת לא מוכרת, עברית ו-RTL', async ({ page }) => {
  await page.goto('#/decisions');
  await expect(page.locator('main h1')).toHaveText('החלטות');
  await page.goto('#/no-such-page');
  await expect(page.locator('main h1')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'he');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.goBack();
  await expect(page.locator('main h1')).toHaveText('החלטות');
});

/** נקודה על התוכנית לפי מילימטרים על דף A3 לרוחב (420 על 297). */
async function planPoint(page: Page, mmX: number, mmY: number) {
  const stage = page.getByTestId('plan-stage');
  await stage.scrollIntoViewIfNeeded();
  const box = (await stage.boundingBox())!;
  return { x: box.x + (mmX / 420) * box.width, y: box.y + (mmY / 297) * box.height };
}
const planRoom = (page: Page, name: string) => page.getByTestId('plan-room').filter({ has: page.getByText(`להוסיף: ${name} (`) });
async function expectDims(page: Page, name: string, width: number, length: number) {
  const row = planRoom(page, name);
  await expect(row).toHaveCount(1);
  const w = Number(await row.getByLabel('רוחב בתוכנית (מטר)').inputValue());
  const l = Number(await row.getByLabel('אורך בתוכנית (מטר)').inputValue());
  expect(Math.abs(w - width), `${name}: רוחב ${w}, ציפינו ל-${width}`).toBeLessThanOrEqual(0.1001);
  expect(Math.abs(l - length), `${name}: אורך ${l}, ציפינו ל-${length}`).toBeLessThanOrEqual(0.1001);
}

test('23. תוכנית אדריכלית בלי שכבת טקסט: חדרים ומידות מהקירות ומקנה המידה, תיקון על התוכנית והוספה לבית', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'rooms');
  await page.getByTestId('plan-file').setInputFiles(fx('floorplan-cad.pdf'));
  await expect(page.getByTestId('plan-workspace')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('plan-scale')).toContainText('1:100');

  // המידות האמיתיות של התוכנית הבדויה: חדר 3.2 על 3.2, ממ"ד 3.75 על 3, מטבח 4 על 3
  await expectDims(page, 'חדר', 3.2, 3.2);
  await expectDims(page, 'ממ"ד', 3.75, 3);
  await expectDims(page, 'מטבח', 4, 3);
  const before = await page.getByTestId('plan-box').count();

  // חדר האמבטיה צר והכיתוב שלו נחתך: מסמנים אותו ידנית בגרירה
  await page.getByRole('button', { name: 'סימון חדר' }).click();
  const from = await planPoint(page, 205.5, 90);
  const to = await planPoint(page, 223.5, 120);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('plan-box')).toHaveCount(before + 1);
  const drawn = page.getByTestId('plan-room').last();
  await drawn.getByLabel('שם החדר').fill('אמבטיה');
  await drawn.getByLabel('סוג החדר').selectOption('מקלחת');
  await expectDims(page, 'אמבטיה', 1.8, 3);

  // מקלדת: Shift וחץ ימינה מרחיב את המלבן ב-5 ס"מ
  const kitchenBox = page.getByTestId('plan-box').filter({ hasText: 'מטבח' });
  const widthBefore = Number(await planRoom(page, 'מטבח').getByLabel('רוחב בתוכנית (מטר)').inputValue());
  await kitchenBox.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => Number(await planRoom(page, 'מטבח').getByLabel('רוחב בתוכנית (מטר)').inputValue())).toBeCloseTo(widthBefore + 0.05, 2);
  // תיקון מידה בהקלדה
  await planRoom(page, 'מטבח').getByLabel('רוחב בתוכנית (מטר)').fill('4');

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);

  await page.getByRole('button', { name: /הוספת \d+ חדרים לבית/ }).click();
  await expect(page.getByTestId('plan-workspace')).toHaveCount(0);
  await expect(page.getByTestId('room-card')).toHaveCount(before + 1);
  const kitchen = page.getByTestId('room-card').filter({ hasText: 'מטבח' });
  await kitchen.locator('summary').click();
  await expect(kitchen.getByLabel('רוחב (מטר)', { exact: true })).toHaveValue('4');
  await expect(kitchen.getByLabel('אורך (מטר)', { exact: true })).toHaveValue('3');

  // קובץ התוכנית נשמר גם במסמכים
  await open(page, 'documents');
  await expect(page.getByTestId('document').filter({ has: page.getByRole('button', { name: 'הורדה: floorplan-cad' }) })).toContainText('תוכנית');

  // החדרים מהתוכנית מוצגים יחד בהדמיה של כל הבית
  await open(page, 'view3d');
  await expect(page.getByLabel('מה להציג')).toHaveValue('all');
  await expect(page.getByTestId('view3d-stage')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.getByTestId('view3d-summary').locator('li')).toHaveCount(before + 1);
  await expect(page.getByTestId('view3d-summary')).toContainText('מטבח: 4 על 3 מטר');
});

test('24. תוכנית מצולמת בלי קנה מידה: כיול לפי מידה ידועה נותן מידות', async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, 'rooms');
  await page.getByTestId('plan-file').setInputFiles(fx('floorplan-cad.jpg'));
  await expect(page.getByTestId('plan-workspace')).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId('plan-scale')).toContainText('כיילו');
  await expect(planRoom(page, 'חדר').getByLabel('רוחב בתוכנית (מטר)')).toHaveCount(0);

  // רוחב החדר הראשון ידוע: 320 ס"מ. לוחצים על שני הקירות שלו
  await page.getByRole('button', { name: 'כיול לפי מידה ידועה' }).click();
  for (const mm of [90, 122]) {
    const p = await planPoint(page, mm, 106);
    await page.mouse.click(p.x, p.y);
  }
  await page.getByLabel('המרחק בין הנקודות').fill('320');
  await page.getByRole('button', { name: 'אישור הכיול' }).click();
  await expect(page.getByTestId('plan-scale')).toContainText('הכיול שלכם');
  await expectDims(page, 'חדר', 3.2, 3.2);
  await expectDims(page, 'ממ"ד', 3.75, 3);

  // הסרת חדר וסגירה בלי להוסיף
  const count = await page.getByTestId('plan-room').count();
  await planRoom(page, 'ממ"ד').getByRole('button', { name: /הסרה/ }).click();
  await expect(page.getByTestId('plan-room')).toHaveCount(count - 1);
  await page.getByRole('button', { name: 'סגירת התוכנית' }).click();
  await expect(page.getByTestId('plan-workspace')).toHaveCount(0);
  await expect(page.getByTestId('room-card')).toHaveCount(0);
});
