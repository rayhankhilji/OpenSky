// Procedural geometry kit for the cockpit interiors.
//
// Cockpits are authored in a local "cabin" frame that is convenient for modelling with Three.js
// primitives: x = right, y = up, z = aft (towards the pilot's back), origin on the aircraft centre
// line at the pilot's eye station and eye height. `cabinToBody()` gives the matrix that places that
// frame into the aircraft body frame (x forward, y right, z down).
//
// `Kit` keeps a transform stack and batches every static part by material, so a cockpit made of a
// few thousand primitives renders with a handful of draw calls. Moving parts (yokes, levers) are
// built with `kit.sub()`, which returns a child kit rooted at a Group the caller animates.

import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  CylinderGeometry,
  Euler,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  LinearSRGBColorSpace,
  Material,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type ColorRepresentation,
  type Texture,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Vec3 = [number, number, number];
export const D2R = Math.PI / 180;

/** Matrix taking cabin-frame coordinates (x right, y up, z aft) into the body frame, origin at `origin` (body frame). */
export function cabinToBody(origin: { x: number; y: number; z: number }): Matrix4 {
  // Columns: images of cabin x, y, z axes in body frame.
  return new Matrix4().set(
    0, 0, -1, origin.x,
    1, 0, 0, origin.y,
    0, -1, 0, origin.z,
    0, 0, 0, 1,
  );
}

const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpV = new Vector3();
const tmpS = new Vector3();

export function trs(pos?: Vec3, rotDeg?: Vec3, scale?: Vec3, out = new Matrix4()): Matrix4 {
  tmpE.set((rotDeg?.[0] ?? 0) * D2R, (rotDeg?.[1] ?? 0) * D2R, (rotDeg?.[2] ?? 0) * D2R, 'YXZ');
  tmpQ.setFromEuler(tmpE);
  tmpV.set(pos?.[0] ?? 0, pos?.[1] ?? 0, pos?.[2] ?? 0);
  tmpS.set(scale?.[0] ?? 1, scale?.[1] ?? 1, scale?.[2] ?? 1);
  return out.compose(tmpV, tmpQ, tmpS);
}

/** Geometry cache keyed by shape parameters (primitives are cloned when transformed). */
const geoCache = new Map<string, BufferGeometry>();
function cached(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}

export class Kit {
  readonly root: Group;
  private stack: Matrix4[] = [new Matrix4()];
  private parts = new Map<Material, BufferGeometry[]>();
  private kids: Kit[] = [];
  castShadow = true;
  receiveShadow = true;

  constructor(root = new Group()) {
    this.root = root;
  }

  get m(): Matrix4 {
    return this.stack[this.stack.length - 1];
  }

  push(pos?: Vec3, rotDeg?: Vec3, scale?: Vec3): this {
    this.stack.push(this.m.clone().multiply(trs(pos, rotDeg, scale, tmpM)));
    return this;
  }

