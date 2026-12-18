// זיהוי סוג קובץ לפי התוכן (magic bytes), לא לפי הסיומת.
import { unzipSync } from 'fflate';
import { UserError } from './schema';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export type FileKind = 'pdf' | 'docx' | 'xlsx' | 'xls' | 'png' | 'jpeg' | 'webp' | 'heic' | 'csv' | 'zip' | 'dwg' | 'unknown';

const startsWith = (data: Uint8Array, bytes: number[], offset = 0) => bytes.every((b, i) => data[offset + i] === b);
const ascii = (data: Uint8Array, start: number, end: number) => String.fromCharCode(...data.subarray(start, end));

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'];

function looksLikeText(data: Uint8Array): boolean {
  const sample = data.subarray(0, Math.min(data.length, 4096));
  for (const byte of sample) if (byte === 0) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, Math.min(data.length, 65536)));
    return true;
  } catch {
    // ייתכן שחתכנו תו באמצע; ננסה בלי 3 הבתים האחרונים
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, Math.max(0, Math.min(data.length, 65536) - 3)));
      return true;
    } catch {
      return false;
    }
  }
}

export function detectFileKind(data: Uint8Array): FileKind {
  if (data.length < 4) return data.length > 0 && looksLikeText(data) ? 'csv' : 'unknown';
  if (startsWith(data, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  if (startsWith(data, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (startsWith(data, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(data, [0x52, 0x49, 0x46, 0x46]) && data.length >= 12 && ascii(data, 8, 12) === 'WEBP') return 'webp';
  if (data.length >= 12 && ascii(data, 4, 8) === 'ftyp' && HEIC_BRANDS.includes(ascii(data, 8, 12))) return 'heic';
  if (startsWith(data, [0xd0, 0xcf, 0x11, 0xe0])) return 'xls';
  if (ascii(data, 0, 4) === 'AC10') return 'dwg';
  if (startsWith(data, [0x50, 0x4b, 0x03, 0x04]) || startsWith(data, [0x50, 0x4b, 0x05, 0x06])) {
    try {
      // קוראים רק את שמות הרשומות, בלי לפרוס את התוכן
      const names: string[] = [];
      unzipSync(data, { filter: (file) => { names.push(file.name); return false; } });
      if (names.some((n) => n.startsWith('word/'))) return 'docx';
      if (names.some((n) => n.startsWith('xl/'))) return 'xlsx';
    } catch {
      return 'zip';
    }
    return 'zip';
  }
  return looksLikeText(data) ? 'csv' : 'unknown';
}

export const KIND_MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  heic: 'image/heic',
  csv: 'text/csv',
  zip: 'application/zip',
  dwg: 'application/acad',
  unknown: 'application/octet-stream',
};

const ANALYZABLE: FileKind[] = ['pdf', 'docx', 'xlsx', 'xls', 'png', 'jpeg', 'webp', 'heic', 'csv'];

/** בדיקות קבלה לקובץ שהועלה. זורק UserError עם הודעה ברורה, או מחזיר את הסוג שזוהה. */
export function validateUpload(data: Uint8Array, opts: { forAnalysis?: boolean } = {}): FileKind {
  if (data.length === 0) throw new UserError('empty', 'הקובץ ריק. בחרו קובץ אחר או הזינו את הפרטים ידנית.');
  if (data.length > MAX_UPLOAD_BYTES) {
    const mb = (data.length / 1024 / 1024).toFixed(1);
    throw new UserError('too-large', `הקובץ גדול מדי (${mb}MB). אפשר להעלות קבצים עד 20MB.`);
  }
  const kind = detectFileKind(data);
  if (kind === 'dwg') throw new UserError('dwg', 'קובצי DWG לא נתמכים. מומלץ להמיר את התוכנית ל-PDF ולהעלות שוב.');
  if (kind === 'unknown' || (opts.forAnalysis && !ANALYZABLE.includes(kind))) {
    throw new UserError('unsupported', 'סוג הקובץ לא נתמך. אפשר להעלות PDF, Word (DOCX), Excel (XLSX), CSV או תמונה.');
  }
  return kind;
}
