// Texture atlases for procedural aircraft: chart registration, atlas packing, UV finalisation,
// procedural painting on a 2D canvas (base colour, occlusion/roughness/metallic and a height field
// turned into a normal map) and PNG encoding.
//
// In the browser textures are painted on an OffscreenCanvas and encoded to PNG asynchronously. In
// environments without a canvas (unit tests in Node) every texture becomes a tiny solid-colour PNG so
// the GLB still has valid UVs, images and samplers.

import type { V3 } from '../sim/math';
import { NO_CHART, type ChartRef, type GlbImage, type Mesh, type Node, type UV } from './gltf';

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface ChartSpec {
  ref: ChartRef;
  name: string;
  atlas: string;
  /** Fill the atlas rect anisotropically instead of keeping metres square. */
  stretch: boolean;
  /** Fixed rectangle in atlas pixels [x, y, w, h] (otherwise packed). */
  rect?: [number, number, number, number];
  /** Fixed chart-coordinate bounds (otherwise measured from the meshes). */
  bounds?: [number, number, number, number];
  margin: number;
  // Resolved:
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  px: number;
  py: number;
  pw: number;
  ph: number;
  /** Packed rotated by 90 degrees: chart v runs along atlas x, chart u along atlas y. */
  rot?: boolean;
}

export interface AtlasSpec {
  key: string;
  w: number;
  h: number;
  /** Resolution divisor for the ORM and normal maps. */
  detailDiv: number;
  charts: ChartSpec[];
}

/** Values written into the ORM texture: occlusion, roughness, metallic (0..1). */
export interface Surf {
  ao?: number;
  rough?: number;
  metal?: number;
}

const PAD = 6;

export class Charts {
  readonly atlases = new Map<string, AtlasSpec>();
  private list: ChartSpec[] = [];

  atlas(key: string, w: number, h: number, detailDiv = 1): void {
    this.atlases.set(key, { key, w, h, detailDiv, charts: [] });
  }

  /** Register a chart. `map` projects a body-frame point (and normal) into chart units (metres). */
  chart(atlas: string, name: string, map: (p: V3, n: V3) => UV, o: { stretch?: boolean; rect?: [number, number, number, number]; bounds?: [number, number, number, number]; margin?: number } = {}): ChartRef {
    const ref: ChartRef = { id: this.list.length, map };
    const spec: ChartSpec = { ref, name, atlas, stretch: !!o.stretch, rect: o.rect, bounds: o.bounds, margin: o.margin ?? 0.05, u0: 0, v0: 0, u1: 1, v1: 1, px: 0, py: 0, pw: 1, ph: 1 };
    this.list.push(spec);
    const a = this.atlases.get(atlas);
    if (!a) throw new Error(`unknown atlas ${atlas}`);
    a.charts.push(spec);
    return ref;
  }

  /** Chart id used by loft() for cylindrical charts that are not projections. */
  rawChart(atlas: string, name: string, o: { stretch?: boolean; rect?: [number, number, number, number]; bounds?: [number, number, number, number]; margin?: number } = {}): ChartRef {
    return this.chart(atlas, name, () => [0, 0], o);
  }

  get(name: string): ChartSpec {
    const c = this.list.find((s) => s.name === name);
    if (!c) throw new Error(`unknown chart ${name}`);
    return c;
  }