  pop(): this {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  /** Run `fn` inside a pushed transform. */
  at(pos: Vec3 | undefined, rotDeg: Vec3 | undefined, fn: () => void, scale?: Vec3): this {
    this.push(pos, rotDeg, scale);
    fn();
    return this.pop();
  }

  /** Add a geometry (not consumed) transformed by the current stack and a local transform. */
  add(geom: BufferGeometry, mat: Material, pos?: Vec3, rotDeg?: Vec3, scale?: Vec3): this {
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    g.applyMatrix4(this.m.clone().multiply(trs(pos, rotDeg, scale, tmpM)));
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (!g.attributes.uv) {
      const n = g.attributes.position.count;
      g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(n * 2), 2));
    }
    g.clearGroups();
    let arr = this.parts.get(mat);
    if (!arr) this.parts.set(mat, (arr = []));
    arr.push(g);
    return this;
  }

  /** Add a standalone mesh (not batched), e.g. for textured faces. */
  mesh(geom: BufferGeometry, mat: Material | Material[], pos?: Vec3, rotDeg?: Vec3, scale?: Vec3): Mesh {
    const m = new Mesh(geom, mat);
    m.matrixAutoUpdate = false;
    m.matrix.copy(this.m).multiply(trs(pos, rotDeg, scale, tmpM));
    m.castShadow = false;
    m.receiveShadow = this.receiveShadow;
    this.root.add(m);
    return m;
  }

  /** Child kit rooted at a Group placed at the current transform (* local); animate `kit.root`. */
  sub(pos?: Vec3, rotDeg?: Vec3): Kit {
    const g = new Group();
    const m = this.m.clone().multiply(trs(pos, rotDeg, undefined, tmpM));
    m.decompose(g.position, g.quaternion, g.scale);
    this.root.add(g);
    const k = new Kit(g);
    k.castShadow = this.castShadow;
    k.receiveShadow = this.receiveShadow;
    this.kids.push(k);
    return k;
  }

  // ---------------------------------------------------------------------------------------------
  // Primitives (all sizes in metres, rotations in degrees, YXZ order).
  // ---------------------------------------------------------------------------------------------

  box(mat: Material, size: Vec3, pos?: Vec3, rot?: Vec3): this {
    return this.add(cached(`b`, () => new BoxGeometry(1, 1, 1)), mat, pos, rot, size);
  }

  /** Rounded box; radius is clamped to half the smallest side. */
  rbox(mat: Material, size: Vec3, radius: number, pos?: Vec3, rot?: Vec3, seg = 2): this {
    const r = Math.min(radius, size[0] / 2 - 1e-4, size[1] / 2 - 1e-4, size[2] / 2 - 1e-4);
    const key = `rb${size.map((s) => s.toFixed(4)).join(',')}:${r.toFixed(4)}:${seg}`;
    return this.add(cached(key, () => new RoundedBoxGeometry(size[0], size[1], size[2], seg, Math.max(r, 1e-4))), mat, pos, rot);
  }

  /** Cylinder along local y. */
  cyl(mat: Material, rTop: number, rBot: number, h: number, pos?: Vec3, rot?: Vec3, seg = 20, open = false): this {
    const key = `c${rTop}:${rBot}:${h}:${seg}:${open}`;
    return this.add(cached(key, () => new CylinderGeometry(rTop, rBot, h, seg, 1, open)), mat, pos, rot);
  }

  /** Cylinder whose axis faces the pilot (local z); handy for knobs and bezels on a panel. */
  zcyl(mat: Material, r: number, depth: number, pos?: Vec3, rot?: Vec3, seg = 24, rBack?: number): this {
    this.push(pos, rot);
    this.cyl(mat, r, rBack ?? r, depth, [0, 0, 0], [90, 0, 0], seg);
    return this.pop();
  }

  sphere(mat: Material, r: number, pos?: Vec3, scale?: Vec3, seg = 16): this {
    return this.add(cached(`s${seg}`, () => new SphereGeometry(1, seg, Math.max(6, seg >> 1))), mat, pos, undefined, scale ? [r * scale[0], r * scale[1], r * scale[2]] : [r, r, r]);
  }

  torus(mat: Material, R: number, r: number, pos?: Vec3, rot?: Vec3, arc = Math.PI * 2, seg = 32): this {
    const key = `t${R}:${r}:${arc}:${seg}`;
    return this.add(cached(key, () => new TorusGeometry(R, r, 8, seg, arc)), mat, pos, rot);
  }

  /** Lathe around local y from a profile of [radius, y] points. */
  lathe(mat: Material, profile: [number, number][], pos?: Vec3, rot?: Vec3, seg = 24): this {
    const key = `l${JSON.stringify(profile)}:${seg}`;
    return this.add(cached(key, () => new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), seg)), mat, pos, rot);
  }

  /** Tube through points (Catmull-Rom). */
  tube(mat: Material, pts: Vec3[], r: number, seg = 24, radial = 10, closed = false, tension = 0.5): this {
    const curve = new CatmullRomCurve3(pts.map((p) => new Vector3(p[0], p[1], p[2])), closed, 'catmullrom', tension);
    const g = new TubeGeometry(curve, seg, r, radial, closed);
    this.add(g, mat);
    g.dispose();
    return this;
  }

  /** Straight rod between two points. */
  rod(mat: Material, a: Vec3, b: Vec3, r: number, seg = 10, rB?: number): this {
    const va = new Vector3(...a), vb = new Vector3(...b);
    const len = va.distanceTo(vb);
    const mid = va.clone().add(vb).multiplyScalar(0.5);
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), vb.clone().sub(va).normalize());
    const m = new Matrix4().compose(mid, q, new Vector3(1, 1, 1));
    const g = new CylinderGeometry(rB ?? r, r, len, seg, 1, false);
    g.applyMatrix4(m);
    this.add(g, mat);
    g.dispose();
    return this;
  }

  /** Extruded 2D shape (x right, y up), extruded towards +z by depth (front face at z=depth). */
  extrude(mat: Material, shape: Shape, depth: number, pos?: Vec3, rot?: Vec3, bevel = 0, curveSegments = 16): this {
    const g = new ExtrudeGeometry(shape, {
      depth: Math.max(1e-4, depth - bevel * 2),
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments,
    });
    if (bevel > 0) g.translate(0, 0, bevel);
    this.add(g, mat, pos, rot);
    g.dispose();
    return this;
  }

  /**
   * A skin between two outlines (same point count), e.g. a sidewall or a curved headliner.
   * Each outline is a list of points; quads are built between consecutive points of the two rows.
   */
  loft(mat: Material, rows: Vec3[][], closed = false): this {
    const pos: number[] = [];
    const uv: number[] = [];
    for (let r = 0; r < rows.length - 1; r++) {
      const a = rows[r], b = rows[r + 1];
      const n = a.length;
      const segs = closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % n;
        const p = [a[i], a[j], b[j], b[i]];
        const t = [[i / segs, r / (rows.length - 1)], [(i + 1) / segs, r / (rows.length - 1)], [(i + 1) / segs, (r + 1) / (rows.length - 1)], [i / segs, (r + 1) / (rows.length - 1)]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          pos.push(...p[k]);
          uv.push(...t[k]);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    this.add(g, mat);
    g.dispose();
    return this;
  }

  /** Flat quad from 4 corners (counter-clockwise when seen from the front). */
  quad(mat: Material, a: Vec3, b: Vec3, c: Vec3, d: Vec3, doubleSided = false): this {
    this.loft(mat, [[a, b], [d, c]]);
    if (doubleSided) this.loft(mat, [[b, a], [c, d]]);
    return this;
  }

  /** Merge batched parts and return the root group. */
  finish(): Group {
    for (const [mat, geoms] of this.parts) {
      const merged = mergeGeometries(geoms, false);
      for (const g of geoms) g.dispose();
      if (!merged) continue;
      const mesh = new Mesh(merged, mat);
      const transparent = (mat as MeshStandardMaterial).transparent;
      mesh.castShadow = this.castShadow && !transparent && !(mat as { userData: { noShadow?: boolean } }).userData.noShadow;
      mesh.receiveShadow = this.receiveShadow && !transparent;
      if (transparent) mesh.renderOrder = 5;
      this.root.add(mesh);
    }
    this.parts.clear();
    for (const k of this.kids) k.finish();
    this.kids = [];
    return this.root;
  }
}

// -------------------------------------------------------------------------------------------------
// Shapes
// -------------------------------------------------------------------------------------------------

export function roundRectShape(w: number, h: number, r: number, cx = 0, cy = 0): Shape {
  const s = new Shape();
  const x = cx - w / 2, y = cy - h / 2;
  r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function polyShape(pts: [number, number][]): Shape {
  const s = new Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

export type Hole = { kind: 'circle'; x: number; y: number; r: number } | { kind: 'rect'; x: number; y: number; w: number; h: number; r?: number };

export function addHoles(shape: Shape, holes: Hole[]): Shape {
  for (const h of holes) {
    if (h.kind === 'circle') {
      const p = new Shape();
      p.absarc(h.x, h.y, h.r, 0, Math.PI * 2, true);
      shape.holes.push(p);
    } else {
      const rr = roundRectShape(h.w, h.h, h.r ?? 0.002, h.x, h.y);
      // Holes must wind opposite to the outline.
      const pts = rr.getPoints(4).reverse();
      shape.holes.push(new Shape(pts));
    }
  }
  return shape;
}

// -------------------------------------------------------------------------------------------------
// Materials & textures
// -------------------------------------------------------------------------------------------------

export function std(color: ColorRepresentation, roughness = 0.6, metalness = 0, extra: Partial<MeshStandardMaterial> = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color, roughness, metalness });
  Object.assign(m, extra);
  return m;
}

export function glassMat(tint: ColorRepresentation = 0xbfd8e6, opacity = 0.07): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({
    color: tint,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity,
    depthWrite: false,
    envMapIntensity: 0.6,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
  });
  m.userData.noShadow = true;
  return m;
}

