import { describe, expect, it } from 'vitest';
import {
  defaultFloor, describeRoom, furnitureKind, FURNITURE_HEIGHT, houseLayout, layoutOpenings, neighbourGap, placeFurniture, planWall, roomBox, snapItem, snapOpening, wallHex, wallLength, wallPanels,
  WALL_COLORS, type PlacedItem, type RoomBox, type WallId,
} from '../../src/lib/scene3d';
import { RoomSchema, type Opening, ITEM_EXTRA, OPENING_EXTRA } from '../../src/lib/schema';

const box = (w: number, l: number, h = 2.7): RoomBox => ({ w, l, h, approx: false, reason: '' });
const door = (id: string, width = 0.8, wall: WallId | null = null): Opening => ({ id, kind: 'door', width, height: 2.05, wall, ...OPENING_EXTRA });
const win = (id: string, width = 1.2, wall: WallId | null = null, height = 1.1): Opening => ({ id, kind: 'window', width, height, wall, ...OPENING_EXTRA });
const item = (id: string, name: string, width: number, depth: number) => ({ id, name, width, depth, ...ITEM_EXTRA });

/** המלבן שהרהיט תופס על הרצפה, אחרי הסיבוב. */
function footprint(p: PlacedItem) {
  const turned = Math.abs(Math.sin(p.rot)) > 0.5;
  const w = turned ? p.d : p.w;
  const d = turned ? p.w : p.d;
  return { x0: p.cx - w / 2, x1: p.cx + w / 2, z0: p.cz - d / 2, z1: p.cz + d / 2 };
}
const overlap = (a: PlacedItem, b: PlacedItem) => {
  const A = footprint(a);
  const B = footprint(b);
  return Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0) > 0.001 && Math.min(A.z1, B.z1) - Math.max(A.z0, B.z0) > 0.001;
};

describe('roomBox', () => {
  it('משתמש במידות שהוזנו ובגובה ברירת המחדל', () => {
    expect(roomBox({ width: 4, length: 5, height: null, polygon: [] }, 2.6)).toEqual({ w: 4, l: 5, h: 2.6, approx: false, reason: '' });
  });
  it('גובה החדר גובר על ברירת המחדל', () => {
    expect(roomBox({ width: 4, length: 5, height: 3.1, polygon: [] }, 2.6).h).toBe(3.1);
  });
  it('גובה לא סביר מוחלף בברירת המחדל, וברירת מחדל לא סבירה נחתכת', () => {
    expect(roomBox({ width: 4, length: 5, height: 0.4, polygon: [] }, 2.7).h).toBe(2.7);
    expect(roomBox({ width: 4, length: 5, height: null, polygon: [] }, 0).h).toBe(2.7);
    expect(roomBox({ width: 4, length: 5, height: null, polygon: [] }, 12).h).toBe(6);
  });
  it('בלי מידות מציג חדר משוער ומסמן זאת', () => {
    expect(roomBox({ width: null, length: null, height: null, polygon: [] }, 2.7)).toMatchObject({ w: 3, l: 3, approx: true, reason: 'missing' });
  });
  it('כשיש רק צלע אחת, החדר המשוער ריבועי', () => {
    expect(roomBox({ width: 4.2, length: null, height: null, polygon: [] }, 2.7)).toMatchObject({ w: 4.2, l: 4.2, approx: true });
  });
  it('חדר לא מלבני מוצג כמלבן החוסם', () => {
    const polygon = [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 0, y: 4 }];
    expect(roomBox({ width: null, length: null, height: null, polygon }, 2.7)).toMatchObject({ w: 5, l: 4, approx: true, reason: 'polygon' });
  });
});

