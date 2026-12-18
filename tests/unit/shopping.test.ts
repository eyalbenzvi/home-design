import { describe, expect, it } from 'vitest';
import { createEmptyProject, type Project, type Room, OPENING_EXTRA } from '../../src/lib/schema';
import { computeAutoItems, groupShopping, shoppingToText, syncAutoItems } from '../../src/lib/shopping';
import { addTemplateTasks, TASK_TEMPLATE } from '../../src/lib/taskTemplate';

const room = (patch: Partial<Room>): Room => ({
  id: 'r1', name: 'סלון', type: 'סלון', width: 4, length: 5, polygon: [], height: null, status: 'empty', openings: [], items: [],
  needs: { paint: true, flooring: true, curtains: true }, notes: '', finish: { floor: null, wall: null }, plan: null, ...patch,
});
const withRooms = (rooms: Room[]): Project => ({ ...createEmptyProject(), rooms });
let n = 0;
const makeId = () => `id${(n += 1)}`;

describe('פריטים אוטומטיים', () => {
  it('חדר 4 על 5 בגובה 2.6: צבע וריצוף', () => {
    const items = computeAutoItems(withRooms([room({})]));
    expect(items).toEqual([
      { autoKey: 'paint:r1', name: 'צבע לקירות: סלון', qty: 11, unit: 'ליטר', roomId: 'r1', category: 'צבע' },
      { autoKey: 'floor:r1', name: 'ריצוף: סלון', qty: 16, unit: 'קופסאות', roomId: 'r1', category: 'ריצוף' },
    ]);
  });
  it('פתחים מקטינים את כמות הצבע, וחלון מוסיף מוט ובד', () => {
    const items = computeAutoItems(withRooms([room({
      openings: [{ id: 'd', kind: 'door', width: 0.8, height: 2.05, wall: null, ...OPENING_EXTRA }, { id: 'w', kind: 'window', width: 2, height: 1.5, wall: null, ...OPENING_EXTRA }],
      needs: { paint: true, flooring: false, curtains: true },
    })]));
    // קירות: 18 × 2.6 − (1.64 + 3) = 42.16 → 42.16 × 2 / 10 × 1.1 = 9.28 → 10
    expect(items.find((i) => i.autoKey === 'paint:r1')?.qty).toBe(10);
    expect(items.find((i) => i.autoKey === 'rod:r1:w')?.qty).toBe(2.4);
    expect(items.find((i) => i.autoKey === 'fabric:r1:w')?.qty).toBe(4.2);
    expect(items.some((i) => i.autoKey.startsWith('floor'))).toBe(false);
  });
  it('חדר בלי מידות לא מייצר צבע או ריצוף', () => {
    expect(computeAutoItems(withRooms([room({ width: null })]))).toEqual([]);
  });
  it('מה שלא מסומן כנדרש לא נכנס', () => {
    expect(computeAutoItems(withRooms([room({ needs: { paint: false, flooring: false, curtains: false }, openings: [{ id: 'w', kind: 'window', width: 1, height: 1, wall: null, ...OPENING_EXTRA }] })]))).toEqual([]);
  });
  it('קבועי החישוב מההגדרות משפיעים', () => {
    const project = withRooms([room({ needs: { paint: true, flooring: false, curtains: false } })]);
    project.settings.constants.paintCoats = 3;
    expect(computeAutoItems(project)[0].qty).toBe(16); // 46.8 × 3 / 10 × 1.1 = 15.44
  });
});

