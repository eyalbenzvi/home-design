/**
 * מודלים פשוטים של רהיטים מגופים בסיסיים. כל מודל ממורכז ב-x וב-z, יושב על y=0,
 * הגב שלו בצד z השלילי, והוא נמתח למידות שהדייר הזין.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type Material } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { PlacedItem } from '../lib/scene3d';
import { fabricMaps, woodMaps, type SurfaceMaps } from './textures';

const materials = new Map<string, MeshStandardMaterial>();
function textured(key: string, maps: SurfaceMaps, extra: Partial<{ roughness: number; metalness: number; color: string }> = {}): MeshStandardMaterial {
  let m = materials.get(key);
  if (!m) {
    m = new MeshStandardMaterial({ map: maps.map, bumpMap: maps.bumpMap, bumpScale: maps.bumpScale, roughness: extra.roughness ?? maps.roughness, metalness: extra.metalness ?? 0 });
    if (extra.color) m.color.set(extra.color);
    materials.set(key, m);
  }
  return m;
}
function plain(color: string, roughness = 0.6, metalness = 0, emissive?: string): MeshStandardMaterial {
  const key = `plain:${color}:${roughness}:${metalness}:${emissive ?? ''}`;
  let m = materials.get(key);
  if (!m) {
    m = new MeshStandardMaterial({ color, roughness, metalness });
    if (emissive) m.emissive.set(emissive);
    materials.set(key, m);
  }
  return m;
}
export function disposeFurnitureMaterials(): void {
  for (const m of materials.values()) m.dispose();
  materials.clear();
}

const oak = () => textured('oak', woodMaps('oak'));
const walnut = () => textured('walnut', woodMaps('walnut'));
const whiteWood = () => plain('#f1f0ec', 0.42);
const fabric = (hex: string) => textured(`fabric:${hex}`, fabricMaps(hex));
const steel = () => plain('#b9bdc1', 0.3, 0.9);
const dark = () => plain('#2b2d30', 0.5, 0.2);

function add(group: Group, mesh: Mesh, x: number, y: number, z: number): Mesh {
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
const box = (group: Group, w: number, h: number, d: number, mat: Material, x: number, y: number, z: number) =>
  add(group, new Mesh(new BoxGeometry(w, h, d), mat), x, y + h / 2, z);
const soft = (group: Group, w: number, h: number, d: number, mat: Material, x: number, y: number, z: number, r = 0.06) =>
  add(group, new Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.2, h / 2.2, d / 2.2)), mat), x, y + h / 2, z);
function legs(group: Group, w: number, d: number, h: number, mat: Material, inset = 0.06, radius = 0.025) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    add(group, new Mesh(new CylinderGeometry(radius, radius * 0.8, h, 10), mat), sx * (w / 2 - inset), h / 2, sz * (d / 2 - inset));
  }
}

function sofa(g: Group, w: number, d: number, h: number, single: boolean, color: string | null) {
  const cloth = fabric(color ?? (single ? '#b4703f' : '#7f8c8d'));
  const seatH = 0.42;
  const arm = Math.min(0.2, w * 0.14);
  const back = Math.min(0.22, d * 0.28);
  legs(g, w, d, 0.1, walnut(), 0.08);
  soft(g, w, 0.22, d, cloth, 0, 0.1, 0);
  soft(g, w, h - 0.1, back, cloth, 0, 0.1, -d / 2 + back / 2, 0.08);
  for (const s of [-1, 1]) soft(g, arm, 0.52, d, cloth, s * (w / 2 - arm / 2), 0.1, 0, 0.07);
  const inner = w - 2 * arm;
  const count = single ? 1 : Math.max(1, Math.round(inner / 0.75));
  const cw = inner / count;
  for (let i = 0; i < count; i++) {
    const x = -inner / 2 + cw * (i + 0.5);
    soft(g, cw - 0.02, seatH - 0.3, d - back - 0.04, cloth, x, 0.3, back / 2, 0.05);
    const pillow = soft(g, cw - 0.06, 0.4, 0.14, cloth, x, seatH + 0.02, -d / 2 + back + 0.08, 0.06);
    pillow.rotation.x = -0.18;
  }
}

function bed(g: Group, w: number, d: number, color: string | null) {
  const frame = oak();
  legs(g, w, d, 0.12, frame, 0.07, 0.03);
  box(g, w, 0.16, d, frame, 0, 0.12, 0);
  box(g, w, 0.9, 0.06, frame, 0, 0.12, -d / 2 + 0.03);
  soft(g, w - 0.06, 0.22, d - 0.1, plain('#f3f1ec', 0.9), 0, 0.28, 0.02, 0.07);
  // שמיכה שמכסה את שני השלישים התחתונים
  soft(g, w - 0.02, 0.07, d * 0.64, fabric(color ?? '#6f8fa3'), 0, 0.47, d / 2 - d * 0.32 - 0.02, 0.03);
  const pillows = w >= 1.3 ? 2 : 1;
  const pw = Math.min(0.7, (w - 0.2) / pillows);
  for (let i = 0; i < pillows; i++) {
    const x = (i - (pillows - 1) / 2) * (pw + 0.06);
    soft(g, pw, 0.13, 0.42, plain('#fbfaf7', 0.95), x, 0.5, -d / 2 + 0.34, 0.06);
  }
}

function table(g: Group, w: number, d: number, h: number, mat: Material) {
  box(g, w, 0.04, d, mat, 0, h - 0.04, 0);
  legs(g, w, d, h - 0.04, dark(), 0.07, 0.028);
}

function chair(g: Group, w: number, d: number, h: number) {
  const seat = 0.45;
  legs(g, w, d, seat, dark(), 0.04, 0.018);
  soft(g, w, 0.05, d, fabric('#c9b79c'), 0, seat, 0, 0.02);
  soft(g, w, h - seat - 0.1, 0.04, oak(), 0, seat + 0.12, -d / 2 + 0.02, 0.02);
}

function cupboard(g: Group, w: number, d: number, h: number, mat: Material, opts: { plinth?: number; drawers?: boolean; top?: Material } = {}) {
  const plinth = opts.plinth ?? 0.08;
  box(g, w - 0.02, plinth, d - 0.04, dark(), 0, 0, -0.01);
  box(g, w, h - plinth, d - 0.02, mat, 0, plinth, -0.01);
  const doors = Math.max(1, Math.round(w / 0.5));
  const dw = w / doors;
  const bodyH = h - plinth;
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + dw * (i + 0.5);
    if (opts.drawers) {
      const rows = Math.max(2, Math.round(bodyH / 0.25));
      for (let r = 0; r < rows; r++) {
        const y = plinth + (bodyH / rows) * r;
        box(g, dw - 0.012, bodyH / rows - 0.012, 0.018, mat, x, y + 0.006, d / 2 - 0.009);
        box(g, Math.min(0.16, dw * 0.4), 0.012, 0.02, steel(), x, y + bodyH / rows / 2, d / 2 + 0.012);
      }
    } else {
      box(g, dw - 0.012, bodyH - 0.012, 0.018, mat, x, plinth + 0.006, d / 2 - 0.009);
      const side = i % 2 === 0 ? 1 : -1;
      box(g, 0.012, Math.min(0.3, bodyH * 0.3), 0.02, steel(), x + side * (dw / 2 - 0.05), plinth + bodyH * (h > 1.4 ? 0.42 : 0.55), d / 2 + 0.012);
    }
  }
  if (opts.top) box(g, w + 0.02, 0.03, d + 0.01, opts.top, 0, h, 0);
}

function fridge(g: Group, w: number, d: number, h: number, color: string | null) {
  const body = color ? plain(color, 0.35, 0.3) : plain('#c5c9cc', 0.28, 0.85);
  soft(g, w, h, d - 0.03, body, 0, 0, -0.015, 0.02);
  const split = h * 0.36;
  box(g, w - 0.01, split - 0.01, 0.03, body, 0, 0.02, d / 2 - 0.015);
  box(g, w - 0.01, h - split - 0.03, 0.03, body, 0, split + 0.02, d / 2 - 0.015);
  box(g, 0.02, 0.35, 0.03, dark(), w / 2 - 0.06, split + 0.08, d / 2 + 0.02);
  box(g, 0.02, 0.2, 0.03, dark(), w / 2 - 0.06, split - 0.24, d / 2 + 0.02);
}

function tv(g: Group, w: number, d: number, h: number, color: string | null) {
  const unitH = 0.45;
  cupboard(g, w, d, unitH, color ? plain(color, 0.5) : walnut(), { plinth: 0.06 });
  const screenW = Math.min(w * 0.8, 1.5);
  const screenH = Math.min(screenW * 0.5625, h - unitH - 0.08);
  box(g, 0.3, 0.02, 0.2, dark(), 0, unitH, 0);
  box(g, 0.05, 0.08, 0.04, dark(), 0, unitH, 0);
  box(g, screenW, screenH, 0.03, dark(), 0, unitH + 0.08, 0);
  box(g, screenW - 0.03, screenH - 0.03, 0.005, plain('#0c0f14', 0.08, 0.6), 0, unitH + 0.095, 0.016);
}

function plant(g: Group, w: number, d: number, h: number) {
  const r = Math.min(w, d) / 2;
  const potH = Math.min(0.4, h * 0.3);
  add(g, new Mesh(new CylinderGeometry(r * 0.75, r * 0.55, potH, 20), plain('#c4bcb0', 0.8)), 0, potH / 2, 0);
  add(g, new Mesh(new CylinderGeometry(0.015, 0.02, h * 0.4, 8), plain('#5c4630', 0.9)), 0, potH + h * 0.2, 0);
  const leaf = plain('#4f7a48', 0.75);
  const blobs: [number, number, number, number][] = [[0, 0.72, 0, 1], [0.5, 0.6, 0.2, 0.7], [-0.45, 0.62, -0.25, 0.72], [0.1, 0.56, -0.5, 0.6], [-0.15, 0.86, 0.3, 0.62]];
  for (const [x, y, z, s] of blobs) {
    const m = add(g, new Mesh(new SphereGeometry(r * s, 14, 10), leaf), x * r, h * y, z * r);
    m.scale.y = 1.25;
  }
}

function shelf(g: Group, w: number, d: number, h: number, color: string | null) {
  const mat = color ? plain(color, 0.5) : oak();
  for (const s of [-1, 1]) box(g, 0.025, h, d, mat, s * (w / 2 - 0.0125), 0, 0);
  box(g, w, h, 0.012, mat, 0, 0, -d / 2 + 0.006);
  const rows = Math.max(2, Math.round(h / 0.38));
  const tones = ['#7b4b3a', '#2f5d62', '#d8c9a3', '#8a8f6a', '#44506b', '#b5654b'];
  for (let r = 0; r <= rows; r++) {
    const y = ((h - 0.025) / rows) * r;
    box(g, w - 0.05, 0.025, d - 0.012, mat, 0, y, 0.006);
    if (r === rows || r % 3 === 2) continue;
    // ספרים: רוחב ראשוני קבוע כדי שהתמונה תהיה זהה בכל ציור
    let x = -w / 2 + 0.05;
    let k = r * 3;
    while (x < w / 2 - 0.3) {
      const bw = 0.025 + ((k * 7) % 5) * 0.006;
      const bh = 0.2 + ((k * 5) % 4) * 0.025;
      box(g, bw, bh, d * 0.7, plain(tones[k % tones.length], 0.85), x + bw / 2, y + 0.025, 0);
      x += bw + 0.003;
      k++;
    }
  }
}

function appliance(g: Group, w: number, d: number, h: number, color: string | null) {
  soft(g, w, h, d, plain(color ?? '#f1f2f2', 0.35, 0.1), 0, 0, 0, 0.02);
  const r = Math.min(w, h) * 0.28;
  const door = add(g, new Mesh(new CylinderGeometry(r, r, 0.03, 28), dark()), 0, h * 0.45, d / 2 + 0.005);
  door.rotation.x = Math.PI / 2;
  box(g, w * 0.8, 0.05, 0.01, plain('#d0d3d5', 0.4, 0.3), 0, h - 0.1, d / 2 + 0.003);
}

export function buildFurniture(item: PlacedItem): Group {
  const g = new Group();
  const { w, d, h } = item;
  const c = item.color;
  const solid = (fallback: () => Material) => (c ? plain(c, 0.5) : fallback());
  switch (item.kind) {
    case 'sofa': sofa(g, w, d, h, false, c); break;
    case 'armchair': sofa(g, w, d, h, true, c); break;
    case 'bed': bed(g, w, d, c); break;
    case 'table': table(g, w, d, h, solid(oak)); break;
    case 'coffee': table(g, w, d, h, solid(walnut)); break;
    case 'desk':
      table(g, w, d, h, solid(whiteWood));
      box(g, Math.min(0.4, w * 0.35), 0.4, d - 0.1, solid(whiteWood), w / 2 - Math.min(0.4, w * 0.35) / 2 - 0.02, h - 0.46, 0);
      break;
    case 'chair': chair(g, w, d, h); break;
    case 'wardrobe': cupboard(g, w, d, h, solid(whiteWood)); break;
    case 'cabinet': cupboard(g, w, d, h, solid(whiteWood), { drawers: true, top: oak() }); break;
    case 'fridge': fridge(g, w, d, h, c); break;
    case 'tv': tv(g, w, d, h, c); break;
    case 'rug': {
      const m = soft(g, w, h, d, fabric('#b9a58d'), 0, 0.002, 0, 0.006);
      m.castShadow = false;
      const inner = soft(g, w - 0.3, h, d - 0.3, fabric(c ?? '#8c9b93'), 0, 0.004, 0, 0.006);
      inner.castShadow = false;
      break;
    }
    case 'plant': plant(g, w, d, h); break;
    case 'shelf': shelf(g, w, d, h, c); break;
    case 'appliance': appliance(g, w, d, h, c); break;
    default: soft(g, w, h, d, plain(c ?? '#b7b2a8', 0.7), 0, 0, 0, 0.03);
  }
  g.position.set(item.cx, 0, item.cz);
  g.rotation.y = item.rot;
  g.name = `item:${item.id}`;
  return g;
}
