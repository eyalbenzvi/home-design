import { describe, expect, it } from 'vitest';
import { boxMeters, countRoomLabels, dedupeWords, detectRooms, detectScale, matchRoomLabel, pixelsPerMeter, roomBoxAt, thickMask, type VisionWord } from '../../src/parsers/planVision';

/** מצייר תוכנית סינתטית: רקע לבן, קירות, וקווים דקים של ריהוט. */
function canvas(width: number, height: number) {
  const gray = new Uint8Array(width * height).fill(255);
  const rect = (x0: number, y0: number, x1: number, y1: number, value: number) => {
    for (let y = y0; y < y1; y += 1) gray.fill(value, y * width + x0, y * width + x1);
  };
  /** חדר שהחלל הפנימי שלו מתחיל ב-(x,y), עם קירות בעובי t מסביב */
  const room = (x: number, y: number, w: number, h: number, t: number, fill: number) => {
    rect(x - t, y - t, x + w + t, y, fill);
    rect(x - t, y + h, x + w + t, y + h + t, fill);
    rect(x - t, y, x, y + h, fill);
    rect(x + w, y, x + w + t, y + h, fill);
  };
  return { gray, width, height, rect, room };
}
const word = (text: string, cx: number, cy: number, conf = 90): VisionWord => ({ text, conf, x0: cx - 30, x1: cx + 30, y0: cy - 10, y1: cy + 10 });

describe('זיהוי שמות חדרים מפלט OCR', () => {
  it('שמות מדויקים', () => {
    expect(matchRoomLabel('מטבח')).toMatchObject({ name: 'מטבח', type: 'מטבח' });
    expect(matchRoomLabel('מגורים')).toMatchObject({ name: 'סלון', type: 'סלון' });
    expect(matchRoomLabel('הורים')).toMatchObject({ name: 'חדר הורים', type: 'חדר שינה' });
    expect(matchRoomLabel('ממ"ד')).toMatchObject({ name: 'ממ"ד' });
    expect(matchRoomLabel('חדר.')).toMatchObject({ name: 'חדר', type: 'חדר שינה' });
  });
  it('טעות OCR של אות אחת', () => {
    expect(matchRoomLabel('מטבת')?.name).toBe('מטבח');
    expect(matchRoomLabel('ממיד')?.name).toBe('ממ"ד');
    expect(matchRoomLabel('מחסו')?.name).toBe('מחסן');
    expect(matchRoomLabel('מבטיה')?.name).toBe('חדר אמבטיה');
  });
  it('מילים אחרות, מספרים ורעש אינם חדרים', () => {
    for (const text of ['320', '---', 'רעפים', 'ריצוף', 'חד', 'חדרה', 'משטח', '1:100']) expect(matchRoomLabel(text)).toBeNull();
  });
  it('ספירת תוויות וכפילויות מאזור החפיפה', () => {
    const words = [word('מטבח', 100, 100, 70), word('מטבח', 104, 102, 95), word('חדר', 400, 100), word('320', 200, 50)];
    expect(dedupeWords(words)).toHaveLength(3);
    expect(dedupeWords(words)[0].conf).toBe(95);
    expect(countRoomLabels(words)).toBe(2);
  });
});

describe('קנה מידה', () => {
  it('נקרא מהכיתוב בשרטוט', () => {
    expect(detectScale([word('1:100', 0, 0), word('320', 0, 0)])).toBe(100);
    expect(detectScale([word('1:50', 0, 0), word('1:50', 9, 9), word('1:100', 50, 50)])).toBe(50);
    expect(detectScale([word('11:30', 0, 0), word('1:7', 0, 0)])).toBeNull();
  });
  it('פיקסלים למטר ומידות מעוגלות ל-5 ס"מ', () => {
    expect(pixelsPerMeter(254, 100)).toBeCloseTo(100, 6);
    expect(pixelsPerMeter(254, 50)).toBeCloseTo(200, 6);
    expect(boxMeters({ x0: 10, y0: 10, x1: 331, y1: 309 }, 100)).toEqual({ width: 3.2, length: 3, area: 9.6 });
  });
});

