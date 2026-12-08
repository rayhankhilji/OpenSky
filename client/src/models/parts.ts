// Shared building blocks for the procedural aircraft: model builder, materials, lifting surfaces with
// articulated control surfaces, landing gear, wheels, propellers, lights and small details.

import { vadd, vcross, vdot, vlen, vnorm, vscale, vsub, type V3 } from '../sim/math';
import {
  airfoilPoint,
  box,
  disc,
  ellipsoid,
  hingePoint,
  lathe,
  loft,
  Mesh,
  panel,
  plate,
  project,
  roundTip,
  tube,
  v,
  vlerp3,
  type ChartRef,
  type Material,
  type Node,
  type Part,
  type ProfilePoint,
  type RGBA,
  type Section,
  type Station,
} from './gltf';
import { Charts, texKeys, type Painter } from './paint';

export type ArticulationKind =
  | 'elevator'
  | 'aileronL'
  | 'aileronR'
  | 'rudder'
  | 'flap'
  | 'flaperonL'
  | 'flaperonR'
  | 'spoiler'
  | 'stabL'
  | 'stabR'
  | 'prop'
  | 'gear'
  | 'oleo'
  | 'wheel'
  | 'steer';

export interface Articulation {
  node: string;
  kind: ArticulationKind;
  /** Hinge point in the parent node's frame (body axes). */
  hinge: V3;
  /** Hinge axis (body axes, unit). Positive rotation moves a trailing edge down / rudder right. */
  axis: V3;
  /** Radians per unit of the driving value. */
  scale: number;
  gearIndex?: number;
  /** For gear legs: retraction angle (rad) about `axis`. */
  retract?: number;
  /** For gear legs: strut compression is animated by a child 'oleo' node instead of the whole leg. */
  oleo?: boolean;
}

export interface Livery {
  id: string;
  name: string;
  primary: RGBA;
  secondary: RGBA;
  base: RGBA;
  /** Paint scheme family used by the procedural painter. */
  scheme: 'cheatline' | 'swoosh' | 'belly' | 'sweep' | 'band' | 'dark' | 'military';
  /** Short registration suffix (two letters). */
  reg: string;
}

export interface BuiltModel {
  glb: ArrayBuffer;
  articulations: Articulation[];
  /** Nodes shown only at high prop RPM (blur disc) and only at low RPM (blades). */
  propBlur?: string;
  propBlades?: string;
  afterburner?: string;
  strobes: string[];
  beacons: string[];
  /** Node names hidden in the cockpit view (translucent parts that would fill the view from the seat). */
  cockpitHide: string[];
  /** Build statistics. */
  stats?: { triangles: number; buildMs: number; textured: boolean };
}

export const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------------

const mat = (name: string, color: RGBA, o: Partial<Material> = {}): Material => ({ name, color, metallic: 0, roughness: 0.5, ...o });

