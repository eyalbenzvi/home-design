/**
 * פריסת ההדמיה התלת ממדית: חישוב טהור בלי תלות בספריית הציור.
 * מערכת הצירים של חדר: x מזרחה (0 עד w), z דרומה (0 עד l), y למעלה. כל המידות במטרים.
 * קירות: n בקו z=0, s בקו z=l, w בקו x=0, e בקו x=w. מיקום לאורך קיר נמדד מהקצה שבו הציר מתחיל.
 */
import { bounds, convexOverlap, insideRoom, rectCorners, type Pt } from './geom2d';
import type { Room } from './schema';

export type WallId = 'n' | 'e' | 's' | 'w';
export const WALL_IDS: readonly WallId[] = ['n', 'e', 's', 'w'];
export const WALL_LABELS: Record<WallId, string> = { n: 'הקיר העליון בתוכנית', e: 'הקיר הימני בתוכנית', s: 'הקיר התחתון בתוכנית', w: 'הקיר השמאלי בתוכנית' };

export const DEFAULT_SIDE = 3;
export const DEFAULT_SILL = 0.95;
const MARGIN = 0.15;
const round = (v: number) => Math.round(v * 1000) / 1000;

export interface RoomBox { w: number; l: number; h: number; /** המידות משוערות: חסרות מידות או שהחדר אינו מלבן */ approx: boolean; reason: '' | 'missing' | 'polygon' }

export function roomBox(room: Pick<Room, 'width' | 'length' | 'height' | 'polygon'>, defaultHeight: number): RoomBox {
  const h = room.height && room.height >= 1.8 && room.height <= 6 ? room.height : Math.min(6, Math.max(1.8, defaultHeight || 2.7));
  if (room.polygon.length >= 3) {
    const xs = room.polygon.map((p) => p.x);
    const ys = room.polygon.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const l = Math.max(...ys) - Math.min(...ys);
    if (w > 0.3 && l > 0.3) return { w: round(w), l: round(l), h, approx: true, reason: 'polygon' };
  }
  const w = room.width && room.width > 0.3 ? room.width : null;
  const l = room.length && room.length > 0.3 ? room.length : null;
  if (w && l) return { w, l, h, approx: false, reason: '' };
  const side = w ?? l ?? DEFAULT_SIDE;
  return { w: w ?? side, l: l ?? side, h, approx: true, reason: 'missing' };
}

export const wallLength = (box: RoomBox, wall: WallId) => (wall === 'n' || wall === 's' ? box.w : box.l);

export interface PlacedOpening {
  id: string; kind: 'door' | 'window'; wall: WallId; start: number; width: number; sill: number; height: number; auto: boolean;
  hinge: 'start' | 'end'; swing: 'in' | 'out';
}

/**
 * מציב פתחים על הקירות. פתח שהדייר שייך לקיר נשאר עליו; האחרים מחולקים אוטומטית:
 * דלתות קודם לקיר התחתון, חלונות קודם לקיר העליון, ועוברים לקיר הבא כשאין מקום.
 * על כל קיר הפתחים מפוזרים במרווחים שווים.
 */