  /** Measure chart bounds from all meshes, pack the atlases and rewrite chart coordinates into UVs. */
  finalize(root: Node): void {
    const meshes: Mesh[] = [];
    const walk = (n: Node) => {
      n.parts?.forEach((p) => meshes.push(p.mesh));
      n.children?.forEach(walk);
    };
    walk(root);
    const b = this.list.map(() => [Infinity, Infinity, -Infinity, -Infinity]);
    for (const m of meshes) {
      for (let i = 0; i < m.charts.length; i++) {
        const c = m.charts[i];
        if (c === NO_CHART) continue;
        const u = m.uvs[i * 2], vv = m.uvs[i * 2 + 1];
        const bb = b[c];
        if (u < bb[0]) bb[0] = u;
        if (vv < bb[1]) bb[1] = vv;
        if (u > bb[2]) bb[2] = u;
        if (vv > bb[3]) bb[3] = vv;
      }
    }
    this.list.forEach((s, i) => {
      const bb = s.bounds ?? (Number.isFinite(b[i][0]) ? b[i] : [0, 0, 0.1, 0.1]);
      const mg = s.bounds ? 0 : s.margin;
      s.u0 = bb[0] - mg;
      s.v0 = bb[1] - mg;
      s.u1 = bb[2] + mg;
      s.v1 = bb[3] + mg;
    });
    for (const a of this.atlases.values()) pack(a);
    // Rewrite UVs (done on every mesh once; meshes are unique objects in the tree).
    const seen = new Set<Mesh>();
    for (const m of meshes) {
      if (seen.has(m)) continue;
      seen.add(m);
      for (let i = 0; i < m.charts.length; i++) {
        const c = m.charts[i];
        if (c === NO_CHART) continue;
        const s = this.list[c];
        const a = this.atlases.get(s.atlas)!;
        const u = m.uvs[i * 2], vv = m.uvs[i * 2 + 1];
        const fu = (u - s.u0) / (s.u1 - s.u0), fv = (vv - s.v0) / (s.v1 - s.v0);
        const px = s.rot ? s.px + fv * s.pw : s.px + fu * s.pw;
        const py = s.rot ? s.py + fu * s.ph : s.py + fv * s.ph;
        m.uvs[i * 2] = px / a.w;
        m.uvs[i * 2 + 1] = py / a.h;
      }
    }
  }
}

/** Shelf packing with a uniform pixels-per-metre density, maximised by bisection. */
function pack(a: AtlasSpec): void {
  const free = a.charts.filter((c) => !c.rect);
  for (const c of a.charts) {
    if (c.rect) [c.px, c.py, c.pw, c.ph] = c.rect;
  }
  if (!free.length) return;
  // Fixed rects occupy the top of the atlas; free charts go below them.
  const top = a.charts.filter((c) => c.rect).reduce((m, c) => Math.max(m, c.rect![1] + c.rect![3]), 0);
  const H = a.h - top;
  const tryPack = (d: number, commit: boolean): boolean => {
    const items = free
      .map((c) => {
        // Tall charts are packed lying down so shelves stay low.
        const cw = c.u1 - c.u0, ch = c.v1 - c.v0;
        const rot = !c.stretch && ch > cw * 1.25;
        return { c, rot, w: Math.ceil((rot ? ch : cw) * d) + PAD * 2, h: Math.ceil((rot ? cw : ch) * d) + PAD * 2 };
      })
      .sort((p, q) => q.h - p.h);
    let x = 0, y = 0, rowH = 0;
    for (const it of items) {
      if (it.w > a.w) return false;
      if (x + it.w > a.w) {
        y += rowH;
        x = 0;
        rowH = 0;
      }
      if (y + it.h > H) return false;
      if (commit) {
        it.c.px = x + PAD;
        it.c.py = top + y + PAD;
        it.c.pw = it.w - PAD * 2;
        it.c.ph = it.h - PAD * 2;
        it.c.rot = it.rot;
      }
      x += it.w;
      rowH = Math.max(rowH, it.h);
    }
    return true;
  };
  let lo = 1, hi = 4096;
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (tryPack(mid, false)) lo = mid;
    else hi = mid;
  }
  tryPack(lo, true);
  // Stretch charts that asked for it to fill their row slot horizontally is not needed for packed charts.
}

// ---------------------------------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------------------------------

export type Painter = (p: PaintContext) => void;

/** Canvas contexts for one atlas, with helpers to draw in chart coordinates (metres). */
export class PaintContext {
  constructor(
    readonly atlas: AtlasSpec,
    readonly color: Ctx,
    readonly orm: Ctx,
    readonly height: Ctx,
    private charts: Charts,
  ) {}

  /** Current chart scale (pixels per chart unit) in x and y on the colour canvas. */
  sx = 1;
  sy = 1;
  current: ChartSpec | null = null;
  private clipped = false;

