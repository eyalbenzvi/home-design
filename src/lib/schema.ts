// סכמת הנתונים של פרויקט, עם אימות Zod ומיגרציה לפי formatVersion.
import { z } from 'zod';

export const FORMAT_VERSION = 2;

export const ROOM_TYPES = [
  'סלון', 'חדר שינה', 'מטבח', 'מקלחת', 'שירותים', 'מרפסת', 'מחסן', 'חדר עבודה', 'חדר ילדים', 'אחר',
] as const;

export const ROOM_STATUS = { empty: 'ריק', planning: 'בתכנון', ready: 'מוכן' } as const;

export const HOME_TYPES = ['בית חדש', 'בית משופץ', 'דירה', 'יחידה זמנית', 'אחר'] as const;

export const RENOVATION_WORKS = [
  'צבע', 'ריצוף', 'חשמל', 'אינסטלציה', 'מטבח', 'חדרי רחצה', 'חלונות ודלתות', 'מיזוג', 'גג ואיטום',
] as const;

export const DOC_TYPES = ['הצעת מחיר', 'קבלה', 'אחריות', 'חוזה', 'תוכנית', 'מפרט', 'אחר'] as const;

export const SHOPPING_CATEGORIES = ['צבע', 'ריצוף', 'וילונות', 'ריהוט', 'חשמל ותאורה', 'כלי בית', 'אחר'] as const;

export const TASK_CATEGORIES = [
  'חשמל ותקשורת', 'מים', 'ביטוח', 'הובלה', 'ניקיון', 'אספקה', 'כלי בית', 'אחר',
] as const;

const id = z.string().min(1);
const num = z.number().finite();
const nnum = num.nullable();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

export const ConstantsSchema = z.object({
  ceilingHeight: num.positive().default(2.6),
  paintCoverage: num.positive().default(10),
  paintCoats: num.positive().default(2),
  paintWasteFactor: num.positive().default(1.1),
  tileWaste: num.min(0).default(0.1),
  tileBoxArea: num.positive().default(1.44),
  curtainRodExtra: num.min(0).default(0.4),
  curtainFoldFactor: num.positive().default(2.0),
  curtainHem: num.min(0).default(0.2),
  fitClearance: num.min(0).default(0.1),
  doorSwing: num.min(0).default(0.9),
});
export type Constants = z.infer<typeof ConstantsSchema>;
export const DEFAULT_CONSTANTS: Constants = ConstantsSchema.parse({});

export const SettingsSchema = z.object({
  projectName: z.string().default('הבית שלנו'),
  familyNames: z.array(z.string()).default([]),
  vatRate: num.min(0).max(1).default(0.18),
  constants: ConstantsSchema.default(DEFAULT_CONSTANTS),
  /** בדיקת מעברים לפי כיסא גלגלים או הליכון */
  accessible: z.boolean().default(false),
});

export const ProfileSchema = z.object({
  homeType: z.string().default(''),
  area: nnum.default(null),
  ceilingHeight: num.positive().default(2.6),
  renovated: z.boolean().nullable().default(null),
  renovationWorks: z.array(z.string()).default([]),
  renovationNotes: z.string().default(''),
  completed: z.boolean().default(false),
  moveInDate: isoDate.default(null),
});

export const OpeningSchema = z.object({
  id,
  kind: z.enum(['door', 'window']),
  width: num.min(0),
  height: num.min(0),
  /** הקיר שעליו הפתח בהדמיה. null: ההדמיה בוחרת קיר לבד */
  wall: z.enum(['n', 'e', 's', 'w']).nullable().default(null),
  /** מרחק תחילת הפתח מתחילת הקיר, במטרים. null: מיקום אוטומטי */
  offset: nnum.default(null),
  /** דלת: באיזה קצה הציר, ולאן היא נפתחת */
  hinge: z.enum(['start', 'end']).default('start'),
  swing: z.enum(['in', 'out']).default('in'),
});
export const OPENING_EXTRA = { offset: null, hinge: 'start', swing: 'in' } as const;
export type Opening = z.infer<typeof OpeningSchema>;

