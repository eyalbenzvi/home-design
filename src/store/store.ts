// מצב האפליקציה: פרויקט אחד בזיכרון, שמירה אוטומטית ל-IndexedDB, ושמירה או טעינה מקובץ.
import { useSyncExternalStore } from 'react';
import { archiveFileName, buildArchive, readArchive, type FileMap } from '../lib/archive';
import * as idb from '../lib/idb';
import { parseRulesFile, type Rule } from '../lib/rules';
import { createEmptyProject, newId, parseProject, type FileMeta, type Project } from '../lib/schema';
import { computeAutoItems, syncAutoItems } from '../lib/shopping';
import defaultRules from '../../public/rules.json';

export const AUTOSAVE_DELAY_MS = 1000;

export interface AppState {
  ready: boolean;
  project: Project;
  /** יש שינויים שעוד לא נשמרו לקובץ */
  dirty: boolean;
  rules: Rule[];
  /** שגיאת שמירה אוטומטית, אם יש */
  storageError: string | null;
}

let state: AppState = {
  ready: false,
  project: createEmptyProject(),
  dirty: false,
  rules: parseRulesFile(defaultRules),
  storageError: null,
};
let files: FileMap = new Map();
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSave: Promise<void> = Promise.resolve();

function set(partial: Partial<AppState>): void {
  state = { ...state, ...partial };
  for (const listener of listeners) listener();
}

export const getState = (): AppState => state;
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}
export const useProject = (): Project => useApp((s) => s.project);

function withAutoItems(project: Project): Project {
  const shopping = syncAutoItems(project.shopping, computeAutoItems(project));
  return shopping === project.shopping ? project : { ...project, shopping };
}

async function persist(): Promise<void> {
  try {
    await idb.saveState({ project: state.project, dirty: state.dirty, savedAt: new Date().toISOString() });
    if (state.storageError) set({ storageError: null });
  } catch {
    set({ storageError: 'השמירה האוטומטית במכשיר נכשלה. כדאי לשמור לקובץ כדי לא לאבד שינויים.' });
  }
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    pendingSave = pendingSave.then(persist);
  }, AUTOSAVE_DELAY_MS);
}

/** שומר מיד (בלי להמתין ל-debounce) ומחכה לסיום. */
export async function flushSave(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    pendingSave = pendingSave.then(persist);
  }
  await pendingSave;
}

/** עדכון הפרויקט. כל שינוי מסמן "לא נשמר לקובץ" ומתזמן שמירה אוטומטית. */
export function update(change: (project: Project) => Project): void {
  const next = change(state.project);
  if (next === state.project) return;
  set({ project: withAutoItems({ ...next, updatedAt: new Date().toISOString() }), dirty: true });
  scheduleSave();
}

// ---------- קבצים מצורפים ----------

export function getFile(id: string): Uint8Array | undefined {
  return files.get(id);
}

export function addFile(name: string, data: Uint8Array, mime: string): string {
  const meta: FileMeta = { id: newId('file'), name, mime, size: data.length, missing: false };
  files.set(meta.id, data);
  pendingSave = pendingSave.then(() => idb.putFile(meta.id, data)).catch(() => {
    set({ storageError: 'שמירת הקובץ המצורף במכשיר נכשלה. כדאי לשמור לקובץ.' });
  });
  update((p) => ({ ...p, files: [...p.files, meta] }));
  return meta.id;
}

export function removeFile(id: string): void {
  files.delete(id);
  pendingSave = pendingSave.then(() => idb.deleteFile(id)).catch(() => undefined);
  update((p) => ({ ...p, files: p.files.filter((f) => f.id !== id) }));
}

// ---------- מחזור חיים ----------

async function replaceAll(project: Project, newFiles: FileMap, dirty: boolean): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  files = newFiles;
  set({ project: withAutoItems(project), dirty });
  pendingSave = pendingSave.then(async () => {
    try {
      await idb.replaceFiles(newFiles);
    } catch {
      /* מדווח דרך persist */
    }
    await persist();
  });
  await pendingSave;
}

/** טוען את המצב האחרון מ-IndexedDB. אם אין או שהוא פגום, מתחיל פרויקט ריק. */
export async function init(rulesUrl?: string): Promise<void> {
  let project = createEmptyProject();
  let dirty = false;
  try {
    const stored = await idb.loadState();
    if (stored) {
      project = parseProject(stored.project);
      dirty = stored.dirty;
      files = await idb.loadFiles();
    }
  } catch {
    files = new Map();
  }
  let rules = state.rules;
  if (rulesUrl) {
    try {
      const res = await fetch(rulesUrl);
      if (res.ok) rules = parseRulesFile(await res.json());
    } catch {
      /* נשארים עם הכללים המובנים */
    }
  }
  set({ ready: true, project, dirty, rules });
}

export async function newProject(): Promise<void> {
  await replaceAll(createEmptyProject(), new Map(), false);
}

/** בונה את קובץ ה-.homeproj ומסמן שהכול נשמר. ההורדה עצמה נעשית בשכבת הממשק. */
export async function exportArchive(): Promise<{ name: string; data: Uint8Array }> {
  const data = buildArchive(state.project, files);
  const name = archiveFileName(state.project);
  set({ dirty: false });
  await flushSave();
  await persist();
  return { name, data };
}

/** טוען פרויקט מקובץ. זורק UserError אם הקובץ לא תקין, והמצב הנוכחי לא משתנה. */
/** onValid נקרא אחרי שהקובץ נמצא תקין ולפני שהפרויקט מוחלף (למשל כדי לעבור למסך הבית). */
export async function importArchive(data: Uint8Array, onValid?: () => void): Promise<string[]> {
  const loaded = readArchive(data);
  onValid?.();
  await replaceAll(loaded.project, loaded.files, false);
  return loaded.warnings;
}

/** לבדיקות: מאפס את המצב שבזיכרון, כאילו הדף נטען מחדש. */
export function resetMemoryForTests(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  files = new Map();
  pendingSave = Promise.resolve();
  state = { ready: false, project: createEmptyProject(), dirty: false, rules: parseRulesFile(defaultRules), storageError: null };
}
