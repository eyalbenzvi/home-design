/**
 * טקסטורות שמצוירות בקוד על canvas. אין קובצי תמונה ואין בקשות רשת,
 * והתוצאה זהה בכל הרצה כי המספרים האקראיים נזרעים.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import type { FloorKind } from '../lib/scene3d';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZE = 512;
function canvases() {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    return c;
  };
  const color = make();
  const bump = make();
  const g = color.getContext('2d')!;
  const b = bump.getContext('2d')!;
  b.fillStyle = '#808080';
  b.fillRect(0, 0, SIZE, SIZE);
  return { color, bump, g, b };
}

const shade = (hex: string, amount: number) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v + amount)));
  return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
};

function speckle(g: CanvasRenderingContext2D, rand: () => number, count: number, light: number, size = 1.6) {
  for (let i = 0; i < count; i++) {
    const v = rand();
    g.fillStyle = v > 0.5 ? `rgba(255,255,255,${(light * rand()).toFixed(3)})` : `rgba(0,0,0,${(light * rand()).toFixed(3)})`;
    g.fillRect(rand() * SIZE, rand() * SIZE, rand() * size + 0.4, rand() * size + 0.4);
  }
}

export interface SurfaceMaps { map: Texture; bumpMap: Texture | null; /** גודל אריח הטקסטורה במטרים */ meters: number; roughness: number; bumpScale: number }

function finish(color: HTMLCanvasElement, bump: HTMLCanvasElement | null, meters: number, roughness: number, bumpScale: number): SurfaceMaps {
  const wrap = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new CanvasTexture(c);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = SRGBColorSpace;
    return t;
  };
  return { map: wrap(color, true), bumpMap: bump ? wrap(bump, false) : null, meters, roughness, bumpScale };
}

function woodPlanks(base: string, seed: number, plankPx: number, meters: number): SurfaceMaps {
  const { color, bump, g, b } = canvases();
  const rand = rng(seed);
  for (let y = 0; y < SIZE; y += plankPx) {
    let x = -Math.floor(rand() * 200);
    while (x < SIZE) {
      const len = 180 + Math.floor(rand() * 160);
      g.fillStyle = shade(base, (rand() - 0.5) * 34);
      g.fillRect(x, y, len, plankPx);
      // סיבי העץ: קווים דקים לאורך הלוח
      for (let k = 0; k < 14; k++) {
        g.strokeStyle = `rgba(${rand() > 0.5 ? '60,35,15' : '255,235,200'},${(0.05 + rand() * 0.09).toFixed(3)})`;
        g.lineWidth = 0.6 + rand();
        const gy = y + rand() * plankPx;
        g.beginPath();
        g.moveTo(x, gy);
        g.bezierCurveTo(x + len / 3, gy + (rand() - 0.5) * 4, x + (2 * len) / 3, gy + (rand() - 0.5) * 4, x + len, gy + (rand() - 0.5) * 3);
        g.stroke();
      }
      g.fillStyle = 'rgba(30,18,8,0.55)';
      g.fillRect(x + len - 1, y, 1.5, plankPx);
      b.fillStyle = '#505050';
      b.fillRect(x + len - 1, y, 2, plankPx);
      x += len;
    }
    g.fillStyle = 'rgba(30,18,8,0.5)';
    g.fillRect(0, y, SIZE, 1.5);
    b.fillStyle = '#505050';
    b.fillRect(0, y, SIZE, 2);
  }
  return finish(color, bump, meters, 0.5, 0.6);
}