export function layoutOpenings(room: Pick<Room, 'openings'>, box: RoomBox): PlacedOpening[] {
  type Slot = { id: string; kind: 'door' | 'window'; width: number; height: number; auto: boolean; offset: number | null; hinge: 'start' | 'end'; swing: 'in' | 'out' };
  const perWall: Record<WallId, Slot[]> = { n: [], e: [], s: [], w: [] };
  const free = (wall: WallId) => wallLength(box, wall) - perWall[wall].reduce((s, o) => s + o.width, 0) - MARGIN * (perWall[wall].length + 2);
  const usable = room.openings.filter((o) => o.width > 0.05 && o.height > 0.05);
  const put = (o: (typeof usable)[number], wall: WallId, auto: boolean) => {
    const width = Math.min(o.width, Math.max(0.3, wallLength(box, wall) - 2 * MARGIN));
    perWall[wall].push({ id: o.id, kind: o.kind, width, height: o.height, auto, offset: auto ? null : o.offset, hinge: o.hinge, swing: o.swing });
  };
  for (const o of usable) if (o.wall) put(o, o.wall, false);
  for (const o of usable) {
    if (o.wall) continue;
    const order: WallId[] = o.kind === 'door' ? ['s', 'w', 'e', 'n'] : ['n', 'e', 'w', 's'];
    const wall = order.find((w) => free(w) >= o.width) ?? [...order].sort((a, b) => free(b) - free(a))[0];
    put(o, wall, true);
  }
  const out: PlacedOpening[] = [];
  for (const wall of WALL_IDS) {
    const all = perWall[wall];
    if (!all.length) continue;
    const len = wallLength(box, wall);
    const emit = (o: Slot, start: number, width: number) => {
      const isDoor = o.kind === 'door';
      const height = Math.min(o.height, box.h - (isDoor ? 0.05 : 0.25));
      const sill = isDoor ? 0 : Math.max(0.1, Math.min(DEFAULT_SILL, box.h - 0.15 - height));
      out.push({ id: o.id, kind: o.kind, wall, start: round(start), width: round(width), sill: round(sill), height: round(Math.max(0.2, height)), auto: o.auto, hinge: o.hinge, swing: o.swing });
    };
    // פתחים שהדייר מיקם נשארים במקומם; האחרים מפוזרים במרווחים שווים
    for (const o of all.filter((x) => x.offset !== null)) emit(o, Math.min(Math.max(0, o.offset!), Math.max(0, len - o.width)), o.width);
    const list = all.filter((x) => x.offset === null);
    if (!list.length) continue;
    const total = list.reduce((s, o) => s + o.width, 0);
    const maxTotal = len - MARGIN * (list.length + 1);
    const shrink = total > maxTotal ? Math.max(0.05, maxTotal) / total : 1;
    const gap = (len - total * shrink) / (list.length + 1);
    let t = gap;
    for (const o of list) {
      emit(o, t, o.width * shrink);
      t += o.width * shrink + gap;
    }
  }
  return out;
}

export interface Rect { t0: number; t1: number; y0: number; y1: number }

/** מפרק קיר ללוחות מלאים מסביב לפתחים: קטעים מלאים, מעקה מתחת לחלון ומשקוף מעל כל פתח. */
export function wallPanels(len: number, h: number, openings: readonly Pick<PlacedOpening, 'start' | 'width' | 'sill' | 'height'>[]): Rect[] {
  const panels: Rect[] = [];
  const push = (t0: number, t1: number, y0: number, y1: number) => {
    if (t1 - t0 > 0.001 && y1 - y0 > 0.001) panels.push({ t0: round(t0), t1: round(t1), y0: round(y0), y1: round(y1) });
  };
  let cursor = 0;
  for (const o of [...openings].sort((a, b) => a.start - b.start)) {
    const t0 = Math.max(cursor, Math.min(len, o.start));
    const t1 = Math.max(t0, Math.min(len, o.start + o.width));
    push(cursor, t0, 0, h);
    push(t0, t1, 0, Math.min(h, o.sill));
    push(t0, t1, Math.min(h, o.sill + o.height), h);
    cursor = t1;
  }
  push(cursor, len, 0, h);
  return panels;
}

export type FurnitureKind =
  | 'sofa' | 'armchair' | 'bed' | 'table' | 'coffee' | 'desk' | 'chair' | 'wardrobe' | 'cabinet'
  | 'fridge' | 'tv' | 'rug' | 'plant' | 'shelf' | 'appliance' | 'box';

const KIND_WORDS: [FurnitureKind, RegExp][] = [
  ['rug', /שטיח/],
  ['plant', /עציץ|צמח|אדנית/],
  ['fridge', /מקרר/],
  ['appliance', /מכונת כביסה|מייבש|מדיח|תנור|כיריים/],
  ['tv', /טלוויזיה|טלויזיה|מזנון|מסך/],
  ['armchair', /כורס[הא]|פוף/],
  ['sofa', /ספ[הת]|ספות|סלון פינתי/],
  ['bed', /מיט[הת]|עריסה|לול/],
  ['desk', /שולחן (כתיבה|עבודה|מחשב)|מכתבה|פינת עבודה/],
  ['coffee', /שולחן (סלון|קפה|צד)|שידת לילה/],
  ['table', /שולחן|פינת אוכל/],
  ['chair', /כיס[אא]|כסא|כיסאות|שרפרף|ספסל/],
  ['shelf', /כוננית|ספרי[יה]ה|מדפים|מדף/],
  ['wardrobe', /ארון/],
  ['cabinet', /שיד[הת]|קומודה|אי |אי$|דלפק|משטח/],
];