export function materials(l: Livery) {
  const solidPaint = (name: string, c: RGBA): Material => mat(name, c, { metallic: 0.05, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.08 });
  return {
    /** Textured livery paint for an atlas. */
    paint: (atlas: string, o: Partial<Material> = {}): Material => {
      const k = texKeys(atlas);
      return mat(`paint_${atlas}`, [1, 1, 1, 1], {
        metallic: 1,
        roughness: 1,
        baseColorTexture: k.color,
        ormTexture: k.orm,
        normalTexture: k.normal,
        normalScale: 0.6,
        clearcoat: 0.55,
        clearcoatRoughness: 0.07,
        ...o,
      });
    },
    primary: solidPaint('livPrimary', l.primary),
    secondary: solidPaint('livSecondary', l.secondary),
    base: solidPaint('livBase', l.base),
    white: solidPaint('white', [0.92, 0.92, 0.92, 1]),
    greyPaint: solidPaint('greyPaint', [0.6, 0.62, 0.65, 1]),
    gearPaint: mat('gearPaint', [0.8, 0.81, 0.82, 1], { metallic: 0.15, roughness: 0.42 }),
    metal: mat('metal', [0.8, 0.81, 0.83, 1], { metallic: 1, roughness: 0.3 }),
    polished: mat('polished', [0.93, 0.93, 0.95, 1], { metallic: 1, roughness: 0.13 }),
    chrome: mat('chrome', [0.96, 0.96, 0.97, 1], { metallic: 1, roughness: 0.07 }),
    darkMetal: mat('darkMetal', [0.2, 0.2, 0.21, 1], { metallic: 0.85, roughness: 0.48 }),
    burnt: mat('burnt', [0.32, 0.28, 0.25, 1], { metallic: 0.85, roughness: 0.55 }),
    engineGrey: mat('engineGrey', [0.42, 0.43, 0.45, 1], { metallic: 0.6, roughness: 0.5 }),
    titanium: mat('titanium', [0.55, 0.56, 0.58, 1], { metallic: 1, roughness: 0.35 }),
    tyre: mat('tyre', [0.035, 0.035, 0.037, 1], { metallic: 0, roughness: 0.86 }),
    hub: mat('hub', [0.72, 0.73, 0.75, 1], { metallic: 0.7, roughness: 0.32 }),
    black: mat('black', [0.018, 0.018, 0.02, 1], { metallic: 0.1, roughness: 0.62 }),
    matte: mat('matte', [0.06, 0.06, 0.065, 1], { metallic: 0, roughness: 0.75 }),
    interior: mat('interior', [0.13, 0.13, 0.14, 1], { metallic: 0, roughness: 0.82 }),
    seat: mat('seat', [0.2, 0.21, 0.24, 1], { metallic: 0, roughness: 0.85 }),
    flight: mat('flightSuit', [0.32, 0.34, 0.27, 1], { metallic: 0, roughness: 0.9 }),
    helmet: mat('helmet', [0.85, 0.85, 0.82, 1], { metallic: 0.1, roughness: 0.35, clearcoat: 0.6 }),
    visor: mat('visor', [0.12, 0.09, 0.03, 1], { metallic: 1, roughness: 0.05 }),
    /** Transparent canopy glass (one-sided). */
    canopy: mat('canopy', [0.16, 0.19, 0.22, 0.3], { metallic: 0.0, roughness: 0.03, blend: true }),
    /** Opaque dark glass (windows on a solid body). */
    glass: mat('glass', [0.025, 0.03, 0.036, 1], { metallic: 0.0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 }),
    lens: mat('lens', [0.8, 0.85, 0.9, 0.35], { metallic: 0, roughness: 0.05, blend: true }),
    navRed: mat('navRed', [1, 0.08, 0.04, 1], { emissive: [1, 0.05, 0.02], unlit: true }),
    navGreen: mat('navGreen', [0.1, 1, 0.35, 1], { emissive: [0.05, 1, 0.25], unlit: true }),
    navWhite: mat('navWhite', [1, 1, 1, 1], { emissive: [1, 1, 1], unlit: true }),
    landing: mat('landingLight', [0.95, 0.95, 0.9, 1], { metallic: 1, roughness: 0.05, emissive: [0.3, 0.3, 0.28] }),
    propBlur: mat('propBlur', [1, 1, 1, 1], { blend: true, doubleSided: true, roughness: 0.9, metallic: 0, baseColorTexture: texKeys('prop').color }),
    propBlade: mat('propBlade', [0.05, 0.05, 0.055, 1], { metallic: 0.2, roughness: 0.55 }),
    propTip: mat('propTip', [0.95, 0.75, 0.05, 1], { metallic: 0, roughness: 0.5 }),
    flame: mat('flame', [1, 0.55, 0.22, 0.7], { emissive: [1, 0.5, 0.18], unlit: true, blend: true, doubleSided: true }),
    flameCore: mat('flameCore', [0.75, 0.82, 1, 0.55], { emissive: [0.7, 0.8, 1], unlit: true, blend: true, doubleSided: true }),
  };
}
export type Mats = ReturnType<typeof materials>;

// ---------------------------------------------------------------------------------------------------
// Model builder
// ---------------------------------------------------------------------------------------------------

export class ModelBuilder {
  readonly charts = new Charts();
  readonly nodes: Node[] = [];
  readonly fixed: Part[] = [];
  readonly out: BuiltModel = { glb: new ArrayBuffer(0), articulations: [], strobes: [], beacons: [], cockpitHide: [] };
  readonly painters = new Map<string, Painter>();
  readonly M: Mats;

  constructor(
    readonly name: string,
    readonly livery: Livery,
  ) {
    this.M = materials(livery);
    // Propeller blur texture (every model gets the atlas so loading code can treat all alike).
    this.charts.atlas('prop', 256, 256);
  }

  add(mesh: Mesh, material: Material): void {
    this.fixed.push({ mesh, material });
  }

  node(n: Node): Node {
    this.nodes.push(n);
    return n;
  }

  art(a: Articulation): void {
    this.out.articulations.push(a);
  }

  root(): Node {
    return { name: this.name, children: [{ name: 'airframe', parts: this.fixed }, ...this.nodes] };
  }
}

// ---------------------------------------------------------------------------------------------------
// Lifting surfaces
// ---------------------------------------------------------------------------------------------------

export interface SurfacePiece {
  /** Chord range [c0, c1]. */
  range: [number, number];
  kind?: ArticulationKind;
  name?: string;
  /** Max deflection (rad) per unit input. */
  max?: number;
  /** Hinge line offset from the default (mid-thickness at c0), in body axes, e.g. Fowler flap pivots. */
  hingeOffset?: V3;
  /** Extra meshes (body frame) carried by the moving surface. */
  extras?: Part[];
  /** Override material. */
  material?: Material;
}

export interface SurfaceBay {
  a: Section;
  b: Section;
  pieces: SurfacePiece[];
  capRoot?: boolean;
  capTip?: boolean;
}

export interface SurfaceOptions {
  material: Material;
  upper?: ChartRef;
  lower?: ChartRef;
  chordSeg?: number;
  /** Rudder-like surfaces: hinge axis forced to point up (-z) instead of right (+y). */
  vertical?: boolean;
  /** Mirror to the left side (y -> -y); moving surfaces are named with _R / _L suffixes. */
  mirror?: boolean;
}

