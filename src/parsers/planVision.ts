// קריאת תוכנית אדריכלית מתוך תמונה: שמות החדרים מגיעים מ-OCR, והמידות מהקירות שבשרטוט.
// הקוד כאן טהור (בלי DOM), כדי שאפשר יהיה לבדוק אותו ב-Node.
//
// השיטה: בשרטוטי AutoCAD הטקסט מצויר כקווים ואין שכבת טקסט, ולכן אי אפשר להסתמך על מידות כתובות.
// במקום זה, מכל תווית של חדר שולחים "קרניים" לארבעת הכיוונים עד שפוגעים בקיר. קיר מזוהה לפי עובי:
// קווי ריהוט, ריצוף ומידות דקים, וקירות עבים או מלאים. מהמרחקים ומקנה המידה מתקבלות המידות במטרים.

export interface VisionWord { text: string; conf: number; x0: number; y0: number; x1: number; y1: number }
export interface Raster { gray: Uint8Array | Uint8ClampedArray; width: number; height: number }
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface DetectedRoom extends Box {
  name: string;
  type: string;
  /** שתי שיטות זיהוי בלתי תלויות הסכימו על המידות */
  sure: boolean;
}

const DARK_BELOW = 200;
// קו מתאר של קיר שחור ממש. סף נמוך מסנן קווים דקים שההחלקה (anti-aliasing) מעבה לאפור
const STROKE_BELOW = 110;

// מילות מפתח של חדרים. המפתח בלי גרשיים ובלי ניקוד, כפי שהוא מושווה לפלט ה-OCR
const VOCAB: { word: string; name: string; type: string; rank: number }[] = [
  { word: 'מגורים', name: 'סלון', type: 'סלון', rank: 1 },
  { word: 'סלון', name: 'סלון', type: 'סלון', rank: 1 },
  { word: 'מטבח', name: 'מטבח', type: 'מטבח', rank: 2 },
  { word: 'הורים', name: 'חדר הורים', type: 'חדר שינה', rank: 3 },
  { word: 'שינה', name: 'חדר שינה', type: 'חדר שינה', rank: 3 },
  { word: 'ילדים', name: 'חדר ילדים', type: 'חדר ילדים', rank: 3 },
  { word: 'עבודה', name: 'חדר עבודה', type: 'חדר עבודה', rank: 3 },
  { word: 'משפחה', name: 'חדר משפחה', type: 'אחר', rank: 3 },
  { word: 'ממד', name: 'ממ"ד', type: 'אחר', rank: 3 },
  { word: 'אמבטיה', name: 'חדר אמבטיה', type: 'מקלחת', rank: 3 },
  { word: 'רחצה', name: 'חדר רחצה', type: 'מקלחת', rank: 3 },
  { word: 'מקלחת', name: 'מקלחת', type: 'מקלחת', rank: 3 },
  { word: 'שירותים', name: 'שירותים', type: 'שירותים', rank: 3 },
  { word: 'כביסה', name: 'חדר כביסה', type: 'אחר', rank: 3 },
  { word: 'מחסן', name: 'מחסן', type: 'מחסן', rank: 3 },
  { word: 'מרפסת', name: 'מרפסת', type: 'מרפסת', rank: 4 },
  { word: 'מבואה', name: 'מבואה', type: 'אחר', rank: 4 },
  { word: 'חדר', name: 'חדר', type: 'חדר שינה', rank: 5 },
];

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = prev[j];
      prev[j] = next;
    }
  }
  return prev[b.length];
}

/** מתאים מילה מ-OCR לשם של חדר. סובל טעות של אות אחת במילים ארוכות ("מטבת", "ממיד", "מחסו"). */
export function matchRoomLabel(raw: string): { name: string; type: string; rank: number } | null {
  const text = raw.replace(/[^א-ת]/g, '');
  if (text.length < 3) return null;
  for (const entry of VOCAB) {
    if (text === entry.word) return entry;
  }
  for (const entry of VOCAB) {
    if (entry.word === 'חדר') continue; // מילה קצרה ונפוצה: רק התאמה מדויקת
    const slack = entry.word.length >= 4 ? 1 : entry.word === 'ממד' && text === 'ממיד' ? 1 : 0;
    if (slack && Math.abs(text.length - entry.word.length) <= 1 && editDistance(text, entry.word) <= slack) return entry;
  }
  return null;
}