export function furnitureKind(name: string): FurnitureKind {
  const text = name.trim();
  for (const [kind, re] of KIND_WORDS) if (re.test(text)) return kind;
  return 'box';
}

/** גובה אופייני לכל סוג רהיט, במטרים. */
export const FURNITURE_KINDS: readonly FurnitureKind[] = ['sofa', 'armchair', 'bed', 'table', 'coffee', 'desk', 'chair', 'wardrobe', 'cabinet', 'fridge', 'tv', 'rug', 'plant', 'shelf', 'appliance', 'box'];
export const KIND_LABELS: Record<FurnitureKind, string> = {
  sofa: 'ספה', armchair: 'כורסה', bed: 'מיטה', table: 'שולחן אוכל', coffee: 'שולחן נמוך', desk: 'שולחן עבודה', chair: 'כיסא', wardrobe: 'ארון גבוה',
  cabinet: 'שידה או ארונית', fridge: 'מקרר', tv: 'מזנון עם טלוויזיה', rug: 'שטיח', plant: 'עציץ', shelf: 'כוננית', appliance: 'מכשיר חשמלי', box: 'אחר',
};
/** סוג הרהיט: מה שהדייר בחר, ואם לא בחר, לפי השם. */
export function itemKind(item: { name: string; kind?: string | null }): FurnitureKind {
  return item.kind && (FURNITURE_KINDS as readonly string[]).includes(item.kind) ? (item.kind as FurnitureKind) : furnitureKind(item.name);
}

export const FURNITURE_HEIGHT: Record<FurnitureKind, number> = {
  sofa: 0.85, armchair: 0.85, bed: 0.55, table: 0.75, coffee: 0.42, desk: 0.75, chair: 0.9, wardrobe: 2.3, cabinet: 0.85,
  fridge: 1.8, tv: 1.25, rug: 0.015, plant: 1.2, shelf: 1.9, appliance: 0.85, box: 0.8,
};
const FREE_STANDING: readonly FurnitureKind[] = ['table', 'coffee', 'rug', 'chair'];
const LONG_SIDE_ON_WALL: readonly FurnitureKind[] = ['sofa', 'wardrobe', 'cabinet', 'tv', 'shelf', 'desk'];

export interface PlacedItem {
  id: string; name: string; kind: FurnitureKind;
  /** מרכז הרהיט על הרצפה */ cx: number; cz: number;
  w: number; d: number; h: number;
  /** סיבוב סביב הציר האנכי ברדיאנים. 0: הגב לקיר n והחזית דרומה */ rot: number;
  /** false כשלא נמצא מקום פנוי והרהיט הוצב בכל זאת */ fits: boolean;
  /** הדייר מיקם את הרהיט בעצמו */ manual: boolean;
  color: string | null;
}

interface Span { t0: number; t1: number; top: number }

function largestFree(len: number, blocked: Span[], itemHeight: number): { t0: number; t1: number } | null {
  const spans = blocked.filter((b) => b.top < itemHeight).sort((a, b) => a.t0 - b.t0);
  let best: { t0: number; t1: number } | null = null;
  let cursor = 0;
  const consider = (t0: number, t1: number) => {
    if (t1 - t0 > (best ? best.t1 - best.t0 : 0)) best = { t0, t1 };
  };
  for (const s of spans) {
    consider(cursor, Math.min(len, s.t0));
    cursor = Math.max(cursor, s.t1);
  }
  consider(cursor, len);
  return best;
}

const ROT: Record<WallId, number> = { n: 0, s: Math.PI, w: Math.PI / 2, e: -Math.PI / 2 };

/**
 * מציב רהיטים בחדר. רהיטים שנשענים על קיר מוצבים בקטע הפנוי הארוך ביותר שמתאים להם,
 * בלי לחסום דלתות ובלי להסתיר חלונות כשהרהיט גבוה מהאדן. שולחנות ושטיחים מוצבים במרכז.
 */