/**
 * Build a lifting surface from spanwise bays of chordwise pieces. Moving pieces become nodes; pieces
 * with the same name in several bays form one surface hinged on the line from the first bay's root to
 * the last bay's tip.
 */
export function liftingSurface(B: ModelBuilder, bays: SurfaceBay[], o: SurfaceOptions): void {
  const sides = o.mirror ? [1, -1] : [1];
  for (const side of sides) {
    const moving = new Map<string, { pc: SurfacePiece; a: Section; b: Section; meshes: Mesh[]; material: Material }>();
    for (const bay of bays) {
      for (const pc of bay.pieces) {
        const m = panel(bay.a, bay.b, { range: pc.range, chordSeg: o.chordSeg ?? 14, capRoot: bay.capRoot ?? true, capTip: bay.capTip ?? true, upper: o.upper, lower: o.lower });
        const mesh = side < 0 ? m.mirrored() : m;
        const material = pc.material ?? o.material;
        if (!pc.kind) {
          B.add(mesh, material);
          continue;
        }
        const key = pc.name ?? `${pc.kind}_${moving.size}`;
        const e = moving.get(key);
        if (e) {
          e.meshes.push(mesh);
          e.b = bay.b;
        } else moving.set(key, { pc, a: bay.a, b: bay.b, meshes: [mesh], material });
      }
    }
    for (const [key, e] of moving) {
      const pc = e.pc;
      const off = pc.hingeOffset ?? v(0, 0, 0);
      let ha = vadd(hingePoint(e.a, pc.range[0]), off), hb = vadd(hingePoint(e.b, pc.range[0]), off);
      if (side < 0) {
        ha = { ...ha, y: -ha.y };
        hb = { ...hb, y: -hb.y };
      }
      const hinge = vscale(vadd(ha, hb), 0.5);
      let axis = vnorm(vsub(hb, ha));
      if (o.vertical) {
        if (axis.z > 0) axis = vscale(axis, -1);
      } else if (axis.y < 0) axis = vscale(axis, -1);
      const suffix = o.mirror ? (side > 0 ? '_R' : '_L') : '';
      const name = key + suffix;
      let kind = pc.kind!;
      if (o.mirror && side < 0) {
        if (kind === 'aileronR') kind = 'aileronL';
        else if (kind === 'flaperonR') kind = 'flaperonL';
        else if (kind === 'stabR') kind = 'stabL';
      }
      const merged = new Mesh();
      e.meshes.forEach((m) => merged.append(m));
      const parts: Part[] = [{ mesh: merged.translate(vscale(hinge, -1)), material: e.material }];
      for (const ex of pc.extras ?? []) {
        const em = side < 0 ? ex.mesh.mirrored() : ex.mesh.clone();
        parts.push({ mesh: em.translate(vscale(hinge, -1)), material: ex.material });
      }
      B.node({ name, translation: hinge, parts });
      B.art({ node: name, kind, hinge, axis, scale: pc.max ?? 0.35 });
    }
  }
}

/** Section helper. */
export function sec(le: V3, chord: number, t: number, o: Partial<Section> = {}): Section {
  return { le, chord, t, ...o };
}

/** Interpolate two sections. */
export function lerpSec(a: Section, b: Section, f: number): Section {
  return {
    ...a,
    le: vlerp3(a.le, b.le, f),
    chord: a.chord + (b.chord - a.chord) * f,
    t: a.t + (b.t - a.t) * f,
    twist: (a.twist ?? 0) + ((b.twist ?? 0) - (a.twist ?? 0)) * f,
    camber: (a.camber ?? 0) + ((b.camber ?? 0) - (a.camber ?? 0)) * f,
  };
}