describe('מסכת קירות וקרניים', () => {
  it('קו דק נעלם מהמסכה, קיר עבה נשאר', () => {
    const c = canvas(200, 100);
    c.rect(20, 0, 21, 100, 0); // קו ריהוט בעובי פיקסל
    c.rect(100, 0, 108, 100, 0); // קיר
    const mask = thickMask(c, 1, 1);
    expect(mask[50 * 200 + 20]).toBe(0);
    expect(mask[50 * 200 + 104]).toBe(1);
  });
  it('קיר אפור מלא מזוהה במסכת המילוי, ולא במסכת הקו השחור', () => {
    const c = canvas(200, 100);
    c.rect(100, 0, 112, 100, 150);
    expect(thickMask(c, 3, 0.8)[50 * 200 + 106]).toBe(1);
    expect(thickMask(c, 1, 1, 110)[50 * 200 + 106]).toBe(0);
  });
  it('המלבן נמצא גם כשיש פתח דלת ורהיט בדרך', () => {
    const c = canvas(700, 600);
    c.room(150, 120, 320, 300, 10, 0);
    c.rect(250, 420, 330, 430, 255); // פתח דלת בקיר התחתון
    c.rect(400, 140, 401, 260, 0); // רהיט: קווים דקים
    c.rect(400, 140, 460, 141, 0);
    const box = roomBoxAt(thickMask(c, 1, 1), 700, 600, 300, 260, 500, 30);
    expect(box.leak).toBe(false);
    // דיוק של פיקסל אחד לכל צד: המידה נמדדת עד מרכז קו הקיר
    [150, 469, 120, 419].forEach((v, i) => expect(Math.abs([box.x0, box.x1, box.y0, box.y1][i] - v)).toBeLessThanOrEqual(1));
  });
  it('נקודה בחצר פתוחה מסומנת כדליפה', () => {
    const c = canvas(700, 600);
    c.room(150, 120, 320, 300, 10, 0);
    expect(roomBoxAt(thickMask(c, 1, 1), 700, 600, 600, 500, 200, 30).leak).toBe(true);
  });
});

describe('זיהוי חדרים מתוכנית', () => {
  const ppm = 100; // 100 פיקסלים למטר
  it('שני חדרים עם מידות, לפי התווית והקירות', () => {
    const c = canvas(1200, 700);
    c.room(100, 150, 320, 320, 12, 150); // 3.2 על 3.2
    c.room(432, 150, 375, 300, 12, 150); // 3.75 על 3.0
    const rooms = detectRooms(c, [word('חדר', 260, 310), word('ממיד', 620, 300), word('320', 260, 100)], { pxPerMeter: ppm });
    expect(rooms.map((r) => [r.name, r.type, boxMeters(r, ppm).width, boxMeters(r, ppm).length])).toEqual([
      ['חדר', 'חדר שינה', 3.2, 3.2],
      ['ממ"ד', 'אחר', 3.75, 3],
    ]);
  });
  it('קירות בקו מתאר שחור (בלי מילוי) מזוהים גם הם', () => {
    const c = canvas(900, 700);
    c.room(200, 150, 400, 300, 4, 0);
    const [room] = detectRooms(c, [word('מטבח', 400, 300)], { pxPerMeter: ppm });
    expect(boxMeters(room, ppm)).toMatchObject({ width: 4, length: 3 });
  });
  it('סלון ומטבח באותו חלל הם חדר אחד', () => {
    const c = canvas(1400, 800);
    c.room(150, 150, 900, 500, 12, 150);
    const rooms = detectRooms(c, [word('מגורים', 400, 400), word('מטבח', 850, 380)], { pxPerMeter: ppm });
    expect(rooms).toHaveLength(1);
    expect(rooms[0]).toMatchObject({ name: 'סלון ומטבח', type: 'סלון' });
    expect(boxMeters(rooms[0], ppm)).toMatchObject({ width: 9, length: 5 });
  });
  it('תווית מחוץ לכל חדר סגור (מרפסת פתוחה) לא מייצרת חדר', () => {
    const c = canvas(1200, 700);
    c.room(100, 150, 320, 320, 12, 150);
    expect(detectRooms(c, [word('מרפסת', 900, 350)], { pxPerMeter: ppm })).toEqual([]);
  });
  it('הכיתוב עצמו לא נחשב קיר', () => {
    const c = canvas(900, 700);
    c.room(200, 150, 400, 300, 12, 150);
    c.rect(370, 290, 430, 310, 0); // אותיות עבות במקום שבו ה-OCR מצא את המילה
    const [room] = detectRooms(c, [word('מטבח', 400, 300)], { pxPerMeter: ppm });
    expect(boxMeters(room, ppm)).toMatchObject({ width: 4, length: 3 });
  });
  it('בלי קנה מידה עדיין מתקבלים מלבנים, לכיול מאוחר יותר', () => {
    const c = canvas(900, 700);
    c.room(200, 150, 400, 300, 12, 150);
    const [room] = detectRooms(c, [word('מטבח', 400, 300)]);
    [200, 599, 150, 449].forEach((v, i) => expect(Math.abs([room.x0, room.x1, room.y0, room.y1][i] - v)).toBeLessThanOrEqual(1));
  });
  it('תוכנית בלי תוויות מחזירה רשימה ריקה ולא זורקת', () => {
    expect(detectRooms(canvas(300, 300), [])).toEqual([]);
  });
});