  /** Select a chart: subsequent drawing on all canvases uses chart coordinates. */
  use(name: string): ChartSpec {
    const s = this.charts.get(name);
    this.current = s;
    // Pixels per chart unit along u (sx) and v (sy).
    this.sx = (s.rot ? s.ph : s.pw) / (s.u1 - s.u0);
    this.sy = (s.rot ? s.pw : s.ph) / (s.v1 - s.v0);
    // Clip to the chart's slot (plus padding) so artwork never bleeds into neighbouring charts.
    const set = (ctx: Ctx, div: number) => {
      if (this.clipped) ctx.restore();
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath();
      ctx.rect((s.px - PAD) / div, (s.py - PAD) / div, (s.pw + 2 * PAD) / div, (s.ph + 2 * PAD) / div);
      ctx.clip();
      if (s.rot) ctx.setTransform(0, this.sx / div, this.sy / div, 0, (s.px - s.v0 * this.sy) / div, (s.py - s.u0 * this.sx) / div);
      else ctx.setTransform(this.sx / div, 0, 0, this.sy / div, (s.px - s.u0 * this.sx) / div, (s.py - s.v0 * this.sy) / div);
    };
    set(this.color, 1);
    set(this.orm, this.atlas.detailDiv);
    set(this.height, this.atlas.detailDiv);
    this.clipped = true;
    return s;
  }

  /** Fill the whole current chart (plus padding) on every canvas. */
  fillChart(color: string, surf: Surf = {}, height = 0.5): void {
    const s = this.current!;
    const pu = PAD / this.sx, pv = PAD / this.sy;
    const r: [number, number, number, number] = [s.u0 - pu, s.v0 - pv, s.u1 - s.u0 + 2 * pu, s.v1 - s.v0 + 2 * pv];
    this.color.fillStyle = color;
    this.color.fillRect(...r);
    this.orm.fillStyle = ormStyle(surf);
    this.orm.fillRect(...r);
    this.height.fillStyle = grey(height);
    this.height.fillRect(...r);
  }

  /** Fill a path (built by `build` in chart coordinates) with colour and optional surface values. */
  fill(build: (c: Ctx) => void, color: string | null, surf?: Surf | null, height?: number | null): void {
    if (color) {
      this.color.beginPath();
      build(this.color);
      this.color.fillStyle = color;
      this.color.fill();
    }
    if (surf) {
      this.orm.beginPath();
      build(this.orm);
      this.orm.fillStyle = ormStyle(surf);
      this.orm.fill();
    }
    if (height !== undefined && height !== null) {
      this.height.beginPath();
      build(this.height);
      this.height.fillStyle = grey(height);
      this.height.fill();
    }
  }

  /** Stroke a path: colour line (alpha) and an optional groove in the height map. */
  stroke(build: (c: Ctx) => void, color: string | null, widthM: number, groove?: number, grooveWidthM?: number): void {
    if (color) {
      this.color.beginPath();
      build(this.color);
      this.color.strokeStyle = color;
      this.color.lineWidth = widthM;
      this.color.stroke();
    }
    if (groove !== undefined) {
      this.height.beginPath();
      build(this.height);
      this.height.strokeStyle = grey(groove);
      this.height.lineWidth = grooveWidthM ?? widthM;
      this.height.stroke();
    }
  }

  /** Panel line: subtle dark line in colour plus a groove in the height map. */
  panelLine(pts: [number, number][], strength = 1): void {
    const b = (c: Ctx) => {
      c.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    };
    const w = 1.1 / Math.min(this.sx, this.sy);
    this.stroke(b, `rgba(0,0,0,${0.16 * strength})`, w, 0.2, w * 1.4 * this.atlas.detailDiv);
  }

  /** Row of rivets along a line (height map only, tiny bumps). */
  rivets(a: [number, number], b: [number, number], spacing: number): void {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.floor(L / spacing);
    const r = 0.9 / Math.min(this.sx, this.sy) * this.atlas.detailDiv;
    this.height.fillStyle = grey(0.575);
    for (let i = 0; i <= n; i++) {
      const t = n ? i / n : 0;
      this.height.beginPath();
      this.height.arc(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r, 0, Math.PI * 2);
      this.height.fill();
    }
  }

