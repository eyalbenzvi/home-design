// ניתוח קובץ אחד מתוך חבילת מסמכים, בדפדפן: חילוץ טקסט, סיווג, ולפי הסוג ניתוח הצעה, תוכנית או אחריות.
import { classifyDocument, warrantyMonths, type Classified } from '../lib/bundle';
import { validateUpload, type FileKind } from '../lib/filetype';
import { UserError } from '../lib/schema';
import { browserEnv } from './browserEnv';
import { extractLines } from './extract';
import { readPlan } from './planBrowser';
import { boxMeters, pixelsPerMeter } from './planVision';
import { findDate, parsePlanLines, parseQuoteLines, type ParsedQuote, type PlanRoom } from './text';

export interface BundlePlanRoom { name: string; type: string; width: number | null; length: number | null; area: number | null; x: number | null; y: number | null }
export interface BundleAnalysis {
  kind: FileKind;
  classified: Classified;
  usedOcr: boolean;
  quote: ParsedQuote | null;
  rooms: BundlePlanRoom[];
  /** חדרים שזוהו בתוכנית בלי מידות אמינות, ולכן לא יתווספו לבד */
  unsureRooms: string[];
  warranty: { months: number | null; date: string | null } | null;
  notes: string[];
}

const DRAWABLE: FileKind[] = ['pdf', 'png', 'jpeg', 'webp', 'heic'];
const measured = (rooms: PlanRoom[]) => rooms.filter((r) => (r.width && r.length) || r.area);

async function analyzePlan(data: Uint8Array, kind: FileKind, textRooms: PlanRoom[], notes: string[]): Promise<{ rooms: BundlePlanRoom[]; unsure: string[] }> {
  // 1. מידות כתובות בטקסט
  if (measured(textRooms).length > 0) {
    return { rooms: measured(textRooms).map((r) => ({ ...r, x: null, y: null })), unsure: textRooms.filter((r) => !measured([r]).length).map((r) => r.name) };
  }
  // 2. שרטוט: שמות החדרים מ-OCR והמידות מהקירות ומקנה המידה
  if (!DRAWABLE.includes(kind)) return { rooms: [], unsure: [] };
  const visual = await readPlan(data);
  if (visual.pageCount > 1) notes.push(`בקובץ יש ${visual.pageCount} עמודים, ונקרא רק הראשון. את השאר אפשר לפתוח במסך החדרים.`);
  const ppm = visual.dpi && visual.scale ? pixelsPerMeter(visual.dpi, visual.scale) : null;
  if (!ppm) {
    if (visual.rooms.length) notes.push('זוהו חדרים בשרטוט, אבל לא נמצא קנה מידה ולכן אין מידות. פתחו את התוכנית במסך החדרים וכיילו לפי מידה ידועה.');
    return { rooms: [], unsure: visual.rooms.map((r) => r.name) };
  }
  const pos = (px: number) => Math.round((px / ppm) * 20) / 20;
  const sure = visual.rooms.filter((r) => r.sure);
  if (sure.length) notes.push(`מידות החדרים חושבו מהשרטוט לפי קנה מידה 1:${visual.scale}. כדאי לוודא מול מידה אחת שאתם מכירים.`);
  return {
    rooms: sure.map((r) => {
      const d = boxMeters(r, ppm);
      return { name: r.name, type: r.type, width: d.width, length: d.length, area: d.area, x: pos(r.x0), y: pos(r.y0) };
    }),
    unsure: visual.rooms.filter((r) => !r.sure).map((r) => r.name),
  };
}

/** מנתח קובץ אחד. זורק UserError כשהקובץ לא נתמך או פגום. */
export async function analyzeBundleFile(name: string, data: Uint8Array): Promise<BundleAnalysis> {
  const kind = validateUpload(data, { forAnalysis: true });
  const notes: string[] = [];
  const extracted = await extractLines(data, browserEnv);
  const quote = parseQuoteLines(extracted.lines);
  const textRooms = parsePlanLines(extracted.segments ?? extracted.lines);
  const texts = extracted.lines.map((l) => (l.cells?.length ? l.cells.join(' ') : l.text));
  const classified = classifyDocument({ name, lines: texts, priceLines: quote.lines.length, hasTotal: quote.total !== null, planRooms: textRooms.length, drawable: DRAWABLE.includes(kind) });
  if (extracted.usedOcr) notes.push('הטקסט נקרא מתמונה (OCR), ולכן כדאי לבדוק את הפרטים.');

  const result: BundleAnalysis = { kind, classified, usedOcr: extracted.usedOcr, quote: null, rooms: [], unsureRooms: [], warranty: null, notes };
  if (classified.type === 'quote') {
    result.quote = quote;
  } else if (classified.type === 'plan') {
    try {
      const plan = await analyzePlan(data, kind, textRooms, notes);
      result.rooms = plan.rooms;
      result.unsureRooms = plan.unsure;
    } catch (err) {
      notes.push(err instanceof UserError ? err.message : 'קריאת השרטוט נכשלה. אפשר לפתוח אותו במסך החדרים.');
    }
  } else if (classified.type === 'warranty') {
    const text = texts.join('\n');
    result.warranty = { months: warrantyMonths(text), date: findDate(text) };
  }
  return result;
}
