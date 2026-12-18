import { describe, expect, it } from 'vitest';
import { convexOverlap, distanceTransform, pointInConvex, rectCorners } from '../../src/lib/geom2d';
import { checkLayout, clearanceGrid, issueCounts, sideZone, wallDistances, widestPaths, type Issue } from '../../src/lib/layoutCheck';
import {
  doorSwing, findFreeSpot, FURNITURE_HEIGHT, itemKind, layoutOpenings, orientFromBox, placeFurniture, type FurnitureKind, type PlacedItem,
  type PlacedOpening, type RoomBox,
} from '../../src/lib/scene3d';
import { ITEM_EXTRA, OPENING_EXTRA, RoomItemSchema, OpeningSchema, type RoomItem } from '../../src/lib/schema';

const box = (w: number, l: number, h = 2.7): RoomBox => ({ w, l, h, approx: false, reason: '' });
let n = 0;
const put = (kind: FurnitureKind, name: string, cx: number, cz: number, w: number, d: number, rotDeg = 0): PlacedItem =>
  ({ id: `i${(n += 1)}`, name, kind, cx, cz, w, d, h: FURNITURE_HEIGHT[kind], rot: (rotDeg * Math.PI) / 180, fits: true, manual: true, color: null });
const door = (wall: PlacedOpening['wall'], start: number, width = 0.8, extra: Partial<PlacedOpening> = {}): PlacedOpening =>
  ({ id: `d${(n += 1)}`, kind: 'door', wall, start, width, sill: 0, height: 2.05, auto: false, hinge: 'start', swing: 'in', ...extra });
const win = (wall: PlacedOpening['wall'], start: number, width = 1.2): PlacedOpening =>
  ({ id: `w${(n += 1)}`, kind: 'window', wall, start, width, sill: 0.95, height: 1.1, auto: false, hinge: 'start', swing: 'in' });
const codes = (issues: Issue[], level?: Issue['level']) => issues.filter((i) => !level || i.level === level).map((i) => i.code);

describe('גאומטריה', () => {
  it('פינות מלבן ישר ומסובב', () => {
    expect(rectCorners({ cx: 2, cz: 1, w: 2, d: 1, rot: 0 })).toEqual([{ x: 1, z: 0.5 }, { x: 3, z: 0.5 }, { x: 3, z: 1.5 }, { x: 1, z: 1.5 }]);
    const turned = rectCorners({ cx: 2, cz: 1, w: 2, d: 1, rot: Math.PI / 2 });
    expect(Math.min(...turned.map((p) => p.x))).toBeCloseTo(1.5, 9);
    expect(Math.max(...turned.map((p) => p.z))).toBeCloseTo(2, 9);
  });
  it('חפיפה בין מלבנים: נוגעים אינם חופפים', () => {
    const a = rectCorners({ cx: 1, cz: 1, w: 2, d: 2, rot: 0 });
    expect(convexOverlap(a, rectCorners({ cx: 3, cz: 1, w: 2, d: 2, rot: 0 }))).toBe(false);
    expect(convexOverlap(a, rectCorners({ cx: 2.9, cz: 1, w: 2, d: 2, rot: 0 }))).toBe(true);
    expect(convexOverlap(a, rectCorners({ cx: 5, cz: 5, w: 1, d: 1, rot: 0.7 }))).toBe(false);
  });
  it('מלבן מסובב ב-45 מעלות: הפינה חודרת, אבל המלבן החוסם לבדו לא מספיק', () => {
    const a = rectCorners({ cx: 0, cz: 0, w: 2, d: 2, rot: 0 });
    // ריבוע מסובב שהמלבן החוסם שלו חופף לפינה של a, אבל הוא עצמו לא נוגע בה
    expect(convexOverlap(a, rectCorners({ cx: 2.05, cz: 2.05, w: 2, d: 2, rot: Math.PI / 4 }))).toBe(false);
    expect(convexOverlap(a, rectCorners({ cx: 1.6, cz: 1.6, w: 2, d: 2, rot: Math.PI / 4 }))).toBe(true);
  });
  it('נקודה בתוך מצולע קמור', () => {
    const sq = rectCorners({ cx: 1, cz: 1, w: 2, d: 2, rot: 0.3 });
    expect(pointInConvex({ x: 1, z: 1 }, sq)).toBe(true);
    expect(pointInConvex({ x: 3, z: 3 }, sq)).toBe(false);
  });
  it('מפת מרחקים מדויקת', () => {
    const blocked = new Uint8Array(5 * 5);
    blocked[0] = 1;
    const d = distanceTransform(blocked, 5, 5);
    expect(d[0]).toBe(0);
    expect(d[4]).toBeCloseTo(4, 5);
    expect(d[24]).toBeCloseTo(Math.hypot(4, 4), 5);
    expect(d[1 * 5 + 2]).toBeCloseTo(Math.hypot(2, 1), 5);
  });
  it('שטח פתיחה של דלת: רבע עיגול ברדיוס רוחב הדלת, סביב הציר', () => {
    const b = box(4, 4);
    const pts = doorSwing(b, { wall: 's', start: 1.6, width: 0.8, hinge: 'start' });
    expect(pts[0]).toEqual({ x: 1.6, z: 4 });
    for (const p of pts.slice(1)) expect(Math.hypot(p.x - 1.6, p.z - 4)).toBeCloseTo(0.8, 9);
    expect(doorSwing(b, { wall: 's', start: 1.6, width: 0.8, hinge: 'end' })[0].x).toBeCloseTo(2.4, 9);
    expect(doorSwing(b, { wall: 'w', start: 1, width: 0.9, hinge: 'start' })[0]).toEqual({ x: 0, z: 1 });
  });
});