let noiseTex: CanvasTexture | null = null;
/** Tileable fine noise, used as a bump / roughness map for crinkle paint and fabric. */
export function noiseTexture(): CanvasTexture {
  if (noiseTex) return noiseTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(256, 256);
  let s = 1234567;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 256 * 256; i++) {
    const v = 150 + rnd() * 70;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  noiseTex = new CanvasTexture(c);
  noiseTex.wrapS = noiseTex.wrapT = RepeatWrapping;
  noiseTex.repeat.set(6, 6);
  noiseTex.colorSpace = LinearSRGBColorSpace;
  return noiseTex;
}

/** A canvas texture helper: `draw` paints it once; call `tex.needsUpdate = true` after redraws. */
export function canvasTexture(w: number, h: number, draw?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; tex: CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (draw) draw(ctx, w, h);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return { canvas, ctx, tex };
}

/** Quad facing +z of size w x h with a texture (map + emissive glow). */
export function texturedPlane(w: number, h: number): PlaneGeometry {
  return new PlaneGeometry(w, h);
}

export function discGeometry(r: number, seg = 48): CircleGeometry {
  return new CircleGeometry(r, seg);
}

export function setEmissive(mat: MeshStandardMaterial, tex: Texture | null, color: ColorRepresentation, intensity: number): void {
  mat.emissiveMap = tex;
  mat.emissive.set(color);
  mat.emissiveIntensity = intensity;
}
