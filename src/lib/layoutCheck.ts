/**
 * בדיקת סידור הרהיטים בחדר: מה לא ייפתח, לאן אי אפשר להגיע, ואיפה צר מדי.
 * חישוב טהור. כל המידות במטרים, במערכת הצירים של scene3d.
 */
import { bounds, convexOverlap, distanceTransform, frontOf, insideRoom, pointInConvex, rectCorners, rightOf, type Pt } from './geom2d';
import { doorSwing, wallLength, wallPoint, type FurnitureKind, type PlacedItem, type PlacedOpening, type RoomBox } from './scene3d';

export type IssueLevel = 'error' | 'warning' | 'info';
export type Zone = { shape: 'poly'; points: Pt[] } | { shape: 'circle'; x: number; z: number; r: number };
export interface Issue {
  id: string;
  level: IssueLevel;
  code: 'outside' | 'overlap' | 'door' | 'entrance' | 'window' | 'front' | 'bed' | 'table' | 'path' | 'crowded' | 'tv';
  title: string;
  advice: string;
  itemIds: string[];
  zones: Zone[];
}

export interface CheckOptions { /** בדיקה לפי כיסא גלגלים או הליכון */ accessible?: boolean }

/** רוחב מעבר, במטרים. */
export const PASSAGE = { min: 0.6, comfortable: 0.8, accessible: 0.9 } as const;

interface FrontNeed { need: number; what: string; allow: FurnitureKind[] }
/** כמה מקום פנוי צריך מול כל סוג רהיט כדי להשתמש בו. */
export const FRONT_NEED: Partial<Record<FurnitureKind, FrontNeed>> = {
  wardrobe: { need: 0.6, what: 'לפתוח את דלתות הארון', allow: [] },
  cabinet: { need: 0.5, what: 'לפתוח מגירות ודלתות', allow: [] },
  fridge: { need: 0.7, what: 'לפתוח את דלת המקרר', allow: [] },
  appliance: { need: 0.8, what: 'לפתוח את המכשיר ולעמוד מולו', allow: [] },
  desk: { need: 0.7, what: 'להזיז את הכיסא ולשבת', allow: ['chair'] },
  shelf: { need: 0.4, what: 'לגשת למדפים', allow: [] },
  sofa: { need: 0.35, what: 'לשבת ולקום', allow: [] },
  armchair: { need: 0.35, what: 'לשבת ולקום', allow: [] },
};
const SIDE_NEED = 0.6;
const cm = (m: number) => Math.round(m * 100);
const round2 = (v: number) => Math.round(v * 100) / 100 + 0;

/** מלבן מול אחת מצלעות הרהיט. side: חזית, גב, ימין או שמאל; from ו-to: המרחק מהצלע. */
export function sideZone(item: PlacedItem, side: 'front' | 'back' | 'right' | 'left', from: number, to: number): Pt[] {
  const f = frontOf(item.rot);
  const r = rightOf(item.rot);
  const mid = (from + to) / 2;
  const depth = to - from;
  if (side === 'front' || side === 'back') {
    const s = side === 'front' ? 1 : -1;
    return rectCorners({ cx: item.cx + f.x * s * (item.d / 2 + mid), cz: item.cz + f.z * s * (item.d / 2 + mid), w: item.w, d: depth, rot: item.rot });
  }
  const s = side === 'right' ? 1 : -1;
  return rectCorners({ cx: item.cx + r.x * s * (item.w / 2 + mid), cz: item.cz + r.z * s * (item.w / 2 + mid), w: depth, d: item.d, rot: item.rot });
}

const names = (items: PlacedItem[]) => items.map((i) => `"${i.name}"`).join(' ו-');

