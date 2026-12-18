// יוצר תוכנית בדויה בסגנון שרטוט אדריכלי: קירות עבים, כיתוב בלי שכבת טקסט, קנה מידה 1:100.
// הרצה: node scripts/make-plan-fixture.mjs
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = new URL('../tests/fixtures/', import.meta.url);
const WALL = 2; // מ"מ על הנייר, כלומר קיר של 20 ס"מ
const E = 0.3; // חצי מעובי קו המתאר, כדי שהשפה הפנימית של הקו תהיה בדיוק במידת החדר
// חדרים במטרים. ב-1:100 מטר אחד הוא 10 מ"מ על הנייר
export const ROOMS = [
  { label: 'חדר', w: 3.2, h: 3.2 },
  { label: 'ממ"ד', w: 3.75, h: 3.0 },
  { label: 'מטבח', w: 4.0, h: 3.0 },
  { label: 'ח. אמבטיה', w: 1.8, h: 3.0 },
];

let x = 90;
const top = 90;
let shapes = '';
for (const r of ROOMS) {
  const w = r.w * 10;
  const h = r.h * 10;
  // קיר: מלבן אפור עם קו מתאר שחור, ובתוכו חלל החדר
  shapes += `<path fill-rule="evenodd" fill="#999" stroke="#000" stroke-width="0.6" d="M${x - WALL} ${top - WALL}h${w + 2 * WALL}v${h + 2 * WALL}h${-(w + 2 * WALL)}z M${x - E} ${top - E}v${h + 2 * E}h${w + 2 * E}v${-(h + 2 * E)}z"/>`;
  // פתח דלת בקיר התחתון, עם קשת דקה
  shapes += `<rect x="${x + 3}" y="${top + h - 0.5}" width="8" height="${WALL + 1}" fill="#fff"/>`;
  shapes += `<path d="M${x + 3} ${top + h} a8 8 0 0 1 8 -8" fill="none" stroke="#000" stroke-width="0.15"/>`;
  // ריהוט בקווים דקים וקו מידה
  shapes += `<rect x="${x + w - 9}" y="${top + 2}" width="7" height="12" fill="none" stroke="#000" stroke-width="0.15"/>`;
  shapes += `<line x1="${x}" y1="${top - 8}" x2="${x + w}" y2="${top - 8}" stroke="#000" stroke-width="0.15"/>`;
  shapes += `<text x="${x + w / 2}" y="${top - 9.5}" font-size="2.6" text-anchor="middle">${Math.round(r.w * 100)}</text>`;
  shapes += `<text x="${x + w / 2 - 3}" y="${top + h / 2 + 4}" font-size="4.2" font-weight="bold" text-anchor="middle" direction="rtl">${r.label}</text>`;
  x += w + WALL;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297" font-family="DejaVu Sans, Arial, sans-serif">
<rect width="420" height="297" fill="#fff"/>
<text x="210" y="40" font-size="7" text-anchor="middle" direction="rtl">תכנית קומת קרקע לדוגמה</text>
${shapes}
<text x="210" y="170" font-size="5" text-anchor="middle">1:100</text>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1588, height: 1123 }, deviceScaleFactor: 2.6 });
await page.setContent(`<html><body style="margin:0">${svg}</body></html>`);
const png = await page.screenshot({ clip: { x: 0, y: 0, width: 1587.4, height: 1122.5 } });
// PDF בגודל A3 שכל כולו תמונה: אין שכבת טקסט, כמו בשרטוט שהופק מ-AutoCAD
await page.setContent(`<html><body style="margin:0"><img style="width:420mm;height:297mm;display:block" src="data:image/png;base64,${png.toString('base64')}"></body></html>`);
writeFileSync(new URL('floorplan-cad.pdf', OUT), await page.pdf({ width: '420mm', height: '297mm', printBackground: true, pageRanges: '1' }));
// אותה תוכנית כצילום: בלי גודל דף, ולכן דורשת כיול
writeFileSync(new URL('floorplan-cad.jpg', OUT), await page.screenshot({ type: 'jpeg', quality: 80, clip: { x: 0, y: 0, width: 1587.4, height: 1122.5 } }));
await browser.close();
console.log('נוצרו floorplan-cad.pdf ו-floorplan-cad.jpg');