describe('סנכרון רשימת הקניות', () => {
  const desired = computeAutoItems(withRooms([room({})]));
  it('מוסיף פריטים חדשים', () => {
    const list = syncAutoItems([], desired, makeId);
    expect(list).toHaveLength(2);
    expect(list.every((i) => i.source === 'auto' && !i.edited)).toBe(true);
  });
  it('בלי שינוי מחזיר את אותו מערך בדיוק', () => {
    const list = syncAutoItems([], desired, makeId);
    expect(syncAutoItems(list, desired, makeId)).toBe(list);
  });
  it('מעדכן כמות כשהחדר משתנה', () => {
    const list = syncAutoItems([], desired, makeId);
    const bigger = computeAutoItems(withRooms([room({ width: 6 })]));
    const next = syncAutoItems(list, bigger, makeId);
    expect(next.find((i) => i.autoKey === 'floor:r1')?.qty).toBe(23); // 30 × 1.1 / 1.44 = 22.9
    expect(next.find((i) => i.autoKey === 'floor:r1')?.id).toBe(list.find((i) => i.autoKey === 'floor:r1')?.id);
  });
  it('לא נוגע בפריט שנערך ידנית', () => {
    const list = syncAutoItems([], desired, makeId).map((i) => (i.autoKey === 'paint:r1' ? { ...i, qty: 15, name: 'צבע לבן מט', edited: true } : i));
    const next = syncAutoItems(list, computeAutoItems(withRooms([room({ width: 6 })])), makeId);
    expect(next.find((i) => i.autoKey === 'paint:r1')).toMatchObject({ qty: 15, name: 'צבע לבן מט', edited: true });
  });
  it('לא מוחק פריט שנערך או נקנה גם כשהחדר נמחק, ומוחק את השאר', () => {
    const list = syncAutoItems([], desired, makeId).map((i) => (i.autoKey === 'paint:r1' ? { ...i, edited: true } : i));
    const next = syncAutoItems(list, [], makeId);
    expect(next.map((i) => i.autoKey)).toEqual(['paint:r1']);
    const bought = syncAutoItems([], desired, makeId).map((i) => ({ ...i, done: true }));
    expect(syncAutoItems(bought, [], makeId)).toHaveLength(2);
  });
  it('פריטים ידניים נשארים במקומם', () => {
    const manual = { id: 'm1', name: 'מברגה', qty: 1, unit: "יח'", roomId: null, category: 'אחר', price: null, done: false, source: 'manual' as const, autoKey: null, edited: false, note: '' };
    const next = syncAutoItems([manual], desired, makeId);
    expect(next[0]).toBe(manual);
    expect(next).toHaveLength(3);
  });
});

describe('קיבוץ והעתקה', () => {
  const project = withRooms([room({})]);
  project.shopping = syncAutoItems([], computeAutoItems(project), makeId);
  project.shopping.push({ id: 'm1', name: 'מברגה', qty: 1, unit: "יח'", roomId: null, category: 'אחר', price: 250, done: true, source: 'manual', autoKey: null, edited: false, note: '' });
  it('קיבוץ לפי חדר', () => {
    expect(groupShopping(project, 'room').map((g) => [g.title, g.items.length])).toEqual([['סלון', 2], ['כללי', 1]]);
  });
  it('קיבוץ לפי קטגוריה', () => {
    expect(groupShopping(project, 'category').map((g) => g.title)).toEqual(['צבע', 'ריצוף', 'אחר']);
  });
  it('טקסט להעתקה', () => {
    expect(shoppingToText(project, 'room')).toBe(
      ['רשימת קניות: הבית שלנו', '', 'סלון:', '[ ] צבע לקירות: סלון: 11 ליטר', '[ ] ריצוף: סלון: 16 קופסאות', '', 'כללי:', "[x] מברגה: 1 יח', 250 ₪"].join('\n'),
    );
  });
});

describe('תבנית משימות', () => {
  it('מוסיפה את כל התחומים עם תאריכי יעד לפני הכניסה', () => {
    const tasks = addTemplateTasks([], '2027-03-01', makeId);
    expect(tasks).toHaveLength(TASK_TEMPLATE.length);
    expect(new Set(tasks.map((t) => t.category))).toEqual(new Set(['חשמל ותקשורת', 'מים', 'ביטוח', 'הובלה', 'ניקיון', 'אספקה', 'כלי בית']));
    expect(tasks.find((t) => t.title === 'הזמנת הובלה')?.dueDate).toBe('2027-01-30');
    expect(tasks.every((t) => t.dueDate! < '2027-03-01')).toBe(true);
  });
  it('בלי תאריך כניסה אין תאריכי יעד', () => {
    expect(addTemplateTasks([], null, makeId).every((t) => t.dueDate === null)).toBe(true);
  });
  it('לא מוסיפה משימה שכבר קיימת', () => {
    const tasks = addTemplateTasks([], null, makeId);
    expect(addTemplateTasks(tasks, null, makeId)).toBe(tasks);
    expect(addTemplateTasks(tasks.slice(0, 3), null, makeId)).toHaveLength(TASK_TEMPLATE.length);
  });
});
