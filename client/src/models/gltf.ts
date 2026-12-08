// Procedural mesh toolkit and binary glTF (GLB) writer.
//
// Geometry is authored in the aircraft body frame (x forward, y right, z down, metres, origin at
// the centre of gravity) so it lines up exactly with the flight model. At export time positions are
// mapped into glTF's convention (+Z forward, +Y up, +X left), which Cesium then turns into its own
// model frame (X forward, Y left, Z up).
//
// Every vertex can carry a texture "chart" coordinate: a 2D coordinate in some named chart (for
// example the fuselage unrolled into length x circumference, or a wing seen from above). Charts are
// later packed into texture atlases (see ./paint.ts) and the chart coordinates become real UVs.

import { vadd, vcross, vdot, vlen, vnorm, vscale, vsub, type V3 } from '../sim/math';

export type RGBA = [number, number, number, number];
export type UV = [number, number];

export const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const vlerp3 = (a: V3, b: V3, t: number): V3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Cubic Hermite curve through [x, y, slope] knots (any order); clamped outside the knot range. */
export function hermite(knots: [number, number, number][]): (x: number) => number {
  const k = [...knots].sort((a, b) => a[0] - b[0]);
  return (x: number) => {
    if (x <= k[0][0]) return k[0][1] + (x - k[0][0]) * 0;
    if (x >= k[k.length - 1][0]) return k[k.length - 1][1];
    let i = 0;
    while (x > k[i + 1][0]) i++;
    const [x0, y0, m0] = k[i], [x1, y1, m1] = k[i + 1];
    const h = x1 - x0, t = (x - x0) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m1;
  };
}

export interface Material {
  name: string;
  color: RGBA;
  metallic?: number;
  roughness?: number;
  emissive?: [number, number, number];
  emissiveStrength?: number;
  doubleSided?: boolean;
  blend?: boolean;
  unlit?: boolean;
  /** Image keys (see buildGlb's `images`). Meshes using textured materials must have UVs. */
  baseColorTexture?: string;
  /** glTF metallicRoughness texture: G = roughness, B = metallic (R = occlusion, also used as occlusion map). */
  ormTexture?: string;
  normalTexture?: string;
  normalScale?: number;
  /** KHR_materials_clearcoat. */
  clearcoat?: number;
  clearcoatRoughness?: number;
}

/** Chart id used for vertices that have no texture coordinate. */
export const NO_CHART = -1;

export class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  /** Chart coordinates (become UVs after atlas packing). */
  uvs: number[] = [];
  /** Chart index per vertex (NO_CHART = none). */
  charts: number[] = [];
  indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  addVertex(p: V3, n: V3, uv?: UV, chart = NO_CHART): number {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(uv ? uv[0] : 0, uv ? uv[1] : 0);
    this.charts.push(uv ? chart : NO_CHART);
    return this.vertexCount - 1;
  }

  vertex(i: number): V3 {
    return { x: this.positions[i * 3], y: this.positions[i * 3 + 1], z: this.positions[i * 3 + 2] };
  }

  normal(i: number): V3 {
    return { x: this.normals[i * 3], y: this.normals[i * 3 + 1], z: this.normals[i * 3 + 2] };
  }

  /** Add a triangle, flipping its winding if needed so it faces along its vertex normals. */
  tri(a: number, b: number, c: number): void {
    const pa = this.vertex(a), pb = this.vertex(b), pc = this.vertex(c);
    const fn = vcross(vsub(pb, pa), vsub(pc, pa));
    if (vlen(fn) < 1e-12) return;
    const vn = vadd(vadd(this.normal(a), this.normal(b)), this.normal(c));
    if (vdot(fn, vn) < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  append(other: Mesh): this {
    const base = this.vertexCount;
    for (let i = 0; i < other.positions.length; i++) this.positions.push(other.positions[i]);
    for (let i = 0; i < other.normals.length; i++) this.normals.push(other.normals[i]);
    for (let i = 0; i < other.uvs.length; i++) this.uvs.push(other.uvs[i]);
    for (let i = 0; i < other.charts.length; i++) this.charts.push(other.charts[i]);
    for (let i = 0; i < other.indices.length; i++) this.indices.push(other.indices[i] + base);
    return this;
  }

  translate(d: V3): this {
    for (let i = 0; i < this.positions.length; i += 3) {
      this.positions[i] += d.x;
      this.positions[i + 1] += d.y;
      this.positions[i + 2] += d.z;
    }
    return this;
  }

  /** Apply a rigid transform (rotation given as a function applied to positions and normals). */
  transform(rot: (v: V3) => V3, offset: V3 = { x: 0, y: 0, z: 0 }): this {
    for (let i = 0; i < this.vertexCount; i++) {
      const p = vadd(rot(this.vertex(i)), offset);
      const n = rot(this.normal(i));
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.normals[i * 3] = n.x;
      this.normals[i * 3 + 1] = n.y;
      this.normals[i * 3 + 2] = n.z;
    }
    return this;
  }

  /** Rotate about an axis through a point (Rodrigues). */
  rotate(axis: V3, angle: number, about: V3 = v(0, 0, 0)): this {
    const k = vnorm(axis), c = Math.cos(angle), s = Math.sin(angle);
    const rot = (p: V3) => vadd(vadd(vscale(p, c), vscale(vcross(k, p), s)), vscale(k, vdot(k, p) * (1 - c)));
    this.translate(vscale(about, -1));
    this.transform(rot);
    return this.translate(about);
  }

  /** Mirror across the body x-z plane (y -> -y), producing the other side of a symmetric part. */
  mirrored(): Mesh {
    const m = new Mesh();
    m.positions = this.positions.map((val, i) => (i % 3 === 1 ? -val : val));
    m.normals = this.normals.map((val, i) => (i % 3 === 1 ? -val : val));
    m.uvs = [...this.uvs];
    m.charts = [...this.charts];
    for (let i = 0; i < this.indices.length; i += 3) m.indices.push(this.indices[i], this.indices[i + 2], this.indices[i + 1]);
    return m;
  }

  clone(): Mesh {
    return new Mesh().append(this);
  }
}

// ---------------------------------------------------------------------------------------------------
// Texture charts
// ---------------------------------------------------------------------------------------------------

/** A projection used to give vertices chart coordinates. Returns [u, v] in the chart's own units. */
export interface ChartRef {
  id: number;
  map: (p: V3, n: V3) => UV;
  /** Distinguishes projections of the same chart (e.g. two sides of a wrap-around seam). */
  variant?: string;
}

/**
 * Assign chart coordinates to an existing mesh by projection. `choose` picks a chart for each
 * triangle (from its centroid and face normal); vertices shared between triangles that pick
 * different charts are split, so seams between charts are clean.
 */
export function project(mesh: Mesh, choose: (c: V3, n: V3) => ChartRef | null): Mesh {
  const out = new Mesh();
  const remap = new Map<string, number>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const ids = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]];
    const ps = ids.map((i) => mesh.vertex(i));
    const fn = vnorm(vcross(vsub(ps[1], ps[0]), vsub(ps[2], ps[0])));
    const c = vscale(vadd(vadd(ps[0], ps[1]), ps[2]), 1 / 3);
    const ch = choose(c, fn);
    const nid = ids.map((i, k) => {
      const key = `${i}:${ch ? ch.id : NO_CHART}:${ch?.variant ?? ''}`;
      let idx = remap.get(key);
      if (idx === undefined) {
        const uv = ch ? ch.map(ps[k], mesh.normal(i)) : undefined;
        idx = out.addVertex(ps[k], mesh.normal(i), uv, ch ? ch.id : NO_CHART);
        remap.set(key, idx);
      }
      return idx;
    });
    out.indices.push(nid[0], nid[1], nid[2]);
  }
  return out;
}