describe('layoutOpenings', () => {
  it('דלת לקיר התחתון וחלון לקיר העליון, ממורכזים', () => {
    const out = layoutOpenings({ openings: [door('d'), win('w')] }, box(4, 5));
    expect(out.find((o) => o.id === 'd')).toMatchObject({ wall: 's', start: 1.6, width: 0.8, sill: 0, height: 2.05, auto: true });
    expect(out.find((o) => o.id === 'w')).toMatchObject({ wall: 'n', start: 1.4, width: 1.2, sill: 0.95, height: 1.1 });
  });
  it('מכבד קיר שהדייר בחר', () => {
    const out = layoutOpenings({ openings: [win('w', 1.2, 'e')] }, box(4, 5));
    expect(out[0]).toMatchObject({ wall: 'e', auto: false, start: 1.9 });
  });
  it('שני חלונות על אותו קיר לא חופפים ונשארים בתוך הקיר', () => {
    const out = layoutOpenings({ openings: [win('a', 1.5, 'n'), win('b', 1.5, 'n')] }, box(4, 5)).sort((a, b) => a.start - b.start);
    expect(out[0].start).toBeGreaterThan(0);
    expect(out[0].start + out[0].width).toBeLessThan(out[1].start);
    expect(out[1].start + out[1].width).toBeLessThan(4);
  });
  it('כשאין מקום על הקיר המועדף עובר לקיר הבא', () => {
    const out = layoutOpenings({ openings: [win('a', 2.5), win('b', 2.5)] }, box(3, 5));
    expect(out.find((o) => o.id === 'a')!.wall).toBe('n');
    expect(out.find((o) => o.id === 'b')!.wall).toBe('e');
  });
  it('פתחים שנכפו על קיר קצר מדי מוקטנים כך שייכנסו', () => {
    const out = layoutOpenings({ openings: [win('a', 2, 'n'), win('b', 2, 'n')] }, box(3, 4)).sort((a, b) => a.start - b.start);
    expect(out[0].start).toBeGreaterThan(0);
    expect(out[1].start + out[1].width).toBeLessThan(3);
    expect(out[0].start + out[0].width).toBeLessThanOrEqual(out[1].start);
  });
  it('פתח רחב מהקיר נחתך לרוחב הקיר', () => {
    const out = layoutOpenings({ openings: [win('a', 9, 'n')] }, box(3, 4));
    expect(out[0].width).toBeLessThanOrEqual(3 - 0.3 + 1e-9);
  });
  it('חלון גבוה מדי ודלת גבוהה מדי נחתכים מתחת לתקרה', () => {
    const out = layoutOpenings({ openings: [{ ...win('w'), height: 4 }, { ...door('d'), height: 4 }] }, box(4, 5, 2.5));
    const w = out.find((o) => o.id === 'w')!;
    const d = out.find((o) => o.id === 'd')!;
    expect(w.sill + w.height).toBeLessThanOrEqual(2.5 - 0.15 + 1e-9);
    expect(d.height).toBeLessThanOrEqual(2.45);
  });
  it('מתעלם מפתח בלי מידות', () => {
    expect(layoutOpenings({ openings: [{ ...door('d'), width: 0 }] }, box(4, 5))).toEqual([]);
  });
});

describe('wallPanels', () => {
  const area = (rects: { t0: number; t1: number; y0: number; y1: number }[]) => rects.reduce((s, r) => s + (r.t1 - r.t0) * (r.y1 - r.y0), 0);
  it('קיר בלי פתחים הוא לוח אחד', () => {
    expect(wallPanels(4, 2.7, [])).toEqual([{ t0: 0, t1: 4, y0: 0, y1: 2.7 }]);
  });
  it('שטח הלוחות שווה לשטח הקיר פחות הפתחים', () => {
    const openings = [{ start: 0.5, width: 0.8, sill: 0, height: 2.05 }, { start: 2, width: 1.2, sill: 0.95, height: 1.1 }];
    expect(area(wallPanels(4, 2.7, openings))).toBeCloseTo(4 * 2.7 - 0.8 * 2.05 - 1.2 * 1.1, 6);
  });
  it('מתחת לדלת אין לוח, ומתחת לחלון יש מעקה', () => {
    const panels = wallPanels(4, 2.7, [{ start: 0.5, width: 0.8, sill: 0, height: 2.05 }, { start: 2, width: 1.2, sill: 0.95, height: 1.1 }]);
    expect(panels.some((p) => p.t0 === 0.5 && p.y0 === 0)).toBe(false);
    expect(panels).toContainEqual({ t0: 2, t1: 3.2, y0: 0, y1: 0.95 });
    expect(panels).toContainEqual({ t0: 0.5, t1: 1.3, y0: 2.05, y1: 2.7 });
  });
  it('פתח שחורג מהקיר נחתך בקצה', () => {
    const panels = wallPanels(3, 2.7, [{ start: 2.5, width: 1, sill: 1, height: 1 }]);
    expect(Math.max(...panels.map((p) => p.t1))).toBe(3);
    expect(area(panels)).toBeCloseTo(3 * 2.7 - 0.5 * 1, 6);
  });
});