/** קנה המידה שכתוב בשרטוט ("1:50", "1:100"), אם נמצא. */
export function detectScale(words: VisionWord[]): number | null {
  const counts = new Map<number, number>();
  for (const w of words) {
    const m = w.text.replace(/\s/g, '').match(/^1[:;](20|25|50|75|100|125|200|250)$/);
    if (m) counts.set(Number(m[1]), (counts.get(Number(m[1])) ?? 0) + 1);
  }
  let best: number | null = null;
  for (const [scale, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = scale;
  return best;
}

/** כמה פיקסלים בתמונה הם מטר אחד במציאות. */
export const pixelsPerMeter = (dpi: number, scale: number) => (dpi / 25.4) * (1000 / scale);

/** מסיר כפילויות של מילים שזוהו פעמיים באזור החפיפה בין שני חלקי תמונה. */
export function dedupeWords(words: VisionWord[]): VisionWord[] {
  const out: VisionWord[] = [];
  for (const w of words) {
    const cx = (w.x0 + w.x1) / 2;
    const cy = (w.y0 + w.y1) / 2;
    const twin = out.findIndex((o) => Math.abs((o.x0 + o.x1) / 2 - cx) < 14 && Math.abs((o.y0 + o.y1) / 2 - cy) < 14);
    if (twin < 0) out.push(w);
    else if (w.conf > out[twin].conf) out[twin] = w;
  }
  return out;
}

/**
 * מסכת "קיר": 1 בכל פיקסל שהחלון שסביבו (ברדיוס radius) כהה ברובו.
 * radius 1 עם fraction 1 משאיר רק קווים בעובי 3 פיקסלים ומעלה (קווי מתאר של קירות).
 * radius 3 עם fraction 0.8 משאיר רק שטחים מלאים (קירות ממולאים).
 */
export function thickMask({ gray, width, height }: Raster, radius: number, fraction: number, darkBelow = DARK_BELOW): Uint8Array {
  const stride = width + 1;
  const integral = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += gray[y * width + x] < darkBelow ? 1 : 0;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
    }
  }
  const mask = new Uint8Array(width * height);
  const need = fraction * (2 * radius + 1) ** 2;
  for (let y = radius; y < height - radius; y += 1) {
    for (let x = radius; x < width - radius; x += 1) {
      if (gray[y * width + x] >= darkBelow) continue;
      const a = (y - radius) * stride + (x - radius);
      const b = (y + radius + 1) * stride + (x - radius);
      const span = 2 * radius + 1;
      if (integral[b + span] - integral[b] - integral[a + span] + integral[a] >= need) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** מוחק מהמסכה את אזורי הטקסט, כדי שאותיות ומספרים עבים לא ייחשבו קיר. */
export function eraseBoxes(mask: Uint8Array, width: number, height: number, boxes: Box[], pad = 3): void {
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor(b.x0 - pad));
    const x1 = Math.min(width, Math.ceil(b.x1 + pad));
    const y0 = Math.max(0, Math.floor(b.y0 - pad));
    const y1 = Math.min(height, Math.ceil(b.y1 + pad));
    for (let y = y0; y < y1; y += 1) mask.fill(0, y * width + x0, y * width + x1);
  }
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * מוצא את המלבן של החדר סביב נקודה: תשע קרניים לכל כיוון, והחציון שלהן.
 * החציון מתגבר על פתחי דלתות וחלונות (קרן שבורחת החוצה) ועל ריהוט (קרן שנעצרת מוקדם).
 * eroded הוא רדיוס החלון שבו נבנתה המסכה.
 * leak מציין שלפחות צד אחד לא פגע בקיר, כלומר הנקודה אינה בתוך חדר סגור.
 */
export function roomBoxAt(mask: Uint8Array, width: number, height: number, sx: number, sy: number, maxDist: number, startHalf: number, eroded = 1): Box & { leak: boolean } {
  const ray = (x: number, y: number, dx: number, dy: number) => {
    let px = Math.round(x);
    let py = Math.round(y);
    for (let d = 1; d <= maxDist; d += 1) {
      px += dx;
      py += dy;
      if (px < 0 || py < 0 || px >= width || py >= height) return maxDist;
      if (mask[py * width + px]) return d;
    }
    return maxDist;
  };
  const spread = (center: number, before: number, after: number) => Array.from({ length: 9 }, (_, i) => center - before * 0.8 + ((before + after) * 0.8 * i) / 8);
  let left = startHalf;
  let right = startHalf;
  let up = startHalf;
  let down = startHalf;
  for (let pass = 0; pass < 3; pass += 1) {
    const ys = spread(sy, up, down);
    left = median(ys.map((y) => ray(sx, y, -1, 0)));
    right = median(ys.map((y) => ray(sx, y, 1, 0)));
    const xs = spread(sx, left, right);
    up = median(xs.map((x) => ray(x, sy, 0, -1)));
    down = median(xs.map((x) => ray(x, sy, 0, 1)));
  }
  // המסכה "אוכלת" מכל קיר שוליים ברוחב רדיוס החלון, ולכן פני הקיר קרובים יותר ממקום הפגיעה
  // בשרטוט אמיתי המידה נמדדת עד מרכז קו המתאר של הקיר, ולכן לא מקזזים את הפיקסל האחרון
  const back = eroded;
  return { x0: sx - left + back, y0: sy - up + back, x1: sx + right - back, y1: sy + down - back, leak: [left, right, up, down].some((d) => d >= maxDist) };
}

const area = (b: Box) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const contains = (b: Box, x: number, y: number) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
function overlapRatio(a: Box, b: Box): number {
  const inter = area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
  return inter / Math.max(1, Math.min(area(a), area(b)));
}

export interface DetectOptions {
  /** פיקסלים למטר, אם קנה המידה ידוע. משמש רק לסינון תוצאות לא סבירות. */
  pxPerMeter?: number | null;
}

/** מזהה חדרים: תווית מ-OCR ומלבן מהקירות. חדרים בלי קירות סגורים סביבם (מרפסת פתוחה, חצר) לא מוחזרים. */
export function detectRooms(raster: Raster, rawWords: VisionWord[], opts: DetectOptions = {}): DetectedRoom[] {
  const { width, height } = raster;
  const words = dedupeWords(rawWords);
  const ppm = opts.pxPerMeter ?? null;
  const minSide = ppm ? ppm * 0.8 : Math.min(width, height) * 0.025;
  const maxDist = Math.round(ppm ? ppm * 12 : Math.min(width, height) * 0.45);
  const startHalf = Math.round(ppm ? ppm * 0.4 : Math.min(width, height) * 0.012);

  // שלוש דרכים לזהות קיר. אף אחת לא מתאימה לכל שרטוט, ולכן מחפשים שתיים שמסכימות:
  // קו מתאר שחור ועבה, שטח מלא (קיר ממולא באפור), וקו עבה כלשהו (כולל אפור)
  const masks = [thickMask(raster, 1, 1, STROKE_BELOW), thickMask(raster, 3, 0.8), thickMask(raster, 1, 1)];
  // רק טקסט של ממש: OCR "קורא" גם קווי קיר כמקפים, ומחיקה שלהם הייתה פותחת את החדרים
  const textBoxes = words.filter((w) => /[א-תA-Za-z0-9]{2,}/.test(w.text) && w.conf >= 60 && w.x1 - w.x0 < width * 0.12 && w.y1 - w.y0 < Math.max(24, startHalf * 2));
  for (const mask of masks) eraseBoxes(mask, width, height, textBoxes);

  type Candidate = { label: NonNullable<ReturnType<typeof matchRoomLabel>>; sx: number; sy: number; box: Box; sure: boolean };
  const candidates: Candidate[] = [];
  const side = (b: Box) => [b.x1 - b.x0, b.y1 - b.y0];
  const agree = (a: Box, b: Box) => side(a).every((v, i) => Math.abs(v - side(b)[i]) <= Math.max(v, side(b)[i]) * 0.08);
  for (const w of words) {
    const label = matchRoomLabel(w.text);
    if (!label) continue;
    const sx = Math.round((w.x0 + w.x1) / 2);
    const sy = Math.round((w.y0 + w.y1) / 2);
    const found = masks.map((mask, i) => {
      const b = roomBoxAt(mask, width, height, sx, sy, maxDist, startHalf, i === 1 ? 2 : 1);
      const [bw, bh] = side(b);
      // חדר צר וארוך מאוד הוא בדרך כלל קרן שברחה דרך פתח. המסכה השלישית רגישה לריהוט, ולכן נדרש ממנה חדר גדול יותר
      const ok = !b.leak && Math.min(bw, bh) >= minSide * (i === 2 ? 1.9 : 1) && Math.max(bw, bh) <= Math.min(bw, bh) * 4;
      return ok ? b : null;
    });
    const valid = found.filter((b): b is NonNullable<typeof b> => b !== null);
    if (valid.length === 0) continue;
    let box = valid[0];
    let sure = false;
    outer: for (let i = 0; i < valid.length; i += 1) {
      for (let j = i + 1; j < valid.length; j += 1) {
        if (agree(valid[i], valid[j])) {
          box = valid[i];
          sure = true;
          break outer;
        }
      }
    }
    candidates.push({ label, sx, sy, box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 }, sure });
  }

  // כמה תוויות באותו חלל ("ח. מגורים", "מטבח", "חלל מגורים") הן חדר אחד
  const groups: Candidate[][] = [];
  for (const c of candidates) {
    const group = groups.find((g) => g.some((o) => overlapRatio(o.box, c.box) > 0.6 || contains(o.box, c.sx, c.sy) || contains(c.box, o.sx, o.sy)));
    if (group) group.push(c);
    else groups.push([c]);
  }
  return groups.map((group) => {
    const seedsInside = (c: Candidate) => group.filter((o) => contains(c.box, o.sx, o.sy)).length;
    const main = [...group].sort((a, b) => Number(b.sure) - Number(a.sure) || seedsInside(b) - seedsInside(a) || area(a.box) - area(b.box))[0];
    const labels = [...new Map(group.map((c) => [c.label.name, c.label])).values()].sort((a, b) => a.rank - b.rank);
    const specific = labels.filter((l) => l.rank < 5);
    const named = specific.length ? specific : labels;
    const name = named.length >= 2 && named[0].name === 'סלון' && named[1].name === 'מטבח' ? 'סלון ומטבח' : named[0].name;
    return { name, type: named[0].type, sure: main.sure, ...main.box };
  });
}

/** מידות מלבן במטרים, מעוגלות ל-5 ס"מ (הדיוק של מדידה מתמונה). */
export function boxMeters(box: Box, pxPerMeter: number): { width: number; length: number; area: number } {
  const snap = (px: number) => Math.round(px / pxPerMeter / 0.05) * 0.05;
  const width = Math.round(snap(box.x1 - box.x0) * 100) / 100;
  const length = Math.round(snap(box.y1 - box.y0) * 100) / 100;
  return { width, length, area: Math.round(width * length * 10) / 10 };
}

/** אם רוב התוויות נמצאו רק אחרי סיבוב, הסריקה מסובבת. מחזיר כמה תוויות חדר יש ברשימת מילים. */
export const countRoomLabels = (words: VisionWord[]) => dedupeWords(words).filter((w) => matchRoomLabel(w.text)).length;
