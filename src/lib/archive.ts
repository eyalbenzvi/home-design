// קובץ .homeproj: ארכיון ZIP עם project.json ותיקיית files/ לקבצים המצורפים.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { parseProject, UserError, type Project } from './schema';

export type FileMap = Map<string, Uint8Array>;

export interface LoadedArchive {
  project: Project;
  files: FileMap;
  /** הודעות לא חוסמות, למשל קבצים מצורפים שחסרים בארכיון */
  warnings: string[];
}

export function buildArchive(project: Project, files: FileMap): Uint8Array {
  const entries: Zippable = { 'project.json': strToU8(JSON.stringify(project, null, 2)) };
  for (const meta of project.files) {
    const data = files.get(meta.id);
    // קבצים שכבר דחוסים (PDF, תמונות) נשמרים בלי דחיסה נוספת
    if (data) entries[`files/${meta.id}`] = [data, { level: 0 }];
  }
  if (!Object.keys(entries).some((k) => k.startsWith('files/'))) entries['files/'] = new Uint8Array(0);
  return zipSync(entries, { level: 6 });
}

export function readArchive(data: Uint8Array): LoadedArchive {
  if (data.length === 0) throw new UserError('empty', 'הקובץ ריק ואי אפשר לטעון ממנו פרויקט.');
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data);
  } catch {
    throw new UserError('corrupt', 'הקובץ פגום או שאינו קובץ פרויקט (‎.homeproj). הפרויקט הנוכחי לא השתנה.');
  }
  const projectEntry = entries['project.json'];
  if (!projectEntry) throw new UserError('corrupt', 'בקובץ חסר project.json, ולכן אי אפשר לטעון אותו. הפרויקט הנוכחי לא השתנה.');
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(projectEntry));
  } catch {
    throw new UserError('corrupt', 'הקובץ project.json שבתוך הארכיון פגום. הפרויקט הנוכחי לא השתנה.');
  }
  const project = parseProject(raw);
  const files: FileMap = new Map();
  const warnings: string[] = [];
  const hasFilesDir = Object.keys(entries).some((k) => k.startsWith('files/'));
  let missing = 0;
  project.files = project.files.map((meta) => {
    const blob = entries[`files/${meta.id}`];
    if (blob) {
      files.set(meta.id, blob);
      return { ...meta, missing: false };
    }
    missing += 1;
    return { ...meta, missing: true };
  });
  if (!hasFilesDir && project.files.length > 0) {
    warnings.push(`הפרויקט נטען, אבל בקובץ חסרה תיקיית files/ ולכן ${missing} קבצים מצורפים לא נטענו. אפשר להעלות אותם מחדש.`);
  } else if (missing > 0) {
    warnings.push(`הפרויקט נטען, אבל ${missing} קבצים מצורפים חסרים בקובץ. אפשר להעלות אותם מחדש.`);
  }
  return { project, files, warnings };
}

export function archiveFileName(project: Project, now = new Date()): string {
  const safe = project.settings.projectName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'הבית שלנו';
  return `${safe} ${now.toISOString().slice(0, 10)}.homeproj`;
}