describe('furnitureKind', () => {
  it.each([
    ['ספה תלת מושבית', 'sofa'], ['כורסה', 'armchair'], ['מיטה זוגית', 'bed'], ['שולחן אוכל', 'table'], ['שולחן כתיבה', 'desk'],
    ['שולחן סלון', 'coffee'], ['כיסא', 'chair'], ['ארון בגדים', 'wardrobe'], ['שידה', 'cabinet'], ['מקרר', 'fridge'],
    ['מזנון טלוויזיה', 'tv'], ['שטיח', 'rug'], ['עציץ', 'plant'], ['כוננית ספרים', 'shelf'], ['מכונת כביסה', 'appliance'], ['פסנתר', 'box'],
  ] as const)('%s', (name, kind) => {
    expect(furnitureKind(name)).toBe(kind);
  });
});

describe('placeFurniture', () => {
  const place = (b: RoomBox, openings: Opening[], items: ReturnType<typeof item>[]) => {
    const placed = layoutOpenings({ openings }, b);
    return { placed, items: placeFurniture({ items }, b, placed) };
  };
  it('כל הרהיטים בתוך החדר, בלי חפיפה בין רהיטים שליד קיר', () => {
    const b = box(4.4, 5.6);
    const { items } = place(b, [door('d'), win('w', 2)], [item('1', 'ספה', 2.3, 0.95), item('2', 'מזנון טלוויזיה', 1.8, 0.45), item('3', 'כוננית', 0.9, 0.35), item('4', 'כורסה', 0.85, 0.85), item('5', 'עציץ', 0.5, 0.5)]);
    expect(items).toHaveLength(5);
    for (const it of items) {
      const f = footprint(it);
      expect(it.fits).toBe(true);
      expect(f.x0).toBeGreaterThanOrEqual(-1e-6);
      expect(f.z0).toBeGreaterThanOrEqual(-1e-6);
      expect(f.x1).toBeLessThanOrEqual(b.w + 1e-6);
      expect(f.z1).toBeLessThanOrEqual(b.l + 1e-6);
    }
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) expect(overlap(items[i], items[j]), `${items[i].name} / ${items[j].name}`).toBe(false);
  });
  it('לא חוסם את הדלת', () => {
    const b = box(3, 3);
    const { placed, items } = place(b, [door('d', 0.9, 's')], [item('1', 'ארון', 2.4, 0.6), item('2', 'שידה', 1.2, 0.5), item('3', 'מיטה', 1.4, 1.9)]);
    const d = placed[0];
    for (const it of items.filter((i) => i.fits)) {
      const f = footprint(it);
      const touchesDoorWall = f.z1 > b.l - 0.01;
      const acrossDoor = Math.min(f.x1, d.start + d.width) - Math.max(f.x0, d.start) > 0.001;
      expect(touchesDoorWall && acrossDoor, it.name).toBe(false);
    }
  });
  it('רהיט גבוה לא מוצב מול חלון, ורהיט נמוך כן יכול', () => {
    const b = box(3, 3);
    const openings = [win('n1', 2.6, 'n'), win('e1', 2.6, 'e'), win('w1', 2.6, 'w'), door('d', 0.9, 's')];
    const tall = place(b, openings, [item('1', 'ארון', 1.5, 0.6)]).items[0];
    expect(tall.fits).toBe(false);
    const low = place(b, openings, [item('1', 'מיטה', 1.5, 1.9)]).items[0];
    expect(low.fits).toBe(true);
    expect(FURNITURE_HEIGHT.bed).toBeLessThan(0.95);
  });
  it('הצלע הארוכה של ספה לאורך הקיר, גם כשהמידות הוזנו הפוך', () => {
    const { items } = place(box(4, 5), [], [item('1', 'ספה', 0.95, 2.2)]);
    expect(items[0]).toMatchObject({ w: 2.2, d: 0.95, fits: true });
  });
  it('שולחן במרכז וכיסאות סביבו, עם הפנים לשולחן', () => {
    const { items } = place(box(4, 4), [], [item('t', 'שולחן אוכל', 1.4, 0.8), item('c1', 'כיסא', 0.45, 0.45), item('c2', 'כיסא', 0.45, 0.45), item('c3', 'כיסא', 0.45, 0.45), item('c4', 'כיסא', 0.45, 0.45)]);
    const table = items[0];
    expect(table).toMatchObject({ cx: 2, cz: 2, kind: 'table' });
    const south = items.filter((i) => i.kind === 'chair' && i.cz > table.cz);
    const north = items.filter((i) => i.kind === 'chair' && i.cz < table.cz);
    expect(south).toHaveLength(2);
    expect(north).toHaveLength(2);
    expect(south.every((c) => Math.abs(c.rot - Math.PI) < 1e-9)).toBe(true);
    expect(north.every((c) => c.rot === 0)).toBe(true);
  });
  it('שולחן סלון מול הספה ושטיח מתחתיו', () => {
    const { items } = place(box(4, 5), [], [item('s', 'ספה', 2.2, 0.9), item('c', 'שולחן סלון', 1, 0.6), item('r', 'שטיח', 2, 1.4)]);
    const [sofa, coffee, rug] = items;
    const gap = Math.hypot(coffee.cx - sofa.cx, coffee.cz - sofa.cz);
    expect(gap).toBeCloseTo(sofa.d / 2 + 0.4 + coffee.d / 2, 2);
    expect(Math.hypot(rug.cx - coffee.cx, rug.cz - coffee.cz)).toBeLessThan(0.01);
  });
  it('רהיט שגדול מהחדר מסומן כלא מתאים ועדיין מוצג', () => {
    const { items } = place(box(2, 2), [], [item('1', 'ארון', 3, 0.6)]);
    expect(items[0]).toMatchObject({ fits: false, cx: 1, cz: 1 });
  });
  it('שומר על הסדר שבו הוזנו הפריטים ומדלג על פריט בלי מידות', () => {
    const { items } = place(box(4, 4), [], [item('a', 'שטיח', 2, 1.5), item('b', 'ארון', 1.8, 0.6), item('x', 'משהו', 0, 0), item('c', 'מיטה', 1.6, 2)]);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });
  it('רהיט גבוה מהתקרה מונמך', () => {
    const { items } = place(box(3, 3, 2.1), [], [item('1', 'ארון', 1.5, 0.6)]);
    expect(items[0].h).toBeCloseTo(2.0, 6);
  });
});