export function placeFurniture(room: Pick<Room, 'items'>, box: RoomBox, openings: readonly PlacedOpening[]): PlacedItem[] {
  // top: הגובה שמתחתיו מותר להציב רהיט מול הקטע (0 לדלת, גובה האדן לחלון)
  const blocked: Record<WallId, Span[]> = { n: [], e: [], s: [], w: [] };
  for (const o of openings) blocked[o.wall].push({ t0: o.start - 0.1, t1: o.start + o.width + 0.1, top: o.kind === 'door' ? -1 : o.sill - 0.05 });
  const placed: PlacedItem[] = [];
  const items = room.items.filter((i) => i.width > 0.05 && i.depth > 0.05);
  const allSized = items.map((i) => {
    const kind = itemKind(i);
    const height = Math.min(i.height && i.height > 0.01 ? i.height : FURNITURE_HEIGHT[kind], box.h - 0.1);
    if (i.x !== null && i.y !== null) {
      return { id: i.id, name: i.name, kind, w: i.width, d: i.depth, h: height, manual: true as boolean, color: i.color, cx: i.x, cz: i.y, rot: (i.rot * Math.PI) / 180 };
    }
    // ברהיטים שנשענים על קיר לכל אורכם, הצלע הארוכה היא זו שלאורך הקיר, בלי קשר לסדר שבו הוזנו המידות
    const flip = LONG_SIDE_ON_WALL.includes(kind) && i.depth > i.width;
    return { id: i.id, name: i.name, kind, w: flip ? i.depth : i.width, d: flip ? i.width : i.depth, h: height, manual: false as boolean, color: i.color, cx: 0, cz: 0, rot: 0 };
  });
  const fixed = allSized.filter((s) => s.manual);
  if (fixed.length) {
    // חלק מהרהיטים כבר מוקמו ביד: הם נשארים במקומם, ולכל רהיט חדש מחפשים מקום פנוי
    const taken: Pt[][] = [...fixed.map((f) => rectCorners(f)), ...openings.filter((o) => o.kind === 'door' && o.swing === 'in').map((o) => doorSwing(box, o))];
    const result: PlacedItem[] = fixed.map((f) => ({ ...f, fits: true }));
    for (const it of allSized.filter((s) => !s.manual)) {
      const spot = it.kind === 'rug' ? { cx: box.w / 2, cz: box.l / 2, rot: 0 } : findFreeSpot(box, it.w, it.d, taken);
      const p: PlacedItem = { ...it, ...(spot ?? { cx: round(box.w / 2), cz: round(box.l / 2), rot: 0 }), fits: spot !== null };
      if (it.kind !== 'rug') taken.push(rectCorners(p));
      result.push(p);
    }
    const index = new Map(items.map((it, i) => [it.id, i]));
    return result.sort((a, b) => (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0));
  }
  const sized = allSized.map((s) => ({ id: s.id, name: s.name, kind: s.kind, w: s.w, d: s.d, h: s.h, manual: false, color: s.color }));

  const againstWall = (it: (typeof sized)[number], wall: WallId, t: number): PlacedItem => {
    const half = it.d / 2;
    const pos = wall === 'n' ? { cx: t, cz: half } : wall === 's' ? { cx: t, cz: box.l - half } : wall === 'w' ? { cx: half, cz: t } : { cx: box.w - half, cz: t };
    return { ...it, cx: round(pos.cx), cz: round(pos.cz), rot: ROT[wall], fits: true };
  };
  const reserve = (wall: WallId, t0: number, t1: number, depth: number) => {
    blocked[wall].push({ t0: t0 - 0.05, t1: t1 + 0.05, top: -1 });
    // הרהיט תופס גם פינה בקירות הסמוכים, לעומק שלו
    const len = wallLength(box, wall);
    const [first, last]: [WallId, WallId] = wall === 'n' || wall === 's' ? ['w', 'e'] : ['n', 's'];
    const sideLen = wallLength(box, first);
    const side: Span = wall === 'n' || wall === 'w' ? { t0: 0, t1: depth + 0.05, top: -1 } : { t0: sideLen - depth - 0.05, t1: sideLen, top: -1 };
    if (t0 < 0.3) blocked[first].push(side);
    if (t1 > len - 0.3) blocked[last].push(side);
  };

  // גדולים קודם, כדי שהמיטה והארון יקבלו את הקירות הארוכים
  const hugging = sized.filter((s) => !FREE_STANDING.includes(s.kind)).sort((a, b) => b.w * b.d - a.w * a.d);
  for (const it of hugging) {
    let best: { wall: WallId; t0: number; t1: number } | null = null;
    for (const wall of WALL_IDS) {
      const span = largestFree(wallLength(box, wall), blocked[wall], it.h);
      const depthRoom = wall === 'n' || wall === 's' ? box.l : box.w;
      if (!span || span.t1 - span.t0 < it.w || it.d > depthRoom) continue;
      if (!best || span.t1 - span.t0 > best.t1 - best.t0 + 0.001) best = { wall, ...span };
    }
    if (!best) {
      placed.push({ ...it, cx: round(box.w / 2), cz: round(box.l / 2), rot: 0, fits: false });
      continue;
    }
    // מיטה וספה במרכז הקטע; השאר צמוד לתחילת הקטע כדי להשאיר רצף פנוי
    const centred = it.kind === 'bed' || it.kind === 'sofa' || it.kind === 'tv';
    const t0 = centred ? (best.t0 + best.t1 - it.w) / 2 : best.t0 + (best.t0 < 0.01 ? 0.03 : 0);
    placed.push(againstWall(it, best.wall, t0 + it.w / 2));
    reserve(best.wall, t0, t0 + it.w, it.d);
  }

  const clampX = (x: number, w: number) => round(Math.min(Math.max(x, w / 2), Math.max(w / 2, box.w - w / 2)));
  const clampZ = (z: number, d: number) => round(Math.min(Math.max(z, d / 2), Math.max(d / 2, box.l - d / 2)));
  const free = sized.filter((s) => FREE_STANDING.includes(s.kind));
  const sofa = placed.find((p) => p.kind === 'sofa' && p.fits);
  const tables: PlacedItem[] = [];
  let tableNo = 0;
  for (const it of free.filter((f) => f.kind === 'table')) {
    const shift = (tableNo++ - (free.filter((f) => f.kind === 'table').length - 1) / 2) * (it.w + 0.6);
    const p: PlacedItem = { ...it, cx: clampX(box.w / 2 + shift, it.w), cz: clampZ(box.l / 2, it.d), rot: 0, fits: it.w <= box.w && it.d <= box.l };
    tables.push(p);
    placed.push(p);
  }
  const front = (p: PlacedItem, dist: number) => ({ x: p.cx + Math.sin(p.rot) * dist, z: p.cz + Math.cos(p.rot) * dist });
  let coffeeAt: { x: number; z: number } | null = null;
  for (const it of free.filter((f) => f.kind === 'coffee')) {
    const at: { x: number; z: number } = sofa && !coffeeAt ? front(sofa, sofa.d / 2 + 0.4 + it.d / 2) : { x: box.w / 2 + (coffeeAt ? it.w + 0.4 : 0), z: box.l / 2 };
    coffeeAt = coffeeAt ?? at;
    placed.push({ ...it, cx: clampX(at.x, it.w), cz: clampZ(at.z, it.d), rot: sofa ? sofa.rot : 0, fits: it.w <= box.w && it.d <= box.l });
  }
  for (const it of free.filter((f) => f.kind === 'rug')) {
    const at = coffeeAt ?? (sofa ? front(sofa, sofa.d / 2 + it.d / 2 - 0.2) : { x: box.w / 2, z: box.l / 2 });
    const turned = sofa ? Math.abs(Math.sin(sofa.rot)) > 0.5 : false;
    placed.push({ ...it, cx: clampX(at.x, turned ? it.d : it.w), cz: clampZ(at.z, turned ? it.w : it.d), rot: sofa ? sofa.rot : 0, fits: it.w <= box.w && it.d <= box.l });
  }
  free.filter((f) => f.kind === 'chair').forEach((it, i) => {
    const table = tables[0];
    if (!table) {
      placed.push({ ...it, cx: clampX(box.w / 2 + (i - 0.5) * (it.w + 0.2), it.w), cz: clampZ(box.l / 2, it.d), rot: 0, fits: true });
      return;
    }
    // סביב השולחן: לסירוגין מדרום ומצפון, ואחר כך בראשי השולחן
    const perSide = Math.max(1, Math.floor(table.w / (it.w + 0.1)));
    const side = Math.floor(i / perSide) % 4;
    const slot = i % perSide;
    const along = (slot - (perSide - 1) / 2) * (table.w / perSide);
    const out = table.d / 2 + it.d / 2 - 0.15;
    const pos = side === 0 ? { x: table.cx + along, z: table.cz + out, rot: Math.PI }
      : side === 1 ? { x: table.cx + along, z: table.cz - out, rot: 0 }
      : side === 2 ? { x: table.cx + table.w / 2 + it.d / 2 - 0.15, z: table.cz, rot: -Math.PI / 2 }
      : { x: table.cx - table.w / 2 - it.d / 2 + 0.15, z: table.cz, rot: Math.PI / 2 };
    placed.push({ ...it, cx: clampX(pos.x, it.w), cz: clampZ(pos.z, it.d), rot: pos.rot, fits: true });
  });
  // מחזירים בסדר שבו הדייר הזין
  const order = new Map(items.map((it, i) => [it.id, i]));
  return placed.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

/** נקודה בחדר לפי מיקום לאורך קיר ומרחק מהקיר פנימה. */
export function wallPoint(box: RoomBox, wall: WallId, t: number, inward: number): Pt {
  return wall === 'n' ? { x: t, z: inward } : wall === 's' ? { x: t, z: box.l - inward } : wall === 'w' ? { x: inward, z: t } : { x: box.w - inward, z: t };
}

/** השטח שכנף הדלת עוברת בו כשהיא נפתחת פנימה: רבע עיגול סביב הציר. */
export function doorSwing(box: RoomBox, door: Pick<PlacedOpening, 'wall' | 'start' | 'width' | 'hinge'>): Pt[] {
  const hingeT = door.hinge === 'start' ? door.start : door.start + door.width;
  const dir = door.hinge === 'start' ? 1 : -1;
  const pts: Pt[] = [wallPoint(box, door.wall, hingeT, 0)];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(wallPoint(box, door.wall, hingeT + dir * door.width * Math.cos(a), door.width * Math.sin(a)));
  }
  return pts;
}

