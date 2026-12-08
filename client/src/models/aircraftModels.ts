// Procedural 3D models for every aircraft, generated at runtime as GLB.
// Geometry is in the body frame (x fwd, y right, z down) and shares dimensions with the physics
// definitions in ../aircraft so the wheels sit exactly where the simulated tyres touch the ground.

import { aircraftById } from '../aircraft';
import { vadd, vnorm, vscale, vsub, type V3 } from '../sim/math';
import {
  box,
  buildGlb,
  cap,
  cylinder,
  disc,
  ellipsoid,
  loft,
  Mesh,
  wheel,
  wing,
  type ColorFn,
  type Material,
  type Node,
  type Part,
  type RGBA,
  type Station,
  type WingSpec,
} from './gltf';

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
}

export interface Livery {
  id: string;
  name: string;
  primary: RGBA;
  secondary: RGBA;
  base: RGBA;
}

export const LIVERIES: Livery[] = [
  { id: 'classic', name: 'Classic Blue', primary: [0.08, 0.27, 0.62, 1], secondary: [0.85, 0.12, 0.12, 1], base: [0.95, 0.95, 0.95, 1] },
  { id: 'sunset', name: 'Sunset', primary: [0.95, 0.42, 0.05, 1], secondary: [0.98, 0.8, 0.1, 1], base: [0.97, 0.96, 0.93, 1] },
  { id: 'racing', name: 'Racing Green', primary: [0.05, 0.38, 0.2, 1], secondary: [0.92, 0.78, 0.2, 1], base: [0.93, 0.94, 0.9, 1] },
  { id: 'crimson', name: 'Crimson', primary: [0.68, 0.05, 0.1, 1], secondary: [0.12, 0.12, 0.14, 1], base: [0.95, 0.95, 0.95, 1] },
  { id: 'midnight', name: 'Midnight', primary: [0.1, 0.1, 0.13, 1], secondary: [0.95, 0.65, 0.1, 1], base: [0.2, 0.21, 0.24, 1] },
  { id: 'arctic', name: 'Arctic', primary: [0.1, 0.65, 0.85, 1], secondary: [0.05, 0.2, 0.4, 1], base: [0.98, 0.98, 1.0, 1] },
  { id: 'violet', name: 'Violet', primary: [0.42, 0.18, 0.7, 1], secondary: [0.95, 0.3, 0.6, 1], base: [0.96, 0.95, 0.97, 1] },
  { id: 'grey', name: 'Air Superiority Grey', primary: [0.36, 0.4, 0.45, 1], secondary: [0.15, 0.17, 0.2, 1], base: [0.55, 0.59, 0.63, 1] },
];

export function liveryById(id: string): Livery {
  return LIVERIES.find((l) => l.id === id) ?? LIVERIES[0];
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
}

// ---------------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------------

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });

function materials(l: Livery) {
  const m = (name: string, color: RGBA, o: Partial<Material> = {}): Material => ({ name, color, ...o });
  return {
    paint: m('paint', [1, 1, 1, 1], { vertexColors: true, metallic: 0.05, roughness: 0.38 }),
    primary: m('primary', l.primary, { metallic: 0.1, roughness: 0.35 }),
    base: m('base', l.base, { metallic: 0.05, roughness: 0.38 }),
    metal: m('metal', [0.62, 0.64, 0.67, 1], { metallic: 0.85, roughness: 0.35 }),
    darkMetal: m('darkMetal', [0.18, 0.18, 0.2, 1], { metallic: 0.8, roughness: 0.45 }),
    glass: m('glass', [0.05, 0.08, 0.12, 1], { metallic: 0.9, roughness: 0.08 }),
    canopy: m('canopy', [0.25, 0.22, 0.12, 0.55], { metallic: 0.9, roughness: 0.05, blend: true, doubleSided: true }),
    tyre: m('tyre', [0.05, 0.05, 0.05, 1], { metallic: 0, roughness: 0.9 }),
    black: m('black', [0.03, 0.03, 0.03, 1], { metallic: 0.2, roughness: 0.7 }),
    propBlur: m('propBlur', [0.12, 0.12, 0.12, 0.22], { blend: true, doubleSided: true, roughness: 1, metallic: 0 }),
    red: m('navRed', [1, 0.1, 0.05, 1], { emissive: [1, 0.05, 0.02], unlit: true }),
    green: m('navGreen', [0.1, 1, 0.3, 1], { emissive: [0.05, 1, 0.2], unlit: true }),
    white: m('navWhite', [1, 1, 1, 1], { emissive: [1, 1, 1], unlit: true }),
    flame: m('flame', [1, 0.55, 0.2, 0.75], { emissive: [1, 0.45, 0.15], unlit: true, blend: true, doubleSided: true }),
  };
}
type Mats = ReturnType<typeof materials>;

const part = (mesh: Mesh, material: Material): Part => ({ mesh, material });

/** A panel lying on a lofted body, e.g. windows; stations are inflated slightly so it sits on top. */
function bodyPanel(stations: Station[], arc: [number, number], inflate = 1.012, seg = 10): Mesh {
  return loft(
    stations.map((s) => ({ ...s, w: s.w * inflate, top: s.top * inflate, bot: s.bot * inflate })),
    seg,
    undefined,
    { arc },
  );
}

/** Interpolate fuselage stations at a given x (for windows that follow the body). */
function stationAt(stations: Station[], x: number): Station {
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i], b = stations[i + 1];
    if ((x <= a.x && x >= b.x) || (x >= a.x && x <= b.x)) {
      const t = (x - a.x) / (b.x - a.x);
      const l = (p: number, q: number) => p + (q - p) * t;
      return { x, w: l(a.w, b.w), top: l(a.top, b.top), bot: l(a.bot, b.bot), z: l(a.z, b.z), e: a.e };
    }
  }
  return { ...stations[stations.length - 1], x };
}

function stationsBetween(stations: Station[], x0: number, x1: number, n = 6): Station[] {
  const out: Station[] = [];
  for (let i = 0; i <= n; i++) out.push(stationAt(stations, x0 + ((x1 - x0) * i) / n));
  return out;
}

interface SurfaceSegment {
  root: { le: V3; chord: number };
  tip: { le: V3; chord: number };
  /** Hinge chord fraction for the moving surface; undefined = all fixed. */
  hinge?: number;
  kind?: ArticulationKind;
  /** Max deflection in radians for the articulation. */
  max?: number;
  name?: string;
  capRoot?: boolean;
  capTip?: boolean;
}

