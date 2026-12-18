// מייצר את קובצי הדוגמה שבתיקייה tests/fixtures. כל התוכן בדוי: אין כאן ספקים, אנשים או מחירים אמיתיים.
// הרצה: npm run fixtures (דורש Chromium של Playwright, ו-pillow-heif של Python בשביל קובץ ה-HEIC).
import { chromium } from 'playwright';
import { zipSync, strToU8 } from 'fflate';
import * as XLSX from 'xlsx';
import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'tests', 'fixtures');
mkdirSync(join(out, 'projects'), { recursive: true });
const write = (name, data) => writeFileSync(join(out, name), data);

const QUOTES = {
  valid: {
    supplier: 'נגריית הדוגמה בע"מ', date: '01/12/2026', valid: '31/12/2030',
    rows: [['ארון בגדים שלוש דלתות', 1, 4200, 4200], ['מדפים לחדר ילדים', 4, 350, 1400], ['שידת מגירות', 2, 890.5, 1781]],
    subtotal: 7381, vat: 1328.58, total: 8709.58,
    notes: ['המחיר כולל הובלה והתקנה.', 'אחריות 24 חודשים.'],
  },
  mathError: {
    supplier: 'ריצופי הניסיון', date: '05/11/2026', valid: '31/12/2030',
    rows: [['אריחי פורצלן לסלון', 30, 120, 3600], ['פנלים תואמים', 25, 40, 1200], ['דבק ורובה', 6, 85, 510]],
    subtotal: 5310, vat: 955.8, total: 6265.8,
    notes: ['המחיר כולל משלוח והתקנה.', 'אחריות 12 חודשים.'],
  },
  noVat: {
    supplier: 'וילונות לדוגמה', date: '10/12/2026', valid: '31/12/2030',
    rows: [['וילון לסלון', 2, 650, 1300], ['מוט וילון', 2, 180, 360]],
    total: 1660, totalLabel: 'סה"כ',
    notes: ['כולל התקנה ומשלוח.', 'אחריות לשנה.'],
  },
  expired: {
    supplier: 'מיזוג בדיקה בע"מ', date: '15/02/2024', valid: '15/03/2024',
    rows: [['מזגן עילי לחדר שינה', 2, 2400, 4800], ['התקנת נקודת חשמל למזגן', 2, 450, 900]],
    subtotal: 5700, vat: 1026, total: 6726,
    notes: ['המחיר כולל התקנה והובלה.', 'אחריות 36 חודשים.'],
  },
  missingTerms: {
    supplier: 'תאורה לדוגמה', date: '12/12/2026', valid: '31/12/2030',
    rows: [['מנורת תקרה', 3, 320, 960], ['מנורת קיר', 2, 210, 420]],
    subtotal: 1380, vat: 248.4, total: 1628.4,
    notes: ['המחירים אינם כוללים מע"מ.'],
  },
};

const fmt = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