/** Project every triangle with a single chart. */
export function projectAll(mesh: Mesh, chart: ChartRef): Mesh {
  return project(mesh, () => chart);
}

// ---------------------------------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------------------------------

export interface GridOptions {
  /** Columns form a closed loop. */
  wrap?: boolean;
  /** Normal orientation: away from each row's centroid ('out'), towards it ('in'), or as wound. */
  orient?: 'out' | 'in' | 'none';
  /** Chart coordinate of grid point (i, j) as used by quad (qi, qj). */
  uv?: (i: number, j: number, qi: number, qj: number) => UV;
  chart?: number;
  /** Override normals (e.g. analytic normals). */
  normal?: (i: number, j: number) => V3 | null;
}

/**
 * Smooth surface through a grid of points rows[i][j]. Normals are area-weighted averages of the
 * adjacent faces, so they are smooth everywhere inside the grid; hard edges are made by building
 * separate grids.
 */
export function grid(rows: V3[][], o: GridOptions = {}): Mesh {
  const nr = rows.length, nc = rows[0].length;
  const wrap = !!o.wrap;
  const acc: V3[][] = rows.map((r) => r.map(() => v(0, 0, 0)));
  const qcols = wrap ? nc : nc - 1;
  const add = (i: number, j: number, n: V3) => {
    const a = acc[i][j];
    a.x += n.x;
    a.y += n.y;
    a.z += n.z;
  };
  for (let i = 0; i < nr - 1; i++) {
    for (let j = 0; j < qcols; j++) {
      const j1 = (j + 1) % nc;
      const a = rows[i][j], b = rows[i][j1], c = rows[i + 1][j1], d = rows[i + 1][j];
      const n1 = vcross(vsub(b, a), vsub(c, a));
      const n2 = vcross(vsub(c, a), vsub(d, a));
      add(i, j, n1); add(i, j1, n1); add(i + 1, j1, n1);
      add(i, j, n2); add(i + 1, j1, n2); add(i + 1, j, n2);
    }
  }
  // Orientation.
  let sign = 1;
  if (o.orient !== 'none') {
    let s = 0;
    for (let i = 0; i < nr; i++) {
      const c = vscale(rows[i].reduce((q, p) => vadd(q, p), v(0, 0, 0)), 1 / nc);
      for (let j = 0; j < nc; j++) s += vdot(acc[i][j], vsub(rows[i][j], c));
    }
    sign = s >= 0 ? 1 : -1;
    if (o.orient === 'in') sign = -sign;
  }
  const normals = acc.map((r, i) =>
    r.map((n, j) => {
      const ov = o.normal?.(i, j);
      if (ov) return ov;
      const l = vlen(n);
      if (l < 1e-14) {
        // Degenerate (e.g. a collapsed nose tip): use the neighbouring row's average direction.
        const ii = i === 0 ? 1 : i - 1;
        const avg = acc[ii].reduce((q, p) => vadd(q, p), v(0, 0, 0));
        return vscale(vnorm(avg), sign);
      }
      return vscale(n, sign / l);
    }),
  );
  const m = new Mesh();
  const ids: number[][] = rows.map(() => new Array(nc).fill(-1));
  const extra = new Map<string, number>();
  const vid = (i: number, j: number, qi: number, qj: number): number => {
    if (!o.uv) {
      if (ids[i][j] < 0) ids[i][j] = m.addVertex(rows[i][j], normals[i][j]);
      return ids[i][j];
    }
    const uv = o.uv(i, j, qi, qj);
    const key = `${i},${j},${uv[0].toFixed(5)},${uv[1].toFixed(5)}`;
    let id = extra.get(key);
    if (id === undefined) {
      id = m.addVertex(rows[i][j], normals[i][j], uv, o.chart ?? 0);
      extra.set(key, id);
    }
    return id;
  };
  for (let i = 0; i < nr - 1; i++) {
    for (let j = 0; j < qcols; j++) {
      const j1 = (j + 1) % nc;
      const a = vid(i, j, i, j), b = vid(i, j1, i, j), c = vid(i + 1, j1, i, j), d = vid(i + 1, j, i, j);
      const pa = rows[i][j], pb = rows[i][j1], pc = rows[i + 1][j1], pd = rows[i + 1][j];
      const emit = (x: number, y: number, z: number, px: V3, py: V3, pz: V3) => {
        const fn = vcross(vsub(py, px), vsub(pz, px));
        if (vlen(fn) < 1e-12) return;
        if (sign > 0) m.indices.push(x, y, z);
        else m.indices.push(x, z, y);
      };
      emit(a, b, c, pa, pb, pc);
      emit(a, c, d, pa, pc, pd);
    }
  }
  return m;
}