/**
 * מחפש מקום פנוי לרהיט: קודם צמוד לקירות, ואחר כך בתוך החדר.
 * taken: מצולעים תפוסים (רהיטים אחרים ושטחי פתיחה של דלתות).
 */
export function findFreeSpot(box: RoomBox, w: number, d: number, taken: readonly Pt[][]): { cx: number; cz: number; rot: number } | null {
  const ok = (cx: number, cz: number, rot: number) => {
    const poly = rectCorners({ cx, cz, w, d, rot });
    return insideRoom(poly, box.w, box.l) && !taken.some((t) => convexOverlap(poly, t));
  };
  const step = 0.1;
  for (const wall of WALL_IDS) {
    const len = wallLength(box, wall);
    for (let t = w / 2 + 0.03; t <= len - w / 2 - 0.02; t += step) {
      const p = wallPoint(box, wall, t, d / 2);
      if (ok(p.x, p.z, ROT[wall])) return { cx: round(p.x), cz: round(p.z), rot: ROT[wall] };
    }
  }
  for (let z = d / 2 + 0.1; z <= box.l - d / 2; z += 0.2) {
    for (let x = w / 2 + 0.1; x <= box.w - w / 2; x += 0.2) if (ok(x, z, 0)) return { cx: round(x), cz: round(z), rot: 0 };
  }
  return null;
}

