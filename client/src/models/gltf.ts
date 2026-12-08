// Minimal procedural mesh toolkit and binary glTF (GLB) writer.
//
// Geometry is authored in the aircraft body frame (x forward, y right, z down, metres, origin at
// the centre of gravity) so it lines up exactly with the flight model. At export time positions are
// mapped into glTF's convention (+Z forward, +Y up, +X left), which Cesium then turns into its own
// model frame (X forward, Y left, Z up).

import { vadd, vcross, vdot, vlen, vnorm, vscale, vsub, type V3 } from '../sim/math';

export type RGBA = [number, number, number, number];

export interface Material {
  name: string;
  color: RGBA;
  metallic?: number;
  roughness?: number;
  emissive?: [number, number, number];
  doubleSided?: boolean;
  blend?: boolean;
  /** Use per-vertex colours (multiplied with `color`). */
  vertexColors?: boolean;
  unlit?: boolean;
}

export class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  addVertex(p: V3, n: V3, c: RGBA = [1, 1, 1, 1]): number {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(c[0], c[1], c[2], c[3]);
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
    const vn = vadd(vadd(this.normal(a), this.normal(b)), this.normal(c));
    if (vdot(fn, vn) < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  append(other: Mesh): this {
    const base = this.vertexCount;
    this.positions.push(...other.positions);
    this.normals.push(...other.normals);
    this.colors.push(...other.colors);
    for (const i of other.indices) this.indices.push(i + base);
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

  /** Mirror across the body x-z plane (y -> -y), producing the other side of a symmetric part. */
  mirrored(): Mesh {
    const m = new Mesh();
    m.positions = this.positions.map((v, i) => (i % 3 === 1 ? -v : v));
    m.normals = this.normals.map((v, i) => (i % 3 === 1 ? -v : v));
    m.colors = [...this.colors];
    for (let i = 0; i < this.indices.length; i += 3) m.indices.push(this.indices[i], this.indices[i + 2], this.indices[i + 1]);
    return m;
  }
}

export type ColorFn = (p: V3) => RGBA;

/**
 * Builds a smooth surface from a grid of points rows[i][j]. Rows wrap around (closed loop in j) when
 * `wrap` is true. Normals point away from each row's centroid, which is correct for tubes and wings.
 */
export function gridSurface(rows: V3[][], wrap: boolean, color?: ColorFn, flat = false): Mesh {
  const m = new Mesh();
  const nr = rows.length;
  const nc = rows[0].length;
  const idx: number[][] = [];
  const centroids = rows.map((r) => vscale(r.reduce((s, p) => vadd(s, p), { x: 0, y: 0, z: 0 }), 1 / r.length));
  const centre = vscale(centroids.reduce((s, p) => vadd(s, p), { x: 0, y: 0, z: 0 }), 1 / centroids.length);
  for (let i = 0; i < nr; i++) {
    idx.push([]);
    for (let j = 0; j < nc; j++) {
      const p = rows[i][j];
      const jp = wrap ? (j + 1) % nc : Math.min(j + 1, nc - 1);
      const jm = wrap ? (j - 1 + nc) % nc : Math.max(j - 1, 0);
      const ip = Math.min(i + 1, nr - 1);
      const im = Math.max(i - 1, 0);
      const du = vsub(rows[i][jp], rows[i][jm]);
      let dv = vsub(rows[ip][j], rows[im][j]);
      if (vlen(dv) < 1e-9) dv = vsub(centroids[ip], centroids[im]);
      let n = vnorm(vcross(du, dv));
      let out = vsub(p, centroids[i]);
      if (vlen(out) < 1e-9) out = vsub(p, centre);
      if (vlen(n) < 1e-9) n = vnorm(out);
      if (vlen(n) < 1e-9) n = { x: 0, y: 0, z: -1 };
      if (vdot(n, out) < 0) n = vscale(n, -1);
      idx[i].push(m.addVertex(p, n, color ? color(p) : undefined));
    }
  }
  if (flat) return flatten(m, rows, wrap, color);
  for (let i = 0; i < nr - 1; i++) {
    const cols = wrap ? nc : nc - 1;
    for (let j = 0; j < cols; j++) {
      const j1 = (j + 1) % nc;
      const a = idx[i][j], b = idx[i][j1], c = idx[i + 1][j1], d = idx[i + 1][j];
      if (vlen(vsub(m.vertex(a), m.vertex(b))) > 1e-7) m.tri(a, b, c);
      if (vlen(vsub(m.vertex(c), m.vertex(d))) > 1e-7) m.tri(a, c, d);
    }
  }
  return m;
}

function flatten(smooth: Mesh, rows: V3[][], wrap: boolean, color?: ColorFn): Mesh {
  const m = new Mesh();
  const nr = rows.length, nc = rows[0].length;
  const cols = wrap ? nc : nc - 1;
  for (let i = 0; i < nr - 1; i++) {
    for (let j = 0; j < cols; j++) {
      const j1 = (j + 1) % nc;
      const quad = [rows[i][j], rows[i][j1], rows[i + 1][j1], rows[i + 1][j]];
      const ref = smooth.normal(i * nc + j);
      let n = vnorm(vcross(vsub(quad[2], quad[0]), vsub(quad[3], quad[1])));
      if (vlen(n) < 1e-9) continue;
      if (vdot(n, ref) < 0) n = vscale(n, -1);
      const ids = quad.map((p) => m.addVertex(p, n, color ? color(p) : undefined));
      m.tri(ids[0], ids[1], ids[2]);
      m.tri(ids[0], ids[2], ids[3]);
    }
  }
  return m;
}

/** Flat cap closing a ring of points (fan from the centroid). `normalHint` picks the outward side. */
export function cap(ring: V3[], normalHint: V3, color?: ColorFn): Mesh {
  const m = new Mesh();
  const c = vscale(ring.reduce((s, p) => vadd(s, p), { x: 0, y: 0, z: 0 }), 1 / ring.length);
  const n = vnorm(normalHint);
  const ci = m.addVertex(c, n, color ? color(c) : undefined);
  const ids = ring.map((p) => m.addVertex(p, n, color ? color(p) : undefined));
  for (let i = 0; i < ids.length; i++) m.tri(ci, ids[i], ids[(i + 1) % ids.length]);
  return m;
}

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
}

/** Lofted body (fuselage, nacelle, canopy) through cross-section stations ordered nose -> tail. */
export function loft(stations: Station[], segments: number, color?: ColorFn, opts: { yOffset?: number; arc?: [number, number] } = {}): Mesh {
  const rows: V3[][] = [];
  const [a0, a1] = opts.arc ?? [0, Math.PI * 2];
  const full = !opts.arc;
  for (const s of stations) {
    const row: V3[] = [];
    const e = s.e ?? 2;
    const n = full ? segments : segments + 1;
    for (let j = 0; j < n; j++) {
      const t = a0 + ((a1 - a0) * j) / (full ? segments : segments);
      const c = Math.cos(t), sn = Math.sin(t);
      const cy = Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
      const sz = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e);
      // t = 0 -> right side, t = PI/2 -> bottom (z down), t = -PI/2 -> top.
      const r = sz < 0 ? s.top : s.bot;
      row.push({ x: s.x, y: (opts.yOffset ?? 0) + s.w * cy, z: s.z + r * sz });
    }
    rows.push(row);
  }
  return gridSurface(rows, full, color);
}