/** Thin plate following the upper surface of a bay between chord fractions (spoilers, panels). */
export function surfacePlate(a: Section, b: Section, c0: number, c1: number, lift: number, thick: number, chart?: ChartRef, n = 4): Mesh {
  const rowsTop: V3[][] = [];
  for (const s of [a, b]) {
    const row: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const x = c0 + ((c1 - c0) * i) / n;
      const p = airfoilPoint(s, x, 1);
      const q = airfoilPoint(s, x, -1);
      const up = vnorm(vsub(p, q));
      row.push(vadd(p, vscale(up, lift)));
    }
    rowsTop.push(row);
  }
  const m = new Mesh();
  // Top face and a thin underside + rim (closed thin slab).
  const down = (p: V3, s: Section, x: number) => {
    const q = airfoilPoint(s, x, -1);
    const up = vnorm(vsub(airfoilPoint(s, x, 1), q));
    return vsub(p, vscale(up, thick));
  };
  const top = rowsTop;
  const bot = [top[0].map((p, i) => down(p, a, c0 + ((c1 - c0) * i) / n)), top[1].map((p, i) => down(p, b, c0 + ((c1 - c0) * i) / n))];
  const addGrid = (g: V3[][], flip: boolean) => {
    const ids = g.map((r) => r.map((p) => {
      const nn = vnorm(vcross(vsub(g[1][0], g[0][0]), vsub(r[Math.min(n, 1)], r[0])));
      return m.addVertex(p, flip ? vscale(nn, -1) : nn, chart ? chart.map(p, nn) : undefined, chart?.id);
    }));
    for (let i = 0; i < n; i++) m.quad(ids[0][i], ids[0][i + 1], ids[1][i + 1], ids[1][i]);
  };
  // Orient: top normal should point along section up.
  const upRef = vnorm(vsub(airfoilPoint(a, (c0 + c1) / 2, 1), airfoilPoint(a, (c0 + c1) / 2, -1)));
  const tn = vnorm(vcross(vsub(top[1][0], top[0][0]), vsub(top[0][1], top[0][0])));
  const flipTop = vdot(tn, upRef) < 0;
  addGrid(top, flipTop);
  addGrid(bot, !flipTop);
  // Rim.
  const rim = (p0: V3, p1: V3, q1: V3, q0: V3) => {
    const c = vscale(vadd(vadd(p0, p1), vadd(q0, q1)), 0.25);
    let nn = vnorm(vcross(vsub(p1, p0), vsub(q0, p0)));
    const mid = vscale(vadd(top[0][n >> 1], top[1][n >> 1]), 0.5);
    if (vdot(nn, vsub(c, mid)) < 0) nn = vscale(nn, -1);
    const ids = [p0, p1, q1, q0].map((p) => m.addVertex(p, nn, chart ? chart.map(p, nn) : undefined, chart?.id));
    m.quad(ids[0], ids[1], ids[2], ids[3]);
  };
  rim(top[0][0], top[1][0], bot[1][0], bot[0][0]);
  rim(top[0][n], top[1][n], bot[1][n], bot[0][n]);
  for (let i = 0; i < n; i++) {
    rim(top[0][i], top[0][i + 1], bot[0][i + 1], bot[0][i]);
    rim(top[1][i], top[1][i + 1], bot[1][i + 1], bot[1][i]);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------------
// Wheels & landing gear
// ---------------------------------------------------------------------------------------------------

/** Tyre and hub centred at the origin, axle along body y. */
export function wheelParts(M: Mats, R: number, width: number, o: { hubMat?: Material; seg?: number; rimFrac?: number } = {}): Part[] {
  const hw = width / 2;
  const seg = o.seg ?? 28;
  const rr = R * (o.rimFrac ?? 0.58);
  const tyre = lathe(
    [
      [hw * 0.78, rr],
      [hw * 0.96, rr * 1.12],
      [hw, R * 0.8],
      [hw * 0.93, R * 0.94],
      [hw * 0.7, R * 0.995],
      [hw * 0.3, R],
      [-hw * 0.3, R],
      [-hw * 0.7, R * 0.995],
      [-hw * 0.93, R * 0.94],
      [-hw, R * 0.8],
      [-hw * 0.96, rr * 1.12],
      [-hw * 0.78, rr],
    ],
    { axis: v(0, 1, 0), seg },
  );
  const hubFace = (s: number): ProfilePoint[] => {
    // Outer face of the hub on side s (+1 / -1): dish from rim to centre with a raised cap.
    const pts: [number, number][] = [
      [s * hw * 0.78, rr],
      [s * hw * 0.82, rr * 0.92],
      [s * hw * 0.62, rr * 0.82],
      [s * hw * 0.55, rr * 0.45],
      [s * hw * 0.7, rr * 0.32],
      [s * hw * 0.74, rr * 0.18],
      [s * hw * 0.74, 0],
    ];
    // Solid on the left: the +y face is walked from the axis outwards, the -y face inwards.
    return s > 0 ? pts.reverse() : pts;
  };
  const hub = lathe(hubFace(1), { axis: v(0, 1, 0), seg });
  hub.append(lathe(hubFace(-1), { axis: v(0, 1, 0), seg }));
  // Lug bolts.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    for (const s of [1, -1]) {
      const c = v(Math.cos(a) * rr * 0.3, s * hw * 0.72, Math.sin(a) * rr * 0.3);
      hub.append(tube(c, vadd(c, v(0, s * hw * 0.07, 0)), rr * 0.045, rr * 0.045, 6));
    }
  }
  return [
    { mesh: tyre, material: M.tyre },
    { mesh: hub, material: o.hubMat ?? M.hub },
  ];
}

export interface GearSpec {
  index: number;
  /** Retraction pivot (body). */
  hinge: V3;
  wheels: V3[];
  radius: number;
  width: number;
  /** Strut style. */
  style: 'oleo' | 'spring' | 'tail';
  strutR: number;
  /** Oleo piston length visible when extended (m). */
  pistonLen?: number;
  steer?: boolean;
  retractAxis?: V3;
  retract?: number;
  /** Wheel fairing (spat) material. */
  pant?: Material;
  /** Extra parts on the leg (body frame; carried by the retracting node). */
  legParts?: Part[];
  /** Extra parts on the oleo / steering part (body frame). */
  lowerParts?: Part[];
  strutMat?: Material;
  hubMat?: Material;
  /** Top of the visible strut (body), default hinge. */
  top?: V3;
  /** Fork instead of a single side axle (nose / tail wheels with one wheel). */
  fork?: boolean;
}

