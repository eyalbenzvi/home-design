// רשימת קניות: פריטים אוטומטיים מחושבים מהחדרים, בלי לדרוס פריטים שהדייר ערך ידנית.
import { curtainFabric, curtainRod, openingsArea, paintLiters, roomGeometry, tileBoxes, wallArea, round } from './calc';
import { newId, SHOPPING_CATEGORIES, type Project, type ShoppingItem } from './schema';

export interface AutoItem {
  autoKey: string;
  name: string;
  qty: number;
  unit: string;
  roomId: string;
  category: string;
}

/** הפריטים האוטומטיים שנגזרים ממצב החדרים כרגע. */
export function computeAutoItems(project: Pick<Project, 'rooms' | 'settings' | 'profile'>): AutoItem[] {
  const c = project.settings.constants;
  const defaultHeight = project.profile.ceilingHeight || c.ceilingHeight;
  const items: AutoItem[] = [];
  for (const room of project.rooms) {
    const geo = roomGeometry(room, defaultHeight);
    if (geo && room.needs.paint) {
      const walls = wallArea(geo.perimeter, geo.height, openingsArea(room.openings));
      const liters = paintLiters(walls, c.paintCoats, c.paintCoverage, c.paintWasteFactor);
      if (liters > 0) {
        items.push({ autoKey: `paint:${room.id}`, name: `צבע לקירות: ${room.name}`, qty: liters, unit: 'ליטר', roomId: room.id, category: 'צבע' });
      }
    }
    if (geo && room.needs.flooring) {
      const boxes = tileBoxes(geo.area, c.tileWaste, c.tileBoxArea);
      if (boxes > 0) {
        items.push({ autoKey: `floor:${room.id}`, name: `ריצוף: ${room.name}`, qty: boxes, unit: 'קופסאות', roomId: room.id, category: 'ריצוף' });
      }
    }
    if (room.needs.curtains) {
      const windows = room.openings.filter((o) => o.kind === 'window' && o.width > 0);
      windows.forEach((w, index) => {
        const label = windows.length > 1 ? `${room.name}, חלון ${index + 1}` : room.name;
        items.push({ autoKey: `rod:${room.id}:${w.id}`, name: `מוט וילון: ${label}`, qty: curtainRod(w.width, c.curtainRodExtra), unit: 'מטר', roomId: room.id, category: 'וילונות' });
        items.push({ autoKey: `fabric:${room.id}:${w.id}`, name: `בד וילון: ${label}`, qty: curtainFabric(w.width, c.curtainFoldFactor, c.curtainHem), unit: 'מטר', roomId: room.id, category: 'וילונות' });
      });
    }
  }
  return items;
}

/**
 * מסנכרן את הפריטים האוטומטיים ברשימה:
 * פריט חדש מתווסף, פריט קיים שלא נערך מתעדכן, פריט שנערך ידנית או סומן כנקנה לא נוגעים בו,
 * ופריט אוטומטי שכבר לא רלוונטי מוסר רק אם לא נערך ולא נקנה.
 * מחזיר את אותו מערך אם אין שינוי.
 */
export function syncAutoItems(shopping: ShoppingItem[], desired: AutoItem[], makeId: () => string = () => newId('shop')): ShoppingItem[] {
  const desiredByKey = new Map(desired.map((d) => [d.autoKey, d]));
  const seen = new Set<string>();
  let changed = false;
  const next: ShoppingItem[] = [];
  for (const item of shopping) {
    if (item.source !== 'auto' || !item.autoKey) {
      next.push(item);
      continue;
    }
    const want = desiredByKey.get(item.autoKey);
    seen.add(item.autoKey);
    if (!want) {
      if (item.edited || item.done) next.push(item);
      else changed = true;
      continue;
    }
    if (item.edited || item.done) {
      next.push(item);
      continue;
    }
    if (item.name !== want.name || item.qty !== want.qty || item.unit !== want.unit || item.category !== want.category || item.roomId !== want.roomId) {
      next.push({ ...item, name: want.name, qty: want.qty, unit: want.unit, category: want.category, roomId: want.roomId });
      changed = true;
    } else {
      next.push(item);
    }
  }
  for (const want of desired) {
    if (seen.has(want.autoKey)) continue;
    next.push({
      id: makeId(), name: want.name, qty: want.qty, unit: want.unit, roomId: want.roomId, category: want.category,
      price: null, done: false, source: 'auto', autoKey: want.autoKey, edited: false, note: '',
    });
    changed = true;
  }
  return changed ? next : shopping;
}

export type GroupBy = 'room' | 'category';

export interface ShoppingGroup { title: string; items: ShoppingItem[] }

export function groupShopping(project: Pick<Project, 'shopping' | 'rooms'>, by: GroupBy): ShoppingGroup[] {
  const roomName = new Map(project.rooms.map((r) => [r.id, r.name]));
  const groups = new Map<string, ShoppingItem[]>();
  for (const item of project.shopping) {
    const title = by === 'room' ? (item.roomId && roomName.get(item.roomId)) || 'כללי' : item.category || 'אחר';
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title)!.push(item);
  }
  const entries = [...groups.entries()];
  if (by === 'category') {
    // סדר קבוע של קטגוריות, כדי שהרשימה לא תקפוץ אחרי עריכה
    const order = (title: string) => {
      const i = (SHOPPING_CATEGORIES as readonly string[]).indexOf(title);
      return i < 0 ? SHOPPING_CATEGORIES.length : i;
    };
    entries.sort((a, b) => order(a[0]) - order(b[0]));
  }
  return entries.map(([title, items]) => ({ title, items }));
}

/** טקסט פשוט להעתקה והדבקה (למשל להודעה). */
export function shoppingToText(project: Pick<Project, 'shopping' | 'rooms' | 'settings'>, by: GroupBy): string {
  const lines: string[] = [`רשימת קניות: ${project.settings.projectName}`];
  for (const group of groupShopping(project, by)) {
    lines.push('', `${group.title}:`);
    for (const item of group.items) {
      const mark = item.done ? '[x]' : '[ ]';
      const price = item.price !== null ? `, ${round(item.price, 2)} ₪` : '';
      lines.push(`${mark} ${item.name}: ${round(item.qty, 2)} ${item.unit}${price}`);
    }
  }
  return lines.join('\n');
}