export interface WingSpec {
  /** Leading edge points at root and tip. */
  rootLE: V3;
  tipLE: V3;
  rootChord: number;
  tipChord: number;
  /** Thickness/chord ratio. */
  thickness: number;
  /** Fraction of chord covered [start, end]: e.g. [0, 0.75] for the fixed part, [0.75, 1] for a flap. */
  chordRange?: [number, number];
  /** Unit vector the thickness is measured along (wing "up"), body frame. Default -z. */
  normal?: V3;
  /** Direction from leading to trailing edge. Default -x. */
  chordDir?: V3;
  /** Camber as a fraction of chord. */
  camber?: number;
  spanSegments?: number;
  chordSegments?: number;
  /** Close the root end too (for surfaces that do not meet a fuselage). */
  capRoot?: boolean;
  capTip?: boolean;
}

/** NACA 4-digit half thickness at chord fraction x for t/c = 1. */
function nacaT(x: number): number {
  return 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x * x * x - 0.1036 * x * x * x * x);
}

/** Lifting surface with an airfoil cross-section, tapered and swept between root and tip. */
export function wing(spec: WingSpec, color?: ColorFn): Mesh {
  const [c0, c1] = spec.chordRange ?? [0, 1];
  const nrm = spec.normal ?? { x: 0, y: 0, z: -1 };
  const chordDir = spec.chordDir ?? { x: -1, y: 0, z: 0 };
  const ns = spec.spanSegments ?? 6;
  const nc = spec.chordSegments ?? 12;
  const camber = spec.camber ?? 0;
  // Chord samples, clustered near the leading edge.
  const xs: number[] = [];
  for (let i = 0; i <= nc; i++) {
    const t = i / nc;
    const u = c0 === 0 ? (1 - Math.cos((t * Math.PI) / 2)) : t;
    xs.push(c0 + (c1 - c0) * u);
  }
  const rows: V3[][] = [];
  for (let s = 0; s <= ns; s++) {
    const f = s / ns;
    const le = { x: spec.rootLE.x + (spec.tipLE.x - spec.rootLE.x) * f, y: spec.rootLE.y + (spec.tipLE.y - spec.rootLE.y) * f, z: spec.rootLE.z + (spec.tipLE.z - spec.rootLE.z) * f };
    const chord = spec.rootChord + (spec.tipChord - spec.rootChord) * f;
    const row: V3[] = [];
    // Upper surface from trailing side to leading side, then lower surface back.
    const upper: V3[] = [];
    const lower: V3[] = [];
    for (const x of xs) {
      const t = nacaT(Math.max(x, 1e-4)) * spec.thickness * chord;
      const cam = camber * chord * 4 * x * (1 - x);
      const base = vadd(le, vscale(chordDir, x * chord));
      upper.push(vadd(base, vscale(nrm, cam + t)));
      lower.push(vadd(base, vscale(nrm, cam - t)));
    }
    for (let i = upper.length - 1; i >= 0; i--) row.push(upper[i]);
    for (let i = c0 === 0 ? 1 : 0; i < lower.length; i++) row.push(lower[i]);
    rows.push(row);
  }
  const m = gridSurface(rows, true, color);
  const spanDir = vnorm(vsub(spec.tipLE, spec.rootLE));
  if (spec.capTip !== false) m.append(cap(rows[rows.length - 1], spanDir, color));
  if (spec.capRoot) m.append(cap(rows[0], vscale(spanDir, -1), color));
  return m;
}