/** Flat cap closing a ring of points (fan from the centroid). `normalHint` picks the outward side. */
export function cap(ring: V3[], normalHint: V3, chart?: ChartRef): Mesh {
  const m = new Mesh();
  const c = vscale(ring.reduce((s, p) => vadd(s, p), v(0, 0, 0)), 1 / ring.length);
  const n = vnorm(normalHint);
  const uv = (p: V3) => (chart ? chart.map(p, n) : undefined);
  const ci = m.addVertex(c, n, uv(c), chart?.id);
  const ids = ring.map((p) => m.addVertex(p, n, uv(p), chart?.id));
  for (let i = 0; i < ids.length; i++) m.tri(ci, ids[i], ids[(i + 1) % ids.length]);
  return m;
}

// ---------------------------------------------------------------------------------------------------
// Lofted bodies
// ---------------------------------------------------------------------------------------------------

export interface Station {
  x: number;
  /** Half width (y). */
  w: number;
  /** Distance from centre line to top (positive number, top is -z). */
  top: number;
  /** Distance from centre line to bottom. */
  bot: number;
  /** z of the centre line at this station. */
  z: number;
  /** Superellipse exponent: 2 = ellipse, larger = boxier. */
  e?: number;
  /** Optional separate exponent for the lower half. */
  eb?: number;
  /** y of the centre line (default 0). */
  y?: number;
}

/** Point on a station's cross-section at loop parameter t (t = 0 right, PI/2 bottom, PI left, 3PI/2 top). */
export function sectionPoint(s: Station, t: number): V3 {
  const c = Math.cos(t), sn = Math.sin(t);
  const e = sn > 0 ? (s.eb ?? s.e ?? 2) : (s.e ?? 2);
  const cy = Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
  const sz = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e);
  return { x: s.x, y: (s.y ?? 0) + s.w * cy, z: s.z + (sz < 0 ? s.top : s.bot) * sz };
}

/** Loop parameter of the point at height z on one side (side = +1 right, -1 left) of a station. */
export function sectionT(s: Station, z: number, side: number): number {
  const dz = z - s.z;
  const r = dz < 0 ? s.top : s.bot;
  const e = dz > 0 ? (s.eb ?? s.e ?? 2) : (s.e ?? 2);
  const q = Math.max(-1, Math.min(1, dz / Math.max(r, 1e-6)));
  const sn = Math.sign(q) * Math.pow(Math.abs(q), e / 2);
  const a = Math.asin(sn); // right side: t in [-PI/2, PI/2]
  const t = side > 0 ? a : Math.PI - a;
  return ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
}

export interface LoftOptions {
  /** Number of segments around. */
  seg: number;
  /** Loop parameter range (default full loop starting at the bottom: [PI/2, PI/2 + 2PI]). */
  arc?: [number, number];
  /** Chart: u along the body (metres from `uOrigin` towards -x), v = loop parameter * `vScale`. */
  chart?: number;
  uOrigin?: number;
  vScale?: number;
  orient?: 'out' | 'in';
}

/**
 * Lofted body through cross-section stations ordered nose -> tail (any x order works). The seam of a
 * full loop is at the bottom. With a chart, u = (uOrigin - x) and v = (t - PI/2) * vScale, so a
 * texture painter can address the skin by body station and loop angle.
 */
export function loft(stations: Station[], o: LoftOptions): Mesh {
  const full = !o.arc;
  const [a0, a1] = o.arc ?? [Math.PI / 2, Math.PI / 2 + Math.PI * 2];
  const n = o.seg;
  const ts: number[] = [];
  for (let j = 0; j < (full ? n : n + 1); j++) ts.push(a0 + ((a1 - a0) * j) / n);
  const rows = stations.map((s) => ts.map((t) => sectionPoint(s, t)));
  const vs = o.vScale ?? 1;
  return grid(rows, {
    wrap: full,
    orient: o.orient ?? 'out',
    chart: o.chart,
    uv:
      o.chart === undefined
        ? undefined
        : (i, j, _qi, qj) => {
            // The wrapping quad (last column -> first) uses v = 2PI for the first column.
            const t = full && j === 0 && qj === n - 1 ? a0 + Math.PI * 2 : ts[j];
            return [(o.uOrigin ?? 0) - stations[i].x, (t - Math.PI / 2) * vs];
          },
  });
}