  /**
   * Draw text in a local frame. `at` is the anchor (chart coords), `dir` the reading direction and
   * `down` the glyph-down direction, both in chart units per metre of text. Height in metres.
   */
  text(str: string, at: [number, number], dir: [number, number], down: [number, number], heightM: number, color: string, o: { font?: string; align?: CanvasTextAlign; weight?: string; italic?: boolean; outline?: string; outlineW?: number; spacing?: number } = {}): void {
    const ctx = this.color;
    ctx.save();
    // Text space: 100 units = heightM metres.
    const k = heightM / 100;
    ctx.transform(dir[0] * k, dir[1] * k, down[0] * k, down[1] * k, at[0], at[1]);
    ctx.font = `${o.italic ? 'italic ' : ''}${o.weight ?? '700'} 100px ${o.font ?? 'Arial, Helvetica, sans-serif'}`;
    ctx.textAlign = o.align ?? 'center';
    ctx.textBaseline = 'middle';
    if (o.spacing !== undefined && 'letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${o.spacing}px`;
    if (o.outline) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = o.outline;
      ctx.lineWidth = o.outlineW ?? 10;
      ctx.strokeText(str, 0, 0);
    }
    ctx.fillStyle = color;
    ctx.fillText(str, 0, 0);
    ctx.restore();
  }
}

export function css(c: readonly number[], a = 1): string {
  const f = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return `rgba(${f(c[0])},${f(c[1])},${f(c[2])},${a * (c[3] ?? 1)})`;
}

export function mix(a: readonly number[], b: readonly number[], t: number): [number, number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 1];
}

export function shade(c: readonly number[], k: number): [number, number, number, number] {
  return [c[0] * k, c[1] * k, c[2] * k, 1];
}

function grey(h: number): string {
  const g = Math.round(Math.max(0, Math.min(1, h)) * 255);
  return `rgb(${g},${g},${g})`;
}

function ormStyle(s: Surf): string {
  const f = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 255);
  return `rgb(${f(s.ao ?? 1)},${f(s.rough ?? 0.42)},${f(s.metal ?? 0.05)})`;
}

// ---------------------------------------------------------------------------------------------------
// Rendering atlases to images
// ---------------------------------------------------------------------------------------------------

export const canPaint = (): boolean => typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined';

function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * PNG encoding. The browser's own encoder (convertToBlob / toBlob) compresses hard and is slow for
 * large atlases (seconds for 4096x1024 on modest machines), so prefer raw pixels + the native
 * CompressionStream zlib deflater wrapped in PNG chunks; fall back to the canvas encoder.
 */
