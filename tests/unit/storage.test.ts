// שמירה אוטומטית ל-IndexedDB (עם fake-indexeddb), שחזור אחרי "טעינה מחדש", ודגל השינויים שלא נשמרו.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as idb from '../../src/lib/idb';
import { UserError } from '../../src/lib/schema';
import {
  addFile, AUTOSAVE_DELAY_MS, exportArchive, flushSave, getFile, getState, importArchive, init, newProject, removeFile, resetMemoryForTests, update,
} from '../../src/store/store';

const addRoom = (name: string) =>
  update((p) => ({
    ...p,
    rooms: [...p.rooms, { id: `room_${name}`, name, type: 'סלון', width: 4, length: 5, polygon: [], height: null, status: 'empty', openings: [], items: [], needs: { paint: true, flooring: false, curtains: true }, notes: '', finish: { floor: null, wall: null }, plan: null }],
  }));

/** מדמה סגירה ופתיחה מחדש של הדף: הזיכרון מתאפס, IndexedDB נשאר. */
async function reload() {
  resetMemoryForTests();
  await init();
}

beforeEach(async () => {
  resetMemoryForTests();
  await idb.clearAll();
  await init();
});
afterEach(() => vi.useRealTimers());

describe('שמירה אוטומטית', () => {
  it('שינוי נשמר ל-IndexedDB רק אחרי debounce של שנייה', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    addRoom('סלון');
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 100);
    expect(await idb.loadState()).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await flushSave();
    const stored = await idb.loadState();
    expect((stored?.project as { rooms: unknown[] }).rooms).toHaveLength(1);
    expect(stored?.dirty).toBe(true);
  });

  it('רצף שינויים מהיר נשמר פעם אחת, עם המצב האחרון', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const spy = vi.spyOn(idb, 'saveState');
    addRoom('א');
    await vi.advanceTimersByTimeAsync(500);
    addRoom('ב');
    await vi.advanceTimersByTimeAsync(500);
    addRoom('ג');
    expect(spy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS + 50);
    vi.useRealTimers();
    await flushSave();
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][0].project as { rooms: unknown[] }).rooms).toHaveLength(3);
    spy.mockRestore();
  });

  it('טעינה מחדש משחזרת את המצב מ-IndexedDB, כולל פריטים אוטומטיים וקבצים', async () => {
    addRoom('סלון');
    const fileId = addFile('קבלה.pdf', new Uint8Array([1, 2, 3, 4]), 'application/pdf');
    await flushSave();
    const before = getState().project;
    expect(before.shopping.map((s) => s.autoKey)).toEqual(['paint:room_סלון']);

    await reload();
    expect(getState().ready).toBe(true);
    expect(getState().project).toEqual(before);
    expect(getFile(fileId)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('מחיקת קובץ מצורף נשמרת גם היא', async () => {
    const fileId = addFile('a.png', new Uint8Array([9, 9]), 'image/png');
    await flushSave();
    removeFile(fileId);
    await flushSave();
    await reload();
    expect(getFile(fileId)).toBeUndefined();
    expect(getState().project.files).toEqual([]);
  });

  it('נתונים פגומים ב-IndexedDB לא מפילים את האפליקציה: מתחילים פרויקט ריק', async () => {
    await idb.saveState({ project: { formatVersion: 2, rooms: 'זבל' }, dirty: true, savedAt: '' });
    await reload();
    expect(getState().ready).toBe(true);
    expect(getState().project.rooms).toEqual([]);
  });
});

describe('שינויים שלא נשמרו לקובץ', () => {
  it('פרויקט חדש אינו מסומן, ושינוי מסמן אותו', () => {
    expect(getState().dirty).toBe(false);
    addRoom('סלון');
    expect(getState().dirty).toBe(true);
  });

  it('הדגל שורד טעינה מחדש, כדי שהאישור יופיע גם אחרי סגירת הדף', async () => {
    addRoom('סלון');
    await flushSave();
    await reload();
    expect(getState().dirty).toBe(true);
  });

  it('שמירה לקובץ מנקה את הדגל, גם אחרי טעינה מחדש', async () => {
    addRoom('סלון');
    const { name, data } = await exportArchive();
    expect(name).toMatch(/\.homeproj$/);
    expect(data.length).toBeGreaterThan(100);
    expect(getState().dirty).toBe(false);
    await reload();
    expect(getState().dirty).toBe(false);
    expect(getState().project.rooms).toHaveLength(1);
  });

  it('שמירה לקובץ, שינוי, וטעינה מהקובץ מחזירים את המצב השמור', async () => {
    addRoom('סלון');
    const fileId = addFile('תוכנית.pdf', new Uint8Array([5, 6, 7]), 'application/pdf');
    const saved = getState().project;
    const { data } = await exportArchive();

    addRoom('מטבח');
    removeFile(fileId);
    expect(getState().dirty).toBe(true);

    expect(await importArchive(data)).toEqual([]);
    expect(getState().project).toEqual(saved);
    expect(getState().dirty).toBe(false);
    expect(getFile(fileId)).toEqual(new Uint8Array([5, 6, 7]));

    await reload();
    expect(getState().project).toEqual(saved);
    expect(getFile(fileId)).toEqual(new Uint8Array([5, 6, 7]));
  });

  it('טעינת קובץ פגום זורקת הודעה ברורה ולא משנה את המצב הנוכחי', async () => {
    addRoom('סלון');
    const before = getState().project;
    await expect(importArchive(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toBeInstanceOf(UserError);
    expect(getState().project).toBe(before);
    expect(getState().dirty).toBe(true);
  });

  it('פרויקט חדש מנקה את הנתונים, את הקבצים ואת הדגל', async () => {
    addRoom('סלון');
    addFile('a.png', new Uint8Array([1]), 'image/png');
    await flushSave();
    await newProject();
    expect(getState().project.rooms).toEqual([]);
    expect(getState().dirty).toBe(false);
    await reload();
    expect(getState().project.rooms).toEqual([]);
    expect((await idb.loadFiles()).size).toBe(0);
  });
});