export function checkLayout(box: RoomBox, openings: readonly PlacedOpening[], items: readonly PlacedItem[], options: CheckOptions = {}): Issue[] {
  const issues: Issue[] = [];
  const solid = items.filter((i) => i.kind !== 'rug');
  const poly = new Map(items.map((i) => [i.id, rectCorners(i)]));
  const shape = (i: PlacedItem) => poly.get(i.id)!;
  const add = (issue: Omit<Issue, 'id'>) => issues.push({ ...issue, id: `${issue.code}:${issue.itemIds.join('+')}:${issues.length}` });

  // 1. חורג מהחדר
  const outside = new Set<string>();
  for (const it of items) {
    if (insideRoom(shape(it), box.w, box.l, 0.03)) continue;
    outside.add(it.id);
    add({ level: 'error', code: 'outside', title: `"${it.name}" חורג מגבולות החדר`, advice: 'הזיזו אותו פנימה, או בדקו שהמידות שלו ושל החדר נכונות.', itemIds: [it.id], zones: [{ shape: 'poly', points: shape(it) }] });
  }

  // 2. רהיטים שעולים זה על זה. כיסא מותר מתחת לשולחן
  const tucked = (a: PlacedItem, b: PlacedItem) => (a.kind === 'chair' && (b.kind === 'table' || b.kind === 'desk')) || (b.kind === 'chair' && (a.kind === 'table' || a.kind === 'desk'));
  for (let i = 0; i < solid.length; i++) {
    for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i];
      const b = solid[j];
      if (tucked(a, b) || !convexOverlap(shape(a), shape(b), 0.02)) continue;
      add({ level: 'error', code: 'overlap', title: `${names([a, b])} תופסים את אותו מקום`, advice: 'הזיזו אחד מהם. אם אין מקום לשניהם, אחד מהם גדול מדי לחדר הזה.', itemIds: [a.id, b.id], zones: [{ shape: 'poly', points: shape(a) }, { shape: 'poly', points: shape(b) }] });
    }
  }

  // 3. דלתות: שטח הפתיחה והכניסה
  const doors = openings.filter((o) => o.kind === 'door');
  const entranceDepth = options.accessible ? 1.2 : 0.9;
  for (const door of doors) {
    const swing = door.swing === 'in' ? doorSwing(box, door) : null;
    const hitSwing = swing ? solid.filter((i) => convexOverlap(shape(i), swing, 0.02)) : [];
    if (swing && hitSwing.length) {
      add({ level: 'error', code: 'door', title: `הדלת לא נפתחת עד הסוף: ${names(hitSwing)} בדרך`, advice: 'הרחיקו את הרהיט משטח הפתיחה של הדלת, או הפכו את כיוון הפתיחה של הדלת.', itemIds: hitSwing.map((i) => i.id), zones: [{ shape: 'poly', points: swing }] });
    }
    const a = wallPoint(box, door.wall, door.start, 0);
    const b = wallPoint(box, door.wall, door.start + door.width, 0);
    const c = wallPoint(box, door.wall, door.start + door.width, entranceDepth);
    const d = wallPoint(box, door.wall, door.start, entranceDepth);
    const entrance = [a, b, c, d];
    const hitEntrance = solid.filter((i) => !hitSwing.includes(i) && convexOverlap(shape(i), entrance, 0.02));
    if (hitEntrance.length) {
      add({ level: 'warning', code: 'entrance', title: `הכניסה לחדר חסומה חלקית על ידי ${names(hitEntrance)}`, advice: `כדאי להשאיר ${cm(entranceDepth)} ס"מ פנויים מול הדלת.`, itemIds: hitEntrance.map((i) => i.id), zones: [{ shape: 'poly', points: entrance }] });
    }
  }

  // 4. רהיט גבוה מול חלון
  for (const win of openings.filter((o) => o.kind === 'window')) {
    const zone = [wallPoint(box, win.wall, win.start, 0), wallPoint(box, win.wall, win.start + win.width, 0), wallPoint(box, win.wall, win.start + win.width, 0.3), wallPoint(box, win.wall, win.start, 0.3)];
    const hit = solid.filter((i) => i.h > win.sill + 0.05 && convexOverlap(shape(i), zone, 0.05));
    if (hit.length) {
      add({ level: 'warning', code: 'window', title: `${names(hit)} מסתיר חלק מהחלון`, advice: 'רהיט גבוה מול חלון חוסם אור ואוויר ומקשה לפתוח את החלון. עדיף קיר בלי חלון.', itemIds: hit.map((i) => i.id), zones: [{ shape: 'poly', points: zone }] });
    }
  }

  // כמה עומק פנוי יש מול צלע של רהיט, עד max
  const freeDepth = (item: PlacedItem, side: 'front' | 'back' | 'right' | 'left', max: number, allow: FurnitureKind[]): number => {
    const others = solid.filter((o) => o.id !== item.id && !allow.includes(o.kind));
    let free = 0;
    for (let depth = 0.05; depth <= max + 1e-9; depth += 0.05) {
      const zone = sideZone(item, side, 0, depth);
      if (!insideRoom(zone, box.w, box.l, 0.02) || others.some((o) => convexOverlap(shape(o), zone, 0.015))) break;
      free = depth;
    }
    return round2(free);
  };

  // 5. מקום שימוש מול הרהיט
  for (const it of solid) {
    if (outside.has(it.id)) continue;
    const rule = FRONT_NEED[it.kind];
    if (rule) {
      const free = freeDepth(it, 'front', rule.need, rule.allow);
      if (free < rule.need - 1e-9) {
        const level: IssueLevel = free < rule.need * 0.7 ? 'error' : 'warning';
        add({
          level, code: 'front', itemIds: [it.id], zones: [{ shape: 'poly', points: sideZone(it, 'front', 0, rule.need) }],
          title: `אין מספיק מקום מול "${it.name}" כדי ${rule.what}: יש ${cm(free)} ס"מ, צריך ${cm(rule.need)}`,
          advice: it.kind === 'wardrobe' ? 'הרחיקו את מה שעומד מולו, סובבו את הארון לקיר אחר, או שקלו ארון עם דלתות הזזה.' : 'פנו את השטח שמול הרהיט, או סובבו אותו כך שהחזית תפנה לשטח פתוח.',
        });
      }
    }
    if (it.kind === 'bed') {
      const left = freeDepth(it, 'left', SIDE_NEED, []);
      const right = freeDepth(it, 'right', SIDE_NEED, []);
      const foot = freeDepth(it, 'front', SIDE_NEED, []);
      const sides = [left, right].filter((v) => v >= 0.5).length;
      const zones: Zone[] = [{ shape: 'poly', points: sideZone(it, 'left', 0, SIDE_NEED) }, { shape: 'poly', points: sideZone(it, 'right', 0, SIDE_NEED) }];
      if (sides === 0 && foot < 0.5) add({ level: 'error', code: 'bed', title: `אין גישה אל "${it.name}"`, advice: 'צריך לפחות 60 ס"מ פנויים לאורך צד אחד של המיטה.', itemIds: [it.id], zones });
      else if (sides === 0) add({ level: 'warning', code: 'bed', title: `אל "${it.name}" אפשר להגיע רק מהקצה`, advice: 'עדיף 60 ס"מ פנויים לאורך צד אחד לפחות, כדי להיכנס ולהציע את המיטה בנוחות.', itemIds: [it.id], zones });
      else if (sides === 1 && it.w >= 1.3) add({ level: 'info', code: 'bed', title: `אל "${it.name}" יש גישה רק מצד אחד`, advice: 'במיטה זוגית נוח יותר כשיש 60 ס"מ משני הצדדים. אם אין מקום, זה סידור מקובל.', itemIds: [it.id], zones });
    }
    if (it.kind === 'table') {
      const tight = (['front', 'back', 'right', 'left'] as const).filter((side) => {
        const free = freeDepth(it, side, SIDE_NEED, ['chair']);
        return free >= 0.05 && free < SIDE_NEED - 1e-9;
      });
      if (tight.length) {
        add({ level: tight.length > 1 ? 'warning' : 'info', code: 'table', itemIds: [it.id], zones: tight.map((side) => ({ shape: 'poly', points: sideZone(it, side, 0, SIDE_NEED) })),
          title: `סביב "${it.name}" אין מקום לשבת ב-${tight.length === 1 ? 'צד אחד' : `${tight.length} צדדים`}`,
          advice: 'כדי להזיז כיסא ולשבת צריך 60 ס"מ מקצה השולחן. הצמידו את הצד הזה לקיר לגמרי, או הרחיקו את השולחן.' });
      }
    }
  }

  // 6. מעברים: מהדלת אל כל רהיט ואל דלתות אחרות
  issues.push(...checkPaths(box, doors, solid, options, issues.length));

  // 7. עומס
  const used = solid.reduce((s, i) => s + i.w * i.d, 0);
  if (used / (box.w * box.l) > 0.5) {
    add({ level: 'info', code: 'crowded', title: `החדר עמוס: הרהיטים תופסים ${Math.round((used / (box.w * box.l)) * 100)}% מהרצפה`, advice: 'מעל חצי מהרצפה תפוסה. שקלו לוותר על רהיט או לבחור רהיטים קטנים יותר.', itemIds: [], zones: [] });
  }

  // 8. מרחק צפייה
  const tv = solid.find((i) => i.kind === 'tv');
  const sofa = solid.find((i) => i.kind === 'sofa');
  if (tv && sofa) {
    const dist = Math.hypot(tv.cx - sofa.cx, tv.cz - sofa.cz);
    if (dist < 1.8) add({ level: 'info', code: 'tv', title: `הספה קרובה מאוד לטלוויזיה: ${cm(dist)} ס"מ`, advice: 'מרחק צפייה נוח הוא שני מטרים ומעלה.', itemIds: [tv.id, sofa.id], zones: [] });
  }

  const order: Record<IssueLevel, number> = { error: 0, warning: 1, info: 2 };
  return issues.sort((a, b) => order[a.level] - order[b.level]);
}

