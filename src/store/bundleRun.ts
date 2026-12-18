// ריצה של חבילת מסמכים: מנתחת קובץ אחרי קובץ, מוסיפה לפרויקט, וזוכרת מה נוסף כדי שאפשר יהיה לבטל.
// המצב נשמר מחוץ לרכיב המסך, כך שהריצה ממשיכה גם כשעוברים למסך אחר.
import { useSyncExternalStore } from 'react';
import { CLASS_LABELS, contentKey, expandBundle, titleFromName, type DocClass } from '../lib/bundle';
import { formatMoney, toISODate } from '../lib/calc';
import { detectFileKind, KIND_MIME } from '../lib/filetype';
import { newId, UserError, type Quote, type Room } from '../lib/schema';
import type { BundleAnalysis } from '../parsers/bundleBrowser';
import { addFile, getFile, getState, removeFile, update } from './store';

export interface Created { fileId: string | null; quoteId: string | null; docId: string | null; warrantyId: string | null; roomIds: string[] }
export interface BundleRow {
  id: string;
  name: string;
  status: 'waiting' | 'working' | 'done' | 'skipped' | 'failed' | 'removed';
  type: DocClass | null;
  /** הזיהוי לא ודאי: כדאי שהמשתמש יבדוק */
  unsure: boolean;
  summary: string;
  notes: string[];
  link: { href: string; label: string } | null;
  created: Created;
}
export interface BundleRun { rows: BundleRow[]; running: boolean; stopped: boolean; startedAt: number | null; finishedAt: number | null }

let run: BundleRun = { rows: [], running: false, stopped: false, startedAt: null, finishedAt: null };
let pending: { id: string; name: string; data: Uint8Array }[] = [];
const listeners = new Set<() => void>();
const set = (next: Partial<BundleRun>) => {
  run = { ...run, ...next };
  listeners.forEach((l) => l());
};
const patchRow = (id: string, change: Partial<BundleRow>) => set({ rows: run.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) });

export const useBundleRun = (): BundleRun => useSyncExternalStore((l) => {
  listeners.add(l);
  return () => listeners.delete(l);
}, () => run);

const NO_CREATED: Created = { fileId: null, quoteId: null, docId: null, warrantyId: null, roomIds: [] };
const row = (name: string, change: Partial<BundleRow>): BundleRow => ({ id: newId('brow'), name, status: 'waiting', type: null, unsure: false, summary: '', notes: [], link: null, created: NO_CREATED, ...change });

/** קובץ זהה שכבר שמור בפרויקט. */
function alreadyInProject(data: Uint8Array): boolean {
  const key = contentKey(data);
  return getState().project.files.some((f) => {
    if (f.size !== data.length) return false;
    const existing = getFile(f.id);
    return !!existing && contentKey(existing) === key;
  });
}

