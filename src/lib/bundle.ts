// חבילת מסמכים: פריסת קובצי zip, סינון, זיהוי כפילויות וסיווג מסמך לפי התוכן שלו.
// הכול כאן טהור (בלי דפדפן), כדי שאפשר יהיה לבדוק ביחידה.
import { unzipSync } from 'fflate';
import { detectFileKind, MAX_UPLOAD_BYTES } from './filetype';

export interface BundleFile { name: string; data: Uint8Array; /** הנתיב בתוך ה-zip, אם הגיע משם */ from: string | null }
export interface BundleSkip { name: string; reason: string }
export interface Expanded { files: BundleFile[]; skipped: BundleSkip[] }

export const BUNDLE_LIMITS = { files: 80, zipBytes: 200 * 1024 * 1024, totalBytes: 400 * 1024 * 1024 } as const;

const CP862 = 'אבגדהוזחטיךכלםמןנסעףפץצקרשת';

/**
 * שם קובץ בתוך zip. כשהדגל של UTF-8 לא דלוק, fflate מחזיר כל בית כתו נפרד.
 * מנסים UTF-8, ואחריו את שני הקידודים העבריים הנפוצים (DOS 862 ו-Windows 1255).
 */
export function decodeZipName(raw: string): string {
  if (![...raw].some((c) => c.charCodeAt(0) >= 0x80)) return raw;
  if ([...raw].some((c) => c.charCodeAt(0) > 0xff)) return raw;
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const high = [...bytes].filter((b) => b >= 0x80);
    const dos = high.filter((b) => b <= 0x9a).length;
    const win = high.filter((b) => b >= 0xe0 && b <= 0xfa).length;
    if (dos === 0 && win === 0) return raw;
    const useDos = dos >= win;
    return [...bytes].map((b) => {
      if (useDos && b >= 0x80 && b <= 0x9a) return CP862[b - 0x80];
      if (!useDos && b >= 0xe0 && b <= 0xfa) return CP862[b - 0xe0];
      return String.fromCharCode(b);
    }).join('');
  }
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** קבצים שמערכות הפעלה מוסיפות לבד, ואין בהם תוכן של המשתמש. */
const isJunk = (path: string) => /(^|\/)(__MACOSX|\.git|\.svn)\//.test(path) || /^(\.|~\$)/.test(baseName(path)) || /^(thumbs\.db|desktop\.ini)$/i.test(baseName(path));

/** חתימת תוכן מהירה (שני FNV-1a ואורך), לזיהוי קבצים זהים. */
export function contentKey(data: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < data.length; i += 1) {
    a = Math.imul(a ^ data[i], 0x01000193) >>> 0;
    b = Math.imul(b + data[i], 0x85ebca6b) >>> 0;
    b ^= b >>> 13;
  }
  return `${data.length}-${a.toString(16)}-${(b >>> 0).toString(16)}`;
}

function unzip(name: string, data: Uint8Array, depth: number, out: Expanded, budget: { bytes: number }): void {
  if (data.length > BUNDLE_LIMITS.zipBytes) {
    out.skipped.push({ name, reason: `קובץ ה-zip גדול מדי (${Math.round(data.length / 1024 / 1024)}MB). אפשר עד 200MB.` });
    return;
  }
  let entries: Record<string, Uint8Array>;
  const tooBig: string[] = [];
  try {
    entries = unzipSync(data, {
      filter: (file) => {
        if (file.name.endsWith('/') || isJunk(file.name)) return false;
        if (file.originalSize > MAX_UPLOAD_BYTES) {
          tooBig.push(file.name);
          return false;
        }
        budget.bytes += file.originalSize;
        return budget.bytes <= BUNDLE_LIMITS.totalBytes;
      },
    });
  } catch {
    out.skipped.push({ name, reason: 'אי אפשר לפתוח את קובץ ה-zip. ייתכן שהוא פגום או מוגן בסיסמה.' });
    return;
  }
  for (const path of tooBig) out.skipped.push({ name: baseName(decodeZipName(path)), reason: 'הקובץ גדול מ-20MB.' });
  if (budget.bytes > BUNDLE_LIMITS.totalBytes) out.skipped.push({ name, reason: 'החבילה גדולה מדי אחרי פריסה. חלק מהקבצים לא נקראו.' });
  // סדר קבוע לפי שם, בלי תלות בשפת המכשיר
  for (const [path, bytes] of Object.entries(entries).map(([raw, bytes]) => [decodeZipName(raw), bytes] as const).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    add(baseName(path), bytes, depth + 1, out, budget, path);
  }
}