/**
 * כיוון רהיט שסומן כמלבן ישר (בתוכנית או בציור): הגב אל הקיר הקרוב, והצלע שלאורך הקיר היא הרוחב.
 * מחזיר סיבוב במעלות.
 */
export function orientFromBox(box: RoomBox, cx: number, cz: number, spanX: number, spanZ: number): { width: number; depth: number; rot: number } {
  const dist: [WallId, number][] = [['n', cz - spanZ / 2], ['s', box.l - cz - spanZ / 2], ['w', cx - spanX / 2], ['e', box.w - cx - spanX / 2]];
  const wall = dist.sort((a, b) => a[1] - b[1])[0][0];
  const alongX = wall === 'n' || wall === 's';
  return { width: alongX ? spanX : spanZ, depth: alongX ? spanZ : spanX, rot: Math.round((ROT[wall] * 180) / Math.PI) };
}

export interface HouseSlot { roomId: string; x: number; z: number; /** המיקום הגיע מהתוכנית ולא מסידור אוטומטי */ fromPlan: boolean }
export interface HouseRoom { id: string; w: number; l: number; plan: { x: number; y: number; sheet: string } | null }

const GAP = 0.8;

/**
 * מיקום החדרים בתצוגת כל הבית. חדרים שנוספו מאותו גיליון תוכנית שומרים על המיקום היחסי שלהם;
 * שאר החדרים מסודרים בשורות לידם.
 */