const sameName = (a: string, b: string) => a.replace(/["'״׳\s]/g, '') === b.replace(/["'״׳\s]/g, '');

function newRoom(r: BundleAnalysis['rooms'][number], sheet: string): Room {
  let { width, length } = r;
  // כשיש רק שטח, מציבים ריבוע שקול כדי שהחישובים יעבדו, והדייר יתקן
  if (!width && !length && r.area) width = length = Math.round(Math.sqrt(r.area) * 100) / 100;
  return {
    id: newId('room'), name: r.name, type: r.type, width: width ?? null, length: length ?? null,
    polygon: [], height: null, status: 'empty', openings: [], items: [], needs: { paint: true, flooring: false, curtains: true }, notes: '',
    finish: { floor: null, wall: null }, plan: r.x !== null && r.y !== null ? { x: r.x, y: r.y, sheet } : null,
  };
}

/** מוסיף לפרויקט את מה שנמצא בקובץ, ומחזיר את השורה לדוח. */
function apply(name: string, data: Uint8Array, a: BundleAnalysis): Partial<BundleRow> {
  const type = a.classified.type;
  const title = titleFromName(name);
  const notes = [...a.notes];
  const unsure = type !== 'other' && a.classified.margin < 2;
  if (unsure) notes.push(`הזיהוי כ"${CLASS_LABELS[type]}" לא ודאי. בדקו שזה נכון.`);
  const fileId = addFile(name, data, KIND_MIME[a.kind]);
  const created: Created = { ...NO_CREATED, fileId, roomIds: [] };
  const now = new Date().toISOString();
  const addDoc = (docType: string, docNotes = '') => {
    const docId = newId('doc');
    update((p) => ({ ...p, documents: [...p.documents, { id: docId, name: title, type: docType, fileId, addedAt: now, notes: docNotes }] }));
    created.docId = docId;
    return docId;
  };

  if (type === 'quote' && a.quote && (a.quote.lines.length > 0 || a.quote.total !== null)) {
    const q = a.quote;
    const quote: Quote = {
      id: newId('quote'), supplier: q.supplier || title, date: q.date, validUntil: q.validUntil, vatMode: q.vatMode,
      lines: q.lines.map((l) => ({ id: newId('line'), ...l })), subtotal: q.subtotal, discount: q.discount, vatAmount: q.vatAmount, total: q.total,
      terms: { ...q.terms }, fileId, notes: 'נוספה אוטומטית מחבילת מסמכים. כדאי לבדוק את הפרטים.', source: 'file', createdAt: now,
    };
    update((p) => ({ ...p, quotes: [...p.quotes, quote] }));
    created.quoteId = quote.id;
    const review = quote.lines.filter((l) => l.needsReview).length;
    if (review) notes.push(review === 1 ? 'שורה אחת מסומנת לבדיקה ידנית.' : `${review} שורות מסומנות לבדיקה ידנית.`);
    if (!q.supplier) notes.push('שם הספק לא זוהה, ולכן נרשם שם הקובץ.');
    if (quote.lines.length === 0) notes.push('זוהה רק הסכום הכולל, בלי שורות מחיר. אפשר להוסיף אותן במסך ההצעה.');
    const twin = getState().project.quotes.find((x) => x.id !== quote.id && x.total !== null && x.total === quote.total && x.lines.length === quote.lines.length);
    if (twin) notes.push(`נראית זהה להצעה אחרת שכבר קיימת (${twin.supplier || 'בלי שם ספק'}). ייתכן שזו גרסה נוספת של אותה הצעה.`);
    const total = quote.total !== null ? `, סה"כ ${formatMoney(quote.total)}` : '';
    return { type, unsure, created, notes, summary: `נשמרה כהצעת מחיר: ${quote.lines.length} שורות${total}.`, link: { href: `#/quotes/${quote.id}`, label: 'לבדיקת ההצעה' } };
  }
  if (type === 'quote') {
    addDoc('הצעת מחיר');
    notes.push('לא זוהו שורות מחיר, ולכן הקובץ נשמר במסמכים בלבד. אפשר להזין את ההצעה ידנית במסך הצעות המחיר.');
    return { type, unsure, created, notes, summary: 'נשמר במסמכים כהצעת מחיר.', link: { href: '#/documents', label: 'למסמכים' } };
  }
  if (type === 'plan') {
    addDoc('תוכנית');
    const sheet = `${name}#1`;
    const exists: string[] = [];
    update((p) => {
      const rooms = [...p.rooms];
      for (const r of a.rooms) {
        if (rooms.some((x) => sameName(x.name, r.name))) {
          exists.push(r.name);
          continue;
        }
        const room = newRoom(r, sheet);
        rooms.push(room);
        created.roomIds.push(room.id);
      }
      return { ...p, rooms };
    });
    if (exists.length) notes.push(`חדרים שכבר קיימים בבית ולא נוספו שוב: ${[...new Set(exists)].join(', ')}.`);
    if (a.unsureRooms.length) notes.push(`חדרים שזוהו בלי מידות אמינות ולא נוספו: ${[...new Set(a.unsureRooms)].join(', ')}. אפשר לפתוח את התוכנית במסך החדרים ולסמן אותם.`);
    const n = created.roomIds.length;
    if (n === 0 && !exists.length && !a.unsureRooms.length) notes.push('לא זוהו חדרים בתוכנית. אפשר לפתוח אותה במסך החדרים ולסמן חדרים ידנית.');
    return { type, unsure, created, notes, summary: n ? `נשמרה כתוכנית, ונוספו ${n === 1 ? 'חדר אחד' : `${n} חדרים`} לבית.` : 'נשמרה במסמכים כתוכנית.', link: { href: '#/rooms', label: n ? 'לבדיקת החדרים' : 'למסך החדרים' } };
  }
  if (type === 'warranty') {
    const docId = addDoc('אחריות');
    const w = a.warranty;
    if (w?.months && w.date && w.date <= toISODate(new Date())) {
      const warrantyId = newId('war');
      update((p) => ({ ...p, warranties: [...p.warranties, { id: warrantyId, item: title, supplier: '', purchaseDate: w.date!, months: w.months!, documentId: docId }] }));
      created.warrantyId = warrantyId;
      return { type, unsure, created, notes, summary: `נשמרה כתעודת אחריות, ונרשמה אחריות ל-${w.months} חודשים.`, link: { href: '#/documents', label: 'לבדיקת האחריות' } };
    }
    notes.push(w?.months ? 'תקופת האחריות זוהתה, אבל לא נמצא תאריך קנייה. רשמו את האחריות במסך המסמכים.' : 'תקופת האחריות לא זוהתה. רשמו אותה במסך המסמכים.');
    return { type, unsure, created, notes, summary: 'נשמרה במסמכים כתעודת אחריות.', link: { href: '#/documents', label: 'למסמכים' } };
  }
  addDoc(CLASS_LABELS[type]);
  return { type, unsure, created, notes, summary: `נשמר במסמכים כ"${CLASS_LABELS[type]}".`, link: { href: '#/documents', label: 'למסמכים' } };
}

// ---------- סדר וקצב ----------

/** כמה זמן צפוי לקחת קובץ: קובצי טקסט מיידיים, PDF בינוני (אולי סרוק), תמונה דורשת זיהוי טקסט. */
export function expectedCost(data: Uint8Array): number {
  const kind = detectFileKind(data);
  if (kind === 'csv' || kind === 'docx' || kind === 'xlsx' || kind === 'xls') return 0;
  if (kind === 'pdf') return 1;
  if (kind === 'png' || kind === 'jpeg' || kind === 'webp' || kind === 'heic') return 2;
  return 0;
}

/** מסדר את התור: הקבצים המהירים קודם, כדי שרוב החבילה תיכנס בשניות הראשונות. הסדר בתוך כל קבוצה נשמר. */
export function orderQueue<T extends { data: Uint8Array }>(items: readonly T[]): T[] {
  return items.map((item, i) => ({ item, i, cost: expectedCost(item.data) })).sort((x, y) => x.cost - y.cost || x.i - y.i).map((x) => x.item);
}

// נעילת מסך: בטלפון המסך כבה אחרי זמן קצר, והדפדפן עוצר את העבודה. מבקשים שיישאר דלוק עד סוף הריצה
type Sentinel = { release: () => Promise<void> };
let wakeLock: Sentinel | null = null;
async function keepAwake(): Promise<void> {
  const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } };
  if (!nav.wakeLock || wakeLock || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await nav.wakeLock.request('screen');
  } catch {
    wakeLock = null;
  }
}
function letSleep(): void {
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
}
if (typeof document !== 'undefined') {
  // הנעילה משתחררת כשעוברים לאפליקציה אחרת. כשחוזרים באמצע ריצה, מבקשים אותה שוב
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && run.running) {
      wakeLock = null;
      void keepAwake();
    }
  });
}