/** Dense station list from a function of x, sampled at the given x values. */
export function stationsFrom(fn: (x: number) => Station, xs: number[]): Station[] {
  return xs.map((x) => fn(x));
}

/** x samples between a and b, optionally clustered towards a and/or b. */
export function samples(a: number, b: number, n: number, cluster: 'none' | 'start' | 'end' | 'both' = 'none'): number[] {
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    let t = i / n;
    if (cluster === 'start') t = 1 - Math.cos((t * Math.PI) / 2);
    else if (cluster === 'end') t = Math.sin((t * Math.PI) / 2);
    else if (cluster === 'both') t = (1 - Math.cos(t * Math.PI)) / 2;
    out.push(a + (b - a) * t);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Lathe (surfaces of revolution)
// ---------------------------------------------------------------------------------------------------

export type ProfilePoint = [number, number] | 'corner';

export interface LatheOptions {
  seg?: number;
  /** Axis origin & direction (default body x axis through the origin). */
  centre?: V3;
  axis?: V3;
  /** Superellipse/ellipse scaling of the cross-section: radius multipliers (side, up, down). */
  scale?: { y?: number; up?: number; down?: number };
  chart?: ChartRef;
  /** Cylindrical chart instead of a projection: u = u0 - axial, v = angle / 2PI * vLen. */
  cyl?: { id: number; u0: number; vLen: number };
  /** Angle offset of the first segment (radians). */
  phase?: number;
}

/**
 * Surface of revolution. Profile points are [axial position, radius]; walk the profile with the
 * solid material on the left (e.g. an outer cowl from front to back, an intake duct from back to
 * front). 'corner' entries start a new smoothing group (hard edge) at the previous point.
 */
export function lathe(profile: ProfilePoint[], o: LatheOptions = {}): Mesh {
  const seg = o.seg ?? 24;
  const c = o.centre ?? v(0, 0, 0);
  const ax = vnorm(o.axis ?? v(1, 0, 0));
  const ref = Math.abs(ax.z) < 0.9 ? v(0, 0, -1) : v(1, 0, 0);
  const e1 = vnorm(vsub(ref, vscale(ax, vdot(ref, ax)))); // "up" for x axis
  const e2 = vcross(ax, e1); // side
  const sc = o.scale ?? {};
  const groups: [number, number][][] = [[]];
  for (const p of profile) {
    if (p === 'corner') {
      const last = groups[groups.length - 1];
      groups.push(last.length ? [last[last.length - 1]] : []);
    } else groups[groups.length - 1].push(p);
  }
  const m = new Mesh();
  for (const g of groups) {
    if (g.length < 2) continue;
    // 2D normals (solid on the left): n = (dr, -dx) normalised, averaged at interior points.
    const segN = g.slice(0, -1).map((p, i) => {
      const dx = g[i + 1][0] - p[0], dr = g[i + 1][1] - p[1];
      const l = Math.hypot(dx, dr) || 1;
      return [dr / l, -dx / l] as [number, number];
    });
    const pn = g.map((_, i) => {
      const a = segN[Math.max(0, i - 1)], b = segN[Math.min(segN.length - 1, i)];
      const nx = a[0] + b[0], nr = a[1] + b[1];
      const l = Math.hypot(nx, nr) || 1;
      return [nx / l, nr / l] as [number, number];
    });
    const rings: number[][] = [];
    for (let i = 0; i < g.length; i++) {
      const [px, pr] = g[i];
      const ring: number[] = [];
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2 + (o.phase ?? 0);
        const ca = Math.cos(a), sa = Math.sin(a);
        const kUp = ca >= 0 ? (sc.up ?? 1) : (sc.down ?? 1);
        const kY = sc.y ?? 1;
        const radial = vadd(vscale(e1, ca * kUp), vscale(e2, sa * kY));
        const p = vadd(vadd(c, vscale(ax, px)), vscale(radial, pr));
        // Normal of an elliptic section: scale radial components inversely.
        const rn = vnorm(vadd(vscale(e1, ca / kUp), vscale(e2, sa / kY)));
        const n = vnorm(vadd(vscale(ax, pn[i][0]), vscale(rn, pn[i][1])));
        const uv: UV | undefined = o.cyl ? [o.cyl.u0 - px, (j / seg) * o.cyl.vLen] : o.chart ? o.chart.map(p, n) : undefined;
        if (j === seg && !o.chart && !o.cyl) {
          ring.push(ring[0]);
          continue;
        }
        ring.push(m.addVertex(p, n, uv, o.cyl ? o.cyl.id : o.chart?.id));
      }
      rings.push(ring);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < seg; j++) {
        m.tri(rings[i][j], rings[i][j + 1], rings[i + 1][j + 1]);
        m.tri(rings[i][j], rings[i + 1][j + 1], rings[i + 1][j]);
      }
    }
  }
  return m;
}

// ---------------------------------------------------------------------------------------------------
// Lifting surfaces
// ---------------------------------------------------------------------------------------------------

export interface Section {
  /** Leading edge point. */
  le: V3;
  chord: number;
  /** Unit "up" of the section (thickness direction). Default -z. */
  up?: V3;
  /** Direction from leading to trailing edge. Default -x. */
  aft?: V3;
  /** Thickness/chord. */
  t: number;
  /** Camber as a fraction of chord. */
  camber?: number;
  /** Twist (radians, positive = leading edge up) about the spanwise axis through the LE. */
  twist?: number;
}

