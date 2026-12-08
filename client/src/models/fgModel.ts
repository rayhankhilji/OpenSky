// Runtime for FlightGear models converted by scripts/ac2gltf (c172p.glb + c172p.anim.json).
//
// glTF axes: +X left, +Y up, +Z forward (metres, origin = FlightGear model origin = JSBSim VRP).
// Cesium's default glTF axis correction turns that into model X forward, Y left, Z up, so for an
// east-north-up frame with heading measured clockwise from north (0 = north):
//   modelMatrix = Transforms.headingPitchRollToFixedFrame(pos, new HeadingPitchRoll(heading - PI/2, pitch, roll))
// (see FgModel.enuModelMatrix). Animated nodes have identity rest transforms, so every animation
// writes its transform straight into ModelNode.matrix.
import * as Cesium from 'cesium';

export type PropValue = number | string | boolean | undefined | null;
/** Returns the current value of a FlightGear property path such as "/surface-positions/elevator-pos-norm". */
export type PropertyGetter = (path: string) => PropValue;

type Expr = [string, ...unknown[]];
interface ValueSpec {
  expr?: Expr;
  property?: string;
  const?: number;
  table?: [number, number][];
  factor?: number;
  offset?: number;
  min?: number;
  max?: number;
}
export interface FgAnimDef {
  type: 'rotate' | 'translate' | 'spin' | 'select' | 'range' | 'textranslate';
  fgType?: string;
  nodes: string[];
  meshNodes?: string[];
  objects: string[];
  value?: ValueSpec;
  axis?: number[];
  center?: number[];
  startDeg?: number;
  min?: number;
  max?: number;
  condition?: Expr;
  src: string;
}
export interface FgEyePoint {
  name: string;
  /** glTF model coordinates (X left, Y up, Z forward). */
  gltf: [number, number, number];
  /** FlightGear model coordinates (x aft, y right, z up). */
  fg: [number, number, number];
  pitchDeg: number;
  fovDeg: number;
}
export interface FgAnimFile {
  format: string;
  animations: FgAnimDef[];
  defaults: Record<string, number | string>;
  visibility: { interior: string[]; exterior: string[] };
  eyePoints: Record<string, FgEyePoint>;
}
export interface FgLivery {
  id: string;
  name: string;
  /** base texture (relative to the upstream Models dir) -> replacement file relative to liveries.json */
  textures: Record<string, string>;
  /** property values the livery sets (e.g. wheel fairings) */
  properties: Record<string, number>;
}
export interface FgLiveryFile {
  images: Record<string, number>;
  liveries: FgLivery[];
}

export interface FgModelOptions {
  /** URL of the .glb (default: /aircraft/c172p/c172p.glb). */
  url?: string;
  /** URL of the animation JSON (default: url with .glb replaced by .anim.json). */
  animUrl?: string;
  /** Livery id from liveries/liveries.json (e.g. "N35799"); omitted = default livery. */
  livery?: string;
  liveriesUrl?: string;
  /** Extra options passed to Cesium.Model.fromGltfAsync. */
  modelOptions?: Record<string, unknown>;
}

const DEG = Math.PI / 180;

/** Compiled animation (closures over precomputed constants). */
interface Runner {
  def: FgAnimDef;
  nodes: Cesium.ModelNode[];
  last: number;
  update(get: (p: string) => PropValue, dt: number, camDist: number): void;
}

export class FgModel {
  readonly model: Cesium.Model;
  readonly anim: FgAnimFile;
  /** Livery properties merged over the anim defaults. */
  readonly defaults: Record<string, number | string>;
  readonly skipped: Record<string, number> = {};
  private runners: Runner[] = [];
  private interiorNodes: Cesium.ModelNode[] = [];
  private exteriorNodes: Cesium.ModelNode[] = [];
  private interiorVisible = true;
  private exteriorVisible = true;
  private blobUrl: string | null = null;
  private scratch = new Cesium.Matrix4();
  private camScratch = new Cesium.Cartesian3();

  private constructor(model: Cesium.Model, anim: FgAnimFile, defaults: Record<string, number | string>, blobUrl: string | null) {
    this.model = model;
    this.anim = anim;
    this.defaults = defaults;
    this.blobUrl = blobUrl;
  }

