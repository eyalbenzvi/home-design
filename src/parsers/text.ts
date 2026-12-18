// ניתוח דטרמיניסטי של טקסט: הצעות מחיר ותוכניות בית. בלי AI ובלי רשת.
import { addDays, approxEqual, round } from '../lib/calc';

export interface SourceLine {
  text: string;
  /** תאים, כשהמקור הוא טבלה (XLSX, CSV, טבלת DOCX) */
  cells?: string[];
  /** ביטחון OCR באחוזים, אם רלוונטי */
  confidence?: number;
  x?: number;
  y?: number;
}

export interface ParsedLine {
  description: string;
  qty: number | null;
  unitPrice: number | null;
  total: number | null;
  confidence: number;
  needsReview: boolean;
}

export interface ParsedQuote {
  supplier: string;
  date: string | null;
  validUntil: string | null;
  vatMode: 'included' | 'excluded' | 'unknown';
  vatRate: number | null;
  lines: ParsedLine[];
  subtotal: number | null;
  /** הנחה כללית על ההצעה, כמספר חיובי */
  discount: number | null;
  vatAmount: number | null;
  total: number | null;
  terms: { installation: boolean; delivery: boolean; warranty: boolean };
}

export const LOW_CONFIDENCE = 0.7;

export function normalizeText(text: string): string {
  let t = text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  // PDF עם גופן עברי ישן: אותיות בקידוד Windows-1255 שפוענחו כ-Latin-1 (למשל "ð" במקום "נ")
  if (/[\u05d0-\u05ea]/.test(t) && /[\u00e0-\u00fa]/.test(t)) {
    t = t.replace(/[\u00e0-\u00fa]/g, (c) => String.fromCharCode(0x05d0 + c.charCodeAt(0) - 0xe0));
  }
  return t
    .replace(/[״“”„]/g, '"')
    .replace(/[׳’‘`]/g, "'")
    .replace(/[\u00a0\t]/g, ' ')
    // ראשי תיבות שהתפרקו בחילוץ: מע " מ → מע"מ
    .replace(/([א-ת])\s"\s([א-ת])(?![א-ת])/g, '$1"$2')
    .replace(/\s+/g, ' ')
    .trim();
}

// סה"כ ומע"מ כפי שהם יוצאים גם מ-OCR: עם גרשיים, בלי, או עם שני יודים במקומם
const SUM = `(?:סה["'י]{0,2}כ|סך\\s*הכו?ל)`;
const VAT = `(?:מע["'י]{0,2}מ|n"yn)`;
const CURRENCY = `(?:ש"?ח|₪|שקל(?:ים)?|nis)`;
const RE = {
  total: new RegExp(`(${SUM}\\s*(לתשלום|לחיוב|כולל\\s*${VAT}|סופי|כללי)|^\\s*לתשלום|סכום\\s*לתשלום|(עלות|מחיר)\\s*כולל(ת)?\\s.*כולל\\s*${VAT}|grand\\s*total|total\\s*(due|incl))`, 'i'),
  subtotal: new RegExp(`(סיכום\\s*ביניים|סכום\\s*ביניים|${SUM}\\s*ביניים|${SUM}\\s*(חייב\\s*ב|לפני\\s*|ללא\\s*|לא\\s*כולל\\s*)${VAT}|(עלות|מחיר)\\s*כולל(ת)?\\s.*לפני\\s*${VAT}|sub\\s*-?total)`, 'i'),
  vatLine: new RegExp(`(^|[\\s:%])${VAT}|vat`, 'i'),
  bareSum: new RegExp(`^\\s*${SUM}|^\\s*total`, 'i'),
  discount: /(^|\s)הנחה\s*[:-]?\s/,
  afterDiscount: /לאחר\s*ה?הנחה/,
  vatExcluded: new RegExp(`(לא\\s*כולל(ים|ת)?|אינ[םון]\\s*כולל(ים|ת)?|ללא|בתוספת|לפני|\\+)\\s*${VAT}`),
  vatIncluded: new RegExp(`כולל(ים|ת)?\\s*${VAT}`),
  header: new RegExp(`(כמות|מחיר|תי?אור|פריט|פירוט|מק"ט|יחידה|עלות|סכום|${SUM}|qty|price|description|amount)`, 'gi'),
  // שורות עם מזהים ופרטי קשר, שאינן שורות מחיר גם כשיש בהן מספרים
  notRow: /(טלפון|טל['.:]|נייד|פקס|ח\.?\s?פ|עוסק|מס['.]?\s*תיק|מספר\s*(תיק|דירה|בי?ניין|הזמנה|לקוח)|מס['.]\s*דייר|כתובת|מיקוד|עמוד|ת\.?\s?ד\.?|@|www\.)/,
  bullet: /^[●•▪■*◦-]\s/,
  chapterSum: /(לפרק|לסעיף|לקומה|חלקי)/,
  unitToken: /^(מ"ר|מ"א|מטר|יח'?|יחידות|קומפלט|ק"ג)$/,
};

const TERM_RE = {
  installation: /(התקנה|התקנת|הרכבה|install)/i,
  delivery: /(משלוח|הובלה|אספקה|delivery|shipping)/i,
  warranty: /(אחריות|warranty)/i,
};
const NEGATION = /(לא\s*כולל(ים|ת)?|ללא|בלי|אינ[הוםן]\s*כולל(ים|ת)?|not\s*includ)/i;

/** ממיר טקסט של מספר ("1,250.50", "₪900") למספר, או null. */
export function parseNumber(token: string): number | null {
  const t = token.replace(/[₪$€|[\]]/g, '').replace(/^\((.*)\)$/, '$1').trim();
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t)) return null;
  const value = Number(t.replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

const stripCurrency = (text: string) => text.replace(new RegExp(`${CURRENCY}(?![א-ת])`, 'gi'), ' ').replace(/₪/g, ' ');

/** מוציא את המספרים העצמאיים בשורה, לפי סדר הקריאה. אחוזים ותאריכים לא נספרים. */
export function numbersIn(text: string): { value: number; token: string; index: number }[] {
  const out: { value: number; token: string; index: number }[] = [];
  stripCurrency(text).split(' ').forEach((token, index) => {
    if (!token || token.endsWith('%')) return;
    const value = parseNumber(token.replace(/[:;]$/, ''));
    if (value !== null) out.push({ value, token, index });
  });
  return out;
}

/** סכום כסף בשורת סיכום: מעדיף מספר שצמוד לסימן מטבע, ומתעלם ממספר שאחריו יחידת מידה. */
function moneyAmount(text: string): number | null {
  const clean = text.replace(/\d+(\.\d+)?\s*%/g, ' ');
  const tagged = [...clean.matchAll(new RegExp(`(?:₪\\s*(-?[\\d,]+(?:\\.\\d+)?))|(?:(-?[\\d,]+(?:\\.\\d+)?)\\s*(?:₪|ש"?ח(?![א-ת])))`, 'g'))]
    .map((m) => parseNumber(m[1] ?? m[2]))
    .filter((v): v is number => v !== null);
  if (tagged.length) return tagged[tagged.length - 1];
  const plain = clean.replace(/[\d,.]+\s*(מטרים|מטר|מ"ר|מ"א|יח'|יחידות|ימים|יום|חודשים|שנים|שנה|ס"מ|מ"מ)(?![א-ת])/g, ' ');
  const nums = numbersIn(plain);
  return nums.length ? nums[nums.length - 1].value : null;
}

/** מזהה תאריך בטקסט ומחזיר YYYY-MM-DD. תומך ב-d/m/yyyy, d.m.yy, d-m-yyyy וב-yyyy-mm-dd. */
export function findDate(text: string): string | null {
  const iso = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return toISO(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const m = text.match(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/);
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return toISO(year, Number(m[2]), Number(m[1]));
}

function toISO(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

type Role = 'qty' | 'unit' | 'total';
interface Header { roles: Role[]; hasQty: boolean }

function parseHeader(text: string): Header {
  const found: { role: Role; index: number }[] = [];
  const qty = text.search(/כמות|qty|quantity/i);
  const unit = text.search(/מחיר(\s*ל?יח(ידה|'))?|unit\s*price|price/i);
  const total = text.search(new RegExp(`${SUM}|סכום|עלות|total|amount`, 'i'));
  if (qty >= 0) found.push({ role: 'qty', index: qty });
  if (unit >= 0) found.push({ role: 'unit', index: unit });
  if (total >= 0 && total !== unit) found.push({ role: 'total', index: total });
  return { roles: found.sort((a, b) => a.index - b.index).map((f) => f.role), hasQty: qty >= 0 };
}

function cellRole(cell: string): Role | 'desc' | null {
  if (/כמות|qty|quantity/i.test(cell)) return 'qty';
  if (new RegExp(`${SUM}|סכום|total|amount`, 'i').test(cell)) return 'total';
  if (/מחיר|עלות|price/i.test(cell)) return 'unit';
  if (/תי?אור|פריט|פירוט|מוצר|description|item/i.test(cell)) return 'desc';
  return null;
}

const mathOk = (q: number, u: number, t: number) => approxEqual(round(q * u, 2), t);
/** מספר שנראה כמו סכום כסף ולא כמו מספר סידורי, כמות או מזהה. */
const moneyLike = (n: { value: number; token: string }) =>
  n.value >= 10 && n.value < 1e7 && (n.value >= 100 || /[.,]/.test(n.token));

function buildLine(description: string, qty: number | null, unitPrice: number | null, total: number | null, base: number, ocr?: number): ParsedLine {
  let confidence = base;
  if (qty !== null && unitPrice !== null && total !== null && !mathOk(qty, unitPrice, total)) confidence = Math.min(confidence, 0.5);
  if (ocr !== undefined) confidence = Math.min(confidence, ocr / 100);
  if (!description) confidence = Math.min(confidence, 0.5);
  confidence = round(confidence, 2);
  return { description, qty, unitPrice, total, confidence, needsReview: confidence < LOW_CONFIDENCE };
}

interface RowContext { header: Header | null; ocr?: number; fixDecimals: boolean }

function rowFromText(text: string, ctx: RowContext): ParsedLine | null {
  // סוגריים מכילים הערות ("עד 3,000 ש"ח"), לא מחירים של השורה
  const noParens = text.replace(/\([^)]*\)/g, ' ');
  const tokens = stripCurrency(noParens).replace(/[|[\]]/g, ' ').split(' ').filter(Boolean);
  let base = 1;
  if (ctx.fixDecimals) {
    // OCR שהשמיט את הנקודה העשרונית: "13,70000" או "62000" במסמך שבו כל הסכומים עם שתי ספרות אחרי הנקודה
    tokens.forEach((token, i) => {
      const m = token.match(/^(\d{1,3}(?:,\d{3})*|\d{3,})(\d{2})$/);
      if (m && (token.includes(',') ? /^\d{1,3},\d{5}$/.test(token) : token.length >= 5 && token.endsWith('00'))) {
        tokens[i] = `${m[1]}.${m[2]}`;
        base = 0.6;
      }
    });
  }
  let nums = numbersIn(tokens.join(' ')).filter((n) => n.value < 1e7);
  if (!/[A-Za-zא-ת]/.test(text) || nums.length === 0) return null;
  // מספר שורה בתחילת הטבלה ("1", "2.") אינו חלק מהחשבון
  const rowNumber = nums.length >= 4 && nums[0].index === 0 && Number.isInteger(nums[0].value) && nums[0].value < 200;
  if (rowNumber) nums = nums.slice(1);
  const roles = ctx.header?.roles ?? [];
  const order = roles.length === 3 ? roles : (['qty', 'unit', 'total'] as Role[]);
  let used = nums.slice(-3);
  let qty: number | null = null;
  let unitPrice: number | null = null;
  let total: number | null = null;
  // טופס הזמנה: "2.10 מ"ר 0 160 10 302 302". הכמות לפני יחידת המידה, והסכום הוא המספר האחרון
  const unitAt = ctx.header?.hasQty ? tokens.findIndex((t, i) => i > 0 && RE.unitToken.test(t) && parseNumber(tokens[i - 1]) !== null) : -1;
  const afterUnit = unitAt > 0 ? nums.filter((n) => n.index > unitAt) : [];
  let matched = false;
  const drop = new Set<number>();
  if (used.length === 3) {
    const v = used.map((u) => u.value);
    const declared = Object.fromEntries(order.map((role, i) => [role, v[i]])) as Record<Role, number>;
    if (mathOk(declared.qty, declared.unit, declared.total)) {
      ({ qty, unit: unitPrice, total } = declared);
      matched = true;
    } else {
      // סדר העמודות לפעמים מתהפך בחילוץ מ-PDF או ב-OCR: מחפשים סידור שבו החשבון מסתדר
      const perms = [[1, 0, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1], [0, 2, 1]];
      const hit = perms.find(([a, b, c]) => mathOk(v[a], v[b], v[c]));
      if (hit) {
        const [a, b, c] = hit;
        // הכמות היא בדרך כלל המספר הקטן מבין השניים
        [qty, unitPrice] = v[a] <= v[b] || !Number.isInteger(v[b]) ? [v[a], v[b]] : [v[b], v[a]];
        total = v[c];
        base = Math.min(base, 0.85);
        matched = true;
      } else if (roles.length === 3 && afterUnit.length < 2) {
        // יש כותרת מלאה והחשבון לא מסתדר: מציגים לפי סדר העמודות ומסמנים לבדיקה
        ({ qty, unit: unitPrice, total } = declared);
        matched = true;
      }
    }
  }
  if (!matched) {
    if (!ctx.header) return null; // מחוץ לטבלה מזהים רק שורות שהחשבון בהן מסתדר
    const money = nums.filter(moneyLike);
    const last2 = nums.slice(-2);
    if (afterUnit.length >= 2) {
      const qtyToken = nums.find((n) => n.index === unitAt - 1);
      const last = afterUnit[afterUnit.length - 1];
      if (!qtyToken || last.value === 0) return null;
      [qty, total] = [qtyToken.value, last.value];
      used = [qtyToken, ...afterUnit];
      drop.add(unitAt);
      base = Math.min(base, 0.5);
    } else if (ctx.header.hasQty && nums.length === 2 && last2[0].value <= last2[1].value && moneyLike(last2[1])) {
      [qty, total] = [last2[0].value, last2[1].value];
      used = last2;
      base = Math.min(base, 0.6);
    } else if (ctx.header.hasQty && nums.length === 1 && money.length === 1 && nums[0].index === tokens.length - 1 && nums[0].value >= 100) {
      // שורה בטבלה שיש בה רק מחיר בסופה ("הובלה 350")
      [qty, total] = [1, nums[0].value];
      used = nums;
      base = Math.min(base, 0.5);
    } else if (!ctx.header.hasQty && money.length > 0) {
      // טבלה בלי עמודת כמות: הסכום הגדול ביותר הוא המחיר, והכמות 1
      const top = money.reduce((x, y) => (y.value > x.value ? y : x));
      [qty, unitPrice, total] = [1, top.value, top.value];
      used = [top];
      base = Math.min(base, nums.length === 1 ? 0.85 : 0.5);
    } else {
      return null;
    }
  }
  if (qty === 0 && (total ?? 0) === 0) return null; // שורות אפס אינן מעניינות
  used.forEach((u) => drop.add(u.index));
  if (rowNumber) drop.add(0);
  const description = tokens
    .filter((_, i) => !drop.has(i))
    .join(' ')
    .replace(/^[\s.|:+-]+|[\s.|:+-]+$/g, '')
    .trim();
  return buildLine(description, qty, unitPrice, total, base, ctx.ocr);
}

/** שורה בסגנון מייל: "ארון נעליים, גימור לכה - 7,300 ש"ח + מע"מ". */
function rowFromPriceTail(text: string, ocr?: number): ParsedLine | null {
  const m = text.match(new RegExp(`^(.{4,}?)\\s*[-–:]\\s*(₪\\s*)?((?:\\d{1,3}(?:,\\d{3})+|\\d{3,})(?:\\.\\d+)?)\\s*(${CURRENCY})?\\s*(\\+\\s*${VAT}|(?:לא\\s*)?כולל\\s*${VAT}|לפני\\s*${VAT})?[.\\s]*$`, 'i'));
  if (!m || !(m[2] || m[4] || m[5])) return null;
  if (!/[א-תA-Za-z]{2,}/.test(m[1]) || RE.notRow.test(m[1]) || /^(הערה|הערות)/.test(m[1])) return null;
  const amount = parseNumber(m[3]);
  if (amount === null) return null;
  return buildLine(m[1].replace(/[\s,;-]+$/, ''), 1, amount, amount, 0.8, ocr);
}

function rowFromCells(cells: string[], map: Record<number, Role | 'desc'>, ocr?: number): ParsedLine | null {
  let description = '';
  const v: Partial<Record<Role, number | null>> = {};
  cells.forEach((cell, i) => {
    const role = map[i];
    if (role === 'desc') description = normalizeText(cell);
    else if (role) v[role] = parseNumber(stripCurrency(normalizeText(cell)).trim());
  });
  if (!description) description = normalizeText(cells.find((c, i) => !map[i] && /[A-Za-zא-ת]/.test(c)) ?? '');
  const hasQtyCol = Object.values(map).includes('qty');
  const qty = v.qty ?? (hasQtyCol ? null : 1);
  let unitPrice = v.unit ?? null;
  let total = v.total ?? null;
  if (!description || (unitPrice === null && total === null)) return null;
  // טבלה עם עמודת מחיר אחת בלבד
  if (!hasQtyCol && total === null) total = unitPrice;
  if (!hasQtyCol && unitPrice === null) unitPrice = total;
  const complete = qty !== null && unitPrice !== null && total !== null;
  return buildLine(description, qty, unitPrice, total, complete ? 1 : 0.6, ocr);
}

const SUPPLIER_LABEL = /^(שם\s*ה?ספק|ספק|מאת|שם\s*ה?עסק|חברה|supplier|from)\s*[:-]\s*(.+)$/i;
const NOT_SUPPLIER = /(^[\d●•▪■*-]|הצעת\s*מחיר|בעלים|דייר|חתימה|מספר|מס'|פרויקט|שלום|בברכה|תאריך|לכבוד|לקוח|כתובת|quote|quotation|עמוד|טלפון|טל['.:]|נייד|ח\.?\s?פ|עוסק|תמחור|מחירי|מהדורה|@|:$)/i;

/** מנתח הצעת מחיר מתוך שורות טקסט. לעולם לא זורק: מחזיר את מה שהצליח לזהות. */
export function parseQuoteLines(source: SourceLine[]): ParsedQuote {
  const lines = source
    .map((l) => ({ ...l, text: normalizeText(l.cells ? l.cells.join(' ') : l.text) }))
    .filter((l) => l.text.length > 0);

  const result: ParsedQuote = {
    supplier: '', date: null, validUntil: null, vatMode: 'unknown', vatRate: null, lines: [],
    subtotal: null, discount: null, vatAmount: null, total: null, terms: { installation: false, delivery: false, warranty: false },
  };
  // רוב הסכומים במסמך עם שתי ספרות אחרי הנקודה: סימן שב-OCR מספר כמו "55000" הוא 550.00
  const decimalStyle = lines.filter((l) => l.confidence !== undefined && /\d\.\d\d(?!\d)/.test(l.text)).length >= 3;
  let header: Header | null = null;
  let cellMap: Record<number, Role | 'desc'> | null = null;
  let everHeader = false;
  let validDays: number | null = null;
  let fallbackSupplier = '';
  let fallbackDate: string | null = null;
  let sawExcluded = false;
  let sawIncluded = false;
  let pendingText = '';
  const bareSums: number[] = [];
  let pendingSum: 'subtotal' | 'total' | 'bare' | null = null;
  let afterRegards = false;
  let lineNo = 0;
  let signature = '';
  const setIfPositive = (key: 'subtotal' | 'total' | 'vatAmount', amount: number | null) => {
    if (amount !== null && amount > 0) result[key] = amount;
    return amount !== null;
  };

  for (const line of lines) {
    const text = line.text;
    lineNo += 1;

    for (const key of ['installation', 'delivery', 'warranty'] as const) {
      const m = text.match(TERM_RE[key]);
      // שלילה נחשבת רק באותו משפט: "לא כולל התקנה. משלוח חינם" שולל התקנה אבל לא משלוח
      if (m && !NEGATION.test(text.slice(0, m.index).split(/[.;!?]/).pop() ?? '')) result.terms[key] = true;
    }
    if (RE.vatExcluded.test(text)) sawExcluded = true;
    else if (RE.vatIncluded.test(text)) sawIncluded = true;
    const rate = text.match(new RegExp(`${VAT}[^\\d%]{0,6}(\\d{1,2}(\\.\\d+)?)\\s*%|(\\d{1,2}(\\.\\d+)?)\\s*%\\s*${VAT}`));
    if (rate) result.vatRate = Number(rate[1] ?? rate[3]) / 100;

    const labelled = text.match(SUPPLIER_LABEL);
    if (labelled && !result.supplier) {
      result.supplier = labelled[2].trim();
      continue;
    }
    if (/(תוקף|בתוקף|valid)/i.test(text)) {
      const d = findDate(text);
      const days = text.match(/(\d{1,3})\s*(ימים|יום|ימי|days)/i);
      if (d) result.validUntil = d;
      else if (days) validDays = Number(days[1]);
      continue;
    }
    const dateHere = findDate(text);
    if (dateHere) {
      if (/(תאריך|date)/i.test(text) && !result.date) result.date = dateHere;
      else if (!fallbackDate) fallbackDate = dateHere;
      if (numbersIn(text).length < 2) continue;
    }

    // כותרת טבלה (יכולה לחזור בכל פרק של המסמך)
    const headerHits = new Set((text.match(RE.header) ?? []).map((h) => h.toLowerCase())).size;
    const words = text.split(' ').length;
    const titleLine = /(הצע[הת]|עבור|מצורף)/.test(text);
    if (headerHits >= 2 && numbersIn(text).length === 0 && !titleLine && headerHits / words >= 0.25 && (line.cells !== undefined || headerHits >= 3 || !RE.bareSum.test(text))) {
      header = parseHeader(text);
      everHeader = true;
      pendingText = '';
      cellMap = null;
      if (line.cells) {
        const map: Record<number, Role | 'desc'> = {};
        line.cells.forEach((cell, i) => {
          const role = cellRole(normalizeText(cell));
          if (role && !Object.values(map).includes(role)) map[i] = role;
        });
        if (Object.keys(map).length >= 2) cellMap = map;
      }
      continue;
    }

    // שורות סיכום. כל אחת מהן סוגרת את הטבלה הנוכחית
    let summary = true;
    if (pendingSum && moneyAmount(text) !== null && words <= 6) {
      // "סה"כ עלות העבודה:" ובשורה הבאה "21,500 ₪ + מע"מ"
      const amount = moneyAmount(text) ?? 0;
      if (pendingSum === 'bare') bareSums.push(amount);
      else setIfPositive(pendingSum, amount);
      pendingSum = null;
    } else if (RE.bareSum.test(text) && RE.chapterSum.test(text)) {
      /* סיכום של פרק בתוך המסמך: לא הסכום הכולל */
    } else if (RE.afterDiscount.test(text)) {
      /* הסכום שלאחר ההנחה נגזר מסיכום הביניים ומההנחה */
    } else if (RE.discount.test(text) && numbersIn(text).length <= 1) {
      const amount = moneyAmount(text.replace(/-(?=[\d₪])/g, ''));
      if (amount !== null && amount > 0) result.discount = amount;
    } else if (RE.subtotal.test(text)) {
      summary = setIfPositive('subtotal', moneyAmount(text));
      if (!summary) pendingSum = 'subtotal';
    } else if (RE.total.test(text)) {
      summary = setIfPositive('total', moneyAmount(text));
      if (!summary) pendingSum = 'total';
    } else if (RE.vatLine.test(text) && !RE.bareSum.test(text) && !RE.vatIncluded.test(text) && !RE.vatExcluded.test(text) && numbersIn(text).length <= 2) {
      summary = setIfPositive('vatAmount', moneyAmount(text));
    } else if (RE.bareSum.test(text) && numbersIn(text).length <= 2 && !RE.vatIncluded.test(text)) {
      const amount = moneyAmount(text);
      if (amount !== null && amount > 0) bareSums.push(amount);
      else if (amount === null && numbersIn(text).length === 0) pendingSum = 'bare';
    } else {
      summary = false;
    }
    if (summary) {
      header = null;
      cellMap = null;
      pendingText = '';
      continue;
    }
    if (header && RE.bullet.test(text)) header = null; // רשימת תנאים אחרי הטבלה

    // שורות מחיר
    if (!RE.notRow.test(text)) {
      const ctx: RowContext = { header, ocr: line.confidence, fixDecimals: decimalStyle && line.confidence !== undefined };
      const row = (line.cells && cellMap ? rowFromCells(line.cells, cellMap, line.confidence) : rowFromText(text, ctx)) ?? (header ? null : rowFromPriceTail(text, line.confidence));
      if (row) {
        // תיאור שנשבר לשורה שמעל שורת המספרים
        if ((row.needsReview || row.description.split(' ').filter((w) => w.length > 1).length < 2) && pendingText) {
          row.description = `${pendingText} ${row.description}`.trim();
          if (row.confidence >= LOW_CONFIDENCE && row.qty !== null && row.unitPrice !== null && row.total !== null) row.needsReview = false;
        }
        pendingText = '';
        result.lines.push(row);
        continue;
      }
    }
    pendingText = header && /[א-תA-Za-z]{2,}/.test(text) ? text.replace(/[\s|.]+$/, '') : '';

    if (afterRegards && !signature && /[A-Za-zא-ת]{2,}/.test(text) && numbersIn(text).length === 0 && text.length <= 45) signature = text;
    if (/^בברכה/.test(text)) afterRegards = true;
    if (!fallbackSupplier && !everHeader && lineNo <= 6 && /[A-Za-zא-ת]{2,}/.test(text) && !NOT_SUPPLIER.test(text) && numbersIn(text).length < 2 && text.length <= 45) {
      fallbackSupplier = text.replace(/[:|]+$/, '').trim();
    }
  }

  if (!result.supplier) result.supplier = fallbackSupplier || signature;
  if (!result.date) result.date = fallbackDate;
  if (!result.validUntil && validDays !== null && result.date) result.validUntil = addDays(result.date, validDays);

  // "סה"כ" בלי תוספת: סיכום ביניים אם יש אחריו מע"מ וסכום סופי, אחרת הסכום הסופי
  if (bareSums.length) {
    if (result.total === null && result.subtotal === null && bareSums.length >= 2 && result.vatAmount !== null) {
      result.subtotal = bareSums[0];
      result.total = bareSums[bareSums.length - 1];
    } else if (result.total === null) {
      result.total = bareSums[bareSums.length - 1];
    }
  }

  if (result.vatAmount !== null || sawExcluded) result.vatMode = 'excluded';
  else if (sawIncluded) result.vatMode = 'included';
  return result;
}

export function parseQuoteText(text: string): ParsedQuote {
  return parseQuoteLines(text.split(/\r?\n/).map((t) => ({ text: t })));
}

// ---------- תוכניות בית ----------

export interface PlanRoom {
  name: string;
  type: string;
  width: number | null;
  length: number | null;
  area: number | null;
}

const ROOM_LABELS: { re: RegExp; type: string }[] = [
  { re: /(חדר|ח\.)\s*שינה(\s*הורים|\s*\d(?![\d.,]|\s*([xX×*]|על)))?|יחידת\s*הורים/, type: 'חדר שינה' },
  { re: /(חדר|ח\.)\s*ילדים(\s*\d(?![\d.,]|\s*([xX×*]|על)))?/, type: 'חדר ילדים' },
  { re: /(חדר|ח\.)\s*עבודה|משרד/, type: 'חדר עבודה' },
  { re: /סלון|חדר\s*מגורים/, type: 'סלון' },
  { re: /מטבח/, type: 'מטבח' },
  { re: /מקלחת|אמבטיה|(חדר|ח\.)\s*רחצה/, type: 'מקלחת' },
  { re: /שירותים/, type: 'שירותים' },
  { re: /מרפסת/, type: 'מרפסת' },
  { re: /מחסן/, type: 'מחסן' },
  { re: /ממ"?ד|פינת\s*אוכל|מבואה|כניסה|מסדרון|חדר\s*כביסה/, type: 'אחר' },
];

const DIM_RE = /(\d+(?:\.\d+)?)\s*(?:[xX×*]|על)\s*(\d+(?:\.\d+)?)/;
const AREA_RE = /(\d+(?:\.\d+)?)\s*(?:מ"?ר|מ²|m2|m²|sqm)/i;

/** ממיר מידה למטרים: עד 30 נחשב מטרים, עד 3000 סנטימטרים, מעבר לזה מילימטרים. */
export function toMeters(value: number): number {
  if (value <= 30) return round(value, 3);
  if (value <= 3000) return round(value / 100, 3);
  return round(value / 1000, 3);
}

/** צלע סבירה של חדר, במטרים. */
const roomSide = (m: number) => m >= 0.5 && m <= 30;

/** מחלץ חדרים ומידות מטקסט של תוכנית. כל מידה משויכת לכותרת החדר הקרובה אליה. */
export function parsePlanLines(source: SourceLine[]): PlanRoom[] {
  const lines = source.map((l, i) => ({ text: normalizeText(l.text), x: l.x ?? 0, y: l.y ?? i * 10 })).filter((l) => l.text);
  type Found = PlanRoom & { x: number; y: number };
  const rooms: Found[] = [];
  const facts: { x: number; y: number; dims?: [number, number]; area?: number; owner?: number }[] = [];

  for (const line of lines) {
    let rest = line.text;
    let labelIndex: number | undefined;
    for (const label of ROOM_LABELS) {
      const m = rest.match(label.re);
      if (m) {
        rooms.push({ name: m[0].replace(/\s+/g, ' ').trim(), type: label.type, width: null, length: null, area: null, x: line.x, y: line.y });
        labelIndex = rooms.length - 1;
        rest = rest.replace(m[0], ' ');
        break;
      }
    }
    const area = rest.match(AREA_RE);
    if (area) {
      // שטח חדר סביר: מספר גדול יותר הוא כנראה טעות זיהוי או שטח הבית כולו
      if (Number(area[1]) >= 1 && Number(area[1]) <= 150) facts.push({ x: line.x, y: line.y, area: Number(area[1]), owner: labelIndex });
      rest = rest.replace(area[0], ' ');
    }
    const dims = rest.match(DIM_RE);
    if (dims) {
      const pair: [number, number] = [toMeters(Number(dims[1])), toMeters(Number(dims[2]))];
      if (pair.every(roomSide)) facts.push({ x: line.x, y: line.y, dims: pair, owner: labelIndex });
    } else if (/(^|\s)[xX×*](\s|$)/.test(rest)) {
      // בטקסט מימין לשמאל הסימן x יכול להופיע אחרי שני המספרים ("350 400 x")
      const nums = numbersIn(rest.replace(/(^|\s)[xX×*](\s|$)/g, ' ')).map((n) => n.value);
      if (nums.length === 2 && nums.map(toMeters).every(roomSide)) facts.push({ x: line.x, y: line.y, dims: [toMeters(nums[0]), toMeters(nums[1])], owner: labelIndex });
    }
  }

  for (const fact of facts) {
    let owner = fact.owner;
    if (owner === undefined) {
      let best = Infinity;
      rooms.forEach((room, i) => {
        const taken = fact.dims ? room.width !== null : room.area !== null;
        if (taken) return;
        // כותרת שמעל המידה (או באותה שורה) עדיפה במקצת על כותרת שמתחתיה
        const d = Math.hypot(room.x - fact.x, room.y - fact.y) + (room.y > fact.y ? 0.5 : 0);
        if (d < best) { best = d; owner = i; }
      });
    }
    if (owner === undefined) continue;
    const room = rooms[owner];
    if (fact.dims && room.width === null) [room.width, room.length] = fact.dims;
    if (fact.area !== undefined && room.area === null) room.area = fact.area;
  }

  // שמות כפולים מקבלים מספר רץ
  const counts = new Map<string, number>();
  return rooms.map(({ x: _x, y: _y, ...room }) => {
    const n = (counts.get(room.name) ?? 0) + 1;
    counts.set(room.name, n);
    return n > 1 ? { ...room, name: `${room.name} ${n}` } : room;
  });
}