/** NACA 4-digit half thickness at chord fraction x for t/c = 1. */
export function nacaT(x: number): number {
  x = Math.max(0, Math.min(1, x));
  return 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
}

/** Section frame after twist: returns [aft, up] unit vectors. */
function sectionFrame(s: Section): [V3, V3] {
  let aft = vnorm(s.aft ?? v(-1, 0, 0));
  let up = vnorm(s.up ?? v(0, 0, -1));
  up = vnorm(vsub(up, vscale(aft, vdot(up, aft))));
  const tw = s.twist ?? 0;
  if (tw) {
    const c = Math.cos(tw), sn = Math.sin(tw);
    // LE up = trailing edge down: rotate aft towards -up.
    const a2 = vsub(vscale(aft, c), vscale(up, sn));
    const u2 = vadd(vscale(up, c), vscale(aft, sn));
    aft = a2;
    up = u2;
  }
  return [aft, up];
}

/** Point on the airfoil surface: chord fraction x, side +1 upper / -1 lower. */
export function airfoilPoint(s: Section, x: number, side: number): V3 {
  const [aft, up] = sectionFrame(s);
  const t = nacaT(x) * s.t * s.chord;
  const cam = (s.camber ?? 0) * s.chord * 4 * x * (1 - x);
  return vadd(vadd(s.le, vscale(aft, x * s.chord)), vscale(up, cam + side * t));
}

/** Hinge point (mid-thickness on the camber line) at chord fraction x. */
export function hingePoint(s: Section, x: number): V3 {
  return vscale(vadd(airfoilPoint(s, x, 1), airfoilPoint(s, x, -1)), 0.5);
}

export interface PanelOptions {
  /** Chord range covered [c0, c1]. c0 > 0 gives a rounded nose around the hinge (moving surfaces). */
  range?: [number, number];
  /** Number of points per side around the airfoil. */
  chordSeg?: number;
  spanSeg?: number;
  /** Close the root / tip ends with flat caps. */
  capRoot?: boolean;
  capTip?: boolean;
  /** Charts for the upper and lower surfaces. */
  upper?: ChartRef;
  lower?: ChartRef;
}

/** Airfoil loop for a section between chord fractions c0..c1, ordered lower TE -> nose -> upper TE. */
function sectionLoop(s: Section, c0: number, c1: number, n: number): { p: V3; side: number }[] {
  const pts: { p: V3; side: number }[] = [];
  const [aft, up] = sectionFrame(s);
  if (c0 <= 1e-6) {
    // phi in [-1, 1]; x = phi^2 keeps the leading edge smooth.
    for (let i = 0; i <= 2 * n; i++) {
      const phi = -1 + i / n;
      const x = c1 * phi * phi;
      pts.push({ p: airfoilPoint(s, x, phi < 0 ? -1 : 1), side: phi < 0 ? -1 : phi > 0 ? 1 : 0 });
    }
    return pts;
  }
  // Rounded nose of radius R around the hinge point at c0.
  const H = hingePoint(s, c0);
  const R = nacaT(c0) * s.t * s.chord;
  const nNose = Math.max(4, Math.round(n / 2));
  const nBody = n;
  for (let i = nBody; i >= 1; i--) {
    const x = c0 + ((c1 - c0) * i) / nBody;
    pts.push({ p: airfoilPoint(s, x, -1), side: -1 });
  }
  for (let i = 0; i <= nNose; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / nNose;
    const p = vadd(H, vadd(vscale(aft, -Math.cos(a) * R), vscale(up, Math.sin(a) * R)));
    pts.push({ p, side: a < 0 ? -1 : 1 });
  }
  for (let i = 1; i <= nBody; i++) {
    const x = c0 + ((c1 - c0) * i) / nBody;
    pts.push({ p: airfoilPoint(s, x, 1), side: 1 });
  }
  return pts;
}

/**
 * Wing panel between two sections (a ruled, linearly tapered surface). Leading edge smooth, trailing
 * edge (or hinge cut) closed with a flat strip. Upper and lower surfaces can use different charts.
 */