/** Landing gear leg with articulations (gear retraction, oleo, steering, wheel spin). */
export function gearLeg(B: ModelBuilder, g: GearSpec): void {
  const M = B.M;
  const name = `gear_${g.index}`;
  const h = g.hinge;
  const local = (p: V3) => vsub(p, h);
  const axleMid = vscale(g.wheels.reduce((s, c) => vadd(s, c), v(0, 0, 0)), 1 / g.wheels.length);
  const strutMat = g.strutMat ?? M.gearPaint;
  const legParts: Part[] = [];
  const lowerParts: Part[] = [];
  const top = g.top ?? h;
  if (g.style === 'oleo') {
    const piston = g.pistonLen ?? 0.35;
    // Upper cylinder from the top to just above the axle.
    const axleTop = vadd(axleMid, v(0, 0, -g.radius * (g.wheels.length > 1 ? 0.15 : 1.15)));
    const cylBottom = vadd(axleTop, v(0, 0, -piston));
    legParts.push({ mesh: tube(local(top), local(cylBottom), g.strutR, g.strutR, 16), material: strutMat });
    legParts.push({ mesh: tube(local(vadd(cylBottom, v(0, 0, -0.04))), local(vadd(cylBottom, v(0, 0, 0.03))), g.strutR * 1.18, g.strutR * 1.18, 16), material: strutMat });
    // Chrome piston + axle assembly on the oleo node.
    lowerParts.push({ mesh: tube(local(vadd(cylBottom, v(0, 0, -0.1))), local(axleTop), g.strutR * 0.72, g.strutR * 0.72, 16), material: M.chrome });
    if (g.wheels.length > 1) {
      const a = g.wheels[0], b = g.wheels[g.wheels.length - 1];
      lowerParts.push({ mesh: tube(local(vadd(axleTop, v(0, 0, 0))), local(axleMid), g.strutR * 0.8, g.strutR * 0.8, 12), material: strutMat });
      lowerParts.push({ mesh: tube(local(a), local(b), g.strutR * 0.45, g.strutR * 0.45, 12), material: strutMat });
    } else if (g.fork) {
      const w = g.wheels[0];
      for (const s of [1, -1]) {
        const off = v(0, s * (g.width / 2 + g.strutR * 0.5), 0);
        lowerParts.push({ mesh: tube(local(vadd(axleTop, vscale(off, 0.5))), local(vadd(w, off)), g.strutR * 0.42, g.strutR * 0.36, 10), material: strutMat });
      }
      lowerParts.push({ mesh: box(local(vadd(axleTop, v(0, 0, 0.02))), v(g.strutR * 1.6, g.width + g.strutR * 1.4, g.strutR * 0.7)), material: strutMat });
      lowerParts.push({ mesh: tube(local(vadd(w, v(0, -g.width / 2 - g.strutR, 0))), local(vadd(w, v(0, g.width / 2 + g.strutR, 0))), g.strutR * 0.3, g.strutR * 0.3, 8), material: M.metal });
    } else {
      const w = g.wheels[0];
      const s = Math.sign(w.y - axleTop.y) || 1;
      lowerParts.push({ mesh: tube(local(axleTop), local(w), g.strutR * 0.5, g.strutR * 0.5, 10), material: strutMat });
      lowerParts.push({ mesh: tube(local(vadd(w, v(0, -s * 0.02, 0))), local(vadd(w, v(0, s * g.width * 0.55, 0))), g.strutR * 0.35, g.strutR * 0.35, 8), material: M.metal });
    }
    // Torque link (scissor) at the front of the strut.
    const tl0 = vadd(cylBottom, v(g.strutR * 1.1, 0, -0.02));
    const tl1 = vadd(axleTop, v(g.strutR * 1.1, 0, -0.02));
    const mid = vadd(vscale(vadd(tl0, tl1), 0.5), v(g.strutR * 1.6, 0, 0));
    legParts.push({ mesh: tube(local(tl0), local(mid), g.strutR * 0.18, g.strutR * 0.18, 6), material: strutMat });
    lowerParts.push({ mesh: tube(local(mid), local(tl1), g.strutR * 0.18, g.strutR * 0.18, 6), material: strutMat });
  } else if (g.style === 'spring') {
    // Tapered flat spring-steel leg from the fuselage to the axle.
    const w = g.wheels[0];
    const s = Math.sign(w.y) || 1;
    const axleIn = vadd(w, v(0, -s * (g.width / 2 + 0.03), 0));
    const p0 = top;
    const n = vnorm(vcross(vsub(axleIn, p0), v(1, 0, 0)));
    const thick = g.strutR * 0.5;
    const outline = [
      vadd(p0, v(g.strutR * 1.6, 0, 0)),
      vadd(axleIn, v(g.strutR * 0.9, 0, -0.02)),
      vadd(axleIn, v(-g.strutR * 0.9, 0, -0.02)),
      vadd(p0, v(-g.strutR * 1.6, 0, 0)),
    ];
    legParts.push({ mesh: plate(outline.map(local), n, thick), material: strutMat });
    legParts.push({ mesh: tube(local(axleIn), local(vadd(w, v(0, s * g.width * 0.3, 0))), 0.025, 0.025, 8), material: M.metal });
  } else {
    // Tail wheel: short spring with a fork.
    const w = g.wheels[0];
    const p0 = top;
    const forkTop = vadd(w, v(0.04, 0, -g.radius * 1.25));
    legParts.push({ mesh: tube(local(p0), local(forkTop), g.strutR, g.strutR * 0.8, 8), material: strutMat });
    for (const s of [1, -1]) {
      lowerParts.push({ mesh: tube(local(vadd(forkTop, v(0, s * (g.width / 2 + 0.012), 0))), local(vadd(w, v(0, s * (g.width / 2 + 0.012), 0))), g.strutR * 0.45, g.strutR * 0.45, 6), material: strutMat });
    }
    lowerParts.push({ mesh: box(local(forkTop), v(0.05, g.width + 0.05, 0.02)), material: strutMat });
  }
  for (const p of g.legParts ?? []) legParts.push({ mesh: p.mesh.clone().translate(vscale(h, -1)), material: p.material });
  for (const p of g.lowerParts ?? []) lowerParts.push({ mesh: p.mesh.clone().translate(vscale(h, -1)), material: p.material });

  // Wheels.
  const wheelNodes: Node[] = g.wheels.map((c, i) => {
    const wn = `${name}_wheel${i}`;
    const lc = local(c);
    B.art({ node: wn, kind: 'wheel', hinge: lc, axis: v(0, 1, 0), scale: 1, gearIndex: g.index });
    return { name: wn, translation: lc, parts: wheelParts(M, g.radius, g.width, { hubMat: g.hubMat }) };
  });
  if (g.pant) {
    const c = local(axleMid);
    const R = g.radius, hw = g.width / 2 + 0.035;
    const st: Station[] = [
      { x: c.x + R * 2.0, w: 0.01, top: 0.01, bot: 0.01, z: c.z - R * 0.05 },
      { x: c.x + R * 1.75, w: hw * 0.62, top: R * 0.5, bot: R * 0.42, z: c.z - R * 0.08 },
      { x: c.x + R * 1.25, w: hw * 0.92, top: R * 0.92, bot: R * 0.62, z: c.z - R * 0.12 },
      { x: c.x + R * 0.4, w: hw * 1.05, top: R * 1.2, bot: R * 0.68, z: c.z - R * 0.14 },
      { x: c.x - R * 0.6, w: hw * 1.02, top: R * 1.18, bot: R * 0.66, z: c.z - R * 0.14 },
      { x: c.x - R * 1.5, w: hw * 0.75, top: R * 0.95, bot: R * 0.45, z: c.z - R * 0.2 },
      { x: c.x - R * 2.4, w: hw * 0.28, top: R * 0.45, bot: R * 0.12, z: c.z - R * 0.32 },
      { x: c.x - R * 2.75, w: 0.01, top: 0.02, bot: 0.01, z: c.z - R * 0.38 },
    ].map((s) => ({ ...s, y: c.y, e: 2.2 }));
    lowerParts.push({ mesh: loft(st, { seg: 24 }), material: g.pant });
  }
  const lowerChildren: Node[] = [...wheelNodes];
  let lower: Node;
  if (g.style === 'oleo') {
    const on = `${name}_oleo`;
    lower = { name: on, translation: v(0, 0, 0), parts: lowerParts, children: lowerChildren };
    B.art({ node: on, kind: 'oleo', hinge: v(0, 0, 0), axis: v(0, 0, -1), scale: 1, gearIndex: g.index });
  } else {
    lower = { name: `${name}_lower`, parts: lowerParts, children: lowerChildren };
  }
  if (g.steer) {
    const sn = `${name}_steer`;
    B.node({ name, translation: h, parts: legParts, children: [{ name: sn, translation: v(0, 0, 0), children: [lower] }] });
    B.art({ node: sn, kind: 'steer', hinge: v(0, 0, 0), axis: v(0, 0, -1), scale: 1, gearIndex: g.index });
  } else {
    B.node({ name, translation: h, parts: legParts, children: [lower] });
  }
  B.art({ node: name, kind: 'gear', hinge: h, axis: g.retractAxis ?? v(1, 0, 0), scale: 1, retract: g.retract ?? 0, gearIndex: g.index, oleo: g.style === 'oleo' });
}