export const RoomItemSchema = z.object({
  id, name: z.string(), width: num.min(0), depth: num.min(0),
  /** מרכז הרהיט בחדר, במטרים. null: מיקום אוטומטי */
  x: nnum.default(null),
  y: nnum.default(null),
  /** סיבוב במעלות */
  rot: num.default(0),
  /** null: גובה וסוג לפי השם */
  height: nnum.default(null),
  kind: z.string().nullable().default(null),
  color: z.string().nullable().default(null),
  /** תמונת המוצר, אם הרהיט נוסף מתמונה או מדף מוצר */
  imageFileId: z.string().nullable().default(null),
});
export type RoomItem = z.infer<typeof RoomItemSchema>;
export const ITEM_EXTRA = { x: null, y: null, rot: 0, height: null, kind: null, color: null, imageFileId: null } as const;

export const RoomSchema = z.object({
  id,
  name: z.string(),
  type: z.string().default('אחר'),
  width: nnum.default(null),
  length: nnum.default(null),
  polygon: z.array(z.object({ x: num, y: num })).default([]),
  height: nnum.default(null),
  status: z.enum(['empty', 'planning', 'ready']).default('empty'),
  openings: z.array(OpeningSchema).default([]),
  items: z.array(RoomItemSchema).default([]),
  needs: z
    .object({ paint: z.boolean().default(true), flooring: z.boolean().default(false), curtains: z.boolean().default(true) })
    .default({ paint: true, flooring: false, curtains: true }),
  notes: z.string().default(''),
  /** גימור להדמיה. null: ברירת מחדל לפי סוג החדר */
  finish: z
    .object({ floor: z.enum(['tiles', 'parquet', 'terrazzo', 'concrete', 'carpet']).nullable().default(null), wall: z.string().nullable().default(null) })
    .default({ floor: null, wall: null }),
  /** מיקום החדר בגיליון התוכנית שממנו נוסף, במטרים. משמש לתצוגת כל הבית */
  plan: z.object({ x: num, y: num, sheet: z.string() }).nullable().default(null),
});
export type Room = z.infer<typeof RoomSchema>;

export const MeasurementSchema = z.object({
  id,
  label: z.string(),
  meters: num.min(0),
  method: z.enum(['camera', 'manual']),
  reference: z.string().default(''),
  roomId: z.string().nullable().default(null),
  createdAt: z.string(),
});

export const DecisionOptionSchema = z.object({
  id,
  name: z.string(),
  price: nnum.default(null),
  link: z.string().default(''),
  imageFileId: z.string().nullable().default(null),
});

export const DecisionSchema = z.object({
  id,
  title: z.string(),
  roomId: z.string().nullable().default(null),
  category: z.string().default('אחר'),
  options: z.array(DecisionOptionSchema).max(3).default([]),
  votes: z.array(z.object({ name: z.string(), optionId: z.string() })).default([]),
  chosenOptionId: z.string().nullable().default(null),
  shoppingItemId: z.string().nullable().default(null),
});
export type Decision = z.infer<typeof DecisionSchema>;

export const ShoppingItemSchema = z.object({
  id,
  name: z.string(),
  qty: num.min(0).default(1),
  unit: z.string().default("יח'"),
  roomId: z.string().nullable().default(null),
  category: z.string().default('אחר'),
  price: nnum.default(null),
  done: z.boolean().default(false),
  source: z.enum(['manual', 'auto', 'decision']).default('manual'),
  autoKey: z.string().nullable().default(null),
  edited: z.boolean().default(false),
  note: z.string().default(''),
});
export type ShoppingItem = z.infer<typeof ShoppingItemSchema>;

export const QuoteLineSchema = z.object({
  id,
  description: z.string(),
  qty: nnum.default(null),
  unitPrice: nnum.default(null),
  total: nnum.default(null),
  confidence: num.min(0).max(1).default(1),
  needsReview: z.boolean().default(false),
});
export type QuoteLine = z.infer<typeof QuoteLineSchema>;

export const QuoteSchema = z.object({
  id,
  supplier: z.string().default(''),
  date: isoDate.default(null),
  validUntil: isoDate.default(null),
  vatMode: z.enum(['included', 'excluded', 'unknown']).default('unknown'),
  lines: z.array(QuoteLineSchema).default([]),
  subtotal: nnum.default(null),
  discount: nnum.default(null),
  vatAmount: nnum.default(null),
  total: nnum.default(null),
  terms: z
    .object({ installation: z.boolean().default(false), delivery: z.boolean().default(false), warranty: z.boolean().default(false) })
    .default({ installation: false, delivery: false, warranty: false }),
  fileId: z.string().nullable().default(null),
  notes: z.string().default(''),
  source: z.enum(['file', 'manual']).default('manual'),
  createdAt: z.string(),
});
export type Quote = z.infer<typeof QuoteSchema>;