describe('רשת מעברים', () => {
  it('במרכז חדר ריק המרחק למכשול הוא חצי מהחדר', () => {
    const g = clearanceGrid(box(4, 4), []);
    const centre = Math.round(2 / g.cell + 0.5) * (g.cols + 1);
    expect(g.clear[centre]).toBeGreaterThan(1.9);
    expect(g.clear[centre]).toBeLessThan(2.05);
  });
  it('המסלול הרחב ביותר עובר דרך הפתח הרחב', () => {
    const b = box(4, 4);
    // מחיצה לרוחב החדר עם שני פתחים: 40 ס"מ משמאל ומטר מימין
    const wall = [rectCorners({ cx: 1.4, cz: 2, w: 2, d: 0.2, rot: 0 }), rectCorners({ cx: 0.1, cz: 2, w: 0.2, d: 0.2, rot: 0 })];
    wall[0] = rectCorners({ cx: 1.7, cz: 2, w: 2.6, d: 0.2, rot: 0 });
    const g = clearanceGrid(b, wall);
    const at = (x: number, z: number) => Math.round(z / g.cell + 0.5) * g.cols + Math.round(x / g.cell + 0.5);
    const { best } = widestPaths(g, at(2, 3.2));
    const width = 2 * best[at(2, 0.8)] + g.cell;
    expect(width).toBeGreaterThan(0.9);
    expect(width).toBeLessThan(1.1);
  });
});