export function panel(a: Section, b: Section, o: PanelOptions = {}): Mesh {
  const [c0, c1] = o.range ?? [0, 1];
  const n = o.chordSeg ?? 14;
  const ns = o.spanSeg ?? 1;
  const la = sectionLoop(a, c0, c1, n);
  const lb = sectionLoop(b, c0, c1, n);
  const rows: V3[][] = [];
  for (let k = 0; k <= ns; k++) {
    const t = k / ns;
    rows.push(la.map((q, j) => vlerp3(q.p, lb[j].p, t)));
  }
  let m = grid(rows, { orient: 'out' });
  if (o.upper || o.lower) {
    const [, up] = sectionFrame(a);
    m = project(m, (_c, fn) => (vdot(fn, up) >= 0 ? (o.upper ?? o.lower!) : (o.lower ?? o.upper!)));
  }
  // Trailing edge / cut face strip.
  const last = rows.map((r) => [r[0], r[r.length - 1]]);
  const [aftA] = sectionFrame(a);
  const te = new Mesh();
  const tch = o.upper ?? o.lower;
  for (let k = 0; k < ns; k++) {
    const q = [last[k][0], last[k][1], last[k + 1][1], last[k + 1][0]];
    const ids = q.map((p) => te.addVertex(p, aftA, tch ? tch.map(p, aftA) : undefined, tch?.id));
    te.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  m.append(te);
  const spanDir = vnorm(vsub(b.le, a.le));
  const endCap = (row: V3[], dir: V3) => {
    const ch = o.upper ?? o.lower;
    // Fan between matching upper/lower points.
    const cm = new Mesh();
    const nrm = vnorm(dir);
    const ids = row.map((p) => cm.addVertex(p, nrm, ch ? ch.map(p, nrm) : undefined, ch?.id));
    const L = row.length;
    for (let i = 0; i < Math.floor((L - 1) / 2); i++) {
      cm.quad(ids[i], ids[i + 1], ids[L - 2 - i], ids[L - 1 - i]);
    }
    return cm;
  };
  if (o.capRoot) m.append(endCap(rows[0], vscale(spanDir, -1)));
  if (o.capTip) m.append(endCap(rows[rows.length - 1], spanDir));
  return m;
}

/**
 * Rounded wing tip: closes a section by shrinking its thickness to zero over a short distance
 * along `dir`.
 */
export function roundTip(s: Section, dir: V3, length: number, o: PanelOptions = {}, steps = 4): Mesh {
  const m = new Mesh();
  const d = vnorm(dir);
  for (let k = 0; k < steps; k++) {
    const a0 = (k / steps) * (Math.PI / 2), a1 = ((k + 1) / steps) * (Math.PI / 2);
    const mk = (a: number): Section => ({ ...s, le: vadd(s.le, vscale(d, Math.sin(a) * length)), t: s.t * Math.max(0.02, Math.cos(a)) });
    const p = panel(mk(a0), mk(a1), { ...o, capRoot: false, capTip: k === steps - 1 });
    m.append(p);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------------
// Basic shapes
// ---------------------------------------------------------------------------------------------------

/** Tube between two points (optionally tapered), with optional flat caps. */
export function tube(p0: V3, p1: V3, r0: number, r1 = r0, seg = 12, caps = true, chart?: ChartRef): Mesh {
  const axis = vsub(p1, p0);
  const L = vlen(axis);
  const prof: ProfilePoint[] = [];
  if (caps && r1 > 0) prof.push([L, 0], [L, r1], 'corner');
  else prof.push([L, r1]);
  prof.push([0, r0]);
  if (caps && r0 > 0) prof.push('corner', [0, 0]);
  return lathe(prof, { centre: p0, axis, seg, chart });
}

/** Axis-aligned box (optionally with a chart for all faces). */
export function box(c: V3, size: V3, chart?: ChartRef): Mesh {
  const m = new Mesh();
  const h = vscale(size, 0.5);
  const faces: [V3, V3, V3][] = [
    [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)],
    [v(-1, 0, 0), v(0, 1, 0), v(0, 0, 1)],
    [v(0, 1, 0), v(1, 0, 0), v(0, 0, 1)],
    [v(0, -1, 0), v(1, 0, 0), v(0, 0, 1)],
    [v(0, 0, 1), v(1, 0, 0), v(0, 1, 0)],
    [v(0, 0, -1), v(1, 0, 0), v(0, 1, 0)],
  ];
  for (const [n, u, w] of faces) {
    const fc = v(c.x + n.x * h.x, c.y + n.y * h.y, c.z + n.z * h.z);
    const su = v(u.x * h.x, u.y * h.y, u.z * h.z);
    const sv = v(w.x * h.x, w.y * h.y, w.z * h.z);
    const pts = [vsub(vsub(fc, su), sv), vsub(vadd(fc, su), sv), vadd(vadd(fc, su), sv), vadd(vsub(fc, su), sv)];
    const ids = pts.map((p) => m.addVertex(p, n, chart ? chart.map(p, n) : undefined, chart?.id));
    m.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return m;
}

/** Ellipsoid (optionally only the part with x in [xMin, xMax] relative to the centre). */
export function ellipsoid(c: V3, r: V3, seg = 12, chart?: ChartRef): Mesh {
  const prof: ProfilePoint[] = [];
  for (let i = 0; i <= seg; i++) {
    const phi = (i / seg) * Math.PI;
    prof.push([r.x * Math.cos(phi), Math.sin(phi)]);
  }
  return lathe(prof, { centre: c, seg: seg * 2, scale: { y: r.y, up: r.z, down: r.z }, chart });
}

/** Flat disc perpendicular to `axis` (default body x), one or two sided. */
export function disc(c: V3, radius: number, inner = 0, seg = 32, axis: V3 = v(1, 0, 0), twoSided = true, chart?: ChartRef): Mesh {
  const m = new Mesh();
  const ax = vnorm(axis);
  const ref = Math.abs(ax.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0);
  const e1 = vnorm(vcross(ax, ref));
  const e2 = vcross(ax, e1);
  for (const side of twoSided ? [1, -1] : [1]) {
    const n = vscale(ax, side);
    const off = vscale(ax, side * 0.001);
    const ids: number[] = [];
    const idsIn: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      const dir = vadd(vscale(e1, Math.cos(t)), vscale(e2, Math.sin(t)));
      const po = vadd(vadd(c, off), vscale(dir, radius));
      const pi = vadd(vadd(c, off), vscale(dir, inner));
      const uvO: UV | undefined = chart ? chart.map(po, n) : undefined;
      const uvI: UV | undefined = chart ? chart.map(pi, n) : undefined;
      ids.push(m.addVertex(po, n, uvO, chart?.id));
      idsIn.push(m.addVertex(pi, n, uvI, chart?.id));
    }
    for (let i = 0; i < seg; i++) {
      if (inner > 0) m.quad(idsIn[i], ids[i], ids[i + 1], idsIn[i + 1]);
      else m.tri(idsIn[i], ids[i], ids[i + 1]);
    }
  }
  return m;
}

/** Thin flat plate defined by an outline polygon, extruded by `thick` along `normal` (both faces + rim). */
export function plate(outline: V3[], normal: V3, thick: number, chart?: ChartRef): Mesh {
  const m = new Mesh();
  const n = vnorm(normal);
  const c = vscale(outline.reduce((s, p) => vadd(s, p), v(0, 0, 0)), 1 / outline.length);
  const top = outline.map((p) => vadd(p, vscale(n, thick / 2)));
  const bot = outline.map((p) => vsub(p, vscale(n, thick / 2)));
  m.append(cap(top, n, chart));
  m.append(cap(bot, vscale(n, -1), chart));
  for (let i = 0; i < outline.length; i++) {
    const j = (i + 1) % outline.length;
    const edge = vsub(outline[j], outline[i]);
    let en = vnorm(vcross(edge, n));
    if (vdot(en, vsub(outline[i], c)) < 0) en = vscale(en, -1);
    const ids = [top[i], top[j], bot[j], bot[i]].map((p) => m.addVertex(p, en, chart ? chart.map(p, en) : undefined, chart?.id));
    m.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------------
// Scene graph & GLB export
// ---------------------------------------------------------------------------------------------------

export interface Part {
  mesh: Mesh;
  material: Material;
}

export interface Node {
  name: string;
  /** Translation in body frame. */
  translation?: V3;
  parts?: Part[];
  children?: Node[];
}

export interface GlbImage {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
}

/** Body frame (x fwd, y right, z down) -> glTF (X left, Y up, Z forward). */
export const toGltf = (p: V3): [number, number, number] => [-p.y, -p.z, p.x];

/**
 * Per-vertex tangents (glTF convention: xyz along +u, w = handedness so that cross(N, T) * w points
 * along image-up, i.e. decreasing v) from UV gradients, Gram-Schmidt orthogonalised.
 */
function tangents(pos: Float32Array, nor: Float32Array, uv: Float32Array, idx: number[]): Float32Array {
  const n = pos.length / 3;
  const t = new Float64Array(n * 3);
  const b = new Float64Array(n * 3);
  for (let k = 0; k < idx.length; k += 3) {
    const i0 = idx[k], i1 = idx[k + 1], i2 = idx[k + 2];
    const e1 = [pos[i1 * 3] - pos[i0 * 3], pos[i1 * 3 + 1] - pos[i0 * 3 + 1], pos[i1 * 3 + 2] - pos[i0 * 3 + 2]];
    const e2 = [pos[i2 * 3] - pos[i0 * 3], pos[i2 * 3 + 1] - pos[i0 * 3 + 1], pos[i2 * 3 + 2] - pos[i0 * 3 + 2]];
    const du1 = uv[i1 * 2] - uv[i0 * 2], dv1 = -(uv[i1 * 2 + 1] - uv[i0 * 2 + 1]);
    const du2 = uv[i2 * 2] - uv[i0 * 2], dv2 = -(uv[i2 * 2 + 1] - uv[i0 * 2 + 1]);
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-20) continue;
    const r = 1 / det;
    for (const i of [i0, i1, i2]) {
      for (let c = 0; c < 3; c++) {
        t[i * 3 + c] += (e1[c] * dv2 - e2[c] * dv1) * r;
        b[i * 3 + c] += (e2[c] * du1 - e1[c] * du2) * r;
      }
    }
  }
  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const N = [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]];
    let T = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]];
    const d = N[0] * T[0] + N[1] * T[1] + N[2] * T[2];
    T = [T[0] - N[0] * d, T[1] - N[1] * d, T[2] - N[2] * d];
    let l = Math.hypot(T[0], T[1], T[2]);
    if (l < 1e-12) {
      // Degenerate UVs: any vector perpendicular to the normal.
      T = Math.abs(N[0]) < 0.9 ? [0, -N[2], N[1]] : [-N[2], 0, N[0]];
      l = Math.hypot(T[0], T[1], T[2]) || 1;
    }
    T = [T[0] / l, T[1] / l, T[2] / l];
    const C = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]];
    const w = C[0] * b[i * 3] + C[1] * b[i * 3 + 1] + C[2] * b[i * 3 + 2] < 0 ? -1 : 1;
    out.set([T[0], T[1], T[2], w], i * 4);
  }
  return out;
}

