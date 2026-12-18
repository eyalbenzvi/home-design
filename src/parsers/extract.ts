// חילוץ שורות טקסט מקובץ, לפי סוג. הספריות הכבדות מוזרקות מבחוץ (דפדפן או Node) ונטענות רק כשצריך.
import { detectFileKind, validateUpload, type FileKind } from '../lib/filetype';
import { UserError } from '../lib/schema';
import { tokensToLines, type OcrMode, type Token } from './ocrLines';
import { normalizeText, parsePlanLines, parseQuoteLines, type ParsedQuote, type PlanRoom, type SourceLine } from './text';

export type OcrImage = Uint8Array | Blob | HTMLCanvasElement;

/** החלק של pdf.js שאנחנו משתמשים בו. */
export interface PdfLib {
  getDocument(params: Record<string, unknown>): { promise: Promise<PdfDoc>; destroy(): Promise<void> };
}
interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
export interface PdfPage {
  getTextContent(): Promise<{ items: unknown[] }>;
  getViewport(params: { scale: number }): { width: number; height: number };
  render(params: Record<string, unknown>): { promise: Promise<void> };
}

export interface ExtractEnv {
  pdf: () => Promise<{ lib: PdfLib; params?: Record<string, unknown> }>;
  /** מצייר עמוד PDF לתמונה, בשביל OCR של מסמך סרוק */
  rasterize?: (page: PdfPage, pageNumber: number) => Promise<OcrImage>;
  ocr?: (image: OcrImage, mode: OcrMode) => Promise<SourceLine[]>;
  heicToJpeg?: (data: Uint8Array) => Promise<OcrImage>;
  docxToHtml: (data: Uint8Array) => Promise<string>;
  sheetRows: (data: Uint8Array | string) => Promise<string[][]>;
}

export interface Extracted {
  kind: FileKind;
  lines: SourceLine[];
  /** קטעי טקסט נפרדים עם מיקום (לתוכניות). אם חסר, משתמשים ב-lines */
  segments?: SourceLine[];
  usedOcr: boolean;
  warnings: string[];
}

const MAX_PDF_PAGES = 15;
const MAX_OCR_PAGES = 4;
const MIN_TEXT_CHARS = 20;

interface TextItem { str: string; transform: number[]; width: number; height?: number }
const isTextItem = (item: unknown): item is TextItem =>
  typeof item === 'object' && item !== null && typeof (item as TextItem).str === 'string' && Array.isArray((item as TextItem).transform);

/** ממיר פריטי טקסט של עמוד PDF לאסימונים עם מיקום (ציר y גדל כלפי מטה). */
export function pdfItemsToTokens(items: unknown[], pageOffset = 0): Token[] {
  const tokens: Token[] = [];
  for (const item of items) {
    if (!isTextItem(item) || !item.str.trim()) continue;
    const h = Math.abs(item.transform[3]) || item.height || 10;
    tokens.push({ text: item.str, x0: item.transform[4], x1: item.transform[4] + item.width, y: pageOffset - item.transform[5], h });
  }
  return tokens;
}