function tiles(seed: number): SurfaceMaps {
  const { color, bump, g, b } = canvases();
  const rand = rng(seed);
  const tile = SIZE / 2;
  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      g.fillStyle = shade('#d3cfc6', (rand() - 0.5) * 8);
      g.fillRect(tx * tile, ty * tile, tile, tile);
    }
  }
  // גידים עדינים כמו בפורצלן דמוי אבן
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(120,115,105,${(0.03 + rand() * 0.05).toFixed(3)})`;
    g.lineWidth = 1 + rand() * 5;
    g.beginPath();
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    g.moveTo(x, y);
    g.bezierCurveTo(x + rand() * 160 - 80, y + rand() * 160 - 80, x + rand() * 240 - 120, y + rand() * 240 - 120, x + rand() * 320 - 160, y + rand() * 320 - 160);
    g.stroke();
  }
  speckle(g, rand, 2600, 0.05);
  for (const p of [0, tile]) {
    for (const ctx of [g, b]) {
      ctx.fillStyle = ctx === g ? '#a8a49b' : '#383838';
      ctx.fillRect(p - 1.5, 0, 3, SIZE);
      ctx.fillRect(0, p - 1.5, SIZE, 3);
      ctx.fillRect(SIZE - 1.5, 0, 1.5, SIZE);
      ctx.fillRect(0, SIZE - 1.5, SIZE, 1.5);
    }
  }
  return finish(color, bump, 1.2, 0.22, 0.5);
}

function grainy(base: string, seed: number, count: number, strength: number, meters: number, roughness: number, chips = false, blotches = true): SurfaceMaps {
  const { color, bump, g, b } = canvases();
  const rand = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, SIZE, SIZE);
  if (chips) {
    const tones = ['#8d8a84', '#f4f1ea', '#b9a48c', '#6f747a', '#d9c7ad'];
    for (let i = 0; i < 1500; i++) {
      g.fillStyle = tones[Math.floor(rand() * tones.length)];
      g.beginPath();
      g.ellipse(rand() * SIZE, rand() * SIZE, 1 + rand() * 4, 1 + rand() * 3, rand() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  } else if (blotches) {
    // כתמים רכים וגדולים לפני הגרעיניות
    for (let i = 0; i < 40; i++) {
      const r = 40 + rand() * 90;
      const x = rand() * SIZE;
      const y = rand() * SIZE;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${rand() > 0.5 ? '255,255,255' : '0,0,0'},${(strength * 0.5).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  speckle(g, rand, count, strength);
  speckle(b, rand, count, 0.35, 2);
  return finish(color, bump, meters, roughness, 0.25);
}

const cache = new Map<string, SurfaceMaps>();
const cached = (key: string, make: () => SurfaceMaps) => {
  let hit = cache.get(key);
  if (!hit) cache.set(key, (hit = make()));
  return hit;
};

export function floorMaps(kind: FloorKind): SurfaceMaps {
  return cached(`floor:${kind}`, () => {
    switch (kind) {
      case 'parquet': return woodPlanks('#b98c5e', 11, 32, 2);
      case 'terrazzo': return grainy('#d6d1c6', 23, 2000, 0.05, 1.4, 0.3, true);
      case 'concrete': return grainy('#a9aaa8', 31, 9000, 0.07, 3, 0.55);
      case 'carpet': return grainy('#9aa3a6', 47, 42000, 0.16, 0.9, 0.97);
      default: return tiles(5);
    }
  });
}

/** עץ מלא לרהיטים ולדלתות: סיבים רציפים בלי חיבורי לוחות. */
function woodGrain(base: string, seed: number): SurfaceMaps {
  const { color, g } = canvases();
  const rand = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, SIZE, SIZE);
  for (let i = 0; i < 6; i++) {
    g.fillStyle = shade(base, (rand() - 0.5) * 22);
    g.globalAlpha = 0.5;
    g.fillRect(0, rand() * SIZE, SIZE, 30 + rand() * 90);
  }
  g.globalAlpha = 1;
  for (let k = 0; k < 150; k++) {
    g.strokeStyle = `rgba(${rand() > 0.45 ? '50,28,10' : '255,240,210'},${(0.04 + rand() * 0.1).toFixed(3)})`;
    g.lineWidth = 0.5 + rand() * 1.6;
    const y = rand() * SIZE;
    const wave = (rand() - 0.5) * 14;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(SIZE / 3, y + wave, (2 * SIZE) / 3, y - wave, SIZE, y);
    g.stroke();
  }
  return finish(color, null, 1.2, 0.48, 0);
}

export const woodMaps = (tone: 'oak' | 'walnut' | 'white') =>
  cached(`wood:${tone}`, () => woodGrain(tone === 'oak' ? '#c49a6c' : tone === 'walnut' ? '#7a5236' : '#eceae4', tone.length * 7));

/** מפת שקיפות להצללה רכה: כהה בקצה אחד ונעלמת בקצה השני. */
export function edgeShadeMap(): Texture {
  return cached('shade:edge', () => {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 64;
    const g = c.getContext('2d')!;
    const img = g.createImageData(4, 64);
    for (let y = 0; y < 64; y++) {
      // שורה 0 בקנבס היא v=1 בטקסטורה, לכן הכהות נמצאת בשורות התחתונות
      const a = Math.pow(y / 63, 2.2) * 255;
      for (let x = 0; x < 4; x++) img.data.set([0, 0, 0, a], (y * 4 + x) * 4);
    }
    g.putImageData(img, 0, 0);
    const t = new CanvasTexture(c);
    return { map: t, bumpMap: null, meters: 1, roughness: 1, bumpScale: 0 };
  }).map;
}

/** כתם צל רך מתחת לרהיט. */
export function blobShadeMap(): Texture {
  return cached('shade:blob', () => {
    const n = 128;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d')!;
    const img = g.createImageData(n, n);
    const edge = 0.3;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const dx = Math.max(0, Math.abs((x + 0.5) / n - 0.5) - (0.5 - edge)) / edge;
        const dy = Math.max(0, Math.abs((y + 0.5) / n - 0.5) - (0.5 - edge)) / edge;
        const d = Math.min(1, Math.hypot(dx, dy));
        const a = (1 - d) * (1 - d) * 255;
        img.data.set([0, 0, 0, a], (y * n + x) * 4);
      }
    }
    g.putImageData(img, 0, 0);
    return { map: new CanvasTexture(c), bumpMap: null, meters: 1, roughness: 1, bumpScale: 0 };
  }).map;
}
export const fabricMaps = (hex: string) => cached(`fabric:${hex}`, () => grainy(hex, 77, 36000, 0.1, 0.5, 0.95));
export const plasterMaps = () => cached('plaster', () => grainy('#ffffff', 91, 14000, 0.035, 1.5, 0.92));
export const grassMaps = () => cached('grass', () => grainy('#a3ad97', 13, 30000, 0.08, 3, 1, false, false));

export function disposeTextures(): void {
  for (const m of cache.values()) {
    m.map.dispose();
    m.bumpMap?.dispose();
  }
  cache.clear();
}