async function encode(c: OffscreenCanvas | HTMLCanvasElement): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      return await encodeFast(c);
    } catch {
      // fall through to the canvas encoder
    }
  }
  let blob: Blob;
  if ('convertToBlob' in c) blob = await c.convertToBlob({ type: 'image/png' });
  else blob = await new Promise<Blob>((res, rej) => (c as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function encodeFast(c: OffscreenCanvas | HTMLCanvasElement): Promise<Uint8Array> {
  const w = c.width, h = c.height;
  const px = (c.getContext('2d') as Ctx).getImageData(0, 0, w, h).data;
  // Opaque images are stored as RGB (colour type 2), others as RGBA (6). Filter type 0 per row.
  let opaque = true;
  for (let i = 3; i < px.length; i += 4) {
    if (px[i] !== 255) {
      opaque = false;
      break;
    }
  }
  const bpp = opaque ? 3 : 4;
  const stride = w * bpp + 1;
  const raw = new Uint8Array(h * stride);
  if (opaque) {
    for (let y = 0; y < h; y++) {
      let o = y * stride + 1, i = y * w * 4;
      for (let x = 0; x < w; x++, i += 4, o += 3) {
        raw[o] = px[i];
        raw[o + 1] = px[i + 1];
        raw[o + 2] = px[i + 2];
      }
    }
  } else {
    for (let y = 0; y < h; y++) raw.set(px.subarray(y * w * 4, (y + 1) * w * 4), y * stride + 1);
  }
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  void writer.write(raw);
  void writer.close();
  const z = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([8, opaque ? 2 : 6, 0, 0, 0], 8);
  return pngFile([pngChunk('IHDR', ihdr), pngChunk('IDAT', z), pngChunk('IEND', new Uint8Array(0))]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function pngFile(chunks: Uint8Array[]): Uint8Array {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  const out = new Uint8Array(8 + chunks.reduce((s, c) => s + c.length, 0));
  out.set(sig, 0);
  let o = 8;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Image keys for an atlas. */
export const texKeys = (atlas: string) => ({ color: `${atlas}_color`, orm: `${atlas}_orm`, normal: `${atlas}_normal` });

/**
 * Paint an atlas. The detail maps (ORM and normal) only depend on `detailPaint` and can be shared
 * between liveries via `detailCache`.
 */
export async function renderAtlas(
  charts: Charts,
  atlasKey: string,
  paint: Painter,
  images: Map<string, GlbImage>,
  detailCache?: Map<string, Promise<[Uint8Array, Uint8Array]>>,
  cacheKey?: string,
): Promise<void> {
  const a = charts.atlases.get(atlasKey)!;
  const keys = texKeys(atlasKey);
  const cColor = makeCanvas(a.w, a.h);
  const dw = Math.round(a.w / a.detailDiv), dh = Math.round(a.h / a.detailDiv);
  const cached = cacheKey ? detailCache?.get(cacheKey) : undefined;
  const cOrm = makeCanvas(cached ? 1 : dw, cached ? 1 : dh);
  const cHgt = makeCanvas(cached ? 1 : dw, cached ? 1 : dh);
  const get = (c: OffscreenCanvas | HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: false }) as Ctx;
  const ctx = new PaintContext(a, get(cColor), get(cOrm), get(cHgt), charts);
  paint(ctx);
  ctx.color.setTransform(1, 0, 0, 1, 0, 0);
  const colorP = encode(cColor);
  let detail: Promise<[Uint8Array, Uint8Array]>;
  if (cached) detail = cached;
  else {
    const normal = heightToNormal(cHgt, dw, dh, 2.2);
    detail = Promise.all([encode(cOrm), encode(normal)]);
    if (cacheKey && detailCache) detailCache.set(cacheKey, detail);
  }
  const [col, [orm, nrm]] = await Promise.all([colorP, detail]);
  images.set(keys.color, { bytes: col, mime: 'image/png' });
  images.set(keys.orm, { bytes: orm, mime: 'image/png' });
  images.set(keys.normal, { bytes: nrm, mime: 'image/png' });
}

/** Sobel normal map from a grey height canvas. */
function heightToNormal(src: OffscreenCanvas | HTMLCanvasElement, w: number, h: number, strength: number): OffscreenCanvas | HTMLCanvasElement {
  const sctx = src.getContext('2d') as Ctx;
  const data = sctx.getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d') as Ctx;
  const img = octx.createImageData(w, h);
  const o = img.data;
  const H = (x: number, y: number) => data[((y < 0 ? 0 : y >= h ? h - 1 : y) * w + (x < 0 ? 0 : x >= w ? w - 1 : x)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      // Tangent space: +x = +u, +y = -v (glTF/OpenGL convention: green points "up" the image).
      let nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      o[i] = Math.round((nx * 0.5 + 0.5) * 255);
      o[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      o[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      o[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Fallback: tiny solid-colour PNGs (no canvas available)
// ---------------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encode an RGBA image as PNG using uncompressed (stored) deflate blocks. */
export function encodePngStored(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const blocks: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length || i === 0; i += 65535) {
    const len = Math.min(65535, raw.length - i);
    const last = i + len >= raw.length ? 1 : 0;
    blocks.push(last, len & 0xff, len >> 8, ~len & 0xff, (~len >> 8) & 0xff);
    for (let k = 0; k < len; k++) blocks.push(raw[i + k]);
    if (last) break;
  }
  let a = 1, b = 0;
  for (let i = 0; i < raw.length; i++) {
    a = (a + raw[i]) % 65521;
    b = (b + a) % 65521;
  }
  const adler = ((b << 16) | a) >>> 0;
  blocks.push((adler >>> 24) & 0xff, (adler >>> 16) & 0xff, (adler >>> 8) & 0xff, adler & 0xff);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(blocks)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

export function solidPng(rgba: readonly number[]): Uint8Array {
  const px = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) for (let k = 0; k < 4; k++) px[i * 4 + k] = Math.round(Math.max(0, Math.min(1, rgba[k] ?? 1)) * 255);
  return encodePngStored(4, 4, px);
}

/** Fallback images for an atlas: solid base colour, default ORM, flat normal. */
export function fallbackAtlas(atlasKey: string, base: readonly number[], images: Map<string, GlbImage>): void {
  const k = texKeys(atlasKey);
  images.set(k.color, { bytes: solidPng([base[0], base[1], base[2], 1]), mime: 'image/png' });
  images.set(k.orm, { bytes: solidPng([1, 0.42, 0.05, 1]), mime: 'image/png' });
  images.set(k.normal, { bytes: solidPng([0.5, 0.5, 1, 1]), mime: 'image/png' });
}