function quoteHtml(q, { big = false } = {}) {
  const size = big ? 30 : 15;
  const totals = [];
  if (q.subtotal !== undefined) totals.push(['סיכום ביניים', q.subtotal]);
  if (q.vat !== undefined) totals.push(['מע"מ 18%', q.vat]);
  totals.push([q.totalLabel ?? 'סה"כ לתשלום', q.total]);
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
    body{font-family:'DejaVu Sans',sans-serif;font-size:${size}px;margin:${big ? 60 : 40}px;color:#000;background:#fff;line-height:1.8}
    h1{font-size:${size * 1.4}px;margin:0} table{border-collapse:collapse;width:100%;margin:24px 0}
    td,th{border:1px solid #444;padding:${big ? 14 : 8}px 12px;text-align:right}
    .totals div{display:flex;gap:32px}
  </style></head><body>
  <h1>${q.supplier}</h1>
  <div>הצעת מחיר</div>
  <div>תאריך: ${q.date}</div>
  <div>בתוקף עד: ${q.valid}</div>
  <table><tr><th>תיאור</th><th>כמות</th><th>מחיר ליחידה</th><th>סה"כ</th></tr>
  ${q.rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${fmt(r[2])}</td><td>${fmt(r[3])}</td></tr>`).join('')}
  </table>
  <div class="totals">${totals.map(([k, v]) => `<div><span>${k}</span><span>${fmt(v)}</span></div>`).join('')}</div>
  ${q.notes.map((n) => `<div>${n}</div>`).join('')}
  </body></html>`;
}

const planHtml = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>
  body{font-family:'DejaVu Sans',sans-serif;font-size:16px;margin:0;background:#fff}
  .plan{position:relative;width:700px;height:520px;margin:40px;border:3px solid #000}
  .room{position:absolute;border:2px solid #000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px}
</style></head><body>
<div style="margin:30px 40px 0">תוכנית בית לדוגמה, קנה מידה 1:100</div>
<div class="plan">
  <div class="room" style="right:0;top:0;width:380px;height:280px"><div>סלון</div><div>4.20 x 5.10</div></div>
  <div class="room" style="right:380px;top:0;width:316px;height:280px"><div>מטבח</div><div>3.00 x 3.40</div></div>
  <div class="room" style="right:0;top:280px;width:300px;height:236px"><div>חדר שינה</div><div>350 x 400</div></div>
  <div class="room" style="right:300px;top:280px;width:180px;height:236px"><div>מקלחת</div><div>1.80 x 2.20</div></div>
  <div class="room" style="right:480px;top:280px;width:216px;height:236px"><div>מרפסת</div><div>12.5 מ"ר</div></div>
</div></body></html>`;

function docx(q) {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const p = (t) => `<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const tc = (t) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${p(t)}</w:tc>`;
  const tr = (cells) => `<w:tr>${cells.map(tc).join('')}</w:tr>`;
  const totals = [];
  if (q.subtotal !== undefined) totals.push(`סיכום ביניים ${fmt(q.subtotal)}`);
  if (q.vat !== undefined) totals.push(`מע"מ 18% ${fmt(q.vat)}`);
  totals.push(`${q.totalLabel ?? 'סה"כ לתשלום'} ${fmt(q.total)}`);
  const body = [
    p(q.supplier), p('הצעת מחיר'), p(`תאריך: ${q.date}`), p(`בתוקף עד: ${q.valid}`),
    `<w:tbl><w:tblPr><w:bidiVisual/></w:tblPr>${tr(['תיאור', 'כמות', 'מחיר ליחידה', 'סה"כ'])}${q.rows.map((r) => tr([r[0], r[1], fmt(r[2]), fmt(r[3])])).join('')}</w:tbl>`,
    ...totals.map(p), ...q.notes.map(p),
  ].join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`),
  });
}

function sheetRows(q) {
  const rows = [[q.supplier], ['הצעת מחיר'], ['תאריך:', q.date], ['בתוקף עד:', q.valid], [], ['תיאור', 'כמות', 'מחיר ליחידה', 'סה"כ'], ...q.rows, []];
  if (q.subtotal !== undefined) rows.push(['סיכום ביניים', '', '', q.subtotal]);
  if (q.vat !== undefined) rows.push(['מע"מ 18%', '', '', q.vat]);
  rows.push([q.totalLabel ?? 'סה"כ לתשלום', '', '', q.total]);
  for (const n of q.notes) rows.push([n]);
  return rows;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 1300 } });
const pdf = async (html) => { await page.setContent(html); return page.pdf({ format: 'A4', printBackground: true }); };

// PDF עם שכבת טקסט
write('quote-valid.pdf', await pdf(quoteHtml(QUOTES.valid)));
write('quote-math-error.pdf', await pdf(quoteHtml(QUOTES.mathError)));
write('quote-no-vat.pdf', await pdf(quoteHtml(QUOTES.noVat)));
write('quote-expired.pdf', await pdf(quoteHtml(QUOTES.expired)));
write('floorplan.pdf', await pdf(planHtml));

// תמונות (ל-OCR)
await page.setViewportSize({ width: 1400, height: 1300 });
await page.setContent(quoteHtml(QUOTES.valid, { big: true }));
const png = await page.screenshot({ fullPage: true });
write('quote-image.png', png);
write('quote-photo.jpg', await page.screenshot({ fullPage: true, type: 'jpeg', quality: 85 }));
await page.setContent(planHtml.replace('font-size:16px', 'font-size:26px'));
write('floorplan-scan.png', await page.screenshot({ fullPage: true }));

// PDF סרוק: עמוד שכולו תמונה, בלי שכבת טקסט
await page.setContent(`<html><body style="margin:0"><img style="width:100%" src="data:image/png;base64,${png.toString('base64')}"></body></html>`);
write('quote-scanned.pdf', await page.pdf({ format: 'A4', printBackground: true }));
await browser.close();

// Word, Excel, CSV
write('quote-valid.docx', docx(QUOTES.valid));
write('quote-missing-terms.docx', docx(QUOTES.missingTerms));
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetRows(QUOTES.valid)), 'הצעה');
write('quote-valid.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
write('quote-expired.csv', '\ufeff' + sheetRows(QUOTES.expired).map((r) => r.map((c) => (/[",]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n'));
write('quote-plain.txt', [QUOTES.noVat.supplier, 'הצעת מחיר', `תאריך: ${QUOTES.noVat.date}`, ...QUOTES.noVat.rows.map((r) => `${r[0]} ${r[1]} ${r[2]} ${r[3]}`), `סה"כ ${QUOTES.noVat.total}`].join('\n'));

// קבצים בעייתיים
write('empty.pdf', new Uint8Array(0));
write('corrupt.pdf', Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 37 + 11) % 256))]));
write('not-a-pdf.pdf', Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0xb8, 0, 0, 0, 0, 0, 0, 0]));
write('drawing.dwg', Buffer.concat([Buffer.from('AC1027'), Buffer.alloc(200)]));
// קובץ "גדול מדי" (מעל 20MB) נוצר בזיכרון בזמן הבדיקה ולא נשמר במאגר. ראו tests/parsers/files.test.ts.