async function extractPdf(data: Uint8Array, env: ExtractEnv, mode: OcrMode): Promise<Extracted> {
  const { lib, params } = await env.pdf();
  // pdf.js מעביר את המאגר ל-worker, ולכן נותנים לו עותק
  const task = lib.getDocument({ data: data.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0, ...params });
  let doc: PdfDoc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => undefined);
    throw new UserError('corrupt', 'אי אפשר לפתוח את קובץ ה-PDF. ייתכן שהוא פגום או מוגן בסיסמה. אפשר להזין את הפרטים ידנית.');
  }
  const warnings: string[] = [];
  try {
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    if (doc.numPages > MAX_PDF_PAGES) warnings.push(`נותחו רק ${MAX_PDF_PAGES} העמודים הראשונים מתוך ${doc.numPages}.`);
    const tokens: Token[] = [];
    for (let n = 1; n <= pages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      tokens.push(...pdfItemsToTokens(content.items, n * 10_000));
    }
    const lines = tokensToLines(tokens);
    const chars = lines.reduce((sum, l) => sum + l.text.replace(/\s/g, '').length, 0);
    if (chars >= MIN_TEXT_CHARS) return { kind: 'pdf', lines, segments: tokensToLines(tokens, { splitGap: 2 }), usedOcr: false, warnings };

    // אין שכבת טקסט: מסמך סרוק
    if (!env.ocr || !env.rasterize) {
      warnings.push('המסמך סרוק ואין בו טקסט. זיהוי תווים (OCR) לא זמין כאן, ולכן צריך להזין את הפרטים ידנית.');
      return { kind: 'pdf', lines: [], usedOcr: false, warnings };
    }
    const ocrLines: SourceLine[] = [];
    const ocrPages = Math.min(pages, MAX_OCR_PAGES);
    if (pages > MAX_OCR_PAGES) warnings.push(`המסמך סרוק. זוהו רק ${MAX_OCR_PAGES} העמודים הראשונים.`);
    for (let n = 1; n <= ocrPages; n += 1) {
      const page = await doc.getPage(n);
      const image = await env.rasterize(page, n);
      const found = await env.ocr(image, mode);
      ocrLines.push(...found.map((l) => ({ ...l, y: (l.y ?? 0) + n * 10_000 })));
    }
    warnings.push('המסמך סרוק והטקסט זוהה אוטומטית (OCR). כדאי לבדוק כל שורה.');
    return { kind: 'pdf', lines: ocrLines, usedOcr: true, warnings };
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** ממיר את ה-HTML ש-mammoth מפיק לשורות, כולל שורות טבלה עם תאים. */
export function htmlToLines(html: string): SourceLine[] {
  const decode = (s: string) =>
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&(\w+);/g, (m, name: string) => ENTITIES[name] ?? m);
  const lines: SourceLine[] = [];
  const pushText = (chunk: string) => {
    for (const part of chunk.split(/<\/(?:p|h\d|li|div)>|<br\s*\/?>/i)) {
      const text = normalizeText(decode(part));
      if (text) lines.push({ text });
    }
  };
  let last = 0;
  const tableRe = /<table[\s\S]*?<\/table>/gi;
  for (let m = tableRe.exec(html); m; m = tableRe.exec(html)) {
    pushText(html.slice(last, m.index));
    last = m.index + m[0].length;
    for (const row of m[0].match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = (row.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map((c) => normalizeText(decode(c)));
      if (cells.some(Boolean)) lines.push({ text: cells.join(' '), cells });
    }
  }
  pushText(html.slice(last));
  return lines;
}

function rowsToLines(rows: string[][]): SourceLine[] {
  return rows
    .map((row) => row.map((c) => normalizeText(String(c ?? ''))))
    .filter((row) => row.some(Boolean))
    .map((cells) => ({ text: cells.filter(Boolean).join(' '), cells }));
}

/** מחלץ שורות טקסט מקובץ שהועלה. זורק UserError עם הודעה ברורה כשהקובץ לא מתאים. */
export async function extractLines(data: Uint8Array, env: ExtractEnv, mode: OcrMode = 'text'): Promise<Extracted> {
  const kind = validateUpload(data, { forAnalysis: true });
  const noOcr = 'זיהוי תווים (OCR) לא זמין כאן. אפשר להזין את הפרטים ידנית.';
  try {
    switch (kind) {
      case 'pdf':
        return await extractPdf(data, env, mode);
      case 'docx':
        return { kind, lines: htmlToLines(await env.docxToHtml(data)), usedOcr: false, warnings: [] };
      case 'xlsx':
      case 'xls':
        return { kind, lines: rowsToLines(await env.sheetRows(data)), usedOcr: false, warnings: [] };
      case 'csv': {
        const text = new TextDecoder('utf-8').decode(data).replace(/^\ufeff/, '');
        // טבלה: רוב השורות עם אותו מספר מפרידים. פסיקים בתוך משפטים ("7,300 ש"ח, כולל...") אינם טבלה
        const rows = text.split(/\r?\n/).filter((l) => l.trim());
        const counts = new Map<string, number>();
        for (const row of rows) {
          // "7,300 ש"ח" הוא סכום ולא שני תאים
          const bare = row.replace(/\d{1,3}(,\d{3})+\s*(ש"ח|₪)/g, '0');
          for (const d of [',', ';', '\t']) {
            const n = bare.split(d).length - 1;
            if (n >= 2 && !(d === ',' && /, /.test(bare))) counts.set(`${d}${n}`, (counts.get(`${d}${n}`) ?? 0) + 1);
          }
        }
        const tabular = Math.max(0, ...counts.values()) >= Math.max(2, rows.length * 0.4);
        const lines = tabular ? rowsToLines(await env.sheetRows(text)) : text.split(/\r?\n/).map((t) => ({ text: normalizeText(t) })).filter((l) => l.text);
        return { kind, lines, usedOcr: false, warnings: [] };
      }
      case 'heic': {
        if (!env.heicToJpeg || !env.ocr) return { kind, lines: [], usedOcr: false, warnings: [noOcr] };
        const lines = await env.ocr(await env.heicToJpeg(data), mode);
        return { kind, lines, usedOcr: true, warnings: ['הטקסט זוהה אוטומטית מתמונה (OCR). כדאי לבדוק כל שורה.'] };
      }
      case 'png':
      case 'jpeg':
      case 'webp': {
        if (!env.ocr) return { kind, lines: [], usedOcr: false, warnings: [noOcr] };
        return { kind, lines: await env.ocr(data, mode), usedOcr: true, warnings: ['הטקסט זוהה אוטומטית מתמונה (OCR). כדאי לבדוק כל שורה.'] };
      }
      default:
        throw new UserError('unsupported', 'סוג הקובץ לא נתמך.');
    }
  } catch (err) {
    if (err instanceof UserError) throw err;
    const wrapped = new UserError('corrupt', 'לא הצלחנו לקרוא את הקובץ. ייתכן שהוא פגום. אפשר להזין את הפרטים ידנית.');
    wrapped.cause = err;
    throw wrapped;
  }
}

export interface QuoteAnalysis extends Extracted { quote: ParsedQuote }
export interface PlanAnalysis extends Extracted { rooms: PlanRoom[] }

export async function analyzeQuoteFile(data: Uint8Array, env: ExtractEnv): Promise<QuoteAnalysis> {
  const extracted = await extractLines(data, env);
  const quote = parseQuoteLines(extracted.lines);
  const warnings = [...extracted.warnings];
  if (quote.lines.length === 0) warnings.push('לא זוהו שורות מחיר בקובץ. אפשר להוסיף אותן ידנית.');
  return { ...extracted, warnings, quote };
}

export async function analyzePlanFile(data: Uint8Array, env: ExtractEnv): Promise<PlanAnalysis> {
  const extracted = await extractLines(data, env, 'plan');
  const rooms = parsePlanLines(extracted.segments ?? extracted.lines);
  const warnings = [...extracted.warnings];
  if (rooms.length === 0) warnings.push('לא זוהו חדרים בתוכנית. אפשר להוסיף חדרים ידנית.');
  return { ...extracted, warnings, rooms };
}

export { detectFileKind };