export function houseLayout(rooms: readonly HouseRoom[]): HouseSlot[] {
  const slots: HouseSlot[] = [];
  const sheets = new Map<string, HouseRoom[]>();
  for (const r of rooms) if (r.plan) sheets.set(r.plan.sheet, [...(sheets.get(r.plan.sheet) ?? []), r]);
  let cursorX = 0;
  let maxZ = 0;
  for (const list of sheets.values()) {
    const minX = Math.min(...list.map((r) => r.plan!.x));
    const minY = Math.min(...list.map((r) => r.plan!.y));
    let right = 0;
    for (const r of list) {
      const x = r.plan!.x - minX;
      const z = r.plan!.y - minY;
      slots.push({ roomId: r.id, x: round(cursorX + x), z: round(z), fromPlan: true });
      right = Math.max(right, x + r.w);
      maxZ = Math.max(maxZ, z + r.l);
    }
    cursorX += right + GAP * 2;
  }
  const loose = rooms.filter((r) => !r.plan);
  if (loose.length) {
    const area = loose.reduce((s, r) => s + r.w * r.l, 0);
    const rowWidth = Math.max(Math.sqrt(area) * 1.5, ...loose.map((r) => r.w), cursorX - GAP * 2);
    let x = 0;
    let z = sheets.size ? maxZ + GAP * 2 : 0;
    let rowDepth = 0;
    for (const r of loose) {
      if (x > 0 && x + r.w > rowWidth + 0.001) {
        x = 0;
        z += rowDepth + GAP;
        rowDepth = 0;
      }
      slots.push({ roomId: r.id, x: round(x), z: round(z), fromPlan: false });
      x += r.w + GAP;
      rowDepth = Math.max(rowDepth, r.l);
    }
  }
  const byId = new Map(slots.map((s) => [s.roomId, s]));
  return rooms.map((r) => byId.get(r.id)!);
}

export interface FloorRect { x: number; z: number; w: number; l: number }

/**
 * המרווח הקטן ביותר בין חדר לשכן שלצדו (שכן שחופף לו בציר השני). Infinity כשאין שכן.
 * בשרטוט עם קירות עבים המרווח הוא עובי הקיר; בשרטוט קווי החדרים נוגעים והמרווח אפס.
 */
export function neighbourGap(me: FloorRect, others: readonly FloorRect[]): number {
  let gap = Infinity;
  for (const o of others) {
    const overlapX = Math.min(me.x + me.w, o.x + o.w) - Math.max(me.x, o.x);
    const overlapZ = Math.min(me.z + me.l, o.z + o.l) - Math.max(me.z, o.z);
    if (overlapZ > 0.2) gap = Math.min(gap, Math.max(0, Math.max(o.x - (me.x + me.w), me.x - (o.x + o.w))));
    if (overlapX > 0.2) gap = Math.min(gap, Math.max(0, Math.max(o.z - (me.z + me.l), me.z - (o.z + o.l))));
  }
  return gap;
}

/**
 * עובי הקיר שנבנה סביב חדר בתצוגת כל הבית, והאם להקטין את החלל הפנימי.
 * חדרים שנוגעים זה בזה נמדדו עד מרכז הקיר, ולכן כל אחד מוותר על חצי עובי קיר.
 * כשיש מרווח, כל חדר ממלא חצי ממנו כדי שהקירות ייפגשו בלי לחדור זה לזה.
 */
export function planWall(gap: number): { inset: number; wallT: number } {
  if (gap < 0.1) return { inset: 0.05, wallT: 0.05 };
  if (!Number.isFinite(gap)) return { inset: 0, wallT: 0.1 };
  return { inset: 0, wallT: round(Math.min(0.15, gap / 2)) };
}

export const FLOOR_KINDS = ['tiles', 'parquet', 'terrazzo', 'concrete', 'carpet'] as const;
export type FloorKind = (typeof FLOOR_KINDS)[number];
export const FLOOR_LABELS: Record<FloorKind, string> = { tiles: 'אריחי פורצלן בהירים', parquet: 'פרקט עץ', terrazzo: 'טרצו', concrete: 'בטון מוחלק', carpet: 'שטיח מקיר לקיר' };

/** ריצוף ברירת מחדל לפי סוג החדר, כשהדייר עוד לא בחר. */
export function defaultFloor(type: string): FloorKind {
  return /שינה|ילדים|עבודה/.test(type) ? 'parquet' : 'tiles';
}