function add(name: string, data: Uint8Array, depth: number, out: Expanded, budget: { bytes: number }, from: string | null): void {
  if (data.length === 0) {
    out.skipped.push({ name, reason: 'הקובץ ריק.' });
    return;
  }
  if (detectFileKind(data) === 'zip') {
    if (depth >= 2) out.skipped.push({ name, reason: 'קובץ zip בתוך zip בתוך zip לא נפתח.' });
    else unzip(name, data, depth, out, budget);
    return;
  }
  out.files.push({ name, data, from });
}

/** פורס את מה שהמשתמש בחר לרשימת קבצים: פותח קובצי zip (עד שתי רמות), מסנן קובצי מערכת וכפילויות. */
export function expandBundle(inputs: readonly { name: string; data: Uint8Array }[]): Expanded {
  const raw: Expanded = { files: [], skipped: [] };
  const budget = { bytes: 0 };
  for (const input of inputs) add(input.name, input.data, 0, raw, budget, null);
  const out: Expanded = { files: [], skipped: raw.skipped };
  const seen = new Set<string>();
  for (const file of raw.files) {
    const key = contentKey(file.data);
    if (seen.has(key)) {
      out.skipped.push({ name: file.name, reason: 'אותו קובץ מופיע פעמיים בחבילה.' });
    } else if (out.files.length >= BUNDLE_LIMITS.files) {
      out.skipped.push({ name: file.name, reason: `אפשר עד ${BUNDLE_LIMITS.files} קבצים בחבילה אחת. העלו את השאר בחבילה נוספת.` });
    } else {
      seen.add(key);
      out.files.push(file);
    }
  }
  return out;
}

// ---------- סיווג ----------

export type DocClass = 'quote' | 'receipt' | 'warranty' | 'contract' | 'plan' | 'spec' | 'other';
export const CLASS_LABELS: Record<DocClass, string> = { quote: 'הצעת מחיר', receipt: 'קבלה', warranty: 'אחריות', contract: 'חוזה', plan: 'תוכנית', spec: 'מפרט', other: 'אחר' };

export interface ClassifyInput {
  name: string;
  /** שורות הטקסט שחולצו מהמסמך */
  lines: readonly string[];
  /** כמה שורות מחיר זיהה מנתח ההצעות, והאם נמצא סכום כולל */
  priceLines: number;
  hasTotal: boolean;
  /** כמה חדרים זיהה מנתח התוכניות בטקסט */
  planRooms: number;
  /** קובץ שיכול להכיל שרטוט: PDF או תמונה. מסמך טקסט, Word או Excel אינו תוכנית */
  drawable: boolean;
}
export interface Classified { type: DocClass; score: number; /** ההפרש מהסוג השני בדירוג: נמוך פירושו זיהוי לא ודאי */ margin: number; reasons: string[] }

interface Signal { type: DocClass; re: RegExp; title: number; body: number; file: number; label: string }