describe('checkLayout', () => {
  it('סידור תקין: אין שגיאות ואין אזהרות', () => {
    const b = box(4, 5);
    const issues = checkLayout(b, [door('s', 1.6), win('n', 1.4)], [put('sofa', 'ספה', 1.5, 0.475, 2.2, 0.95), put('wardrobe', 'ארון', 3.7, 2.2, 1.6, 0.6, -90)]);
    expect(codes(issues, 'error')).toEqual([]);
    expect(codes(issues, 'warning')).toEqual([]);
  });
  it('רהיט שחורג מהחדר', () => {
    const issues = checkLayout(box(3, 3), [], [put('box', 'ארגז', 2.9, 1.5, 1, 1)]);
    expect(codes(issues)).toContain('outside');
    expect(issues[0].itemIds).toHaveLength(1);
  });
  it('שני רהיטים על אותו מקום', () => {
    const a = put('box', 'א', 1, 1, 1, 1);
    const c = put('box', 'ב', 1.5, 1, 1, 1);
    const issue = checkLayout(box(4, 4), [], [a, c]).find((i) => i.code === 'overlap')!;
    expect(issue.level).toBe('error');
    expect(issue.itemIds).toEqual([a.id, c.id]);
    expect(issue.title).toBe('"א" ו-"ב" תופסים את אותו מקום');
  });
  it('כיסא מתחת לשולחן ושטיח מתחת לרהיטים אינם חפיפה', () => {
    const issues = checkLayout(box(5, 5), [], [put('table', 'שולחן', 2.5, 2.5, 1.4, 0.8), put('chair', 'כיסא', 2.5, 3.0, 0.45, 0.45, 180), put('rug', 'שטיח', 2.5, 2.5, 3, 2)]);
    expect(codes(issues)).not.toContain('overlap');
  });
  it('רהיט בשטח הפתיחה של הדלת', () => {
    const b = box(4, 4);
    const blocker = put('box', 'ארגז', 2.0, 3.6, 0.5, 0.5);
    const issue = checkLayout(b, [door('s', 1.6)], [blocker]).find((i) => i.code === 'door')!;
    expect(issue).toMatchObject({ level: 'error', itemIds: [blocker.id] });
    expect(issue.title).toContain('הדלת לא נפתחת עד הסוף');
    // דלת שנפתחת החוצה לא נתקעת ברהיט, אבל הכניסה עדיין חסומה
    const out = checkLayout(b, [door('s', 1.6, 0.8, { swing: 'out' })], [blocker]);
    expect(codes(out)).not.toContain('door');
    expect(codes(out)).toContain('entrance');
  });
  it('צד הציר קובע אם הדלת נתקעת', () => {
    const b = box(4, 4);
    // רהיט קטן ליד הקצה הרחוק מהציר, בפינה שרבע העיגול לא מגיע אליה
    const small = put('box', 'שרפרף', 2.3, 3.3, 0.2, 0.2);
    expect(codes(checkLayout(b, [door('s', 1.6, 0.8, { hinge: 'start' })], [small]))).not.toContain('door');
    expect(codes(checkLayout(b, [door('s', 1.6, 0.8, { hinge: 'end' })], [small]))).toContain('door');
  });
  it('כניסה חסומה חלקית, מעבר לשטח הפתיחה', () => {
    const issues = checkLayout(box(4, 4), [door('s', 1.6)], [put('box', 'ארגז', 2, 2.9, 0.6, 0.5)]);
    expect(codes(issues)).not.toContain('door');
    expect(issues.find((i) => i.code === 'entrance')).toMatchObject({ level: 'warning' });
  });
  it('ארון גבוה מול חלון מסומן, מיטה נמוכה לא', () => {
    const w = win('n', 1);
    expect(codes(checkLayout(box(4, 4), [w], [put('wardrobe', 'ארון', 1.6, 0.3, 1.2, 0.6)]))).toContain('window');
    expect(codes(checkLayout(box(4, 4), [w], [put('bed', 'מיטה', 1.6, 1, 1.4, 2)]))).not.toContain('window');
  });
  it('דלת ארון: 40 ס"מ מול הארון הם שגיאה, 50 אזהרה, 60 תקין', () => {
    const b = box(4, 4);
    const run = (gap: number) => {
      const wardrobe = put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6);
      const bed = put('bed', 'מיטה', 2, 0.6 + gap + 1, 1.6, 2);
      return { wardrobe, issue: checkLayout(b, [], [wardrobe, bed]).find((i) => i.code === 'front') };
    };
    const tight = run(0.4);
    expect(tight.issue).toMatchObject({ level: 'error', itemIds: [tight.wardrobe.id] });
    expect(tight.issue!.title).toBe('אין מספיק מקום מול "ארון" כדי לפתוח את דלתות הארון: יש 40 ס"מ, צריך 60');
    expect(tight.issue!.advice).toContain('דלתות הזזה');
    expect(run(0.5).issue).toMatchObject({ level: 'warning' });
    expect(run(0.6).issue).toBeUndefined();
  });
  it('ארון שהחזית שלו פונה לקיר', () => {
    const issue = checkLayout(box(4, 4), [], [put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6, 180)]).find((i) => i.code === 'front')!;
    expect(issue.level).toBe('error');
    expect(issue.title).toContain('יש 0 ס"מ');
  });
  it('שולחן עבודה: כיסא מול השולחן לא נחשב חסימה', () => {
    const desk = put('desk', 'שולחן עבודה', 2, 0.35, 1.4, 0.7);
    expect(codes(checkLayout(box(4, 4), [], [desk, put('chair', 'כיסא', 2, 0.95, 0.5, 0.5)]))).not.toContain('front');
    expect(codes(checkLayout(box(4, 4), [], [desk, put('box', 'ארגז', 2, 1.0, 0.5, 0.5)]))).toContain('front');
  });
  it('מיטה: בפינה, לכודה, ומיטת יחיד', () => {
    const b = box(4, 4);
    const corner = checkLayout(b, [], [put('bed', 'מיטה זוגית', 0.8, 1, 1.6, 2)]).find((i) => i.code === 'bed')!;
    expect(corner).toMatchObject({ level: 'info', title: 'אל "מיטה זוגית" יש גישה רק מצד אחד' });
    expect(codes(checkLayout(b, [], [put('bed', 'מיטת יחיד', 0.45, 1, 0.9, 2)]))).not.toContain('bed');
    expect(codes(checkLayout(b, [], [put('bed', 'מיטה זוגית', 2, 1, 1.6, 2)]))).not.toContain('bed');
    const trapped = checkLayout(box(1.8, 2.2), [], [put('bed', 'מיטה', 0.9, 1, 1.6, 2)]).find((i) => i.code === 'bed')!;
    expect(trapped).toMatchObject({ level: 'error', title: 'אין גישה אל "מיטה"' });
    const footOnly = checkLayout(box(1.8, 4), [], [put('bed', 'מיטה', 0.9, 1, 1.6, 2)]).find((i) => i.code === 'bed')!;
    expect(footOnly.level).toBe('warning');
  });
  it('שולחן אוכל: צמוד לקיר תקין, 30 ס"מ מהקיר לא', () => {
    const b = box(5, 5);
    expect(codes(checkLayout(b, [], [put('table', 'שולחן', 2.5, 0.4, 1.4, 0.8)]))).not.toContain('table');
    const near = checkLayout(b, [], [put('table', 'שולחן', 2.5, 0.7, 1.4, 0.8)]).find((i) => i.code === 'table')!;
    expect(near).toMatchObject({ level: 'info', title: 'סביב "שולחן" אין מקום לשבת ב-צד אחד' });
    const two = checkLayout(b, [], [put('table', 'שולחן', 1.0, 0.7, 1.4, 0.8)]).find((i) => i.code === 'table')!;
    expect(two.level).toBe('warning');
  });

  describe('מעברים', () => {
    const b = box(4, 4);
    // מחיצה של שני עציצים גדולים באמצע החדר, עם פתח ברוחב gap באמצע. הארון מעבר למחיצה
    const scene = (gap: number) => {
      const side = (4 - gap) / 2;
      const wardrobe = put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6);
      const items = [wardrobe, put('plant', 'עציץ א', side / 2, 2, side, 0.4), put('plant', 'עציץ ב', 4 - side / 2, 2, side, 0.4)];
      return { wardrobe, issues: checkLayout(b, [door('s', 1.6)], items) };
    };
    it('פתח של מטר: אין בעיה', () => {
      expect(codes(scene(1).issues)).not.toContain('path');
    });
    it('פתח של 70 ס"מ: אזהרה עם הרוחב', () => {
      const { issues, wardrobe } = scene(0.7);
      const issue = issues.find((i) => i.code === 'path')!;
      expect(issue).toMatchObject({ level: 'warning', itemIds: [wardrobe.id] });
      expect(issue.title).toMatch(/^המעבר מהדלת אל "ארון" צר: כ-(65|70|75) ס"מ$/);
      const zone = issue.zones[0];
      expect(zone.shape).toBe('circle');
      if (zone.shape === 'circle') {
        expect(zone.x).toBeGreaterThan(1.6);
        expect(zone.x).toBeLessThan(2.4);
        expect(zone.z).toBeGreaterThan(1.7);
        expect(zone.z).toBeLessThan(2.3);
      }
    });
    it('פתח של 50 ס"מ: שגיאה', () => {
      const issue = scene(0.5).issues.find((i) => i.code === 'path')!;
      expect(issue.level).toBe('error');
      expect(issue.title).toMatch(/צר מדי: כ-(45|50|55) ס"מ/);
    });
    it('מחיצה סגורה: אין מעבר', () => {
      const issue = scene(0).issues.find((i) => i.code === 'path')!;
      expect(issue).toMatchObject({ level: 'error', title: 'אין מעבר מהדלת אל "ארון"' });
    });
    it('נגישות: 85 ס"מ מספיקים רגיל, ולא מספיקים לכיסא גלגלים', () => {
      const side = (4 - 0.85) / 2;
      const items = [put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6), put('plant', 'עציץ א', side / 2, 2, side, 0.4), put('plant', 'עציץ ב', 4 - side / 2, 2, side, 0.4)];
      const d = door('s', 1.6);
      expect(codes(checkLayout(b, [d], items))).not.toContain('path');
      const accessible = checkLayout(b, [d], items, { accessible: true }).find((i) => i.code === 'path')!;
      expect(accessible.level).toBe('warning');
      expect(accessible.advice).toContain('כיסא גלגלים');
    });
    it('כיסא במעבר לא חוסם, כי הוא זז', () => {
      const { issues } = scene(1);
      expect(codes(issues)).not.toContain('path');
      const side = 1.5;
      const items = [put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6), put('plant', 'עציץ א', side / 2, 2, side, 0.4), put('plant', 'עציץ ב', 4 - side / 2, 2, side, 0.4), put('chair', 'כיסא', 2, 2, 0.45, 0.45)];
      expect(codes(checkLayout(b, [door('s', 1.6)], items))).not.toContain('path');
    });
    it('בלי דלת אין בדיקת מעברים', () => {
      expect(codes(checkLayout(b, [], [put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6)]))).not.toContain('path');
    });
    it('שתי דלתות: מעבר חסום ביניהן', () => {
      const items = [put('plant', 'עציץ ענק', 2, 2, 4, 0.4)];
      const issue = checkLayout(b, [door('s', 1.6), door('n', 1.6)], items).find((i) => i.code === 'path')!;
      expect(issue.title).toBe('אין מעבר מהדלת אל הדלת השנייה');
    });
    it('יעד נמדד לפי הדלת הנוחה ביותר', () => {
      // הארון חסום מהדלת התחתונה, אבל יש דלת נוספת בצד שלו
      const side = 2;
      const items = [put('wardrobe', 'ארון', 2, 0.3, 1.6, 0.6), put('plant', 'עציץ א', side / 2, 2, side, 0.4), put('plant', 'עציץ ב', 4 - side / 2, 2, side, 0.4)];
      const issues = checkLayout(b, [door('s', 1.6), door('e', 0.8)], items);
      expect(issues.filter((i) => i.code === 'path' && i.itemIds.length > 0)).toEqual([]);
    });
  });

  it('חדר עמוס ומרחק צפייה', () => {
    const issues = checkLayout(box(3, 3), [], [put('bed', 'מיטה', 1, 1.2, 2, 2.2), put('plant', 'עציץ', 2.6, 2.6, 0.7, 0.7)]);
    expect(issues.find((i) => i.code === 'crowded')!.title).toBe('החדר עמוס: הרהיטים תופסים 54% מהרצפה');
    const close = checkLayout(box(4, 4), [], [put('tv', 'מזנון', 2, 0.25, 1.6, 0.45), put('sofa', 'ספה', 2, 1.6, 2, 0.9, 180)]);
    expect(close.find((i) => i.code === 'tv')!.title).toBe('הספה קרובה מאוד לטלוויזיה: 135 ס"מ');
  });
  it('שגיאות לפני אזהרות, וספירה לפי חומרה', () => {
    const issues = checkLayout(box(4, 4), [win('n', 1)], [put('wardrobe', 'ארון', 1.6, 0.3, 1.2, 0.6), put('box', 'ארגז', 3.9, 2, 1, 1)]);
    const levels = issues.map((i) => i.level);
    expect(levels).toEqual([...levels].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));
    expect(issueCounts(issues).error).toBeGreaterThanOrEqual(1);
    expect(issueCounts(issues).warning).toBeGreaterThanOrEqual(1);
    expect(new Set(issues.map((i) => i.id)).size).toBe(issues.length);
  });
  it('אזור מול צלע ומרחקים מהקירות', () => {
    const it0 = put('sofa', 'ספה', 2, 0.5, 2, 1);
    const z = sideZone(it0, 'front', 0, 0.5);
    expect(Math.min(...z.map((p) => p.z))).toBeCloseTo(1, 9);
    expect(Math.max(...z.map((p) => p.z))).toBeCloseTo(1.5, 9);
    expect(wallDistances(box(4, 5), it0)).toEqual({ n: 0, s: 4, w: 1, e: 1 });
    expect(wallDistances(box(4, 5), put('sofa', 'ספה', 0.5, 2, 2, 1, 90))).toEqual({ n: 1, s: 2, w: 0, e: 3 });
  });
});