describe('houseLayout', () => {
  const overlaps = (a: { x: number; z: number; w: number; l: number }, b: { x: number; z: number; w: number; l: number }) =>
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.001 && Math.min(a.z + a.l, b.z + b.l) - Math.max(a.z, b.z) > 0.001;
  it('חדרים מאותו גיליון שומרים על המיקום היחסי', () => {
    const slots = houseLayout([
      { id: 'a', w: 4, l: 5, plan: { x: 10, y: 20, sheet: 's' } },
      { id: 'b', w: 3, l: 3, plan: { x: 14, y: 22, sheet: 's' } },
    ]);
    expect(slots).toEqual([{ roomId: 'a', x: 0, z: 0, fromPlan: true }, { roomId: 'b', x: 4, z: 2, fromPlan: true }]);
  });
  it('חדרים בלי מיקום מסודרים בשורות בלי חפיפה', () => {
    const rooms = [4, 3, 5, 2.5, 3.5, 4].map((w, i) => ({ id: `r${i}`, w, l: 3 + (i % 3), plan: null }));
    const slots = houseLayout(rooms);
    const rects = rooms.map((r, i) => ({ ...r, x: slots[i].x, z: slots[i].z }));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i], rects[j])).toBe(false);
    expect(new Set(slots.map((s) => s.z)).size).toBeGreaterThan(1);
  });
  it('גיליונות שונים וחדרים חופשיים לא מתנגשים', () => {
    const rooms = [
      { id: 'a', w: 4, l: 5, plan: { x: 0, y: 0, sheet: 's1' } },
      { id: 'b', w: 4, l: 5, plan: { x: 0, y: 0, sheet: 's2' } },
      { id: 'c', w: 6, l: 4, plan: null },
    ];
    const slots = houseLayout(rooms);
    const rects = rooms.map((r, i) => ({ ...r, x: slots[i].x, z: slots[i].z }));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i], rects[j])).toBe(false);
    expect(slots.map((s) => s.roomId)).toEqual(['a', 'b', 'c']);
  });
  it('רשימה ריקה', () => {
    expect(houseLayout([])).toEqual([]);
  });
});