  /** Load the model and its animation table. Resolves once the Cesium model is ready. */
  static async load(scene: Cesium.Scene, opts: FgModelOptions = {}): Promise<FgModel> {
    const url = opts.url ?? '/aircraft/c172p/c172p.glb';
    const animUrl = opts.animUrl ?? url.replace(/\.glb$/, '.anim.json');
    const anim = (await (await fetch(animUrl)).json()) as FgAnimFile;
    const defaults = { ...anim.defaults };
    let modelUrl = url;
    let blobUrl: string | null = null;
    if (opts.livery) {
      const livUrl = opts.liveriesUrl ?? new URL('liveries/liveries.json', new URL(url, location.href)).href;
      const liv = (await (await fetch(livUrl)).json()) as FgLiveryFile;
      const entry = liv.liveries.find((l) => l.id === opts.livery || l.name === opts.livery);
      if (entry) {
        const glb = new Uint8Array(await (await fetch(url)).arrayBuffer());
        const repl = new Map<number, { data: Uint8Array; mime: string }>();
        for (const [base, file] of Object.entries(entry.textures)) {
          const idx = liv.images[base];
          if (idx === undefined) continue;
          const data = new Uint8Array(await (await fetch(new URL(file, livUrl).href)).arrayBuffer());
          repl.set(idx, { data, mime: file.endsWith('.png') ? 'image/png' : 'image/jpeg' });
        }
        blobUrl = URL.createObjectURL(new Blob([patchGlbImages(glb, repl) as BlobPart], { type: 'model/gltf-binary' }));
        modelUrl = blobUrl;
        Object.assign(defaults, entry.properties);
      } else console.warn(`FgModel: unknown livery ${opts.livery}`);
    }
    const model = await Cesium.Model.fromGltfAsync({ url: modelUrl, scene, backFaceCulling: true, ...(opts.modelOptions ?? {}) } as never);
    scene.primitives.add(model);
    await new Promise<void>((res) => {
      if (model.ready) res();
      else model.readyEvent.addEventListener(() => res());
    });
    const fg = new FgModel(model, anim, defaults, blobUrl);
    fg.compile();
    return fg;
  }

  get modelMatrix(): Cesium.Matrix4 {
    return this.model.modelMatrix;
  }
  set modelMatrix(m: Cesium.Matrix4) {
    this.model.modelMatrix = m;
  }

  /**
   * modelMatrix for a position and attitude in the local east-north-up frame.
   * heading: radians clockwise from north (0 = north); pitch: nose up +; roll: right wing down +.
   */
  static enuModelMatrix(position: Cesium.Cartesian3, heading: number, pitch: number, roll: number, result = new Cesium.Matrix4()): Cesium.Matrix4 {
    return Cesium.Transforms.headingPitchRollToFixedFrame(position, new Cesium.HeadingPitchRoll(heading - Math.PI / 2, pitch, roll), Cesium.Ellipsoid.WGS84, undefined, result);
  }

  /** Show/hide the cabin (panel, instruments, seats, yokes, pedals, interior glass...). */
  setInteriorVisible(v: boolean): void {
    if (v === this.interiorVisible) return;
    this.interiorVisible = v;
    for (const n of this.interiorNodes) n.show = v;
  }
  /** Show/hide the outside skin (fuselage, wings, tail, gear, prop, exterior glass...). */
  setExteriorVisible(v: boolean): void {
    if (v === this.exteriorVisible) return;
    this.exteriorVisible = v;
    for (const n of this.exteriorNodes) n.show = v;
  }

  /**
   * Apply all animations. `get` returns property values (undefined -> anim default -> 0).
   * dt (seconds) drives spin animations; the camera position drives range (LOD) animations.
   */
  update(get: PropertyGetter, dt = 0, cameraPositionWC?: Cesium.Cartesian3): void {
    const defaults = this.defaults;
    const lookup = (p: string): PropValue => {
      const v = get(p);
      return v === undefined || v === null ? (defaults[p] ?? 0) : v;
    };
    let camDist = 0;
    if (cameraPositionWC) {
      const o = Cesium.Matrix4.getTranslation(this.model.modelMatrix, this.camScratch);
      camDist = Cesium.Cartesian3.distance(o, cameraPositionWC);
    }
    for (const r of this.runners) r.update(lookup, dt, camDist);
  }