// HEIC, בעזרת pillow-heif
const py = spawnSync('python3', ['-c', `
import sys
from PIL import Image
import pillow_heif
pillow_heif.register_heif_opener()
im = Image.open(sys.argv[1]).convert('RGB')
im.save(sys.argv[2], format='HEIF', quality=90)
`, join(out, 'quote-image.png'), join(out, 'quote.heic')], { encoding: 'utf8' });
if (py.status !== 0) {
  console.warn('לא נוצר quote.heic (חסר pillow-heif?):', py.stderr.trim().split('\n').pop());
  if (!existsSync(join(out, 'quote.heic'))) process.exitCode = 1;
}

// קובצי פרויקט לדוגמה (בדיקות שמירה וטעינה)
const now = '2026-12-01T08:00:00.000Z';
const v1 = {
  formatVersion: 1, id: 'proj_fixture_v1', createdAt: now, updatedAt: now,
  settings: { projectName: 'בית לדוגמה', familyNames: ['הורה א', 'הורה ב'], vatRate: 18 },
  profile: { homeType: 'בית משופץ', area: 96, ceilingHeight: 2.6, renovated: true },
  rooms: [{ id: 'room_1', name: 'סלון', type: 'סלון', width: 4.2, length: 5.1, status: 'planning' }],
};
const zipProject = (project, extra = {}) => zipSync({ 'project.json': strToU8(JSON.stringify(project)), ...extra });
write('projects/v1-legacy.homeproj', zipProject(v1, { 'files/': new Uint8Array(0) }));
write('projects/future-version.homeproj', zipProject({ ...v1, formatVersion: 99 }, { 'files/': new Uint8Array(0) }));
write('projects/corrupt.homeproj', Buffer.from('PK\u0003\u0004 this is not really a zip archive'));
write('projects/no-project-json.homeproj', zipSync({ 'readme.txt': strToU8('אין כאן פרויקט') }));
write('projects/no-files-dir.homeproj', zipProject({
  formatVersion: 2, id: 'proj_fixture_nofiles', createdAt: now, updatedAt: now, settings: { projectName: 'בלי קבצים' }, profile: {},
  documents: [{ id: 'doc_1', name: 'קבלה לדוגמה', type: 'קבלה', fileId: 'file_1', addedAt: now }],
  files: [{ id: 'file_1', name: 'receipt.pdf', mime: 'application/pdf', size: 1234 }],
}));
write('projects/invalid-schema.homeproj', zipProject({ formatVersion: 2, id: 'x', createdAt: now, updatedAt: now, settings: {}, profile: {}, rooms: 'לא מערך' }, { 'files/': new Uint8Array(0) }));

console.log('fixtures: נוצרו קובצי הדוגמה ב-tests/fixtures');