async function handle(next: { id: string; name: string; data: Uint8Array }, analyze: (name: string, data: Uint8Array) => Promise<BundleAnalysis>): Promise<void> {
  patchRow(next.id, { status: 'working' });
  try {
    if (alreadyInProject(next.data)) {
      patchRow(next.id, { status: 'skipped', summary: 'הקובץ כבר שמור בפרויקט, ולכן לא נוסף שוב.' });
      return;
    }
    const analysis = await analyze(next.name, next.data);
    patchRow(next.id, { status: 'done', ...apply(next.name, next.data, analysis) });
  } catch (err) {
    patchRow(next.id, { status: 'failed', summary: err instanceof UserError ? err.message : 'הניתוח נכשל. אפשר להעלות את הקובץ לבד במסך המתאים.' });
  }
}

async function work(): Promise<void> {
  void keepAwake();
  const [{ analyzeBundleFile }, { ocrPoolSize }] = await Promise.all([import('../parsers/bundleBrowser'), import('../parsers/browserEnv')]);
  // כמה קבצים במקביל: אחד לכל מנוע זיהוי, ועוד אחד כדי שקריאת PDF וקבצים בלי זיהוי לא יחכו
  const lanes = ocrPoolSize() + 1;
  const lane = async () => {
    while (pending.length && !run.stopped) {
      await handle(pending.shift()!, analyzeBundleFile);
      // נשימה בין קבצים, כדי שהמסך יתעדכן
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  if (run.stopped) set({ rows: run.rows.map((r) => (r.status === 'waiting' ? { ...r, status: 'skipped', summary: 'הריצה נעצרה לפני הקובץ הזה.' } : r)) });
  pending = [];
  letSleep();
  set({ running: false, finishedAt: Date.now() });
}

/** מתחיל ריצה חדשה על הקבצים שנבחרו. */
export function startBundle(inputs: { name: string; data: Uint8Array }[]): void {
  if (run.running) return;
  const expanded = expandBundle(inputs);
  const rows = expanded.files.map((f) => ({ file: f, row: row(f.name, {}) }));
  pending = orderQueue(rows.map(({ file, row: r }) => ({ id: r.id, name: file.name, data: file.data })));
  set({
    rows: [...rows.map((x) => x.row), ...expanded.skipped.map((s) => row(s.name, { status: 'skipped', summary: s.reason }))],
    running: pending.length > 0, stopped: false, startedAt: Date.now(), finishedAt: pending.length ? null : Date.now(),
  });
  if (pending.length) void work();
}

export function stopBundle(): void {
  if (run.running) set({ stopped: true });
}

/** מסיר מהפרויקט את כל מה שנוסף מקובץ אחד. */
export function undoRow(id: string): void {
  const target = run.rows.find((r) => r.id === id);
  if (!target || target.status !== 'done') return;
  const c = target.created;
  update((p) => ({
    ...p,
    quotes: p.quotes.filter((q) => q.id !== c.quoteId),
    documents: p.documents.filter((d) => d.id !== c.docId),
    warranties: p.warranties.filter((w) => w.id !== c.warrantyId),
    rooms: p.rooms.filter((r) => !c.roomIds.includes(r.id)),
  }));
  if (c.fileId) removeFile(c.fileId);
  patchRow(id, { status: 'removed', summary: 'מה שנוסף מהקובץ הזה הוסר.', link: null, created: NO_CREATED });
}

export function undoAll(): void {
  for (const r of run.rows) if (r.status === 'done') undoRow(r.id);
}

export function clearBundle(): void {
  if (!run.running) set({ rows: [], stopped: false, startedAt: null, finishedAt: null });
}
