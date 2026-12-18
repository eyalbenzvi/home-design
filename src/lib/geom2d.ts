/** גאומטריה דו ממדית על רצפת החדר: x מזרחה, z דרומה, במטרים. */
export interface Pt { x: number; z: number }
export interface Oriented { cx: number; cz: number; w: number; d: number; rot: number }

/** פינות מלבן מסובב. rot=0: הגב לצפון (z שלילי) והחזית דרומה. */
export function rectCorners(r: Oriented): Pt[] {
  const cos = Math.cos(r.rot);
  const sin = Math.sin(r.rot);
  const right = { x: cos, z: -sin };
  const front = { x: sin, z: cos };
  const at = (a: number, b: number): Pt => ({ x: r.cx + right.x * a + front.x * b, z: r.cz + right.z * a + front.z * b });
  return [at(-r.w / 2, -r.d / 2), at(r.w / 2, -r.d / 2), at(r.w / 2, r.d / 2), at(-r.w / 2, r.d / 2)];
}

/** כיוון החזית של רהיט מסובב. */
export const frontOf = (rot: number): Pt => ({ x: Math.sin(rot), z: Math.cos(rot) });
export const rightOf = (rot: number): Pt => ({ x: Math.cos(rot), z: -Math.sin(rot) });

function project(poly: readonly Pt[], ax: number, az: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const v = p.x * ax + p.z * az;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

/** האם שני מצולעים קמורים חופפים בעומק של יותר מ-eps (משפט הציר המפריד). */
export function convexOverlap(a: readonly Pt[], b: readonly Pt[], eps = 0.01): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 1e-9) continue;
      const ax = -(q.z - p.z) / len;
      const az = (q.x - p.x) / len;
      const [minA, maxA] = project(a, ax, az);
      const [minB, maxB] = project(b, ax, az);
      if (Math.min(maxA, maxB) - Math.max(minA, minB) <= eps) return false;
    }
  }
  return true;
}

export function pointInConvex(p: Pt, poly: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
    if (Math.abs(cross) < 1e-12) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export function bounds(poly: readonly Pt[]): { x0: number; x1: number; z0: number; z1: number } {
  return {
    x0: Math.min(...poly.map((p) => p.x)), x1: Math.max(...poly.map((p) => p.x)),
    z0: Math.min(...poly.map((p) => p.z)), z1: Math.max(...poly.map((p) => p.z)),
  };
}

/** האם המצולע כולו בתוך מלבן החדר, עם סובלנות. */
export function insideRoom(poly: readonly Pt[], w: number, l: number, tol = 0.02): boolean {
  return poly.every((p) => p.x >= -tol && p.z >= -tol && p.x <= w + tol && p.z <= l + tol);
}

/**
 * מרחקים אוקלידיים מדויקים מכל תא לתא החסום הקרוב (Felzenszwalb ו-Huttenlocher).
 * blocked: 1 לתא חסום. מחזיר מרחק ביחידות של תאים.
 */
export function distanceTransform(blocked: Uint8Array, cols: number, rows: number): Float32Array {
  const INF = 1e12;
  const sq = new Float64Array(cols * rows);
  for (let i = 0; i < sq.length; i++) sq[i] = blocked[i] ? 0 : INF;
  const n = Math.max(cols, rows);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const zed = new Float64Array(n + 1);
  const pass = (count: number) => {
    let k = 0;
    v[0] = 0;
    zed[0] = -INF;
    zed[1] = INF;
    for (let q = 1; q < count; q++) {
      let s: number;
      for (;;) {
        const p = v[k];
        s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
        if (s > zed[k]) break;
        k--;
      }
      k++;
      v[k] = q;
      zed[k] = s;
      zed[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < count; q++) {
      while (zed[k + 1] < q) k++;
      const p = v[k];
      d[q] = (q - p) * (q - p) + f[p];
    }
  };
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) f[y] = sq[y * cols + x];
    pass(rows);
    for (let y = 0; y < rows; y++) sq[y * cols + x] = d[y];
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) f[x] = sq[y * cols + x];
    pass(cols);
    for (let x = 0; x < cols; x++) sq[y * cols + x] = d[x];
  }
  const out = new Float32Array(cols * rows);
  for (let i = 0; i < out.length; i++) out[i] = Math.sqrt(sq[i]);
  return out;
}