/**
 * Build a lifting surface made of spanwise segments. Fixed parts go into `fixed`; moving parts get
 * their own child nodes with hinge articulations.
 */
function surface(
  segs: SurfaceSegment[],
  thickness: number,
  color: ColorFn | undefined,
  mat: Material,
  fixed: Part[],
  nodes: Node[],
  arts: Articulation[],
  normal?: V3,
  camber = 0,
): void {
  for (const s of segs) {
    const spec: WingSpec = {
      rootLE: s.root.le,
      tipLE: s.tip.le,
      rootChord: s.root.chord,
      tipChord: s.tip.chord,
      thickness,
      normal,
      camber,
      capRoot: s.capRoot,
      capTip: s.capTip ?? false,
      chordRange: s.hinge !== undefined ? [0, s.hinge] : [0, 1],
    };
    const main = wing(spec, color);
    if (s.hinge !== undefined) main.append(trailingCap(spec, s.hinge, color));
    fixed.push(part(main, mat));
    if (s.hinge === undefined || !s.kind) continue;
    // Moving surface: hinge line through the hinge chord points at root and tip.
    const cd = spec.chordDir ?? v(-1, 0, 0);
    const hr = vadd(s.root.le, vscale(cd, s.root.chord * s.hinge));
    const ht = vadd(s.tip.le, vscale(cd, s.tip.chord * s.hinge));
    const hinge = vscale(vadd(hr, ht), 0.5);
    let axis = vnorm(vsub(ht, hr));
    if (s.kind === 'rudder') {
      if (axis.z > 0) axis = vscale(axis, -1);
    } else if (axis.y < 0) axis = vscale(axis, -1);
    const mesh = wing({ ...spec, chordRange: [s.hinge, 1], capRoot: true, capTip: true }, color);
    mesh.append(trailingCap(spec, s.hinge, color));
    mesh.translate(vscale(hinge, -1));
    const name = s.name ?? `${s.kind}_${arts.length}`;
    nodes.push({ name, translation: hinge, parts: [part(mesh, mat)] });
    arts.push({ node: name, kind: s.kind, hinge, axis, scale: s.max ?? 0.35 });
  }
}

/** Closes a wing section at a chord fraction (the hinge face). */
function trailingCap(spec: WingSpec, x: number, color?: ColorFn): Mesh {
  const m = new Mesh();
  const nrm = spec.normal ?? v(0, 0, -1);
  const cd = spec.chordDir ?? v(-1, 0, 0);
  const t = 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4) * spec.thickness;
  const cam = (spec.camber ?? 0) * 4 * x * (1 - x);
  const pts = [
    [spec.rootLE, spec.rootChord],
    [spec.tipLE, spec.tipChord],
  ].flatMap(([le, ch]) => {
    const base = vadd(le as V3, vscale(cd, x * (ch as number)));
    return [vadd(base, vscale(nrm, (cam + t) * (ch as number))), vadd(base, vscale(nrm, (cam - t) * (ch as number)))];
  });
  const n = cd;
  const ids = [pts[0], pts[1], pts[3], pts[2]].map((p) => m.addVertex(p, n, color ? color(p) : undefined));
  m.tri(ids[0], ids[1], ids[2]);
  m.tri(ids[0], ids[2], ids[3]);
  return m;
}

function navLights(M: Mats, left: V3, right: V3, tail: V3, beacon: V3, nodes: Node[], out: BuiltModel, belly?: V3) {
  const s = 0.07;
  nodes.push({ name: 'nav_left', parts: [part(ellipsoid(left, v(s, s, s), 6), M.red)] });
  nodes.push({ name: 'nav_right', parts: [part(ellipsoid(right, v(s, s, s), 6), M.green)] });
  nodes.push({ name: 'nav_tail', parts: [part(ellipsoid(tail, v(s, s, s), 6), M.white)] });
  nodes.push({ name: 'strobe_left', parts: [part(ellipsoid(vadd(left, v(-0.12, 0, 0)), v(0.09, 0.09, 0.09), 6), M.white)] });
  nodes.push({ name: 'strobe_right', parts: [part(ellipsoid(vadd(right, v(-0.12, 0, 0)), v(0.09, 0.09, 0.09), 6), M.white)] });
  out.strobes.push('strobe_left', 'strobe_right');
  nodes.push({ name: 'beacon_top', parts: [part(ellipsoid(beacon, v(0.08, 0.08, 0.06), 6), M.red)] });
  out.beacons.push('beacon_top');
  if (belly) {
    nodes.push({ name: 'beacon_bottom', parts: [part(ellipsoid(belly, v(0.08, 0.08, 0.06), 6), M.red)] });
    out.beacons.push('beacon_bottom');
  }
}

/** Propeller: spinner + blades (rotating node) and a blur disc. */
function propeller(M: Mats, hub: V3, radius: number, blades: number, spinnerR: number, spinnerLen: number, nodes: Node[], out: BuiltModel, spinnerMat: Material) {
  const bladeParts: Part[] = [];
  const spinner = loft(
    [
      { x: spinnerLen, w: 0.02, top: 0.02, bot: 0.02, z: 0 },
      { x: spinnerLen * 0.6, w: spinnerR * 0.75, top: spinnerR * 0.75, bot: spinnerR * 0.75, z: 0 },
      { x: 0, w: spinnerR, top: spinnerR, bot: spinnerR, z: 0 },
      { x: -0.08, w: spinnerR, top: spinnerR, bot: spinnerR, z: 0 },
    ],
    16,
  );
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2;
    const blade = wing({
      rootLE: v(0.02, spinnerR * 0.7, -0.07),
      tipLE: v(0.0, radius, -0.04),
      rootChord: 0.16,
      tipChord: 0.08,
      thickness: 0.12,
      normal: v(1, 0, 0.25),
      chordDir: vnorm(v(-0.25, 0, 1)),
      spanSegments: 4,
      chordSegments: 6,
      capRoot: true,
    });
    const c = Math.cos(a), s = Math.sin(a);
    blade.transform((p) => ({ x: p.x, y: p.y * c - p.z * s, z: p.y * s + p.z * c }));
    bladeParts.push(part(blade, M.black));
  }
  nodes.push({
    name: 'prop',
    translation: hub,
    parts: [part(spinner, spinnerMat)],
    children: [{ name: 'prop_blades', parts: bladeParts }],
  });
  nodes.push({ name: 'prop_blur', parts: [part(disc(vadd(hub, v(-0.02, 0, 0)), radius, spinnerR, 40), M.propBlur)] });
  out.articulations.push({ node: 'prop', kind: 'prop', hinge: hub, axis: v(1, 0, 0), scale: 1 });
  out.propBlur = 'prop_blur';
  out.propBlades = 'prop_blades';
}