export const WALL_COLORS = [
  { id: 'white', label: 'לבן', hex: '#f4f3ef' },
  { id: 'cream', label: 'שמנת', hex: '#efe6d3' },
  { id: 'grey', label: 'אפור בהיר', hex: '#d9dcdc' },
  { id: 'sage', label: 'ירוק מרווה', hex: '#c5d1c0' },
  { id: 'blue', label: 'תכלת מעושן', hex: '#c3d3df' },
  { id: 'sand', label: 'חול', hex: '#dcc9ad' },
  { id: 'terracotta', label: 'טרקוטה רכה', hex: '#d9a890' },
  { id: 'charcoal', label: 'אפור פחם', hex: '#5b6166' },
] as const;
export const wallHex = (id: string | null | undefined) => WALL_COLORS.find((c) => c.id === id)?.hex ?? WALL_COLORS[0].hex;

/** תיאור מילולי של מה שמוצג, לקוראי מסך ולמי שלא רואה את ההדמיה. */
export function describeRoom(name: string, box: RoomBox, openings: readonly PlacedOpening[], items: readonly PlacedItem[]): string {
  const fmt = (v: number) => String(Math.round(v * 100) / 100);
  const doors = openings.filter((o) => o.kind === 'door').length;
  const windows = openings.length - doors;
  const parts = [`${name}: ${fmt(box.w)} על ${fmt(box.l)} מטר, גובה ${fmt(box.h)} מטר`];
  parts.push(doors || windows ? `${doors} דלתות ו-${windows} חלונות` : 'בלי פתחים');
  parts.push(items.length ? `רהיטים: ${items.map((i) => i.name).join(', ')}` : 'בלי רהיטים');
  return `${parts.join('. ')}.`;
}

/**
 * מיקום רהיט אחרי גרירה: נשאר בתוך החדר, נצמד לקיר כשהוא קרוב אליו, ואחרת מתעגל ל-5 ס"מ.
 * עם snap קטן מסנטימטר (הזזה במקלדת) אין הצמדה ואין עיגול, כדי שכל צעד יהיה בדיוק בגודל שביקשו.
 */
export function snapItem(box: RoomBox, item: { w: number; d: number; rot: number }, cx: number, cz: number, snap = 0.12): { cx: number; cz: number } {
  const b = bounds(rectCorners({ ...item, cx: 0, cz: 0 }));
  const hw = (b.x1 - b.x0) / 2;
  const hd = (b.z1 - b.z0) / 2;
  const axis = (v: number, half: number, size: number) => {
    if (2 * half > size) return size / 2;
    const c = Math.min(Math.max(v, half), size - half);
    if (c - half < snap) return half;
    if (size - (c + half) < snap) return size - half;
    return snap < 0.01 ? c : Math.round(c / 0.05) * 0.05;
  };
  return { cx: round(axis(cx, hw, box.w)), cz: round(axis(cz, hd, box.l)) };
}

/** הקיר הקרוב לנקודה, והמיקום לאורכו של פתח ברוחב נתון שמרכזו בנקודה. */
export function snapOpening(box: RoomBox, x: number, z: number, width: number): { wall: WallId; start: number } {
  const dist: [WallId, number][] = [['n', Math.abs(z)], ['s', Math.abs(box.l - z)], ['w', Math.abs(x)], ['e', Math.abs(box.w - x)]];
  const wall = dist.sort((a, b) => a[1] - b[1])[0][0];
  const len = wallLength(box, wall);
  const t = (wall === 'n' || wall === 's' ? x : z) - width / 2;
  return { wall, start: round(Math.min(Math.max(0, Math.round(t / 0.05) * 0.05), Math.max(0, len - width))) };
}

export const FURNITURE_COLORS = [
  { id: '#f1f0ec', label: 'לבן' },
  { id: '#c49a6c', label: 'עץ בהיר' },
  { id: '#7a5236', label: 'עץ כהה' },
  { id: '#7f8c8d', label: 'אפור' },
  { id: '#3a3d42', label: 'שחור פחם' },
  { id: '#6f8fa3', label: 'כחול' },
  { id: '#7a9a78', label: 'ירוק' },
  { id: '#b4703f', label: 'חום קוניאק' },
  { id: '#c9b79c', label: 'בז' },
] as const;