/** Cylinder between two points. */
export function cylinder(p0: V3, p1: V3, r0: number, r1 = r0, segments = 12, caps = true, color?: ColorFn): Mesh {
  const axis = vnorm(vsub(p1, p0));
  const ref = Math.abs(axis.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const u = vnorm(vcross(axis, ref));
  const v = vcross(axis, u);
  const ring = (c: V3, r: number) => {
    const out: V3[] = [];
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      out.push(vadd(c, vadd(vscale(u, Math.cos(t) * r), vscale(v, Math.sin(t) * r))));
    }
    return out;
  };
  const a = ring(p0, r0), b = ring(p1, r1);
  const m = gridSurface([a, b], true, color);
  if (caps) {
    if (r0 > 0) m.append(cap(a, vscale(axis, -1), color));
    if (r1 > 0) m.append(cap(b, axis, color));
  }
  return m;
}

/** Wheel: a short fat cylinder along the body y axis, centred at c. */
export function wheel(c: V3, radius: number, width: number, segments = 18): Mesh {
  const hw = width / 2;
  const rows: V3[][] = [];
  const profile: [number, number][] = [
    [-hw * 0.6, radius * 0.45],
    [-hw, radius * 0.8],
    [-hw * 0.9, radius * 0.97],
    [-hw * 0.5, radius],
    [hw * 0.5, radius],
    [hw * 0.9, radius * 0.97],
    [hw, radius * 0.8],
    [hw * 0.6, radius * 0.45],
  ];
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    rows.push(profile.map(([y, r]) => ({ x: c.x + Math.cos(t) * r, y: c.y + y, z: c.z + Math.sin(t) * r })));
  }
  rows.push(rows[0]);
  const m = gridSurface(rows, false);
  // Hub faces.
  m.append(cap(rows.slice(0, segments).map((r) => r[0]), { x: 0, y: -1, z: 0 }));
  m.append(cap(rows.slice(0, segments).map((r) => r[r.length - 1]), { x: 0, y: 1, z: 0 }));
  return m;
}