interface LegSpec {
  gearIndex: number;
  hinge: V3;
  wheelCentres: V3[];
  wheelRadius: number;
  wheelWidth: number;
  strutRadius: number;
  /** Retraction axis & angle, if retractable. */
  retractAxis?: V3;
  retract?: number;
  steer?: boolean;
  pant?: Material;
}

function gearLeg(M: Mats, leg: LegSpec, nodes: Node[], arts: Articulation[]) {
  const name = `gear_${leg.gearIndex}`;
  const h = leg.hinge;
  const strutParts: Part[] = [];
  const axleMid = vscale(leg.wheelCentres.reduce((s, c) => vadd(s, c), v(0, 0, 0)), 1 / leg.wheelCentres.length);
  strutParts.push(part(cylinder(v(0, 0, 0), vsub(axleMid, h), leg.strutRadius, leg.strutRadius * 0.8, 10), M.metal));
  if (leg.wheelCentres.length > 1) {
    const a = vsub(leg.wheelCentres[0], h), b = vsub(leg.wheelCentres[leg.wheelCentres.length - 1], h);
    strutParts.push(part(cylinder(a, b, leg.strutRadius * 0.5, leg.strutRadius * 0.5, 8), M.metal));
  }
  const wheelNodes: Node[] = leg.wheelCentres.map((c, i) => {
    const wn = `${name}_wheel${i}`;
    const local = vsub(c, h);
    arts.push({ node: wn, kind: 'wheel', hinge: local, axis: v(0, 1, 0), scale: 1, gearIndex: leg.gearIndex });
    const parts = [
      part(wheel(v(0, 0, 0), leg.wheelRadius, leg.wheelWidth), M.tyre),
      part(cylinder(v(0, -leg.wheelWidth * 0.52, 0), v(0, leg.wheelWidth * 0.52, 0), leg.wheelRadius * 0.55, leg.wheelRadius * 0.55, 12), M.metal),
    ];
    return { name: wn, translation: local, parts };
  });
  const children: Node[] = [];
  if (leg.pant) {
    const c = vsub(axleMid, h);
    children.push({
      name: `${name}_pant`,
      parts: [part(ellipsoid(vadd(c, v(0.05, 0, -0.02)), v(leg.wheelRadius * 1.9, leg.wheelWidth * 0.85, leg.wheelRadius * 1.25), 10), leg.pant)],
    });
  }
  if (leg.steer) {
    const sn = `${name}_steer`;
    nodes.push({ name, translation: h, children: [{ name: sn, parts: strutParts, children: [...wheelNodes, ...children] }] });
    arts.push({ node: sn, kind: 'steer', hinge: v(0, 0, 0), axis: v(0, 0, -1), scale: 1, gearIndex: leg.gearIndex });
  } else {
    nodes.push({ name, translation: h, parts: strutParts, children: [...wheelNodes, ...children] });
  }
  arts.push({
    node: name,
    kind: 'gear',
    hinge: h,
    axis: leg.retractAxis ?? v(1, 0, 0),
    scale: 1,
    retract: leg.retract ?? 0,
    gearIndex: leg.gearIndex,
  });
}

function newOut(): BuiltModel {
  return { glb: new ArrayBuffer(0), articulations: [], strobes: [], beacons: [], cockpitHide: [] };
}

// ---------------------------------------------------------------------------------------------------
// Trainer: high wing, strut braced, fixed tricycle gear
// ---------------------------------------------------------------------------------------------------

