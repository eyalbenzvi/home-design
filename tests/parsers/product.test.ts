import { describe, expect, it } from 'vitest';
import { CATALOG } from '../../src/lib/catalog';
import { FURNITURE_KINDS, furnitureKind } from '../../src/lib/scene3d';
import { dimsToMeters, dominantColor, parseProductText } from '../../src/parsers/product';

describe('parseProductText', () => {
  it('מידות עם תוויות בעברית', () => {
    const p = parseProductText('ספה תלת מושבית דגם אלון\nמחיר: 4,500 ₪\nרוחב: 220 ס"מ\nעומק: 95 ס"מ\nגובה: 85 ס"מ');
    expect(p).toMatchObject({ name: 'ספה תלת מושבית דגם אלון', width: 2.2, depth: 0.95, height: 0.85 });
  });
  it('שלוש מידות ברצף עם יחידה', () => {
    const p = parseProductText('ארון הזזה לבן\nמידות: 200x60x240 ס"מ');
    expect(p).toMatchObject({ name: 'ארון הזזה לבן', width: 2, depth: 0.6, height: 2.4 });
    expect(p.notes[0]).toContain('רוחב, עומק, גובה');
  });
  it('סימני כפל שונים ורווחים', () => {
    expect(parseProductText('שולחן 160 × 90 × 75')).toMatchObject({ width: 1.6, depth: 0.9, height: 0.75 });
    expect(parseProductText('שטיח 230*160 cm')).toMatchObject({ width: 2.3, depth: 1.6, height: null });
    expect(parseProductText('מיטה 160 על 200')).toMatchObject({ width: 1.6, depth: 2 });
  });
  it('אנגלית: W, D, H', () => {
    expect(parseProductText('Oak sideboard\nW 180 cm D 45 cm H 75 cm')).toMatchObject({ name: 'Oak sideboard', width: 1.8, depth: 0.45, height: 0.75 });
    expect(parseProductText('Width: 60cm, Depth: 60cm, Height: 85cm')).toMatchObject({ width: 0.6, depth: 0.6, height: 0.85 });
  });
  it('מילימטרים: לפי היחידה או לפי הגודל', () => {
    expect(parseProductText('מקרר 700x720x1850 מ"מ')).toMatchObject({ width: 0.7, depth: 0.72, height: 1.85 });
    expect(parseProductText('מקרר 900x750x1850')).toMatchObject({ width: 0.9, depth: 0.75, height: 1.85 });
  });
  it('מטרים עם נקודה או פסיק עשרוני', () => {
    expect(parseProductText('שולחן אוכל\nאורך 1.8 מטר, רוחב 0,9 מטר')).toMatchObject({ width: 0.9, depth: 1.8 });
  });
  it('אורך בלי רוחב נחשב רוחב', () => {
    expect(parseProductText('ספסל\nאורך: 120 ס"מ\nעומק: 40 ס"מ')).toMatchObject({ width: 1.2, depth: 0.4 });
  });
  it('בלי מידות: שם בלבד והודעה', () => {
    const p = parseProductText('כורסת טלוויזיה נפתחת\nבמלאי\nמשלוח חינם');
    expect(p).toMatchObject({ name: 'כורסת טלוויזיה נפתחת', width: null, depth: null, height: null });
    expect(p.notes.at(-1)).toContain('לא נמצאו מידות');
  });
  it('מספרים שאינם מידות לא הופכים למידות', () => {
    expect(parseProductText('מק"ט 4455667\nמחיר 12990 ₪')).toMatchObject({ width: null, depth: null });
    expect(parseProductText('ארון 9000x9000x9000 ס"מ')).toMatchObject({ width: null });
  });
  it('שם לא נלקח משורת מחיר או מידות', () => {
    expect(parseProductText('₪ 1,200\n120x60x75\nשולחן כתיבה לבן').name).toBe('שולחן כתיבה לבן');
    expect(parseProductText('').name).toBeNull();
  });
  it('המרת יחידות לקבוצה שלמה', () => {
    expect(dimsToMeters([200, 60, 240], null)).toEqual([2, 0.6, 2.4]);
    expect(dimsToMeters([2, 0.6], null)).toEqual([2, 0.6]);
    expect(dimsToMeters([45, 40], 'mm')).toEqual([0.045, 0.04]);
  });
});

describe('dominantColor', () => {
  const pixels = (list: [number, number, number, number, number][]) => list.flatMap(([r, g, b, a, count]) => Array.from({ length: count }, () => [r, g, b, a]).flat());
  it('מתעלם מרקע לבן ומפיקסלים שקופים', () => {
    expect(dominantColor(pixels([[255, 255, 255, 255, 500], [40, 90, 160, 255, 60], [200, 30, 30, 0, 300]]))).toBe('#285aa0');
  });
  it('בוחר את הגוון הנפוץ וממצע אותו', () => {
    expect(dominantColor(pixels([[120, 80, 40, 255, 30], [124, 84, 44, 255, 30], [10, 200, 10, 255, 20]]))).toBe('#7a522a');
  });
  it('תמונה לבנה או ריקה: אין צבע', () => {
    expect(dominantColor(pixels([[250, 250, 250, 255, 100]]))).toBeNull();
    expect(dominantColor([])).toBeNull();
  });
});

describe('קטלוג', () => {
  const all = CATALOG.flatMap((g) => g.items);
  it('מידות סבירות, שמות ייחודיים וסוגים מוכרים', () => {
    expect(all.length).toBeGreaterThanOrEqual(30);
    expect(new Set(all.map((i) => i.name)).size).toBe(all.length);
    for (const i of all) {
      expect(FURNITURE_KINDS).toContain(i.kind);
      expect(i.width).toBeGreaterThan(0.3);
      expect(i.width).toBeLessThanOrEqual(3);
      expect(i.depth).toBeGreaterThan(0.3);
      expect(i.depth).toBeLessThanOrEqual(2.2);
      if (i.height) expect(i.height).toBeLessThanOrEqual(2.5);
    }
  });
  it('רוב השמות מזוהים גם בלי הסוג המפורש', () => {
    const same = all.filter((i) => furnitureKind(i.name) === i.kind).length;
    expect(same / all.length).toBeGreaterThan(0.8);
  });
});