describe('קירות בתצוגת כל הבית', () => {
  const me = { x: 0, z: 0, w: 4, l: 3 };
  it('מרווח לשכן מהצד הוא עובי הקיר שבשרטוט', () => {
    expect(neighbourGap(me, [{ x: 4.2, z: 0, w: 3, l: 3 }])).toBeCloseTo(0.2, 9);
    expect(neighbourGap(me, [{ x: 0, z: 3.25, w: 4, l: 2 }])).toBeCloseTo(0.25, 9);
    expect(neighbourGap(me, [{ x: -3.1, z: 1, w: 3, l: 3 }])).toBeCloseTo(0.1, 9);
  });
  it('חדרים שנוגעים או חופפים: מרווח אפס', () => {
    expect(neighbourGap(me, [{ x: 4, z: 0, w: 3, l: 3 }])).toBe(0);
    expect(neighbourGap(me, [{ x: 3.9, z: 0, w: 3, l: 3 }])).toBe(0);
  });
  it('חדר שאינו לצד החדר (באלכסון או רחוק בציר השני) לא נחשב שכן', () => {
    expect(neighbourGap(me, [{ x: 4.2, z: 3.2, w: 3, l: 3 }])).toBe(Infinity);
    expect(neighbourGap(me, [])).toBe(Infinity);
  });
  it('בוחר את השכן הקרוב ביותר', () => {
    expect(neighbourGap(me, [{ x: 5, z: 0, w: 3, l: 3 }, { x: 0, z: 3.3, w: 4, l: 2 }])).toBeCloseTo(0.3, 9);
  });
  it('עובי הקיר: חצי מהמרווח, ובחדרים נוגעים החלל קטן בחצי קיר', () => {
    expect(planWall(0.2)).toEqual({ inset: 0, wallT: 0.1 });
    expect(planWall(0)).toEqual({ inset: 0.05, wallT: 0.05 });
    expect(planWall(Infinity)).toEqual({ inset: 0, wallT: 0.1 });
    expect(planWall(2)).toEqual({ inset: 0, wallT: 0.15 });
  });
});