  destroy(scene?: Cesium.Scene): void {
    if (scene) scene.primitives.remove(this.model);
    else if (!this.model.isDestroyed()) this.model.destroy();
    if (this.blobUrl) URL.revokeObjectURL(this.blobUrl);
  }

  // -------------------------------------------------------------------------------------------
  private node(name: string): Cesium.ModelNode | undefined {
    try {
      return this.model.getNode(name) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private compile(): void {
    const nodesOf = (names: string[]) => names.map((n) => this.node(n)).filter((n): n is Cesium.ModelNode => !!n);
    this.interiorNodes = nodesOf(this.anim.visibility.interior);
    this.exteriorNodes = nodesOf(this.anim.visibility.exterior);
    const m = this.scratch;
    for (const def of this.anim.animations) {
      const nodes = nodesOf(def.nodes);
      if (!nodes.length) continue;
      const cond = def.condition ? compileCond(def.condition) : null;
      switch (def.type) {
        case 'rotate': {
          const val = compileValue(def.value!);
          const [ax, ay, az] = def.axis!;
          const [cx, cy, cz] = def.center ?? [0, 0, 0];
          this.runners.push({
            def, nodes, last: NaN,
            update(get) {
              if (cond && !cond(get)) return;
              const v = val(get);
              if (v === this.last) return;
              this.last = v;
              setRotation(m, ax, ay, az, cx, cy, cz, v * DEG);
              for (const n of nodes) n.matrix = m;
            },
          });
          break;
        }
        case 'translate': {
          const val = compileValue(def.value!);
          const [ax, ay, az] = def.axis!;
          this.runners.push({
            def, nodes, last: NaN,
            update(get) {
              if (cond && !cond(get)) return;
              const v = val(get);
              if (v === this.last) return;
              this.last = v;
              Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY, m);
              const w = m as unknown as number[];
              w[12] = ax * v;
              w[13] = ay * v;
              w[14] = az * v;
              for (const n of nodes) n.matrix = m;
            },
          });
          break;
        }
        case 'spin': {
          const rpm = compileValue(def.value!);
          const [ax, ay, az] = def.axis!;
          const [cx, cy, cz] = def.center ?? [0, 0, 0];
          let angle = def.startDeg ?? 0;
          this.runners.push({
            def, nodes, last: NaN,
            update(get, dt) {
              if (cond && !cond(get)) return;
              angle = (angle + rpm(get) * 6 * dt) % 360;
              if (angle === this.last) return;
              this.last = angle;
              setRotation(m, ax, ay, az, cx, cy, cz, angle * DEG);
              for (const n of nodes) n.matrix = m;
            },
          });
          break;
        }
        case 'select': {
          const c = cond ?? (() => true);
          this.runners.push({
            def, nodes, last: NaN,
            update(get) {
              const v = c(get) ? 1 : 0;
              if (v === this.last) return;
              this.last = v;
              for (const n of nodes) n.show = v === 1;
            },
          });
          break;
        }
        case 'range': {
          const lo = def.min ?? 0, hi = def.max ?? Infinity;
          this.runners.push({
            def, nodes, last: NaN,
            update(_get, _dt, camDist) {
              const v = camDist >= lo && camDist <= hi ? 1 : 0;
              if (v === this.last) return;
              this.last = v;
              for (const n of nodes) n.show = v === 1;
            },
          });
          break;
        }
        default:
          // textranslate (digit drums of the radios/clock/hobbs) needs per-primitive texture
          // transforms, which Cesium.Model cannot change at runtime: not applied.
          this.skipped[def.type] = (this.skipped[def.type] ?? 0) + 1;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
/** Right-handed rotation by `a` radians about unit axis (ax,ay,az) through (cx,cy,cz); column-major. */
function setRotation(mat: Cesium.Matrix4, ax: number, ay: number, az: number, cx: number, cy: number, cz: number, a: number): void {
  const m = mat as unknown as number[];
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  const r00 = t * ax * ax + c, r01 = t * ax * ay - s * az, r02 = t * ax * az + s * ay;
  const r10 = t * ax * ay + s * az, r11 = t * ay * ay + c, r12 = t * ay * az - s * ax;
  const r20 = t * ax * az - s * ay, r21 = t * ay * az + s * ax, r22 = t * az * az + c;
  m[0] = r00; m[1] = r10; m[2] = r20; m[3] = 0;
  m[4] = r01; m[5] = r11; m[6] = r21; m[7] = 0;
  m[8] = r02; m[9] = r12; m[10] = r22; m[11] = 0;
  m[12] = cx - (r00 * cx + r01 * cy + r02 * cz);
  m[13] = cy - (r10 * cx + r11 * cy + r12 * cz);
  m[14] = cz - (r20 * cx + r21 * cy + r22 * cz);
  m[15] = 1;
}

type Getter = (p: string) => PropValue;
const num = (v: PropValue): number => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined || v === null || v === '' ? 0 : Number(v) || 0);

function interp(table: [number, number][], x: number): number {
  const n = table.length;
  if (!n) return 0;
  if (x <= table[0][0]) return table[0][1];
  if (x >= table[n - 1][0]) return table[n - 1][1];
  for (let i = 1; i < n; i++) {
    const [x1, y1] = table[i];
    if (x <= x1) {
      const [x0, y0] = table[i - 1];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return table[n - 1][1];
}

function compileValue(v: ValueSpec): (get: Getter) => number {
  if (v.expr) return compileExpr(v.expr);
  const p = v.property;
  const input = p ? (get: Getter) => num(get(p)) : () => v.const ?? 0;
  if (v.table) {
    const t = v.table;
    return (get) => interp(t, input(get));
  }
  const f = v.factor ?? 1, o = v.offset ?? 0;
  const lo = v.min ?? -Infinity, hi = v.max ?? Infinity;
  return (get) => Math.min(hi, Math.max(lo, input(get) * f + o));
}

function compileExpr(e: Expr): (get: Getter) => number {
  const [op, ...a] = e;
  const sub = () => a.map((x) => compileExpr(x as Expr));
  switch (op) {
    case 'prop': {
      const p = a[0] as string;
      return (get) => num(get(p));
    }
    case 'const': {
      const c = num(a[0] as number);
      return () => c;
    }
    case 'sum': { const f = sub(); return (g) => f.reduce((s, h) => s + h(g), 0); }
    case 'product': { const f = sub(); return (g) => f.reduce((s, h) => s * h(g), 1); }
    case 'dif': { const f = sub(); return (g) => f.slice(1).reduce((s, h) => s - h(g), f[0] ? f[0](g) : 0); }
    case 'div': { const [x, y] = sub(); return (g) => x(g) / y(g); }
    case 'mod': { const [x, y] = sub(); return (g) => x(g) % y(g); }
    case 'pow': { const [x, y] = sub(); return (g) => Math.pow(x(g), y(g)); }
    case 'atan2': { const [x, y] = sub(); return (g) => Math.atan2(x(g), y(g)); }
    case 'min': { const f = sub(); return (g) => Math.min(...f.map((h) => h(g))); }
    case 'max': { const f = sub(); return (g) => Math.max(...f.map((h) => h(g))); }
    case 'clip': {
      const x = compileExpr(a[0] as Expr);
      const lo = a[1] as number, hi = a[2] as number;
      return (g) => Math.min(hi, Math.max(lo, x(g)));
    }
    case 'table': {
      const x = compileExpr(a[0] as Expr);
      const t = a[1] as [number, number][];
      return (g) => interp(t, x(g));
    }
    default: {
      const fn: Record<string, (x: number) => number> = {
        abs: Math.abs, sqr: (x) => x * x, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos,
        atan: Math.atan, floor: Math.floor, ceil: Math.ceil, deg2rad: (x) => x * DEG, rad2deg: (x) => x / DEG, exp: Math.exp, log: Math.log,
        log10: Math.log10, neg: (x) => -x,
      };
      const f = fn[op];
      if (!f) return () => 0;
      const x = compileExpr(a[0] as Expr);
      return (g) => f(x(g));
    }
  }
}

function compileOperand(e: Expr): (get: Getter) => PropValue {
  if (e[0] === 'prop') {
    const p = e[1] as string;
    return (g) => g(p);
  }
  if (e[0] === 'const') {
    const c = e[1] as number | string;
    return () => c;
  }
  return compileExpr(e);
}

function compileCond(c: Expr): (get: Getter) => boolean {
  const [op, ...a] = c;
  switch (op) {
    case 'and': { const f = a.map((x) => compileCond(x as Expr)); return (g) => f.every((h) => h(g)); }
    case 'or': { const f = a.map((x) => compileCond(x as Expr)); return (g) => f.some((h) => h(g)); }
    case 'not': { const f = compileCond(a[0] as Expr); return (g) => !f(g); }
    case 'prop': {
      const p = a[0] as string;
      return (g) => {
        const v = g(p);
        return typeof v === 'string' ? v !== '' && v !== 'false' && v !== '0' : num(v) !== 0;
      };
    }
    case 'const': return () => num(a[0] as number) !== 0;
    default: {
      const l = compileOperand(a[0] as Expr), r = compileOperand(a[1] as Expr);
      const cmp = (x: PropValue, y: PropValue): number => {
        if (typeof x === 'string' || typeof y === 'string') {
          const xs = String(x ?? ''), ys = String(y ?? '');
          const xn = Number(xs), yn = Number(ys);
          if (xs !== '' && ys !== '' && Number.isFinite(xn) && Number.isFinite(yn)) return xn - yn;
          return xs < ys ? -1 : xs > ys ? 1 : 0;
        }
        return num(x) - num(y);
      };
      switch (op) {
        case 'eq': return (g) => cmp(l(g), r(g)) === 0;
        case 'ne': return (g) => cmp(l(g), r(g)) !== 0;
        case 'lt': return (g) => cmp(l(g), r(g)) < 0;
        case 'le': return (g) => cmp(l(g), r(g)) <= 0;
        case 'gt': return (g) => cmp(l(g), r(g)) > 0;
        case 'ge': return (g) => cmp(l(g), r(g)) >= 0;
      }
      return () => false;
    }
  }
}

/** Replace embedded images of a GLB (by image index); new image bytes are appended to the BIN chunk. */
export function patchGlbImages(glb: Uint8Array, repl: Map<number, { data: Uint8Array; mime: string }>): Uint8Array {
  if (!repl.size) return glb;
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const binLen = dv.getUint32(20 + jsonLen, true);
  const parts: Uint8Array[] = [glb.subarray(binStart, binStart + binLen)];
  let len = binLen;
  for (const [idx, { data, mime }] of repl) {
    const pad = (4 - (len % 4)) % 4;
    if (pad) {
      parts.push(new Uint8Array(pad));
      len += pad;
    }
    json.bufferViews.push({ buffer: 0, byteOffset: len, byteLength: data.byteLength });
    json.images[idx] = { ...json.images[idx], bufferView: json.bufferViews.length - 1, mimeType: mime };
    parts.push(data);
    len += data.byteLength;
  }
  const pad = (4 - (len % 4)) % 4;
  if (pad) {
    parts.push(new Uint8Array(pad));
    len += pad;
  }
  json.buffers[0].byteLength = len;
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (jsonBytes.length % 4)) % 4;
  if (jpad) {
    const t = new Uint8Array(jsonBytes.length + jpad).fill(0x20);
    t.set(jsonBytes);
    jsonBytes = t;
  }
  const total = 12 + 8 + jsonBytes.length + 8 + len;
  const out = new Uint8Array(total);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, total, true);
  o.setUint32(12, jsonBytes.length, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  o.setUint32(20 + jsonBytes.length, len, true);
  o.setUint32(24 + jsonBytes.length, 0x004e4942, true);
  let p = 28 + jsonBytes.length;
  for (const part of parts) {
    out.set(part, p);
    p += part.byteLength;
  }
  return out;
}