const NEEDS_ACCESS: readonly FurnitureKind[] = ['sofa', 'armchair', 'bed', 'table', 'desk', 'wardrobe', 'cabinet', 'fridge', 'shelf', 'appliance', 'box'];

/** רשת של החדר: איפה אפשר לעמוד וכמה רחוק כל נקודה מהמכשול הקרוב. */
export interface ClearanceGrid { cell: number; cols: number; rows: number; /** מרחק לשפת המכשול הקרוב, במטרים */ clear: Float32Array }

export function clearanceGrid(box: RoomBox, obstacles: readonly Pt[][]): ClearanceGrid {
  let cell = 0.05;
  while ((box.w / cell) * (box.l / cell) > 60_000) cell *= 2;
  // שוליים של תא אחד מסביב מייצגים את הקירות
  const cols = Math.ceil(box.w / cell) + 2;
  const rows = Math.ceil(box.l / cell) + 2;
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c - 0.5) * cell;
      const z = (r - 0.5) * cell;
      if (x < 0 || z < 0 || x > box.w || z > box.l) blocked[r * cols + c] = 1;
    }
  }
  for (const o of obstacles) {
    const b = bounds(o);
    for (let r = Math.max(0, Math.floor(b.z0 / cell)); r <= Math.min(rows - 1, Math.ceil(b.z1 / cell) + 1); r++) {
      for (let c = Math.max(0, Math.floor(b.x0 / cell)); c <= Math.min(cols - 1, Math.ceil(b.x1 / cell) + 1); c++) {
        if (!blocked[r * cols + c] && pointInConvex({ x: (c - 0.5) * cell, z: (r - 0.5) * cell }, o)) blocked[r * cols + c] = 1;
      }
    }
  }
  const dist = distanceTransform(blocked, cols, rows);
  const clear = new Float32Array(dist.length);
  for (let i = 0; i < dist.length; i++) clear[i] = Math.max(0, dist[i] * cell - cell / 2);
  return { cell, cols, rows, clear };
}

