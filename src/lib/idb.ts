// שמירה אוטומטית ב-IndexedDB. זה גיבוי ביניים בלבד: הקובץ שהדייר שומר הוא המקור.
import type { FileMap } from './archive';

const DB_NAME = 'home-design';
const DB_VERSION = 1;
const STATE = 'state';
const FILES = 'files';

export interface StoredState {
  project: unknown;
  /** יש שינויים שעוד לא נשמרו לקובץ */
  dirty: boolean;
  savedAt: string;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STATE)) db.createObjectStore(STATE);
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB לא זמין'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveState(state: StoredState): Promise<void> {
  const db = await open();
  try {
    const tx = db.transaction(STATE, 'readwrite');
    tx.objectStore(STATE).put(state, 'current');
    await done(tx);
  } finally {
    db.close();
  }
}

export async function loadState(): Promise<StoredState | null> {
  const db = await open();
  try {
    const result = await request(db.transaction(STATE, 'readonly').objectStore(STATE).get('current'));
    return (result as StoredState | undefined) ?? null;
  } finally {
    db.close();
  }
}

export async function putFile(id: string, data: Uint8Array): Promise<void> {
  const db = await open();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    tx.objectStore(FILES).put(data, id);
    await done(tx);
  } finally {
    db.close();
  }
}

export async function deleteFile(id: string): Promise<void> {
  const db = await open();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    tx.objectStore(FILES).delete(id);
    await done(tx);
  } finally {
    db.close();
  }
}

export async function loadFiles(): Promise<FileMap> {
  const db = await open();
  try {
    const store = db.transaction(FILES, 'readonly').objectStore(FILES);
    const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
    const map: FileMap = new Map();
    keys.forEach((key, i) => map.set(String(key), new Uint8Array(values[i] as ArrayBufferLike)));
    return map;
  } finally {
    db.close();
  }
}

/** מחליף את כל הקבצים השמורים (אחרי טעינה מקובץ או פרויקט חדש). */
export async function replaceFiles(files: FileMap): Promise<void> {
  const db = await open();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    const store = tx.objectStore(FILES);
    store.clear();
    for (const [id, data] of files) store.put(data, id);
    await done(tx);
  } finally {
    db.close();
  }
}

export async function clearAll(): Promise<void> {
  const db = await open();
  try {
    const tx = db.transaction([STATE, FILES], 'readwrite');
    tx.objectStore(STATE).clear();
    tx.objectStore(FILES).clear();
    await done(tx);
  } finally {
    db.close();
  }
}
