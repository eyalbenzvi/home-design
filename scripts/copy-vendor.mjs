// מעתיק לתוך public/vendor את קובצי הספריות שנטענים בזמן ריצה (OCR ו-PDF),
// כדי שהאפליקציה לא תפנה לשום CDN. רץ לפני dev ולפני build.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'vendor');

const copies = [
  ['tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract/tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract/tesseract-core-lstm.wasm.js'],
  ['pdfjs-dist/wasm', 'pdfjs/wasm'],
  ['pdfjs-dist/standard_fonts', 'pdfjs/standard_fonts'],
];

for (const [from, to] of copies) {
  const src = join(nm, from);
  if (!existsSync(src)) {
    console.error(`חסר קובץ ספרייה: ${from}. הריצו npm install.`);
    process.exit(1);
  }
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}

for (const lang of ['heb', 'eng']) {
  if (!existsSync(join(root, 'public', 'tessdata', `${lang}.traineddata.gz`))) {
    console.error(`חסר public/tessdata/${lang}.traineddata.gz`);
    process.exit(1);
  }
}
console.log('vendor: קובצי OCR ו-PDF הועתקו אל public/vendor');
