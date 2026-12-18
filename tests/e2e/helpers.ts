import { expect, type Page } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
export const fx = (name: string) => join(FIXTURES, name);

export async function open(page: Page, route = '') {
  await page.goto(`#/${route}`);
  await expect(page.locator('main h1')).toBeVisible();
}

/** תאריך מקומי בדפדפן, בעוד offset ימים, בפורמט YYYY-MM-DD. */
export function localDate(page: Page, offsetDays: number): Promise<string> {
  return page.evaluate((days) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, offsetDays);
}

export async function addRoom(page: Page, type: string, width: number, length: number) {
  await open(page, 'rooms');
  await page.getByRole('group', { name: 'סוגי חדרים' }).getByRole('button', { name: type, exact: true }).click();
  const card = page.getByTestId('room-card').last();
  await card.getByLabel('רוחב (מטר)', { exact: true }).fill(String(width));
  await card.getByLabel('אורך (מטר)', { exact: true }).fill(String(length));
  return card;
}

/** ממתין שהשמירה האוטומטית (debounce של שנייה) תסתיים. */
export const waitForAutosave = (page: Page) => page.waitForTimeout(1600);

export async function saveToFile(page: Page): Promise<string> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'שמור לקובץ' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.homeproj$/);
  const path = await file.path();
  await expect(page.getByTestId('save-state')).toHaveText('הכול שמור');
  return path;
}

export async function uploadQuote(page: Page, fixtureName: string) {
  await open(page, 'quotes');
  await page.getByTestId('quote-file').setInputFiles(fx(fixtureName));
  await expect(page.getByRole('heading', { name: 'בדיקת ההצעה' })).toBeVisible({ timeout: 60_000 });
}