export function buildGlb(root: Node, images: Map<string, GlbImage> = new Map()): ArrayBuffer {
  const json: any = {
    asset: { version: '2.0', generator: 'OpenSky procedural modeller' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [],
    meshes: [],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const matIndex = new Map<string, number>();
  const texIndex = new Map<string, number>();
  const ext = new Set<string>();

  const addView = (data: ArrayBufferView, target?: number): number => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      byteLength += pad;
    }
    const view: any = { buffer: 0, byteOffset: byteLength, byteLength: data.byteLength };
    if (target) view.target = target;
    json.bufferViews.push(view);
    chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    byteLength += data.byteLength;
    return json.bufferViews.length - 1;
  };

  const texture = (key: string): number => {
    const existing = texIndex.get(key);
    if (existing !== undefined) return existing;
    const img = images.get(key);
    if (!img) throw new Error(`missing texture image ${key}`);
    if (!json.images) {
      json.images = [];
      json.textures = [];
      // Trilinear filtering, clamped (atlases are padded).
      json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
    }
    json.images.push({ bufferView: addView(img.bytes), mimeType: img.mime, name: key });
    json.textures.push({ source: json.images.length - 1, sampler: 0 });
    texIndex.set(key, json.textures.length - 1);
    return json.textures.length - 1;
  };

  const material = (m: Material): number => {
    const existing = matIndex.get(m.name);
    if (existing !== undefined) return existing;
    const pbr: any = {
      baseColorFactor: m.color,
      metallicFactor: m.metallic ?? 0.1,
      roughnessFactor: m.roughness ?? 0.5,
    };
    if (m.baseColorTexture) pbr.baseColorTexture = { index: texture(m.baseColorTexture) };
    if (m.ormTexture) pbr.metallicRoughnessTexture = { index: texture(m.ormTexture) };
    const mat: any = { name: m.name, pbrMetallicRoughness: pbr, doubleSided: !!m.doubleSided };
    if (m.ormTexture) mat.occlusionTexture = { index: texture(m.ormTexture), strength: 1 };
    if (m.normalTexture) mat.normalTexture = { index: texture(m.normalTexture), scale: m.normalScale ?? 1 };
    if (m.emissive) mat.emissiveFactor = m.emissive;
    if (m.blend) mat.alphaMode = 'BLEND';
    const exts: any = {};
    if (m.unlit) {
      exts.KHR_materials_unlit = {};
      ext.add('KHR_materials_unlit');
    }
    if (m.clearcoat) {
      exts.KHR_materials_clearcoat = { clearcoatFactor: m.clearcoat, clearcoatRoughnessFactor: m.clearcoatRoughness ?? 0.05 };
      ext.add('KHR_materials_clearcoat');
    }
    if (m.emissiveStrength && m.emissiveStrength !== 1) {
      exts.KHR_materials_emissive_strength = { emissiveStrength: m.emissiveStrength };
      ext.add('KHR_materials_emissive_strength');
    }
    if (Object.keys(exts).length) mat.extensions = exts;
    json.materials.push(mat);
    matIndex.set(m.name, json.materials.length - 1);
    return json.materials.length - 1;
  };

  const meshFor = (parts: Part[], name: string): number | undefined => {
    // Merge parts sharing a material into one primitive.
    const byMat = new Map<string, { mat: Material; mesh: Mesh }>();
    for (const p of parts) {
      if (!p.mesh.indices.length) continue;
      const e = byMat.get(p.material.name);
      if (e) e.mesh.append(p.mesh);
      else byMat.set(p.material.name, { mat: p.material, mesh: p.mesh.clone() });
    }
    const primitives: any[] = [];
    for (const { mat, mesh } of byMat.values()) {
      const n = mesh.vertexCount;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < n; i++) {
        const p = toGltf(mesh.vertex(i));
        let q = toGltf(mesh.normal(i));
        const l = Math.hypot(q[0], q[1], q[2]);
        q = l > 1e-9 ? [q[0] / l, q[1] / l, q[2] / l] : [0, 1, 0];
        for (let k = 0; k < 3; k++) {
          pos[i * 3 + k] = p[k];
          nor[i * 3 + k] = q[k];
          min[k] = Math.min(min[k], p[k]);
          max[k] = Math.max(max[k], p[k]);
        }
      }
      const attributes: any = {};
      json.accessors.push({ bufferView: addView(pos, 34962), componentType: 5126, count: n, type: 'VEC3', min, max });
      attributes.POSITION = json.accessors.length - 1;
      json.accessors.push({ bufferView: addView(nor, 34962), componentType: 5126, count: n, type: 'VEC3' });
      attributes.NORMAL = json.accessors.length - 1;
      if (mat.baseColorTexture || mat.ormTexture || mat.normalTexture) {
        const uv = new Float32Array(mesh.uvs);
        json.accessors.push({ bufferView: addView(uv, 34962), componentType: 5126, count: n, type: 'VEC2' });
        attributes.TEXCOORD_0 = json.accessors.length - 1;
        if (mat.normalTexture) {
          json.accessors.push({ bufferView: addView(tangents(pos, nor, uv, mesh.indices), 34962), componentType: 5126, count: n, type: 'VEC4' });
          attributes.TANGENT = json.accessors.length - 1;
        }
      }
      const idx = n > 65535 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices);
      json.accessors.push({
        bufferView: addView(idx, 34963),
        componentType: n > 65535 ? 5125 : 5123,
        count: mesh.indices.length,
        type: 'SCALAR',
      });
      primitives.push({ attributes, indices: json.accessors.length - 1, material: material(mat) });
    }
    if (!primitives.length) return undefined;
    json.meshes.push({ name, primitives });
    return json.meshes.length - 1;
  };

  const addNode = (node: Node): number => {
    const gl: any = { name: node.name };
    const index = json.nodes.length;
    json.nodes.push(gl);
    if (node.translation) gl.translation = toGltf(node.translation);
    if (node.parts && node.parts.length) {
      const mi = meshFor(node.parts, node.name);
      if (mi !== undefined) gl.mesh = mi;
    }
    if (node.children && node.children.length) gl.children = node.children.map(addNode);
    return index;
  };
  addNode(root);

  if (ext.size) json.extensionsUsed = [...ext];
  json.buffers.push({ byteLength });

  const bin = new Uint8Array(byteLength);
  let off = 0;
  for (const c of chunks) {
    bin.set(c, off);
    off += c.byteLength;
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + bin.length + binPad;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  u8.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) u8[20 + jsonBytes.length + i] = 0x20;
  const binStart = 20 + jsonBytes.length + jsonPad;
  dv.setUint32(binStart, bin.length + binPad, true);
  dv.setUint32(binStart + 4, 0x004e4942, true); // 'BIN\0'
  u8.set(bin, binStart + 8);
  return out;
}
