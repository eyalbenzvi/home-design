import { defineConfig } from '@playwright/test';

const PORT = 4173;
export const APP_URL = `http://127.0.0.1:${PORT}/home-design/`;

// בלי locale של UTF-8 כרומיום מחליף שם קובץ עברי בהורדה ב-"download"
process.env.LANG = process.env.LANG || 'C.UTF-8';
process.env.LC_ALL = process.env.LC_ALL || 'C.UTF-8';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 4,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e.json' }]],
  use: {
    baseURL: APP_URL,
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    serviceWorkers: 'allow',
    trace: 'off',
  },
  projects: [
    { name: 'mobile-390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    { name: 'desktop-1366', use: { viewport: { width: 1366, height: 768 } } },
  ],
  webServer: {
    command: 'node scripts/start.mjs --no-open',
    url: APP_URL,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
