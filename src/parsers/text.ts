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
  vatAmount: number | null;
  total: number | null;
  terms: { installation: boolean; delivery: boolean; warranty: boolean };
}

export const LOW_CONFIDENCE = 0.7;

export function normalizeText(text: string): string {
  return text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[״“”„]/g, '"')
    .replace(/[׳’‘`]/g, "'")
    .replace(/[\u00a0\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// סה"כ ומע"מ כפי שהם יוצאים גם מ-OCR: עם גרשיים, בלי, או עם שני יודים במקומם
const SUM = `סה["'י]{0,2}כ`;
const VAT = `מע["'י]{0,2}מ`;
const RE = {
  total: new RegExp(`(${SUM}\\s*(לתשלום|כולל\\s*${VAT}|סופי|כללי)|^\\s*לתשלום|סכום\\s*לתשלום|grand\\s*total|total\\s*(due|incl))`, 'i'),
  subtotal: new RegExp(`(סיכום\\s*ביניים|סכום\\s*ביניים|${SUM}\\s*ביניים|${SUM}\\s*(לפני|ללא|לא\\s*כולל)\\s*${VAT}|sub\\s*-?total)`, 'i'),
  vatLine: new RegExp(`(^|\\s)${VAT}|vat`, 'i'),
  bareSum: new RegExp(`^\\s*${SUM}|^\\s*total`, 'i'),
  vatExcluded: new RegExp(`(לא\\s*כולל(ים|ת)?|אינ[םון]\\s*כולל(ים|ת)?|ללא|בתוספת|לפני|\\+)\\s*${VAT}`),
  vatIncluded: new RegExp(`כולל(ים|ת)?\\s*${VAT}`),
  header: /(כמות|מחיר|תיאור|פריט|יחידה|qty|price|description)/gi,
};

const TERM_RE = {
  installation: /(התקנה|הרכבה|install)/i,
  delivery: /(משלוח|הובלה|אספקה|delivery|shipping)/i,
  warranty: /(אחריות|warranty)/i,
};
const NEGATION = /(לא\s*כולל(ים|ת)?|ללא|בלי|אינ[הוםן]\s*כולל(ים|ת)?|not\s*includ)/i;

/** ממיר טקסט של מספר ("1,250.50", "₪900") למספר, או null. */
export function parseNumber(token: string): number | null {
  const t = token.replace(/[₪$€]/g, '').replace(/^\((.*)\)$/, '$1').trim();
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t)) return null;
  const value = Number(t.replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

/** מוציא את המספרים העצמאיים בשורה, לפי סדר הקריאה. אחוזים ותאריכים לא נספרים. */
export function numbersIn(text: string): { value: number; token: string; index: number }[] {
  const cleaned = text.replace(/ש"?ח|שקל(ים)?|nis/gi, ' ').replace(/₪/g, ' ');
  const out: { value: number; token: string; index: number }[] = [];
  cleaned.split(' ').forEach((token, index) => {
    if (!token || token.endsWith('%')) return;
    const value = parseNumber(token.replace(/[:;]$/, ''));
    if (value !== null) out.push({ value, token, index });
  });
  return out;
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

function headerRoles(text: string): Role[] | null {
  const found: { role: Role; index: number }[] = [];
  const qty = text.search(/כמות|qty|quantity/i);
  const unit = text.search(/מחיר(\s*ל?יח(ידה|'))?|unit\s*price|price/i);
  const total = text.search(new RegExp(`${SUM}|סכום|total|amount`, 'i'));
  if (qty >= 0) found.push({ role: 'qty', index: qty });
  if (unit >= 0) found.push({ role: 'unit', index: unit });
  if (total >= 0 && total !== unit) found.push({ role: 'total', index: total });
  if (found.length < 2) return null;
  return found.sort((a, b) => a.index - b.index).map((f) => f.role);
}

function cellRole(cell: string): Role | 'desc' | null {
  if (/כמות|qty|quantity/i.test(cell)) return 'qty';
  if (new RegExp(`${SUM}|סכום|total|amount`, 'i').test(cell)) return 'total';
  if (/מחיר|price/i.test(cell)) return 'unit';
  if (/תיאור|פריט|מוצר|description|item/i.test(cell)) return 'desc';
  return null;
}

const mathOk = (q: number, u: number, t: number) => approxEqual(round(q * u, 2), t);

function buildLine(description: string, qty: number | null, unitPrice: number | null, total: number | null, base: number, ocr?: number): ParsedLine {
  let confidence = base;
  if (qty !== null && unitPrice !== null && total !== null && !mathOk(qty, unitPrice, total)) confidence = Math.min(confidence, 0.5);
  if (ocr !== undefined) confidence = Math.min(confidence, ocr / 100);
  if (!description) confidence = Math.min(confidence, 0.5);
  confidence = round(confidence, 2);
  return { description, qty, unitPrice, total, confidence, needsReview: confidence < LOW_CONFIDENCE };
}

function rowFromText(text: string, roles: Role[] | null, ocr?: number): ParsedLine | null {
  const tokens = text.replace(/ש"?ח|שקל(ים)?|nis/gi, ' ').replace(/₪/g, ' ').split(' ').filter(Boolean);
  let nums = numbersIn(tokens.join(' '));
  if (!/[A-Za-zא-ת]/.test(text) || nums.length === 0) return null;
  // מספר שורה בתחילת הטבלה ("1", "2.") אינו חלק מהחשבון
  const rowNumber = nums.length >= 4 && nums[0].index === 0 && Number.isInteger(nums[0].value) && nums[0].value < 200;
  if (rowNumber) nums = nums.slice(1);
  const order = roles && roles.length === 3 ? roles : (['qty', 'unit', 'total'] as Role[]);
  const used = nums.slice(-3);
  let qty: number | null;
  let unitPrice: number | null = null;
  let total: number | null;
  let base = 1;
  if (used.length === 3) {
    const byRole = Object.fromEntries(order.map((role, i) => [role, used[i].value])) as Record<Role, number>;
    ({ qty, unit: unitPrice, total } = byRole);
    if (!mathOk(qty, unitPrice, total)) {
      // סדר העמודות לפעמים מתהפך בחילוץ מ-PDF או ב-OCR: מחפשים סידור שבו החשבון מסתדר
      const v = used.map((u) => u.value);
      const perms = [[0, 1, 2], [1, 0, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1], [0, 2, 1]];
      const hit = perms.find(([a, b, c]) => mathOk(v[a], v[b], v[c]));
      if (hit) {
        const [a, b, c] = hit;
        // הכמות היא בדרך כלל המספר הקטן מבין השניים
        [qty, unitPrice] = v[a] <= v[b] || !Number.isInteger(v[b]) ? [v[a], v[b]] : [v[b], v[a]];
        total = v[c];
        base = 0.85;
      } else if (!roles) {
        return null; // בלי כותרת טבלה ובלי חשבון שמסתדר, זו כנראה לא שורת מחיר
      }
    }
  } else if (roles && used.length === 2) {
    [qty, total] = [used[0].value, used[1].value];
    if (roles.includes('unit') && !roles.includes('qty')) [qty, unitPrice] = [1, used[0].value];
    base = 0.6;
  } else if (roles && used.length === 1) {
    [qty, total] = [1, used[0].value];
    unitPrice = total;
    base = 0.5;
  } else {
    return null;
  }
  const drop = new Set(used.map((u) => u.index));
  if (rowNumber) drop.add(0);
  const description = tokens
    .filter((_, i) => !drop.has(i))
    .join(' ')
    .replace(/^[\s.|:-]+|[\s.|:-]+$/g, '')
    .trim();
  return buildLine(description, qty, unitPrice, total, base, ocr);
}

function rowFromCells(cells: string[], map: Record<number, Role | 'desc'>, ocr?: number): ParsedLine | null {
  let description = '';
  const v: Partial<Record<Role, number | null>> = {};
  cells.forEach((cell, i) => {
    const role = map[i];
    if (role === 'desc') description = normalizeText(cell);
    else if (role) v[role] = parseNumber(normalizeText(cell).replace(/\s*(ש"?ח|₪)\s*/g, ''));
  });
  if (!description) description = normalizeText(cells.find((c, i) => !map[i] && /[A-Za-zא-ת]/.test(c)) ?? '');
  const qty = v.qty ?? null;
  const unitPrice = v.unit ?? null;
  const total = v.total ?? null;
  if (!description || (qty === null && unitPrice === null && total === null)) return null;
  const complete = qty !== null && unitPrice !== null && total !== null;
  return buildLine(description, qty, unitPrice, total, complete ? 1 : 0.6, ocr);
}

const lastAmount = (text: string): number | null => {
  const nums = numbersIn(text.replace(/\d+(\.\d+)?\s*%/g, ' '));
  return nums.length ? nums[nums.length - 1].value : null;
};

const SUPPLIER_LABEL = /^(שם\s*ה?ספק|ספק|מאת|שם\s*ה?עסק|חברה|supplier|from)\s*[:-]\s*(.+)$/i;
const NOT_SUPPLIER = /(הצעת\s*מחיר|תאריך|לכבוד|quote|quotation|עמוד|טלפון|ח\.?פ|עוסק)/i;

/** מנתח הצעת מחיר מתוך שורות טקסט. לעולם לא זורק: מחזיר את מה שהצליח לזהות. */
export function parseQuoteLines(source: SourceLine[]): ParsedQuote {
  const lines = source
    .map((l) => ({ ...l, text: normalizeText(l.cells ? l.cells.join(' ') : l.text) }))
    .filter((l) => l.text.length > 0);

  const result: ParsedQuote = {
    supplier: '', date: null, validUntil: null, vatMode: 'unknown', vatRate: null, lines: [],
    subtotal: null, vatAmount: null, total: null, terms: { installation: false, delivery: false, warranty: false },
  };
  let roles: Role[] | null = null;
  let cellMap: Record<number, Role | 'desc'> | null = null;
  let headerSeen = false;
  let totalsStarted = false;
  let validDays: number | null = null;
  let fallbackSupplier = '';
  let fallbackDate: string | null = null;
  let sawExcluded = false;
  let sawIncluded = false;
  const bareSums: number[] = [];

  for (const line of lines) {
    const text = line.text;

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

    // שורות סיכום
    if (RE.subtotal.test(text)) {
      const amount = lastAmount(text);
      if (amount !== null) { result.subtotal = amount; totalsStarted = true; continue; }
    } else if (RE.total.test(text)) {
      const amount = lastAmount(text);
      if (amount !== null) { result.total = amount; totalsStarted = true; continue; }
    } else if (RE.vatLine.test(text) && !RE.bareSum.test(text) && numbersIn(text).length <= 2) {
      const amount = lastAmount(text);
      if (amount !== null && !RE.vatIncluded.test(text) && !RE.vatExcluded.test(text)) {
        result.vatAmount = amount;
        totalsStarted = true;
        continue;
      }
      if (amount === null) continue;
    } else if (RE.bareSum.test(text) && numbersIn(text).length === 1) {
      bareSums.push(lastAmount(text) as number);
      totalsStarted = true;
      continue;
    }

    // כותרת הטבלה
    const headerHits = text.match(RE.header)?.length ?? 0;
    if (!headerSeen && headerHits >= 2 && numbersIn(text).length === 0) {
      headerSeen = true;
      roles = headerRoles(text);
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

    // שורות מחיר
    if (!totalsStarted) {
      const row = line.cells && cellMap ? rowFromCells(line.cells, cellMap, line.confidence) : rowFromText(text, headerSeen ? roles ?? ['qty', 'unit', 'total'] : null, line.confidence);
      if (row) {
        result.lines.push(row);
        continue;
      }
    }

    if (!fallbackSupplier && !headerSeen && /[A-Za-zא-ת]{2,}/.test(text) && !NOT_SUPPLIER.test(text) && numbersIn(text).length < 2 && text.length <= 60) {
      fallbackSupplier = text.replace(/[:|]+$/, '').trim();
    }
  }

  if (!result.supplier) result.supplier = fallbackSupplier;
  if (!result.date) result.date = fallbackDate;
  if (!result.validUntil && validDays !== null && result.date) result.validUntil = addDays(result.date, validDays);

  // "סה"כ" בלי תוספת: סיכום ביניים אם יש אחריו מע"מ וסכום סופי, אחרת הסכום הסופי
  if (bareSums.length) {
    if (result.total === null && result.subtotal === null && bareSums.length >= 2) {
      result.subtotal = bareSums[0];
      result.total = bareSums[bareSums.length - 1];
    } else if (result.total === null) {
      result.total = bareSums[bareSums.length - 1];
    } else if (result.subtotal === null) {
      result.subtotal = bareSums[0];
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
      facts.push({ x: line.x, y: line.y, area: Number(area[1]), owner: labelIndex });
      rest = rest.replace(area[0], ' ');
    }
    const dims = rest.match(DIM_RE);
    if (dims) {
      facts.push({ x: line.x, y: line.y, dims: [toMeters(Number(dims[1])), toMeters(Number(dims[2]))], owner: labelIndex });
    } else if (/(^|\s)[xX×*](\s|$)/.test(rest)) {
      // בטקסט מימין לשמאל הסימן x יכול להופיע אחרי שני המספרים ("350 400 x")
      const nums = numbersIn(rest.replace(/(^|\s)[xX×*](\s|$)/g, ' ')).map((n) => n.value);
      if (nums.length === 2) facts.push({ x: line.x, y: line.y, dims: [toMeters(nums[0]), toMeters(nums[1])], owner: labelIndex });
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