/**
 * לכל תא: הרוחב של הנקודה הצרה ביותר במסלול הרחב ביותר אליו מנקודת ההתחלה (חצי רוחב, במטרים),
 * והתא הקודם במסלול.
 */
export function widestPaths(grid: ClearanceGrid, start: number): { best: Float32Array; prev: Int32Array } {
  const { cols, rows, clear } = grid;
  const best = new Float32Array(cols * rows).fill(-1);
  const prev = new Int32Array(cols * rows).fill(-1);
  const heap: number[] = [];
  const push = (i: number) => {
    heap.push(i);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (best[heap[p]] >= best[heap[k]]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && best[heap[l]] > best[heap[m]]) m = l;
        if (r < heap.length && best[heap[r]] > best[heap[m]]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  best[start] = clear[start];
  push(start);
  const done = new Uint8Array(cols * rows);
  while (heap.length) {
    const i = pop();
    if (done[i]) continue;
    done[i] = 1;
    const c = i % cols;
    const r = (i - c) / cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const n = nr * cols + nc;
      if (done[n] || clear[n] <= 0) continue;
      const value = Math.min(best[i], clear[n]);
      if (value > best[n]) {
        best[n] = value;
        prev[n] = i;
        push(n);
      }
    }
  }
  return { best, prev };
}

function checkPaths(box: RoomBox, doors: readonly PlacedOpening[], solid: readonly PlacedItem[], options: CheckOptions, seed: number): Issue[] {
  const targets = solid.filter((i) => NEEDS_ACCESS.includes(i.kind));
  if (!doors.length || (!targets.length && doors.length < 2)) return [];
  // כיסאות זזים, ולכן הם לא חוסמים מעבר
  const blockers = solid.filter((i) => i.kind !== 'chair');
  const grid = clearanceGrid(box, blockers.map((i) => rectCorners(i)));
  const { cell, cols, rows, clear } = grid;
  const index = (p: Pt) => {
    const c = Math.min(cols - 1, Math.max(0, Math.round(p.x / cell + 0.5)));
    const r = Math.min(rows - 1, Math.max(0, Math.round(p.z / cell + 0.5)));
    return r * cols + c;
  };
  const cellsIn = (zone: Pt[]): number[] => {
    const b = bounds(zone);
    const out: number[] = [];
    for (let r = Math.max(1, Math.floor(b.z0 / cell)); r <= Math.min(rows - 2, Math.ceil(b.z1 / cell) + 1); r++) {
      for (let c = Math.max(1, Math.floor(b.x0 / cell)); c <= Math.min(cols - 2, Math.ceil(b.x1 / cell) + 1); c++) {
        if (clear[r * cols + c] > 0 && pointInConvex({ x: (c - 0.5) * cell, z: (r - 0.5) * cell }, zone)) out.push(r * cols + c);
      }
    }
    return out;
  };
  const want = options.accessible ? PASSAGE.accessible : PASSAGE.comfortable;
  // נקודת ההגעה לרהיט: פס במרחק 45 עד 85 ס"מ מהצלע, כדי שהרהיט עצמו לא ייחשב כמכשול במדידת הרוחב
  const arrival = (it: PlacedItem): number[] => {
    const sides: ('front' | 'back' | 'right' | 'left')[] = it.kind === 'bed' ? ['left', 'right', 'front'] : it.kind === 'table' || it.kind === 'box' ? ['front', 'back', 'right', 'left'] : ['front'];
    return sides.flatMap((s) => cellsIn(sideZone(it, s, 0.45, 0.85)));
  };

  interface Found { width: number; at: Pt | null; label: string; itemId: string | null }
  const worst = new Map<string, Found>();
  const note = (key: string, f: Found) => {
    const old = worst.get(key);
    // לכל יעד נשמר המסלול הטוב ביותר מבין הדלתות
    if (!old || f.width > old.width) worst.set(key, f);
  };

  doors.forEach((door, di) => {
    // נקודת ההתחלה: התא הפנוי ביותר בחצי המטר שמאחורי הדלת
    const zone = [wallPoint(box, door.wall, door.start, 0.3), wallPoint(box, door.wall, door.start + door.width, 0.3), wallPoint(box, door.wall, door.start + door.width, 0.7), wallPoint(box, door.wall, door.start, 0.7)];
    const candidates = cellsIn(zone);
    if (!candidates.length) return;
    const start = candidates.reduce((a, b) => (clear[b] > clear[a] ? b : a));
    const { best, prev } = widestPaths(grid, start);
    const measure = (cells: number[]): { width: number; at: Pt | null } => {
      let top = -1;
      let topCell = -1;
      for (const c of cells) if (best[c] > top) { top = best[c]; topCell = c; }
      if (topCell < 0 || top <= 0) return { width: 0, at: null };
      // הולכים אחורה במסלול ומוצאים את הנקודה הצרה
      let narrow = topCell;
      for (let c = topCell; c >= 0; c = prev[c]) if (clear[c] < clear[narrow]) narrow = c;
      const col = narrow % cols;
      const row = (narrow - col) / cols;
      return { width: 2 * top + cell, at: { x: (col - 0.5) * cell, z: (row - 0.5) * cell } };
    };
    for (const it of targets) {
      const m = measure(arrival(it));
      note(`item:${it.id}`, { ...m, label: `"${it.name}"`, itemId: it.id });
    }
    doors.forEach((other, oi) => {
      if (oi <= di) return;
      const mid = wallPoint(box, other.wall, other.start + other.width / 2, 0.5);
      const m = measure([index(mid)]);
      note(`door:${di}:${oi}`, { ...m, label: 'הדלת השנייה', itemId: null });
    });
  });

  // יעדים שנתקעים באותה נקודה צרה מאוחדים לבעיה אחת
  const groups = new Map<string, { level: IssueLevel; width: number; at: Pt | null; labels: string[]; ids: string[] }>();
  for (const f of worst.values()) {
    if (f.width >= want - 1e-6) continue;
    const blockedOff = f.width < 0.3;
    const level: IssueLevel = f.width < PASSAGE.min - 1e-6 ? 'error' : 'warning';
    const key = blockedOff ? `none:${f.label}` : `${Math.round((f.at?.x ?? 0) / 0.4)}:${Math.round((f.at?.z ?? 0) / 0.4)}:${level}`;
    const g = groups.get(key) ?? { level, width: f.width, at: f.at, labels: [], ids: [] };
    g.width = Math.min(g.width, f.width);
    g.labels.push(f.label);
    if (f.itemId) g.ids.push(f.itemId);
    groups.set(key, g);
  }
  const out: Issue[] = [];
  for (const g of groups.values()) {
    const who = g.labels.join(', ');
    const zones: Zone[] = g.at ? [{ shape: 'circle', x: round2(g.at.x), z: round2(g.at.z), r: 0.3 }] : [];
    const widthCm = Math.floor(cm(g.width) / 5) * 5;
    const title = g.width < 0.3 ? `אין מעבר מהדלת אל ${who}`
      : g.level === 'error' ? `המעבר מהדלת אל ${who} צר מדי: כ-${widthCm} ס"מ`
      : `המעבר מהדלת אל ${who} צר: כ-${widthCm} ס"מ`;
    const advice = options.accessible
      ? `למעבר עם כיסא גלגלים או הליכון צריך ${cm(PASSAGE.accessible)} ס"מ. הרחיקו את הרהיטים שסביב הנקודה המסומנת.`
      : `מעבר נוח הוא ${cm(PASSAGE.comfortable)} ס"מ, והמינימום הוא ${cm(PASSAGE.min)}. הרחיקו את הרהיטים שסביב הנקודה המסומנת.`;
    out.push({ id: `path:${g.ids.join('+')}:${seed + out.length}`, level: g.level, code: 'path', title, advice, itemIds: g.ids, zones });
  }
  return out;
}

/** מרחקי רהיט מארבעת הקירות (לפי המלבן החוסם שלו), לתצוגה בזמן הזזה. */
export function wallDistances(box: RoomBox, item: PlacedItem): { n: number; s: number; w: number; e: number } {
  const b = bounds(rectCorners(item));
  return { n: round2(b.z0), s: round2(box.l - b.z1), w: round2(b.x0), e: round2(box.w - b.x1) };
}

export const issueCounts = (issues: readonly Issue[]) => ({
  error: issues.filter((i) => i.level === 'error').length,
  warning: issues.filter((i) => i.level === 'warning').length,
  info: issues.filter((i) => i.level === 'info').length,
});

export { wallLength };