describe('גימור ותיאור', () => {
  it('ריצוף ברירת מחדל לפי סוג החדר', () => {
    expect(defaultFloor('חדר שינה')).toBe('parquet');
    expect(defaultFloor('מטבח')).toBe('tiles');
    expect(defaultFloor('סלון')).toBe('tiles');
  });
  it('צבע קיר לא מוכר חוזר ללבן', () => {
    expect(wallHex('sage')).toBe(WALL_COLORS.find((c) => c.id === 'sage')!.hex);
    expect(wallHex(null)).toBe(WALL_COLORS[0].hex);
    expect(wallHex('no-such')).toBe(WALL_COLORS[0].hex);
  });
  it('אורך קיר לפי הכיוון', () => {
    expect(wallLength(box(4, 5), 'n')).toBe(4);
    expect(wallLength(box(4, 5), 'e')).toBe(5);
  });
  it('תיאור מילולי של החדר', () => {
    const b = box(4, 5);
    const openings = layoutOpenings({ openings: [door('d'), win('w')] }, b);
    const items = placeFurniture({ items: [item('1', 'ספה', 2, 0.9)] }, b, openings);
    expect(describeRoom('סלון', b, openings, items)).toBe('סלון: 4 על 5 מטר, גובה 2.7 מטר. 1 דלתות ו-1 חלונות. רהיטים: ספה.');
    expect(describeRoom('מחסן', b, [], [])).toBe('מחסן: 4 על 5 מטר, גובה 2.7 מטר. בלי פתחים. בלי רהיטים.');
  });
});

describe('תאימות לקבצים ישנים', () => {
  it('חדר שנשמר לפני ההדמיה נטען עם ברירות מחדל', () => {
    const old = {
      id: 'r1', name: 'סלון', type: 'סלון', width: 4, length: 5, polygon: [], height: null, status: 'empty',
      openings: [{ id: 'o1', kind: 'door', width: 0.8, height: 2.05 }], items: [], needs: { paint: true, flooring: false, curtains: true }, notes: '',
    };
    const room = RoomSchema.parse(old);
    expect(room.finish).toEqual({ floor: null, wall: null });
    expect(room.plan).toBeNull();
    expect(room.openings[0].wall).toBeNull();
  });
});

describe('snapItem ו-snapOpening', () => {
  const room = box(4, 5);
  const sofa = { w: 2, d: 1, rot: 0 };
  it('רהיט נשאר בתוך החדר ונצמד לקיר כשהוא קרוב', () => {
    expect(snapItem(room, sofa, -3, 2.5)).toEqual({ cx: 1, cz: 2.5 });
    expect(snapItem(room, sofa, 1.08, 0.57)).toEqual({ cx: 1, cz: 0.5 });
    expect(snapItem(room, sofa, 2, 4.45)).toEqual({ cx: 2, cz: 4.5 });
  });
  it('באמצע החדר המיקום מתעגל ל-5 ס"מ', () => {
    expect(snapItem(room, sofa, 2.03, 2.52)).toEqual({ cx: 2.05, cz: 2.5 });
  });
  it('רהיט מסובב ברבע סיבוב תופס את המידות ההפוכות', () => {
    expect(snapItem(room, { ...sofa, rot: Math.PI / 2 }, 0, 0)).toEqual({ cx: 0.5, cz: 1 });
  });
  it('רהיט רחב מהחדר מוצב במרכז', () => {
    expect(snapItem(room, { w: 6, d: 1, rot: 0 }, 1, 2).cx).toBe(2);
  });
  it('הזזה במקלדת: צעד מדויק, בלי הצמדה ובלי עיגול', () => {
    expect(snapItem(room, sofa, 1.07, 0.57, 0.001)).toEqual({ cx: 1.07, cz: 0.57 });
    expect(snapItem(room, sofa, 0.2, 9, 0.001)).toEqual({ cx: 1, cz: 4.5 });
  });
  it('פתח נצמד לקיר הקרוב ונשאר בתוך אורך הקיר', () => {
    expect(snapOpening(room, 2, 0.2, 0.8)).toEqual({ wall: 'n', start: 1.6 });
    expect(snapOpening(room, 3.95, 4.6, 0.8)).toEqual({ wall: 'e', start: 4.2 });
    expect(snapOpening(room, 0.1, 0.3, 1.2)).toEqual({ wall: 'w', start: 0 });
    expect(snapOpening(room, 3.7, 5.2, 1)).toEqual({ wall: 's', start: 3 });
  });
});