function buildTrainer(l: Livery): BuiltModel {
  const def = aircraftById('trainer');
  const M = materials(l);
  const out = newOut();
  const nodes: Node[] = [];
  const fixed: Part[] = [];
  const stripe: ColorFn = (p) => (p.z > -0.12 && p.z < 0.05 ? l.primary : p.z >= 0.05 && p.z < 0.12 ? l.secondary : l.base);
  const fus: Station[] = [
    { x: 2.08, w: 0.36, top: 0.33, bot: 0.38, z: 0.04, e: 2.6 },
    { x: 1.7, w: 0.47, top: 0.47, bot: 0.47, z: 0.02, e: 2.6 },
    { x: 1.05, w: 0.54, top: 0.55, bot: 0.55, z: 0.0, e: 2.8 },
    { x: 0.5, w: 0.56, top: 0.95, bot: 0.56, z: 0.0, e: 3 },
    { x: -0.9, w: 0.55, top: 0.97, bot: 0.55, z: 0.0, e: 3 },
    { x: -1.7, w: 0.47, top: 0.83, bot: 0.43, z: -0.03, e: 2.8 },
    { x: -3.1, w: 0.3, top: 0.55, bot: 0.22, z: -0.15, e: 2.6 },
    { x: -5.0, w: 0.17, top: 0.39, bot: 0.08, z: -0.25, e: 2.4 },
    { x: -6.0, w: 0.06, top: 0.24, bot: 0.03, z: -0.27, e: 2.2 },
  ];
  const body = loft(fus, 32, stripe);
  body.append(cap(ringOf(fus[0], 32), v(1, 0, 0), stripe));
  fixed.push(part(body, M.paint));
  // Windows.
  fixed.push(part(bodyPanel(stationsBetween(fus, 1.02, 0.52), [-Math.PI * 0.8, -Math.PI * 0.2]), M.glass));
  fixed.push(part(bodyPanel(stationsBetween(fus, 0.45, -0.95), [-0.95, -0.42]), M.glass));
  fixed.push(part(bodyPanel(stationsBetween(fus, 0.45, -0.95), [-Math.PI + 0.42, -Math.PI + 0.95]), M.glass));
  fixed.push(part(bodyPanel(stationsBetween(fus, -1.05, -1.7, 3), [-0.9, -0.5]), M.glass));
  fixed.push(part(bodyPanel(stationsBetween(fus, -1.05, -1.7, 3), [-Math.PI + 0.5, -Math.PI + 0.9]), M.glass));
  // Exhaust & air intake.
  fixed.push(part(cylinder(v(1.5, 0.3, 0.45), v(1.2, 0.3, 0.55), 0.035, 0.035, 8), M.darkMetal));

  // High wing with flaps inboard and ailerons outboard.
  const dih = Math.tan(1.7 * Math.PI / 180);
  const wz = (y: number) => -0.98 - (y - 0.5) * dih;
  const wingColor: ColorFn = (p) => (Math.abs(p.y) > 4.9 ? l.primary : l.base);
  const wingArts: Articulation[] = [];
  for (const side of [1, -1]) {
    const y = (yy: number) => yy * side;
    const segs: SurfaceSegment[] = [
      { root: { le: v(0.42, y(0.5), wz(0.5)), chord: 1.6 }, tip: { le: v(0.42, y(2.6), wz(2.6)), chord: 1.6 }, hinge: 0.76, kind: 'flap', max: 30 * Math.PI / 180, name: `flap_${side > 0 ? 'R' : 'L'}` },
      { root: { le: v(0.42, y(2.6), wz(2.6)), chord: 1.6 }, tip: { le: v(0.4, y(3.1), wz(3.1)), chord: 1.52 } },
      { root: { le: v(0.4, y(3.1), wz(3.1)), chord: 1.52 }, tip: { le: v(0.36, y(5.3), wz(5.3)), chord: 1.18 }, hinge: 0.76, kind: side > 0 ? 'aileronR' : 'aileronL', max: 20 * Math.PI / 180, name: `aileron_${side > 0 ? 'R' : 'L'}` },
      { root: { le: v(0.36, y(5.3), wz(5.3)), chord: 1.18 }, tip: { le: v(0.33, y(5.5), wz(5.5) + 0.02), chord: 1.08 }, capTip: true },
    ];
    surface(segs, 0.13, wingColor, M.paint, fixed, nodes, wingArts, undefined, 0.025);
    // Strut.
    fixed.push(part(cylinder(v(0.05, y(0.52), 0.48), v(0.05, y(2.65), wz(2.65) + 0.08), 0.045, 0.04, 8), M.base));
  }
  out.articulations.push(...wingArts);
  // Horizontal tail.
  const tailColor: ColorFn = () => l.base;
  surface(
    [1, -1].map((s) => ({
      root: { le: v(-4.85, 0.12 * s, -0.27), chord: 1.15 },
      tip: { le: v(-5.15, 1.72 * s, -0.27), chord: 0.72 },
      hinge: 0.58,
      kind: 'elevator' as const,
      max: 25 * Math.PI / 180,
      name: `elevator_${s > 0 ? 'R' : 'L'}`,
      capTip: true,
    })),
    0.1, tailColor, M.paint, fixed, nodes, out.articulations,
  );
  // Fin and rudder.
  const finColor: ColorFn = (p) => (p.z < -1.35 ? l.primary : p.z < -1.2 ? l.secondary : l.base);
  surface(
    [{ root: { le: v(-4.35, 0, -0.42), chord: 1.6 }, tip: { le: v(-5.35, 0, -1.95), chord: 0.75 }, hinge: 0.62, kind: 'rudder', max: 20 * Math.PI / 180, name: 'rudder', capTip: true }],
    0.1, finColor, M.paint, fixed, nodes, out.articulations, v(0, 1, 0),
  );
  // Dorsal fin.
  fixed.push(part(wing({ rootLE: v(-2.6, 0, -0.6), tipLE: v(-4.35, 0, -0.62), rootChord: 0.2, tipChord: 0.3, thickness: 0.4, normal: v(0, 1, 0), chordDir: vnorm(v(-0.2, 0, 1)), capRoot: true }), M.base));

  // Fixed tricycle gear with wheel pants.
  const g = def.gear;
  gearLeg(M, { gearIndex: 0, hinge: v(g[0].pos.x, 0, 0.42), wheelCentres: [v(g[0].pos.x, 0, g[0].pos.z - g[0].wheelRadius)], wheelRadius: g[0].wheelRadius, wheelWidth: 0.12, strutRadius: 0.04, steer: true, pant: M.primary }, nodes, out.articulations);
  for (const i of [1, 2]) {
    const p = g[i].pos;
    gearLeg(M, { gearIndex: i, hinge: v(p.x, Math.sign(p.y) * 0.45, 0.5), wheelCentres: [v(p.x, p.y, p.z - g[i].wheelRadius)], wheelRadius: g[i].wheelRadius, wheelWidth: 0.14, strutRadius: 0.035, pant: M.primary }, nodes, out.articulations);
  }
  propeller(M, v(2.12, 0, 0.02), def.engine.propDiameter! / 2, 2, 0.17, 0.32, nodes, out, M.primary);
  navLights(M, v(0.0, -5.52, wz(5.5)), v(0.0, 5.52, wz(5.5)), v(-6.02, 0, -0.27), v(-5.45, 0, -1.98), nodes, out, v(-1.5, 0, 0.42));

  nodes.unshift({ name: 'airframe', parts: fixed });
  out.cockpitHide = ['canopy', 'prop_blur'];
  out.glb = buildGlb({ name: 'trainer', children: nodes });
  return out;
}