const SIGNALS: Signal[] = [
  { type: 'quote', re: /הצע[תה]\s*מחיר|הצעה\s*מס|quotation|price\s*quote|\bquote\b|\bestimate\b/i, title: 6, body: 3, file: 5, label: 'כתוב "הצעת מחיר"' },
  { type: 'quote', re: /תמחור|אומדן\s*(מחיר|עלות)|pricing/i, title: 4, body: 1, file: 4, label: 'כתוב שזה תמחור' },
  { type: 'spec', re: /מפרט|כתב\s*כמויות|specification|\bspec\b/i, title: 6, body: 2, file: 5, label: 'כתוב "מפרט"' },
  { type: 'spec', re: /סטנדרט|שדרוג|טבלת\s*השוואה|בחירת\s*(גוונים|חומרים|ריצוף|כלים)|הנחיות\s*(ל|עבור\s*)ביצוע/, title: 5, body: 1, file: 4, label: 'מדובר בסטנדרט, שדרוגים או בחירות' },
  { type: 'quote', re: /תוקף\s*ההצעה|ההצעה\s*בתוקף|בתוקף\s*עד|valid\s*until/i, title: 3, body: 3, file: 0, label: 'יש תוקף להצעה' },
  { type: 'receipt', re: /חשבונית\s*מס|חשבונית|קבלה\s*מס|קבלה|invoice|receipt/i, title: 7, body: 2, file: 5, label: 'כתוב "חשבונית" או "קבלה"' },
  { type: 'receipt', re: /שולם|אמצעי\s*תשלום|אסמכתא|מספר\s*אישור|paid\b/i, title: 3, body: 3, file: 0, label: 'יש פרטי תשלום' },
  { type: 'warranty', re: /תעודת\s*אחריות|כתב\s*אחריות|warranty\s*(card|certificate)|certificate\s*of\s*warranty/i, title: 9, body: 5, file: 6, label: 'כתוב "תעודת אחריות"' },
  { type: 'warranty', re: /אחריות|warranty/i, title: 3, body: 1, file: 5, label: 'מוזכרת אחריות' },
  { type: 'contract', re: /חוזה|הסכם|contract|agreement/i, title: 7, body: 2, file: 5, label: 'כתוב "חוזה" או "הסכם"' },
  { type: 'contract', re: /הואיל\s*ו|בין\s*הצדדים|הצדדים\s*מסכימים|להלן:?\s*["״]?(המזמין|הקבלן|הספק|הלקוח)|ולראיה\s*באו/i, title: 4, body: 4, file: 0, label: 'יש נוסח של חוזה' },
  { type: 'plan', re: /תו?כנית\s*(קומה|קומת|דירה|בית|אדריכל|העמדה|ריהוט|חשמל|אינסטלציה|עבודה)|floor\s*plan|גרמושקה|קנה\s*מידה|ק\.?\s*מ\.?\s*1\s*:\s*\d+|scale\s*1\s*:\s*\d+/i, title: 6, body: 4, file: 6, label: 'כתוב שזו תוכנית או שיש קנה מידה' },
  { type: 'plan', re: /תו?כנית|שרטוט|plan\b|drawing|חזית|חתך/i, title: 2, body: 1, file: 4, label: 'שם של שרטוט' },
];

const TITLE_LINES = 8;

/** מסווג מסמך לפי הטקסט ושם הקובץ. כשאין סימן ברור: "אחר". */
export function classifyDocument(input: ClassifyInput): Classified {
  const scores: Record<DocClass, number> = { quote: 0, receipt: 0, warranty: 0, contract: 0, plan: 0, spec: 0, other: 0 };
  const reasons: Record<DocClass, string[]> = { quote: [], receipt: [], warranty: [], contract: [], plan: [], spec: [], other: [] };
  const title = input.lines.slice(0, TITLE_LINES).join('\n');
  const body = input.lines.slice(TITLE_LINES).join('\n');
  const file = input.name.replace(/[_\-.]+/g, ' ');
  const hit = (type: DocClass, points: number, label: string) => {
    if (points <= 0) return;
    scores[type] += points;
    if (!reasons[type].includes(label)) reasons[type].push(label);
  };
  // סימן בכותרת או בשם הקובץ. אזכור בגוף המסמך בלבד אינו מספיק כדי לקבוע שזו הצעת מחיר
  let quoteHeadline = false;
  for (const s of SIGNALS) {
    const inTitle = s.re.test(title);
    const inFile = !!s.file && s.re.test(file);
    if (inTitle) hit(s.type, s.title, s.label);
    else if (s.re.test(body)) hit(s.type, s.body, s.label);
    if (inFile) hit(s.type, s.file, `${s.label} בשם הקובץ`);
    if (s.type === 'quote' && (inTitle || inFile)) quoteHeadline = true;
  }

  // מבנה: טבלת מחירים מחזקת הצעה או קבלה, לפי מה שכבר נמצא
  if (input.priceLines >= 2 && input.hasTotal) {
    const priced: DocClass = scores.receipt > scores.quote ? 'receipt' : 'quote';
    hit(priced, 4, 'יש שורות מחיר וסכום כולל');
  } else if (input.priceLines >= 3) {
    hit(scores.receipt > scores.quote ? 'receipt' : 'quote', 2, 'יש שורות מחיר');
  }

  // תוכנית: שמות חדרים, או שרטוט שרוב הכיתוב בו הוא מספרי מידות
  const filled = input.lines.filter((l) => l.trim());
  const numeric = filled.filter((l) => /^[\d\s.,:xX×*/+\-'"]+$/.test(l)).length;
  const prose = filled.filter((l) => l.split(/\s+/).length >= 9).length;
  if (!input.drawable || prose >= 8) {
    // קובץ שאי אפשר לשרטט בו, או מסמך עם הרבה מלל רציף, אינו תוכנית גם אם מוזכרים בו חדרים או המילה "תוכנית"
    scores.plan = 0;
  } else {
    if (input.planRooms >= 3) hit('plan', 6, `זוהו ${input.planRooms} שמות חדרים`);
    else if (input.planRooms === 2) hit('plan', 2, 'זוהו 2 שמות חדרים');
    const ratio = filled.length ? numeric / filled.length : 0;
    if ((filled.length >= 12 && ratio >= 0.5) || (filled.length >= 6 && ratio >= 0.8)) hit('plan', 4, 'רוב הכיתוב הוא מספרי מידות, כמו בשרטוט');
  }

  if (!quoteHeadline && !(input.priceLines >= 2 && input.hasTotal)) scores.quote = 0;

  const ranked = (Object.keys(scores) as DocClass[]).filter((t) => t !== 'other').sort((a, b) => scores[b] - scores[a]);
  const best = ranked[0];
  const MIN_SCORE = 4;
  if (scores[best] < MIN_SCORE) return { type: 'other', score: scores[best], margin: 0, reasons: filled.length ? ['לא נמצא סימן ברור לסוג המסמך'] : ['לא נמצא טקסט במסמך'] };
  return { type: best, score: scores[best], margin: scores[best] - scores[ranked[1]], reasons: reasons[best] };
}

// ---------- אחריות ----------

const WORD_MONTHS: [RegExp, number][] = [
  [/שנתיים/, 24], [/שלוש\s*שנים/, 36], [/חמש\s*שנים/, 60], [/עשר\s*שנים/, 120], [/חצי\s*שנה/, 6], [/שנה\s*אחת|לשנה|של\s*שנה|למשך\s*שנה/, 12],
];

/** תקופת האחריות בחודשים, כפי שהיא כתובה במסמך. null כשלא נמצאה. */
export function warrantyMonths(text: string): number | null {
  const near = text.match(/(?:אחריות|warranty)[^\n]{0,60}/gi) ?? [];
  const before = text.match(/[^\n]{0,30}(?:אחריות|warranty)/gi) ?? [];
  for (const chunk of [...near, ...before]) {
    const m = chunk.match(/(\d{1,3})\s*(חודשים|חודש|חודשי|months?|שנים|שנות|שנה|years?)/i);
    if (m) {
      const n = Number(m[1]);
      const years = /שנ|year/i.test(m[2]);
      const months = years ? n * 12 : n;
      if (months > 0 && months <= 600) return months;
    }
    for (const [re, months] of WORD_MONTHS) if (re.test(chunk)) return months;
  }
  return null;
}

/** שם לתצוגה מתוך שם קובץ: בלי סיומת ובלי קווים תחתונים. */
export function titleFromName(name: string): string {
  return name.replace(/\.[^.\\/]{1,6}$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}