/** Axis-aligned box. */
export function box(c: V3, size: V3, color?: ColorFn): Mesh {
  const m = new Mesh();
  const h = vscale(size, 0.5);
  const faces: [V3, V3, V3][] = [
    [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    [{ x: -1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }],
    [{ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }],
    [{ x: 0, y: -1, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }],
    [{ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }],
    [{ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }],
  ];
  for (const [n, u, v] of faces) {
    const fc = { x: c.x + n.x * h.x, y: c.y + n.y * h.y, z: c.z + n.z * h.z };
    const su = { x: u.x * h.x, y: u.y * h.y, z: u.z * h.z };
    const sv = { x: v.x * h.x, y: v.y * h.y, z: v.z * h.z };
    const pts = [
      vsub(vsub(fc, su), sv),
      vsub(vadd(fc, su), sv),
      vadd(vadd(fc, su), sv),
      vadd(vsub(fc, su), sv),
    ];
    const ids = pts.map((p) => m.addVertex(p, n, color ? color(p) : undefined));
    m.tri(ids[0], ids[1], ids[2]);
    m.tri(ids[0], ids[2], ids[3]);
  }
  return m;
}

/** Ellipsoid / sphere. */
export function ellipsoid(c: V3, r: V3, seg = 12, color?: ColorFn): Mesh {
  const rows: V3[][] = [];
  for (let i = 0; i <= seg; i++) {
    const phi = (i / seg) * Math.PI; // from +x tip to -x tip
    const row: V3[] = [];
    for (let j = 0; j < seg * 2; j++) {
      const t = (j / (seg * 2)) * Math.PI * 2;
      row.push({
        x: c.x + r.x * Math.cos(phi),
        y: c.y + r.y * Math.sin(phi) * Math.cos(t),
        z: c.z + r.z * Math.sin(phi) * Math.sin(t),
      });
    }
    rows.push(row);
  }
  return gridSurface(rows, true, color);
}

/** Flat disc in the body y-z plane (propeller blur), double sided. */
export function disc(c: V3, radius: number, inner = 0, seg = 32): Mesh {
  const m = new Mesh();
  for (const side of [1, -1]) {
    const n = { x: side, y: 0, z: 0 };
    const ids: number[] = [];
    const idsIn: number[] = [];
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * Math.PI * 2;
      ids.push(m.addVertex({ x: c.x + side * 0.001, y: c.y + Math.cos(t) * radius, z: c.z + Math.sin(t) * radius }, n));
      idsIn.push(m.addVertex({ x: c.x + side * 0.001, y: c.y + Math.cos(t) * inner, z: c.z + Math.sin(t) * inner }, n));
    }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      m.tri(idsIn[i], ids[i], ids[j]);
      m.tri(idsIn[i], ids[j], idsIn[j]);
    }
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

/** Body frame (x fwd, y right, z down) -> glTF (X left, Y up, Z forward). */
export const toGltf = (v: V3): [number, number, number] => [-v.y, -v.z, v.x];

export function buildGlb(root: Node): ArrayBuffer {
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
  const chunks: ArrayBuffer[] = [];
  let byteLength = 0;
  const matIndex = new Map<string, number>();
  let needsUnlit = false;

  const addView = (data: ArrayBufferView, target: number): number => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(new ArrayBuffer(pad));
      byteLength += pad;
    }
    const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    json.bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: data.byteLength, target });
    chunks.push(buf);
    byteLength += data.byteLength;
    return json.bufferViews.length - 1;
  };

  const material = (m: Material): number => {
    const existing = matIndex.get(m.name);
    if (existing !== undefined) return existing;
    const mat: any = {
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        metallicFactor: m.metallic ?? 0.1,
        roughnessFactor: m.roughness ?? 0.5,
      },
      doubleSided: !!m.doubleSided,
    };
    if (m.emissive) mat.emissiveFactor = m.emissive;
    if (m.blend) mat.alphaMode = 'BLEND';
    if (m.unlit) {
      mat.extensions = { KHR_materials_unlit: {} };
      needsUnlit = true;
    }
    json.materials.push(mat);
    matIndex.set(m.name, json.materials.length - 1);
    return json.materials.length - 1;
  };

  const meshFor = (parts: Part[], name: string): number => {
    const primitives: any[] = [];
    for (const part of parts) {
      const mesh = part.mesh;
      if (!mesh.indices.length) continue;
      const n = mesh.vertexCount;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < n; i++) {
        const p = toGltf(mesh.vertex(i));
        const q = toGltf(mesh.normal(i));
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
      if (part.material.vertexColors) {
        const col = new Float32Array(mesh.colors);
        json.accessors.push({ bufferView: addView(col, 34962), componentType: 5126, count: n, type: 'VEC4' });
        attributes.COLOR_0 = json.accessors.length - 1;
      }
      const idx = n > 65535 ? new Uint32Array(mesh.indices) : new Uint16Array(mesh.indices);
      json.accessors.push({
        bufferView: addView(idx, 34963),
        componentType: n > 65535 ? 5125 : 5123,
        count: mesh.indices.length,
        type: 'SCALAR',
      });
      primitives.push({ attributes, indices: json.accessors.length - 1, material: material(part.material) });
    }
    json.meshes.push({ name, primitives });
    return json.meshes.length - 1;
  };

  const addNode = (node: Node): number => {
    const gl: any = { name: node.name };
    const index = json.nodes.length;
    json.nodes.push(gl);
    if (node.translation) gl.translation = toGltf(node.translation);
    if (node.parts && node.parts.length) gl.mesh = meshFor(node.parts, node.name);
    if (node.children && node.children.length) gl.children = node.children.map(addNode);
    return index;
  };
  addNode(root);

  if (needsUnlit) json.extensionsUsed = ['KHR_materials_unlit'];
  json.buffers.push({ byteLength });

  const bin = new Uint8Array(byteLength);
  let off = 0;
  for (const c of chunks) {
    bin.set(new Uint8Array(c), off);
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