function ringOf(s: Station, seg: number): V3[] {
  const r: V3[] = [];
  const e = s.e ?? 2;
  for (let j = 0; j < seg; j++) {
    const t = (j / seg) * Math.PI * 2;
    const c = Math.cos(t), sn = Math.sin(t);
    const cy = Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
    const sz = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e);
    r.push({ x: s.x, y: s.w * cy, z: s.z + (sz < 0 ? s.top : s.bot) * sz });
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------
// Aerobatic monoplane: mid wing, bubble canopy, tailwheel
// ---------------------------------------------------------------------------------------------------

function buildAerobatic(l: Livery): BuiltModel {
  const def = aircraftById('aerobatic');
  const M = materials(l);
  const out = newOut();
  const nodes: Node[] = [];
  const fixed: Part[] = [];
  // Sunburst-ish livery: rays on the wings, stripe along the fuselage.
  const bodyColor: ColorFn = (p) => {
    const band = Math.sin(p.x * 2.2 + p.z * 3);
    if (p.z > 0.15) return band > 0.3 ? l.primary : l.base;
    return p.z > -0.1 ? l.secondary : l.base;
  };
  const wingColor: ColorFn = (p) => {
    const ang = Math.atan2(Math.abs(p.y), p.x + 1.5);
    return Math.sin(ang * 14) > 0 ? l.primary : l.base;
  };
  const fus: Station[] = [
    { x: 2.0, w: 0.4, top: 0.4, bot: 0.42, z: 0.04, e: 2.3 },
    { x: 1.45, w: 0.5, top: 0.48, bot: 0.5, z: 0.0, e: 2.4 },
    { x: 0.35, w: 0.52, top: 0.47, bot: 0.52, z: 0.0, e: 2.5 },
    { x: -0.7, w: 0.48, top: 0.43, bot: 0.48, z: 0.0, e: 2.5 },
    { x: -2.0, w: 0.34, top: 0.37, bot: 0.34, z: -0.05, e: 2.4 },
    { x: -3.8, w: 0.16, top: 0.3, bot: 0.14, z: -0.15, e: 2.2 },
    { x: -4.95, w: 0.05, top: 0.19, bot: 0.04, z: -0.18, e: 2 },
  ];
  const body = loft(fus, 32, bodyColor);
  body.append(cap(ringOf(fus[0], 32), v(1, 0, 0), bodyColor));
  fixed.push(part(body, M.paint));
  // Canopy & turtle deck.
  nodes.push({ name: 'canopy', parts: [part(ellipsoid(v(-0.45, 0, -0.42), v(1.15, 0.37, 0.45), 14), M.canopy)] });
  fixed.push(part(wing({ rootLE: v(-1.5, 0, -0.38), tipLE: v(-3.8, 0, -0.32), rootChord: 0.35, tipChord: 0.1, thickness: 0.9, normal: v(0, 1, 0), chordDir: v(0, 0, 1), capRoot: true }), M.base));
  // Wing.
  for (const side of [1, -1]) {
    const y = (yy: number) => yy * side;
    surface(
      [
        { root: { le: v(0.78, y(0.45), 0.2), chord: 1.92 }, tip: { le: v(0.72, y(0.9), 0.19), chord: 1.82 } },
        { root: { le: v(0.72, y(0.9), 0.19), chord: 1.82 }, tip: { le: v(0.4, y(3.62), 0.12), chord: 1.1 }, hinge: 0.7, kind: side > 0 ? 'aileronR' : 'aileronL', max: 28 * Math.PI / 180, name: `aileron_${side > 0 ? 'R' : 'L'}` },
        { root: { le: v(0.4, y(3.62), 0.12), chord: 1.1 }, tip: { le: v(0.36, y(3.75), 0.12), chord: 1.0 }, capTip: true },
      ],
      0.15, wingColor, M.paint, fixed, nodes, out.articulations,
    );
  }
  surface(
    [1, -1].map((s) => ({
      root: { le: v(-3.88, 0.12 * s, -0.17), chord: 1.05 },
      tip: { le: v(-4.18, 1.52 * s, -0.17), chord: 0.66 },
      hinge: 0.48,
      kind: 'elevator' as const,
      max: 28 * Math.PI / 180,
      name: `elevator_${s > 0 ? 'R' : 'L'}`,
      capTip: true,
    })),
    0.1, wingColor, M.paint, fixed, nodes, out.articulations,
  );
  surface(
    [{ root: { le: v(-3.9, 0, -0.35), chord: 1.05 }, tip: { le: v(-4.42, 0, -1.28), chord: 0.62 }, hinge: 0.42, kind: 'rudder', max: 30 * Math.PI / 180, name: 'rudder', capTip: true }],
    0.1, (p) => (p.z < -0.9 ? l.primary : l.base), M.paint, fixed, nodes, out.articulations, v(0, 1, 0),
  );
  const g = def.gear;
  for (const i of [0, 1]) {
    const p = g[i].pos;
    gearLeg(M, { gearIndex: i, hinge: v(p.x, Math.sign(p.y) * 0.32, 0.45), wheelCentres: [v(p.x, p.y, p.z - g[i].wheelRadius)], wheelRadius: g[i].wheelRadius, wheelWidth: 0.13, strutRadius: 0.04, pant: M.primary }, nodes, out.articulations);
  }
  gearLeg(M, { gearIndex: 2, hinge: v(-4.4, 0, 0.12), wheelCentres: [v(g[2].pos.x, 0, g[2].pos.z - g[2].wheelRadius)], wheelRadius: g[2].wheelRadius, wheelWidth: 0.05, strutRadius: 0.025, steer: true }, nodes, out.articulations);
  propeller(M, v(2.18, 0, 0.04), def.engine.propDiameter! / 2, 3, 0.2, 0.35, nodes, out, M.primary);
  navLights(M, v(0.0, -3.77, 0.12), v(0.0, 3.77, 0.12), v(-4.97, 0, -0.2), v(-4.45, 0, -1.3), nodes, out);
  nodes.unshift({ name: 'airframe', parts: fixed });
  out.cockpitHide = ['canopy', 'prop_blur'];
  out.glb = buildGlb({ name: 'aerobatic', children: nodes });
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Airliner: low swept wing, twin turbofans, retractable gear
// ---------------------------------------------------------------------------------------------------

function buildAirliner(l: Livery): BuiltModel {
  const def = aircraftById('airliner');
  const M = materials(l);
  const out = newOut();
  const nodes: Node[] = [];
  const fixed: Part[] = [];
  const grey: RGBA = [0.62, 0.64, 0.68, 1];
  const fusColor: ColorFn = (p) => {
    if (p.z > 1.15) return grey;
    if (p.x < -12.5 && p.z < 0.5) return l.primary; // tail cone sweep
    if (p.z > 0.32 && p.z < 0.48) return l.primary;
    if (p.z >= 0.48 && p.z < 0.56) return l.secondary;
    return l.base;
  };
  const fus: Station[] = [
    { x: 17.0, w: 0.08, top: 0.08, bot: 0.08, z: 0.35 },
    { x: 16.7, w: 0.7, top: 0.72, bot: 0.65, z: 0.3 },
    { x: 15.9, w: 1.25, top: 1.35, bot: 1.12, z: 0.18 },
    { x: 14.6, w: 1.72, top: 1.82, bot: 1.58, z: 0.06 },
    { x: 13.0, w: 1.95, top: 1.98, bot: 1.9, z: 0.0 },
    { x: 8.0, w: 1.98, top: 1.98, bot: 1.98, z: 0.0 },
    { x: -9.0, w: 1.98, top: 1.98, bot: 1.98, z: 0.0 },
    { x: -13.0, w: 1.78, top: 1.86, bot: 1.1, z: -0.24 },
    { x: -17.0, w: 1.1, top: 1.45, bot: 0.45, z: -0.55 },
    { x: -20.2, w: 0.36, top: 0.6, bot: 0.2, z: -0.9 },
    { x: -20.6, w: 0.08, top: 0.15, bot: 0.08, z: -0.95 },
  ];
  fixed.push(part(loft(fus, 40, fusColor), M.paint));
  // Wing-body fairing.
  fixed.push(part(ellipsoid(v(-0.2, 0, 1.45), v(7.5, 1.85, 0.75), 16, () => grey), M.paint));
  // Cockpit windows.
  fixed.push(part(bodyPanel(stationsBetween(fus, 15.75, 14.65, 4), [-Math.PI * 0.78, -Math.PI * 0.22], 1.008), M.glass));
  // Cabin windows.
  const win = new Mesh();
  for (let x = 12.2; x > -12.0; x -= 0.53) {
    if (Math.abs(x - 9.8) < 0.5 || Math.abs(x + 0.6) < 0.4 || Math.abs(x - 0.6) < 0.4) continue; // doors / overwing exits
    const s = stationAt(fus, x);
    const y = s.w + 0.004;
    win.append(box(v(x, y, -0.32), v(0.22, 0.03, 0.32)));
    win.append(box(v(x, -y, -0.32), v(0.22, 0.03, 0.32)));
  }
  fixed.push(part(win, M.glass));
  // Doors (outline as dark thin boxes).
  const doors = new Mesh();
  for (const x of [11.5, -15.6]) {
    for (const s of [1, -1]) {
      const st = stationAt(fus, x);
      doors.append(box(v(x, s * (st.w + 0.006), 0.15), v(0.85, 0.02, 1.85)));
    }
  }
  fixed.push(part(doors, M.base));

  // Wings.
  const sweep = Math.tan(27 * Math.PI / 180);
  const dih = Math.tan(5 * Math.PI / 180);
  const le = (y: number) => v(4.2 - (y - 1.95) * sweep, y, 1.15 - (y - 1.95) * dih);
  const chordAt = (y: number) => (y <= 6.3 ? 7.0 - (y - 1.95) * (2.6 / 4.35) : 4.4 - (y - 6.3) * (2.85 / 10.75));
  const wingColor: ColorFn = () => [0.82, 0.83, 0.86, 1];
  const deg = Math.PI / 180;
  for (const side of [1, -1]) {
    const s = side;
    const at = (y: number) => ({ le: { ...le(y), y: y * s }, chord: chordAt(y) });
    const segs: SurfaceSegment[] = [
      { root: at(1.95), tip: at(6.3), hinge: 0.75, kind: 'flap', max: 35 * deg, name: `flap_in_${s > 0 ? 'R' : 'L'}` },
      { root: at(6.3), tip: at(11.8), hinge: 0.75, kind: 'flap', max: 35 * deg, name: `flap_out_${s > 0 ? 'R' : 'L'}` },
      { root: at(11.8), tip: at(15.9), hinge: 0.76, kind: s > 0 ? 'aileronR' : 'aileronL', max: 25 * deg, name: `aileron_${s > 0 ? 'R' : 'L'}` },
      { root: at(15.9), tip: at(17.05), capTip: true },
    ];
    surface(segs, 0.12, wingColor, M.paint, fixed, nodes, out.articulations, undefined, 0.012);
    // Spoiler panels on the upper surface.
    for (const [y0, y1] of [[6.6, 8.4], [8.6, 10.3], [10.5, 11.7]]) {
      const r = at(y0), t = at(y1);
      const hr = vadd(r.le, v(-r.chord * 0.6, 0, -r.chord * 0.045));
      const ht = vadd(t.le, v(-t.chord * 0.6, 0, -t.chord * 0.045));
      const hinge = vscale(vadd(hr, ht), 0.5);
      let axis = vnorm(vsub(ht, hr));
      if (axis.y < 0) axis = vscale(axis, -1);
      const mesh = wing({ rootLE: hr, tipLE: ht, rootChord: r.chord * 0.15, tipChord: t.chord * 0.15, thickness: 0.06, chordRange: [0, 1], capRoot: true, capTip: true, chordSegments: 3, spanSegments: 1 }, wingColor);
      mesh.translate(vscale(hinge, -1));
      const name = `spoiler_${s > 0 ? 'R' : 'L'}_${y0}`;
      nodes.push({ name, translation: hinge, parts: [part(mesh, M.paint)] });
      out.articulations.push({ node: name, kind: 'spoiler', hinge, axis, scale: 45 * deg });
    }
    // Sharklet.
    const tip = at(17.05);
    fixed.push(part(wing({ rootLE: tip.le, tipLE: vadd(tip.le, v(-1.3, 0.25 * s, -2.3)), rootChord: tip.chord, tipChord: 0.55, thickness: 0.09, normal: v(0, s, 0), capTip: true }, () => l.primary), M.paint));
    // Engine & pylon.
    const ey = 5.75 * s;
    const nac: Station[] = [
      { x: 6.1, w: 0.98, top: 0.98, bot: 0.98, z: 2.1 },
      { x: 5.9, w: 1.1, top: 1.1, bot: 1.1, z: 2.1 },
      { x: 4.6, w: 1.12, top: 1.12, bot: 1.12, z: 2.1 },
      { x: 2.6, w: 0.92, top: 0.92, bot: 0.92, z: 2.12 },
      { x: 1.6, w: 0.62, top: 0.62, bot: 0.62, z: 2.15 },
    ];
    const nacColor: ColorFn = (p) => (p.x > 4.8 ? l.primary : l.base);
    const nacMesh = loft(nac, 28, nacColor, { yOffset: ey });
    fixed.push(part(nacMesh, M.paint));
    fixed.push(part(disc(v(5.75, ey, 2.1), 0.98, 0.0, 28), M.darkMetal));
    fixed.push(part(loft([
      { x: 6.0, w: 0.03, top: 0.03, bot: 0.03, z: 2.1 },
      { x: 5.75, w: 0.26, top: 0.26, bot: 0.26, z: 2.1 },
    ], 14, undefined, { yOffset: ey }), M.metal));
    fixed.push(part(cylinder(v(1.65, ey, 2.15), v(0.6, ey, 2.18), 0.6, 0.32, 20), M.darkMetal));
    fixed.push(part(wing({ rootLE: v(5.0, ey, 1.08), tipLE: v(2.4, ey, 0.6 - (5.75 - 1.95) * dih * 0), rootChord: 3.8, tipChord: 3.4, thickness: 0.09, normal: v(0, 1, 0), chordDir: v(-1, 0, 0), capRoot: true, capTip: true }, () => l.base), M.paint));
  }
  // Horizontal stabiliser.
  surface(
    [1, -1].map((s) => ({
      root: { le: v(-14.6, 1.25 * s, -0.72), chord: 3.6 },
      tip: { le: v(-17.6, 6.2 * s, -1.25), chord: 1.4 },
      hinge: 0.7,
      kind: 'elevator' as const,
      max: 25 * deg,
      name: `elevator_${s > 0 ? 'R' : 'L'}`,
      capTip: true,
    })),
    0.1, wingColor, M.paint, fixed, nodes, out.articulations,
  );
  // Fin.
  const finColor: ColorFn = (p) => (p.z < -2.2 ? l.primary : l.base);
  surface(
    [{ root: { le: v(-13.0, 0, -1.65), chord: 5.8 }, tip: { le: v(-17.5, 0, -7.6), chord: 1.9 }, hinge: 0.7, kind: 'rudder', max: 25 * deg, name: 'rudder', capTip: true }],
    0.1, finColor, M.paint, fixed, nodes, out.articulations, v(0, 1, 0),
  );
  fixed.push(part(wing({ rootLE: v(-10.0, 0, -1.7), tipLE: v(-13.0, 0, -2.2), rootChord: 0.2, tipChord: 0.6, thickness: 0.5, normal: v(0, 1, 0), chordDir: vnorm(v(-0.3, 0, 1)), capRoot: true }, finColor), M.paint));
  // APU exhaust.
  fixed.push(part(cylinder(v(-20.4, 0, -0.95), v(-20.75, 0, -0.95), 0.1, 0.09, 10), M.darkMetal));

  // Landing gear.
  const g = def.gear;
  const nz = g[0].pos.z - g[0].wheelRadius;
  gearLeg(M, {
    gearIndex: 0, hinge: v(g[0].pos.x, 0, 1.55),
    wheelCentres: [v(g[0].pos.x, -0.26, nz), v(g[0].pos.x, 0.26, nz)],
    wheelRadius: g[0].wheelRadius, wheelWidth: 0.24, strutRadius: 0.11, steer: true,
    retractAxis: v(0, 1, 0), retract: 1.65,
  }, nodes, out.articulations);
  for (const i of [1, 2]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    const wz = p.z - g[i].wheelRadius;
    gearLeg(M, {
      gearIndex: i, hinge: v(p.x, p.y, 1.25),
      wheelCentres: [v(p.x, p.y - 0.46, wz), v(p.x, p.y + 0.46, wz)],
      wheelRadius: g[i].wheelRadius, wheelWidth: 0.38, strutRadius: 0.16,
      retractAxis: v(1, 0, 0), retract: s * 1.57,
    }, nodes, out.articulations);
  }
  const tipL = { ...le(17.05), y: -17.05 }, tipR = le(17.05);
  navLights(M, vadd(tipL, v(-0.6, -0.05, 0)), vadd(tipR, v(-0.6, 0.05, 0)), v(-20.75, 0, -0.95), v(-2, 0, -2.0), nodes, out, v(0, 0, 2.2));
  nodes.unshift({ name: 'airframe', parts: fixed });
  out.cockpitHide = ['canopy', 'prop_blur'];
  out.glb = buildGlb({ name: 'airliner', children: nodes });
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Fighter: blended body, bubble canopy, all-moving tail, afterburner
// ---------------------------------------------------------------------------------------------------

function buildFighter(l: Livery): BuiltModel {
  const def = aircraftById('fighter');
  const M = materials(l);
  const out = newOut();
  const nodes: Node[] = [];
  const fixed: Part[] = [];
  const deg = Math.PI / 180;
  const camo: ColorFn = (p) => {
    const n = Math.sin(p.x * 0.9 + p.y * 1.7) + Math.sin(p.y * 0.8 - p.x * 0.5);
    return n > 0.6 ? l.primary : l.base;
  };
  const fus: Station[] = [
    { x: 8.0, w: 0.04, top: 0.04, bot: 0.04, z: 0.08 },
    { x: 7.0, w: 0.3, top: 0.3, bot: 0.3, z: 0.08 },
    { x: 5.5, w: 0.55, top: 0.52, bot: 0.55, z: 0.1, e: 2.2 },
    { x: 4.4, w: 0.7, top: 0.62, bot: 0.66, z: 0.12, e: 2.3 },
    { x: 3.0, w: 0.86, top: 0.7, bot: 0.8, z: 0.15, e: 2.5 },
    { x: 1.2, w: 1.02, top: 0.74, bot: 0.85, z: 0.15, e: 2.6 },
    { x: -0.5, w: 1.06, top: 0.7, bot: 0.85, z: 0.15, e: 2.6 },
    { x: -2.8, w: 0.98, top: 0.64, bot: 0.74, z: 0.1, e: 2.5 },
    { x: -4.6, w: 0.75, top: 0.6, bot: 0.6, z: 0.05, e: 2.3 },
    { x: -5.9, w: 0.56, top: 0.56, bot: 0.56, z: 0.0 },
  ];
  fixed.push(part(loft(fus, 36, camo), M.paint));
  // Radome tip & pitot.
  fixed.push(part(cylinder(v(8.0, 0, 0.08), v(8.6, 0, 0.08), 0.03, 0.01, 6), M.metal));
  // Canopy.
  nodes.push({ name: 'canopy', parts: [part(ellipsoid(v(3.5, 0, -0.55), v(1.9, 0.47, 0.55), 16), M.canopy)] });
  // Intake.
  const intake: Station[] = [
    { x: 3.7, w: 0.55, top: 0.24, bot: 0.24, z: 1.0, e: 2.4 },
    { x: 2.5, w: 0.6, top: 0.3, bot: 0.3, z: 0.95, e: 2.4 },
    { x: 0.3, w: 0.62, top: 0.25, bot: 0.2, z: 0.8, e: 2.4 },
  ];
  fixed.push(part(loft(intake, 20, camo), M.paint));
  fixed.push(part(cap(ringOf({ ...intake[0], w: intake[0].w * 0.92, top: intake[0].top * 0.85, bot: intake[0].bot * 0.85 }, 20).map((p) => ({ ...p, x: 3.69 })), v(1, 0, 0)), M.black));
  // Nozzle.
  fixed.push(part(cylinder(v(-5.85, 0, 0), v(-7.0, 0, 0), 0.56, 0.5, 20, false), M.darkMetal));
  fixed.push(part(disc(v(-6.95, 0, 0), 0.5, 0, 20), M.black));
  nodes.push({ name: 'afterburner', parts: [part(cylinder(v(-7.0, 0, 0), v(-10.2, 0, 0), 0.44, 0.02, 16, false), M.flame)] });
  out.afterburner = 'afterburner';
  // Wings with flaperons; LEX.
  const wz = 0.2;
  for (const s of [1, -1]) {
    const y = (yy: number) => yy * s;
    const leAt = (yy: number) => v(1.9 - (yy - 1.0) * Math.tan(40 * deg), y(yy), wz);
    const chordAt = (yy: number) => 5.0 - (yy - 1.0) * (4.0 / 3.5);
    surface(
      [
        { root: { le: leAt(1.0), chord: chordAt(1.0) }, tip: { le: leAt(3.3), chord: chordAt(3.3) }, hinge: 0.78, kind: s > 0 ? 'flaperonR' : 'flaperonL', max: 20 * deg, name: `flaperon_${s > 0 ? 'R' : 'L'}` },
        { root: { le: leAt(3.3), chord: chordAt(3.3) }, tip: { le: leAt(4.5), chord: chordAt(4.5) }, capTip: true },
      ],
      0.045, camo, M.paint, fixed, nodes, out.articulations,
    );
    fixed.push(part(wing({ rootLE: v(4.6, y(0.75), 0.18), tipLE: v(1.9, y(1.05), wz), rootChord: 2.4, tipChord: 3.4, thickness: 0.03, capTip: true }, camo), M.paint));
    // Wingtip rail & missile.
    fixed.push(part(cylinder(v(-0.6, y(4.62), wz), v(-2.4, y(4.62), wz), 0.06, 0.06, 8), M.base));
    fixed.push(part(cylinder(v(0.6, y(4.62), wz + 0.13), v(-2.3, y(4.62), wz + 0.13), 0.065, 0.065, 10), M.metal));
    fixed.push(part(cylinder(v(0.9, y(4.62), wz + 0.13), v(0.6, y(4.62), wz + 0.13), 0.005, 0.065, 10), M.darkMetal));
    // Stabilator (all moving).
    const pivot = v(-4.75, y(1.5), 0.25);
    const stab = wing({ rootLE: v(-3.9, y(0.95), 0.2), tipLE: v(-5.65, y(3.05), 0.55), rootChord: 2.6, tipChord: 1.0, thickness: 0.04, capRoot: true, capTip: true }, camo);
    stab.translate(vscale(pivot, -1));
    const name = `stab_${s > 0 ? 'R' : 'L'}`;
    nodes.push({ name, translation: pivot, parts: [part(stab, M.paint)] });
    out.articulations.push({ node: name, kind: s > 0 ? 'stabR' : 'stabL', hinge: pivot, axis: v(0, 1, 0), scale: 21 * deg });
    // Ventral fin.
    fixed.push(part(wing({ rootLE: v(-3.6, y(0.55), 0.7), tipLE: v(-4.4, y(0.85), 1.25), rootChord: 1.3, tipChord: 0.6, thickness: 0.05, normal: vnorm(v(0, s, 0.4)), capTip: true }, camo), M.paint));
  }
  surface(
    [{ root: { le: v(-2.5, 0, -0.6), chord: 3.5 }, tip: { le: v(-5.4, 0, -3.65), chord: 1.1 }, hinge: 0.7, kind: 'rudder', max: 30 * deg, name: 'rudder', capTip: true }],
    0.05, (p) => (p.z < -3.0 ? l.secondary : camo(p)), M.paint, fixed, nodes, out.articulations, v(0, 1, 0),
  );
  const g = def.gear;
  gearLeg(M, { gearIndex: 0, hinge: v(g[0].pos.x, 0, 0.95), wheelCentres: [v(g[0].pos.x, 0, g[0].pos.z - g[0].wheelRadius)], wheelRadius: g[0].wheelRadius, wheelWidth: 0.16, strutRadius: 0.06, steer: true, retractAxis: v(0, 1, 0), retract: -1.6 }, nodes, out.articulations);
  for (const i of [1, 2]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    gearLeg(M, { gearIndex: i, hinge: v(p.x, s * 0.85, 0.85), wheelCentres: [v(p.x, p.y, p.z - g[i].wheelRadius)], wheelRadius: g[i].wheelRadius, wheelWidth: 0.2, strutRadius: 0.07, retractAxis: v(1, 0, 0), retract: s * 1.5 }, nodes, out.articulations);
  }
  navLights(M, v(-1.2, -4.5, wz - 0.05), v(-1.2, 4.5, wz - 0.05), v(-5.5, 0, -3.66), v(-3.0, 0, -0.82), nodes, out, v(-1.0, 0, 1.0));
  nodes.unshift({ name: 'airframe', parts: fixed });
  out.cockpitHide = ['canopy', 'prop_blur'];
  out.glb = buildGlb({ name: 'fighter', children: nodes });
  return out;
}

const BUILDERS: Record<string, (l: Livery) => BuiltModel> = {
  trainer: buildTrainer,
  aerobatic: buildAerobatic,
  airliner: buildAirliner,
  fighter: buildFighter,
};

const cache = new Map<string, BuiltModel>();

export function buildAircraftModel(aircraftId: string, liveryId: string): BuiltModel {
  const key = `${aircraftId}:${liveryId}`;
  let m = cache.get(key);
  if (!m) {
    m = (BUILDERS[aircraftId] ?? buildTrainer)(liveryById(liveryId));
    cache.set(key, m);
  }
  return m;
}