describe('מיקום ידני בפריסה', () => {
  const b = box(4, 5);
  const item = (id: string, name: string, width: number, depth: number, extra: Partial<RoomItem> = {}): RoomItem =>
    ({ id, name, width, depth, ...ITEM_EXTRA, ...extra });
  it('רהיט שמוקם ביד נשאר בדיוק במקומו, עם הסיבוב, הגובה והצבע', () => {
    const [p] = placeFurniture({ items: [item('a', 'ספה', 2, 0.9, { x: 1.5, y: 2.5, rot: 90, height: 0.7, color: '#aa3322' })] }, b, []);
    expect(p).toMatchObject({ cx: 1.5, cz: 2.5, w: 2, d: 0.9, h: 0.7, manual: true, color: '#aa3322', fits: true });
    expect(p.rot).toBeCloseTo(Math.PI / 2, 9);
  });
  it('רהיט חדש מקבל מקום פנוי שלא מתנגש ברהיטים הקיימים ולא בדלת', () => {
    const openings = layoutOpenings({ openings: [{ id: 'd', kind: 'door', width: 0.8, height: 2.05, wall: 's', ...OPENING_EXTRA }] }, b);
    const placed = placeFurniture({ items: [item('a', 'מיטה', 1.6, 2, { x: 0.8, y: 1 }), item('b', 'ארון', 1.8, 0.6), item('c', 'שידה', 0.9, 0.45)] }, b, openings);
    expect(placed.map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(placed.every((p) => p.fits)).toBe(true);
    const polys = placed.map((p) => rectCorners(p));
    for (let i = 0; i < polys.length; i++) for (let j = i + 1; j < polys.length; j++) expect(convexOverlap(polys[i], polys[j])).toBe(false);
    const swing = doorSwing(b, openings[0]);
    expect(polys.some((p) => convexOverlap(p, swing))).toBe(false);
  });
  it('כשאין מקום פנוי הרהיט מסומן', () => {
    const placed = placeFurniture({ items: [item('a', 'מיטה', 2, 2, { x: 1, y: 1 }), item('b', 'ארון', 1.9, 1.9)] }, box(2, 2), []);
    expect(placed[1].fits).toBe(false);
  });
  it('findFreeSpot מעדיף קיר', () => {
    const spot = findFreeSpot(b, 1, 0.5, [])!;
    expect(spot.cz).toBe(0.25);
    expect(findFreeSpot(box(1, 1), 2, 2, [])).toBeNull();
  });
  it('סוג שהדייר בחר גובר על השם', () => {
    expect(itemKind({ name: 'פינת ישיבה', kind: 'sofa' })).toBe('sofa');
    expect(itemKind({ name: 'ספה', kind: null })).toBe('sofa');
    expect(itemKind({ name: 'ספה', kind: 'לא קיים' })).toBe('sofa');
  });
  it('פתח שמוקם ביד נשאר במקומו, ונחתך לקצה הקיר', () => {
    const o = (offset: number) => layoutOpenings({ openings: [{ id: 'w', kind: 'window', width: 1.2, height: 1.1, wall: 'e', offset, hinge: 'start', swing: 'in' }] }, b)[0];
    expect(o(0.5)).toMatchObject({ wall: 'e', start: 0.5, auto: false });
    expect(o(9).start).toBeCloseTo(3.8, 9);
    expect(o(-2).start).toBe(0);
  });
  it('ציר וכיוון פתיחה עוברים לפריסה', () => {
    const [d] = layoutOpenings({ openings: [{ id: 'd', kind: 'door', width: 0.8, height: 2.05, wall: 's', offset: 1, hinge: 'end', swing: 'out' }] }, b);
    expect(d).toMatchObject({ hinge: 'end', swing: 'out', start: 1 });
  });
  it('כיוון רהיט שסומן כמלבן: הגב לקיר הקרוב', () => {
    expect(orientFromBox(b, 2, 0.5, 2, 1)).toEqual({ width: 2, depth: 1, rot: 0 });
    expect(orientFromBox(b, 0.5, 2.5, 1, 2)).toEqual({ width: 2, depth: 1, rot: 90 });
    expect(orientFromBox(b, 3.5, 2.5, 1, 2)).toEqual({ width: 2, depth: 1, rot: -90 });
    expect(orientFromBox(b, 2, 4.5, 2, 1)).toEqual({ width: 2, depth: 1, rot: 180 });
  });
  it('קובץ ישן: רהיט ופתח בלי השדות החדשים נטענים עם ברירות מחדל', () => {
    expect(RoomItemSchema.parse({ id: 'i', name: 'ספה', width: 2, depth: 0.9 })).toMatchObject(ITEM_EXTRA);
    expect(OpeningSchema.parse({ id: 'o', kind: 'door', width: 0.8, height: 2.05 })).toMatchObject({ wall: null, ...OPENING_EXTRA });
  });
});