export const TaskSchema = z.object({
  id,
  title: z.string(),
  category: z.string().default('אחר'),
  dueDate: isoDate.default(null),
  done: z.boolean().default(false),
});
export type Task = z.infer<typeof TaskSchema>;

export const DocumentSchema = z.object({
  id,
  name: z.string(),
  type: z.string().default('אחר'),
  fileId: z.string().nullable().default(null),
  addedAt: z.string(),
  notes: z.string().default(''),
});

export const WarrantySchema = z.object({
  id,
  item: z.string(),
  supplier: z.string().default(''),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  months: num.int().min(0),
  documentId: z.string().nullable().default(null),
});
export type Warranty = z.infer<typeof WarrantySchema>;

export const FileMetaSchema = z.object({
  id,
  name: z.string(),
  mime: z.string().default('application/octet-stream'),
  size: num.min(0),
  missing: z.boolean().default(false),
});
export type FileMeta = z.infer<typeof FileMetaSchema>;

export const ProjectSchema = z.object({
  formatVersion: z.literal(FORMAT_VERSION),
  id,
  createdAt: z.string(),
  updatedAt: z.string(),
  settings: SettingsSchema,
  profile: ProfileSchema,
  rooms: z.array(RoomSchema).default([]),
  measurements: z.array(MeasurementSchema).default([]),
  decisions: z.array(DecisionSchema).default([]),
  shopping: z.array(ShoppingItemSchema).default([]),
  quotes: z.array(QuoteSchema).default([]),
  tasks: z.array(TaskSchema).default([]),
  documents: z.array(DocumentSchema).default([]),
  warranties: z.array(WarrantySchema).default([]),
  files: z.array(FileMetaSchema).default([]),
});
export type Project = z.infer<typeof ProjectSchema>;

let counter = 0;
export function newId(prefix = 'x'): string {
  counter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${rand}`;
}

export function createEmptyProject(now = new Date()): Project {
  return ProjectSchema.parse({
    formatVersion: FORMAT_VERSION,
    id: newId('proj'),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    settings: {},
    profile: {},
  });
}

/** שגיאה עם הודעה בעברית שמותר להציג למשתמש כמו שהיא. */
export class UserError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'UserError';
    this.code = code;
  }
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * מיגרציה 1 ← 2:
 * בגרסה 1 המע"מ נשמר באחוזים (18), לא היו קבועי חישוב, לחדרים לא היו פתחים, ולא היו אחריויות.
 */
function migrate1to2(raw: Raw): Raw {
  const settings = isObj(raw.settings) ? { ...raw.settings } : {};
  if (typeof settings.vatRate === 'number' && settings.vatRate > 1) settings.vatRate = settings.vatRate / 100;
  if (!isObj(settings.constants)) settings.constants = { ...DEFAULT_CONSTANTS };
  const rooms = Array.isArray(raw.rooms)
    ? raw.rooms.map((r) => (isObj(r) ? { ...r, openings: Array.isArray(r.openings) ? r.openings : [] } : r))
    : [];
  return { ...raw, formatVersion: 2, settings, rooms, warranties: Array.isArray(raw.warranties) ? raw.warranties : [] };
}

const MIGRATIONS: Record<number, (raw: Raw) => Raw> = { 1: migrate1to2 };

/** מאמת נתונים גולמיים, מריץ מיגרציות לפי הצורך, ומחזיר פרויקט תקין או זורק UserError. */
export function parseProject(input: unknown): Project {
  if (!isObj(input)) throw new UserError('corrupt', 'הקובץ אינו קובץ פרויקט תקין.');
  let raw: Raw = input;
  const version = raw.formatVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new UserError('corrupt', 'בקובץ חסר מספר גרסה (formatVersion), ולכן אי אפשר לטעון אותו.');
  }
  if (version > FORMAT_VERSION) {
    throw new UserError(
      'unsupported-version',
      `הקובץ נשמר בגרסה חדשה יותר של האפליקציה (גרסת קובץ ${version}). עדכנו את האפליקציה ונסו שוב.`,
    );
  }
  for (let v = version; v < FORMAT_VERSION; v += 1) {
    const step = MIGRATIONS[v];
    if (!step) throw new UserError('unsupported-version', `גרסת קובץ ${version} אינה נתמכת.`);
    raw = step(raw);
  }
  const result = ProjectSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.join('.') || 'project';
    throw new UserError('invalid', `קובץ הפרויקט פגום ואי אפשר לטעון אותו (שדה לא תקין: ${where}).`);
  }
  return result.data;
}
