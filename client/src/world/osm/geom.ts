// Small 2D geometry helpers used by the OSM worker. Rings are flat [x0, y0, x1, y1, ...] arrays,
// open (the closing point is not repeated).

export type Ring = number[];

export function signedArea(r: Ring): number {
  let a = 0;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) a += (r[j] - r[i]) * (r[j + 1] + r[i + 1]);
  return a / 2;
}

export function ringBBox(r: Ring): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    const x = r[i], y = r[i + 1];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

/** Area-weighted centroid (falls back to the vertex mean for degenerate rings). */
export function centroid(r: Ring): [number, number] {
  let a = 0, cx = 0, cy = 0;
  const n = r.length;
  const ox = r[0], oy = r[1];
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const x0 = r[j] - ox, y0 = r[j + 1] - oy, x1 = r[i] - ox, y1 = r[i + 1] - oy;
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i += 2) {
      sx += r[i];
      sy += r[i + 1];
    }
    return [sx / (n / 2), sy / (n / 2)];
  }
  return [ox + cx / (3 * a), oy + cy / (3 * a)];
}

export function pointInRing(x: number, y: number, r: Ring): boolean {
  let inside = false;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in polygon with holes (rings[0] outer). */
export function pointInPolygon(x: number, y: number, rings: Ring[]): boolean {
  if (!pointInRing(x, y, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (pointInRing(x, y, rings[i])) return false;
  return true;
}

/** Douglas-Peucker simplification of a closed ring. */
export function simplifyRing(r: Ring, tol: number): Ring {
  const n = r.length / 2;
  if (n <= 4 || tol <= 0) return r;
  const keep = new Uint8Array(n);
  // Anchor on vertex 0 and the vertex farthest from it.
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) {
    const d = (r[2 * i] - r[0]) ** 2 + (r[2 * i + 1] - r[1]) ** 2;
    if (d > fd) {
      fd = d;
      far = i;
    }
  }
  keep[0] = keep[far] = 1;
  const tol2 = tol * tol;
  const stack: number[] = [0, far, far, n];
  while (stack.length) {
    const b = stack.pop()!;
    const a = stack.pop()!;
    if (b - a < 2) continue;
    const ax = r[2 * a], ay = r[2 * a + 1];
    const bi = b % n;
    const bx = r[2 * bi], by = r[2 * bi + 1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bd = tol2;
    for (let i = a + 1; i < b; i++) {
      const px = r[2 * i] - ax, py = r[2 * i + 1] - ay;
      let d: number;
      if (len2 < 1e-12) d = px * px + py * py;
      else {
        const c = px * dy - py * dx;
        d = (c * c) / len2;
      }
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push(a, best, best, b);
    }
  }
  const out: Ring = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(r[2 * i], r[2 * i + 1]);
  return out.length >= 6 ? out : r;
}

/** Sutherland-Hodgman clip of a ring against the square [0, size]^2. */
export function clipRing(r: Ring, size: number): Ring {
  const [x0, y0, x1, y1] = ringBBox(r);
  if (x0 >= 0 && y0 >= 0 && x1 <= size && y1 <= size) return r;
  let out = r;
  const edges: [number, number, boolean][] = [
    [0, 0, false], // x >= 0
    [0, size, true], // x <= size
    [1, 0, false], // y >= 0
    [1, size, true], // y <= size
  ];
  for (const [axis, v, upper] of edges) {
    const input = out;
    out = [];
    const n = input.length;
    if (!n) break;
    const inside = (i: number) => (upper ? input[i + axis] <= v : input[i + axis] >= v);
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ci = inside(i), cj = inside(j);
      if (ci !== cj) {
        const t = (v - input[j + axis]) / (input[i + axis] - input[j + axis]);
        const x = input[j] + (input[i] - input[j]) * t;
        const y = input[j + 1] + (input[i + 1] - input[j + 1]) * t;
        out.push(axis === 0 ? v : x, axis === 1 ? v : y);
      }
      if (ci) out.push(input[i], input[i + 1]);
    }
  }
  return out;
}

/** True when the edge from point i to point j lies on the clip square's border. */
export function onBorder(r: Ring, i: number, j: number, size: number): boolean {
  const ax = r[i], ay = r[i + 1], bx = r[j], by = r[j + 1];
  return (ax <= 0 && bx <= 0) || (ax >= size && bx >= size) || (ay <= 0 && by <= 0) || (ay >= size && by >= size);
}

/** Small deterministic PRNG. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export function hash2(x: number, y: number): number {
  let h = Math.imul(Math.floor(x * 16) | 0, 374761393) ^ Math.imul(Math.floor(y * 16) | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