// ---------------------------------------------------------------------------------------------------
// Propeller
// ---------------------------------------------------------------------------------------------------

export function propeller(B: ModelBuilder, hub: V3, o: { radius: number; blades: number; spinnerR: number; spinnerLen: number; spinnerMat: Material; pitch: number; chord: number; backplate?: number }): void {
  const M = B.M;
  const R = o.radius;
  const blades: Part[] = [];
  const bladeMesh = new Mesh();
  const tipMesh = new Mesh();
  const rs = [o.spinnerR * 0.55, R * 0.25, R * 0.45, R * 0.65, R * 0.82, R * 0.92, R * 0.985];
  const chordAt = (r: number) => {
    const f = r / R;
    return o.chord * (f < 0.25 ? 0.55 + f * 1.6 : 1.0 - Math.pow((f - 0.3) / 0.75, 2) * 0.45);
  };
  const secAt = (r: number): Section => {
    const beta = Math.atan(o.pitch / (2 * Math.PI * Math.max(r, 0.05)));
    const aft = v(-Math.sin(beta), 0, -Math.cos(beta));
    const up = v(Math.cos(beta), 0, -Math.sin(beta));
    const c = chordAt(r);
    const f = r / R;
    // LE placed so the blade's quarter chord lies on the pitch axis.
    const le = vadd(v(-0.02, r, 0), vscale(aft, -c * 0.3));
    return { le, chord: c, t: f < 0.2 ? 0.3 : 0.16 - f * 0.08, camber: 0.04, aft, up };
  };
  for (let i = 0; i < rs.length - 1; i++) {
    const p = panel(secAt(rs[i]), secAt(rs[i + 1]), { chordSeg: 8, capRoot: i === 0 });
    (i >= rs.length - 2 ? tipMesh : bladeMesh).append(p);
  }
  tipMesh.append(roundTip(secAt(rs[rs.length - 1]), v(0, 1, 0), R * 0.015, {}, 3));
  for (let i = 0; i < o.blades; i++) {
    const a = (i / o.blades) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const rot = (p: V3) => ({ x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c });
    blades.push({ mesh: bladeMesh.clone().transform(rot), material: M.propBlade });
    blades.push({ mesh: tipMesh.clone().transform(rot), material: M.propTip });
  }
  const L = o.spinnerLen, sr = o.spinnerR;
  const spinnerProf: ProfilePoint[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    // Ogive spinner from tip to base.
    spinnerProf.push([L * (1 - t), sr * Math.pow(Math.sin((t * Math.PI) / 2), 0.75)]);
  }
  spinnerProf.push([-0.03, sr], 'corner', [-0.03, sr], [-0.03, sr * 0.3]);
  const spinner = lathe(spinnerProf, { seg: 28 });
  const backplate = o.backplate ? tube(v(-0.03, 0, 0), v(-0.06, 0, 0), sr * 1.02, sr * 1.02, 28, true) : null;
  B.node({
    name: 'prop',
    translation: hub,
    parts: [{ mesh: spinner, material: o.spinnerMat }, ...(backplate ? [{ mesh: backplate, material: M.darkMetal }] : [])],
    children: [{ name: 'prop_blades', parts: blades }],
  });
  const ch = B.charts.chart('prop', 'propdisc', (p) => [p.y - hub.y, p.z - hub.z], { bounds: [-R, -R, R, R] });
  B.node({ name: 'prop_blur', parts: [{ mesh: disc(vadd(hub, v(0.01, 0, 0)), R, sr * 0.9, 48, v(1, 0, 0), true, ch), material: M.propBlur }] });
  B.art({ node: 'prop', kind: 'prop', hinge: hub, axis: v(1, 0, 0), scale: 1 });
  B.out.propBlur = 'prop_blur';
  B.out.propBlades = 'prop_blades';
  B.painters.set('prop', (P) => {
    P.use('propdisc');
    const c = P.color;
    c.clearRect(-R * 1.2, -R * 1.2, R * 2.4, R * 2.4);
    const g = c.createRadialGradient(0, 0, sr, 0, 0, R);
    g.addColorStop(0, 'rgba(20,20,22,0.05)');
    g.addColorStop(0.35, 'rgba(20,20,22,0.22)');
    g.addColorStop(0.8, 'rgba(25,25,28,0.16)');
    g.addColorStop(0.91, 'rgba(25,25,28,0.12)');
    g.addColorStop(0.93, 'rgba(240,190,20,0.4)');
    g.addColorStop(0.985, 'rgba(240,190,20,0.35)');
    g.addColorStop(1, 'rgba(240,190,20,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, R, 0, Math.PI * 2);
    c.fill();
  });
}

// ---------------------------------------------------------------------------------------------------
// Lights & details
// ---------------------------------------------------------------------------------------------------

export interface LightSpec {
  left: V3;
  right: V3;
  tail: V3;
  beacons: V3[];
  /** Strobe positions (default next to the nav lights). */
  strobes?: V3[];
  size?: number;
}

export function lights(B: ModelBuilder, s: LightSpec): void {
  const M = B.M;
  const r = s.size ?? 0.05;
  const dome = (c: V3, k = 1) => ellipsoid(c, v(r * 1.3 * k, r * k, r * k), 6);
  B.node({ name: 'nav_left', parts: [{ mesh: dome(s.left), material: M.navRed }] });
  B.node({ name: 'nav_right', parts: [{ mesh: dome(s.right), material: M.navGreen }] });
  B.node({ name: 'nav_tail', parts: [{ mesh: dome(s.tail, 0.8), material: M.navWhite }] });
  const strobes = s.strobes ?? [vadd(s.left, v(-0.12, 0, 0)), vadd(s.right, v(-0.12, 0, 0))];
  strobes.forEach((p, i) => {
    const n = i === 0 ? 'strobe_left' : i === 1 ? 'strobe_right' : `strobe_${i}`;
    B.node({ name: n, parts: [{ mesh: dome(p, 1.2), material: M.navWhite }] });
    B.out.strobes.push(n);
  });
  s.beacons.forEach((p, i) => {
    const n = i === 0 ? 'beacon_top' : i === 1 ? 'beacon_bottom' : `beacon_${i}`;
    B.node({ name: n, parts: [{ mesh: ellipsoid(p, v(r * 1.6, r * 1.4, r * 1.1), 6), material: M.navRed }] });
    B.out.beacons.push(n);
  });
}

/** Swept blade antenna standing on a surface point, pointing along `up`. */
export function bladeAntenna(base: V3, up: V3, height: number, chord: number, sweep = 0.6): Mesh {
  const u = vnorm(up);
  const fwd = v(1, 0, 0);
  const side = vnorm(vcross(fwd, u));
  const pts = [
    vadd(base, vscale(fwd, chord * 0.5)),
    vadd(vadd(base, vscale(u, height)), vscale(fwd, chord * 0.5 - height * sweep)),
    vadd(vadd(base, vscale(u, height)), vscale(fwd, chord * 0.5 - height * sweep - chord * 0.45)),
    vadd(base, vscale(fwd, -chord * 0.5)),
  ];
  return plate(pts, side, Math.min(0.012, chord * 0.12));
}

/** Pitot probe: a thin tube with a mast. */
export function pitot(base: V3, tip: V3, r = 0.012): Mesh {
  const m = tube(base, tip, r, r * 0.8, 6);
  return m;
}

/** Chart helpers. */
export const planXY = (p: V3): [number, number] => [-p.x, Math.abs(p.y)];
export const sideXZ = (sign: number) => (p: V3): [number, number] => [sign * p.x, p.z];

export { box, ellipsoid, lathe, loft, project, tube, v, disc, plate };
export function len(a: V3, b: V3): number {
  return vlen(vsub(a, b));
}

/** Streamlined strut (symmetric airfoil section) between two points. */
export function strut(p0: V3, p1: V3, chord: number, t: number, chart?: ChartRef): Mesh {
  const d = vnorm(vsub(p1, p0));
  let aft = v(-1, 0, 0);
  aft = vnorm(vsub(aft, vscale(d, vdot(aft, d))));
  const up = vnorm(vcross(d, aft));
  const mk = (p: V3): Section => ({ le: vsub(p, vscale(aft, chord * 0.35)), chord, t, aft, up });
  return panel(mk(p0), mk(p1), { chordSeg: 6, capRoot: true, capTip: true, upper: chart, lower: chart });
}

/**
 * Vertical tail from a section function of z (root at zRoot, tip at zTip, rudder from zRud to the tip
 * minus a small fixed cap). Charts by side (finR for +y faces, finL for -y faces).
 */
export function verticalTail(
  B: ModelBuilder,
  finSec: (z: number) => Section,
  o: { zRoot: number; zRud: number; zTip: number; rudC: number; material: Material; finR: ChartRef; finL: ChartRef; max: number; tip?: number; capFrac?: number; chordSeg?: number; rudderName?: string },
): void {
  const proj = (m: Mesh) => project(m, (_c, n) => (n.y >= 0 ? o.finR : o.finL));
  const cs = o.chordSeg ?? 12;
  const zCap = o.zTip + (o.zRud - o.zTip) * (o.capFrac ?? 0.03);
  B.add(proj(panel(finSec(o.zRoot), finSec(zCap), { range: [0, o.rudC], chordSeg: cs })), o.material);
  B.add(proj(panel(finSec(zCap), finSec(o.zTip), { range: [0, 1], chordSeg: cs })), o.material);
  if (o.zRoot !== o.zRud) B.add(proj(panel(finSec(o.zRoot), finSec(o.zRud), { range: [o.rudC, 1], chordSeg: cs })), o.material);
  if (o.tip) B.add(proj(roundTip(finSec(o.zTip), v(0, 0, -1), o.tip, {}, 3)), o.material);
  const rm = proj(panel(finSec(o.zRud), finSec(zCap), { range: [o.rudC, 1], chordSeg: cs, capRoot: true, capTip: true }));
  const ha = hingePoint(finSec(o.zRud), o.rudC), hb = hingePoint(finSec(zCap), o.rudC);
  const hinge = vscale(vadd(ha, hb), 0.5);
  let axis = vnorm(vsub(hb, ha));
  if (axis.z > 0) axis = vscale(axis, -1);
  const name = o.rudderName ?? 'rudder';
  B.node({ name, translation: hinge, parts: [{ mesh: rm.translate(vscale(hinge, -1)), material: o.material }] });
  B.art({ node: name, kind: 'rudder', hinge, axis, scale: o.max });
}
