// OS-F2: single-engine fly-by-wire multirole fighter (F-16 class), 14.6 m long, 9.5 m span.
// Blended wing-body with leading-edge extensions, chin intake, frameless bubble canopy, cropped
// delta wing with flaperons, all-moving anhedral stabilators, single fin, ventral fins, wingtip
// rails, convergent nozzle with petals and an afterburner plume.

import { aircraftById } from '../aircraft';
import { Body, type Pt } from './body';
import { disc, ellipsoid, hermite, lathe, loft, Mesh, panel, plate, project, samples, sectionPoint, tube, v, type Part, type Section, type Station } from './gltf';
import { css, shade, type Ctx, type PaintContext } from './paint';
import { bladeAntenna, DEG, gearLeg, liftingSurface, lights, sec, verticalTail, type Livery, type ModelBuilder } from './parts';

const XN = 7.72;
const XT = -5.9;

// Main fuselage (without the intake trunk, which is lofted separately under it).
const crown = hermite([[XN, 0.1, -0.6], [7.0, -0.2, 0.32], [6.1, -0.47, 0.2], [5.0, -0.6, 0.06], [3.2, -0.66, 0.02], [2.2, -0.74, 0.04], [0.5, -0.79, 0], [-1.5, -0.77, -0.02], [-3.2, -0.73, -0.03], [-4.8, -0.62, -0.1], [XT, -0.5, -0.12]]);
const keel = hermite([[XN, 0.14, 0.4], [7.0, 0.36, 0.22], [6.0, 0.52, 0.1], [4.6, 0.6, 0.02], [2.0, 0.64, 0], [-1.5, 0.64, 0], [-3.5, 0.58, -0.05], [XT, 0.52, -0.06]]);
const width = hermite([[XN, 0.012, -0.6], [7.0, 0.33, -0.35], [6.0, 0.5, -0.12], [5.0, 0.58, -0.06], [3.0, 0.62, -0.04], [1.0, 0.7, -0.03], [-1.0, 0.72, 0.02], [-3.0, 0.68, 0.03], [-4.8, 0.6, 0.05], [XT, 0.54, 0.05]]);
const expo = hermite([[XN, 2.0, 0], [6.0, 2.1, 0], [3.0, 2.8, 0], [-2.0, 2.8, 0], [-4.5, 2.2, 0], [XT, 2.0, 0]]);

export function fighterFuselage(x: number): Station {
  const t = crown(x), b = keel(x);
  const zc = (t + b) / 2;
  const e = expo(x);
  return { x, w: Math.max(0.004, width(x)), top: zc - t, bot: b - zc, z: zc, e, eb: e * 0.9 };
}

// Intake trunk: chin intake from the lip at x 4.15 aft, faired into the belly.
const XI = 4.15;
const trunkBot = hermite([[XI, 1.0, 0.0], [2.0, 1.0, 0], [-0.5, 0.97, -0.04], [-2.2, 0.82, -0.14], [-3.4, 0.62, -0.1]]);
const trunkW = hermite([[XI, 0.52, -0.05], [2.5, 0.6, -0.04], [0.0, 0.66, 0], [-2.2, 0.6, 0.06], [-3.4, 0.4, 0.15]]);
function trunkStation(x: number): Station {
  const bot = trunkBot(x);
  const top = 0.32;
  const zc = (top + bot) / 2;
  return { x, w: trunkW(x), top: zc - top, bot: bot - zc, z: zc, e: 2.7, eb: 2.4 };
}

export function buildFighter(B: ModelBuilder): void {
  const def = aircraftById('fighter');
  const M = B.M;
  B.charts.atlas('main', 2048, 2048, 2);
  const paint = M.paint('main');
  const body = new Body(fighterFuselage, XN, 0.7, 'fus');
  const fusChart = B.charts.rawChart('main', 'fus');
  const xs = [...samples(XN, 5.6, 20, 'start'), ...samples(5.3, -4.6, 34), ...samples(-4.8, XT, 5)];
  B.add(body.build(xs, 60, fusChart), paint);

  // Intake trunk (projected onto the fuselage chart so the belly paint flows over it), lip, duct.
  const trunkSt = samples(XI, -3.4, 24).map(trunkStation);
  B.add(project(loft(trunkSt, { seg: 40 }), body.projector(fusChart.id)), paint);
  {
    const s0 = trunkStation(XI);
    const lip = loft(
      [
        { ...s0, x: XI },
        { ...s0, x: XI + 0.035, w: s0.w * 0.96, top: s0.top * 0.95, bot: s0.bot * 0.95 },
        { ...s0, x: XI + 0.02, w: s0.w * 0.9, top: s0.top * 0.88, bot: s0.bot * 0.88 },
      ],
      { seg: 40 },
    );
    B.add(lip, M.greyPaint);
    const duct = loft(samples(XI + 0.02, XI - 1.3, 6).map((x, i) => ({ ...s0, x, w: s0.w * (0.9 - i * 0.03), top: s0.top * (0.88 - i * 0.03), bot: s0.bot * (0.88 - i * 0.03) })), { seg: 40, orient: 'in' });
    B.add(duct, M.matte);
    B.add(disc(v(XI - 1.28, 0, s0.z), Math.max(s0.w, s0.top) * 0.8, 0, 32, v(1, 0, 0), false), M.black);
  }

  // ----------------------------------------------------------------------------------------------
  // Canopy, pilot, cockpit tub.
  // ----------------------------------------------------------------------------------------------
  const canTop = hermite([[6.2, -0.5, -0.5], [5.6, -1.02, -0.62], [5.0, -1.27, -0.26], [4.3, -1.38, -0.04], [3.6, -1.34, 0.12], [3.0, -1.17, 0.38], [2.4, -0.92, 0.36], [1.9, -0.79, 0.15]]);
  const canW = hermite([[6.2, 0.3, -0.2], [5.4, 0.42, -0.08], [4.4, 0.45, 0], [3.4, 0.4, 0.07], [2.4, 0.3, 0.12], [1.9, 0.2, 0.15]]);
  {
    const cs: Station[] = samples(6.2, 1.9, 22).map((x) => {
      const sill = crown(x) + 0.02;
      return { x, w: canW(x), top: Math.max(0.01, sill - canTop(x)), bot: 0.02, z: sill, e: 2.1, eb: 2 };
    });
    const glass = loft(cs, { seg: 44 });
    const frame = new Mesh();
    const bow = (x: number, r: number) => {
      const st = cs.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
      const pts = [];
      for (let i = 0; i <= 18; i++) pts.push(sectionPoint({ ...st, w: st.w + 0.006, top: st.top + 0.006 }, Math.PI + (i / 18) * Math.PI));
      for (let i = 0; i < pts.length - 1; i++) frame.append(tube(pts[i], pts[i + 1], r, r, 8, false));
    };
    bow(3.45, 0.03);
    for (const s of [1, -1]) {
      const pts = cs.map((st) => v(st.x, s * (st.w + 0.01), st.z - 0.005));
      for (let i = 0; i < pts.length - 1; i++) frame.append(tube(pts[i], pts[i + 1], 0.025, 0.025, 8, false));
    }
    B.node({ name: 'canopy', parts: [{ mesh: glass, material: M.canopy }, { mesh: frame, material: M.matte }] });
    const pilot: Part[] = [
      { mesh: ellipsoid(v(4.62, 0, -1.0), v(0.16, 0.135, 0.15), 14), material: M.helmet },
      { mesh: ellipsoid(v(4.76, 0, -0.98), v(0.06, 0.11, 0.07), 10), material: M.visor },
      { mesh: ellipsoid(v(4.5, 0, -0.68), v(0.17, 0.25, 0.24), 12), material: M.flight },
      { mesh: ellipsoid(v(4.22, 0, -0.85), v(0.08, 0.26, 0.38), 10), material: M.seat },
      { mesh: ellipsoid(v(4.18, 0, -1.22), v(0.07, 0.2, 0.06), 8), material: M.seat },
      // Glareshield / HUD combiner.
      { mesh: ellipsoid(v(5.55, 0, crown(5.55) - 0.05), v(0.3, 0.3, 0.09), 12), material: M.interior },
      { mesh: plate([v(5.62, -0.1, -0.78), v(5.62, 0.1, -0.78), v(5.55, 0.1, -0.95), v(5.55, -0.1, -0.95)], v(1, 0, -0.3), 0.006), material: M.glass },
    ];
    B.node({ name: 'pilot', parts: pilot });
  }

  // ----------------------------------------------------------------------------------------------
  // Wing with leading-edge extension; flaperons.
  // ----------------------------------------------------------------------------------------------
  const wingUp = B.charts.chart('main', 'wing_up', (p) => [-p.x, Math.abs(p.y)]);
  const wingLo = B.charts.chart('main', 'wing_lo', (p) => [-p.x, Math.abs(p.y)]);
  const WZ = 0.14;
  const TE = -3.1;
  const TIP = 4.55;
  const leAt = (y: number) => {
    if (y >= 1.12) return 0.76 - (y - 1.12) * Math.tan(40 * DEG);
    // LEX: ogive curve from the wing root to the nose.
    const f = (1.12 - y) / (1.12 - 0.42);
    return 0.76 + Math.pow(f, 0.75) * 4.7;
  };
  const ws = (y: number, t = 0.042): Section => sec(v(leAt(y), y, WZ), leAt(y) - TE, t);
  const lexYs = [0.42, 0.58, 0.72, 0.85, 0.96, 1.05, 1.12];
  const bays = [];
  for (let i = 0; i < lexYs.length - 1; i++) bays.push({ a: ws(lexYs[i], 0.03), b: ws(lexYs[i + 1], i === lexYs.length - 2 ? 0.042 : 0.03), pieces: [{ range: [0, 1] as [number, number] }] });
  bays.push({ a: ws(1.12), b: ws(1.2), pieces: [{ range: [0, 1] as [number, number] }] });
  bays.push({ a: ws(1.2), b: ws(3.35), pieces: [{ range: [0, 0.73] as [number, number] }, { range: [0.73, 1] as [number, number], kind: 'flaperonR' as const, name: 'flaperon', max: 20 * DEG }] });
  bays.push({ a: ws(3.35), b: ws(TIP), pieces: [{ range: [0, 1] as [number, number] }] });
  liftingSurface(B, bays, { material: paint, upper: wingUp, lower: wingLo, mirror: true, chordSeg: 14 });

  // Wingtip launch rails with training rounds.
  for (const s of [1, -1]) {
    const y = s * (TIP + 0.06);
    const rail = new Mesh();
    rail.append(plate([v(-1.45, y, WZ), v(-3.25, y, WZ), v(-3.2, y, WZ + 0.1), v(-1.55, y, WZ + 0.1)], v(0, 1, 0), 0.09));
    B.add(rail, M.greyPaint);
    const my = s * (TIP + 0.06), mz = WZ + 0.18;
    const msl = new Mesh();
    msl.append(tube(v(-0.75, my, mz), v(-3.55, my, mz), 0.064, 0.064, 14, true));
    msl.append(lathe([[-0.4, 0.0], [-0.55, 0.04], [-0.75, 0.064]], { centre: v(0, my, mz), seg: 14 }));
    B.add(msl, M.white);
    const fins = new Mesh();
    for (const a of [0, Math.PI / 2]) {
      const c = Math.cos(a), sn = Math.sin(a);
      const fin = (x0: number, x1: number, span: number) =>
        plate([v(x0, my - c * span, mz - sn * span), v(x0, my + c * span, mz + sn * span), v(x1, my + c * span, mz + sn * span), v(x1, my - c * span, mz - sn * span)], v(0, sn, -c), 0.008);
      fins.append(fin(-3.3, -3.55, 0.3));
      fins.append(fin(-1.0, -1.15, 0.14));
    }
    B.add(fins, M.greyPaint);
    B.add(ellipsoid(v(-0.42, my, mz), v(0.03, 0.03, 0.03), 8), M.glass);
  }

  // ----------------------------------------------------------------------------------------------
  // Tail: fin + rudder, drag chute fairing, stabilators, ventral fins.
  // ----------------------------------------------------------------------------------------------
  const finR = B.charts.chart('main', 'fin_R', (p) => [p.x, p.z]);
  const finL = B.charts.chart('main', 'fin_L', (p) => [-p.x, p.z]);
  const zRoot = -0.7, zTip = -3.55;
  const finSec = (z: number): Section => {
    const f = (z - zRoot) / (zTip - zRoot);
    return { le: v(-2.75 - f * 2.95, 0, z), chord: 3.25 - f * 2.15, t: 0.05, up: v(0, 1, 0), aft: v(-1, 0, 0) };
  };
  verticalTail(B, finSec, { zRoot, zRud: -0.85, zTip, rudC: 0.7, material: paint, finR, finL, max: 30 * DEG, capFrac: 0.22, chordSeg: 12 });
  // Fin tip antenna fairing and root fillet.
  B.add(project(tube(v(-5.35, 0, zTip + 0.02), v(-6.95, 0, zTip + 0.02), 0.05, 0.045, 10), (_c, n) => (n.y >= 0 ? finR : finL)), paint);
  B.add(project(panel({ le: v(-1.4, 0, -0.76), chord: 1.6, t: 0.05, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { le: v(-2.9, 0, -0.95), chord: 0.4, t: 0.2, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { chordSeg: 8 }), (_c, n) => (n.y >= 0 ? finR : finL)), paint);
  // Drag chute housing at the fin root.
  B.add(project(lathe([[-5.2, 0.0], [-5.35, 0.14], [-5.7, 0.2], [-6.55, 0.2], 'corner', [-6.55, 0.2], [-6.55, 0.0]], { centre: v(0, 0, -0.72), seg: 16 }), (_c, n) => (n.y >= 0 ? finR : finL)), paint);

  const stabUp = B.charts.chart('main', 'stab_up', (p) => [-p.x, Math.abs(p.y)]);
  const stabLo = B.charts.chart('main', 'stab_lo', (p) => [-p.x, Math.abs(p.y)]);
  const anh = Math.tan(10 * DEG);
  const stabSec = (y: number): Section => sec(v(-4.45 - (y - 0.62) * Math.tan(40 * DEG), y, 0.12 + (y - 0.62) * anh), 2.3 - (y - 0.62) * 0.7, 0.045);
  for (const s of [1, -1]) {
    const m = panel(stabSec(0.62), stabSec(2.8), { chordSeg: 12, capRoot: true, capTip: true, upper: stabUp, lower: stabLo });
    const pivot = v(-5.3, 0.66, 0.12);
    const mesh = s > 0 ? m : m.mirrored();
    const pv = v(pivot.x, s * pivot.y, pivot.z);
    const name = s > 0 ? 'stab_R' : 'stab_L';
    const spindle = tube(v(0, 0, 0), v(0, -s * 0.12, 0), 0.06, 0.06, 10);
    B.node({ name, translation: pv, parts: [{ mesh: mesh.translate(v(-pv.x, -pv.y, -pv.z)), material: paint }, { mesh: spindle, material: M.darkMetal }] });
    B.art({ node: name, kind: s > 0 ? 'stabR' : 'stabL', hinge: pv, axis: v(0, 1, s * anh * 0), scale: 21 * DEG });
    // Ventral fin.
    const vx0 = -3.35, vx1 = -4.6;
    const vf = plate([v(vx0, s * 0.42, 0.62), v(vx1, s * 0.42, 0.6), v(vx1 + 0.1, s * 0.52, 1.02), v(vx1 + 0.55, s * 0.52, 1.02)], v(0, s, -0.25 * s), 0.035);
    B.add(project(vf, () => stabLo), paint);
    // Stabilator root fairing (boom).
    B.add(project(loft(samples(-3.9, -6.05, 6).map((x, i, a) => ({ x, y: s * 0.62, z: 0.12, w: 0.1, top: 0.08 + 0.04 * Math.sin((i / (a.length - 1)) * Math.PI), bot: 0.08, e: 2 } as Station)), { seg: 12 }), () => stabLo), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Engine nozzle and afterburner.
  // ----------------------------------------------------------------------------------------------
  const nz = fighterFuselage(XT).z;
  {
    const prof = lathe([[XT + 0.02, 0.555], [XT - 0.25, 0.545], [XT - 0.7, 0.49], [XT - 0.98, 0.45], 'corner', [XT - 0.98, 0.45], [XT - 0.98, 0.415], 'corner', [XT - 0.98, 0.415], [XT - 0.5, 0.45], [XT - 0.1, 0.47]], { centre: v(0, 0, nz), seg: 32 });
    B.add(prof, M.titanium);
    // Petal seams (thin dark strips on the outer surface).
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const p = (x: number, r: number) => v(x, Math.cos(a) * r, nz + Math.sin(a) * r);
      B.add(tube(p(XT - 0.3, 0.548), p(XT - 0.95, 0.458), 0.012, 0.012, 4, false), M.darkMetal);
    }
    B.add(disc(v(XT - 0.15, 0, nz), 0.47, 0.12, 32, v(-1, 0, 0), false), M.burnt);
    B.add(lathe([[XT - 0.05, 0.13], [XT - 0.3, 0.05], [XT - 0.36, 0.0]], { centre: v(0, 0, nz), seg: 16 }), M.burnt);
    // Afterburner: outer plume with shock diamonds and a bright core.
    const flame = lathe([[XT - 0.9, 0.42], [XT - 1.6, 0.36], [XT - 2.6, 0.26], [XT - 3.8, 0.12], [XT - 4.6, 0.0]], { centre: v(0, 0, nz), seg: 24 });
    const core = lathe([[XT - 0.85, 0.3], [XT - 1.3, 0.22], [XT - 1.45, 0.27], [XT - 1.9, 0.16], [XT - 2.05, 0.2], [XT - 2.6, 0.08], [XT - 2.9, 0.0]], { centre: v(0, 0, nz), seg: 20 });
    B.node({ name: 'afterburner', parts: [{ mesh: flame, material: M.flame }, { mesh: core, material: M.flameCore }] });
    B.out.afterburner = 'afterburner';
  }

  // ----------------------------------------------------------------------------------------------
  // Landing gear (retracts): nose leg on the intake trunk, mains in the fuselage sides.
  // ----------------------------------------------------------------------------------------------
  const g = def.gear;
  const misc = B.charts.chart('main', 'misc', (p) => [p.x, p.z]);
  {
    const p = g[0].pos;
    const r = g[0].wheelRadius;
    const top = v(p.x, 0, 0.98);
    const doors: Part[] = [];
    for (const s of [1, -1]) doors.push({ mesh: project(plate([v(p.x + 0.35, s * 0.2, 1.0), v(p.x - 0.55, s * 0.2, 1.0), v(p.x - 0.55, s * 0.22, 1.35), v(p.x + 0.3, s * 0.22, 1.3)], v(0, 1, 0), 0.02), () => misc), material: paint });
    gearLeg(B, { index: 0, hinge: top, top, wheels: [v(p.x, 0, p.z - r)], radius: r, width: 0.16, style: 'oleo', strutR: 0.055, pistonLen: 0.12, steer: true, fork: true, retractAxis: v(0, 1, 0), retract: -1.6, legParts: doors });
  }
  for (const i of [1, 2]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    const r = g[i].wheelRadius;
    const hinge = v(p.x, s * 0.7, 0.88);
    const door = project(plate([v(p.x + 0.45, s * 1.0, 0.9), v(p.x - 0.45, s * 1.0, 0.9), v(p.x - 0.4, s * 0.93, 1.35), v(p.x + 0.4, s * 0.93, 1.35)], v(0, s, 0), 0.025), () => misc);
    gearLeg(B, {
      index: i, hinge, top: hinge, wheels: [v(p.x, p.y, p.z - r)], radius: r, width: 0.2, style: 'oleo', strutR: 0.07, pistonLen: 0.15,
      retractAxis: v(1, 0, 0), retract: -s * 1.5, legParts: [{ mesh: door, material: paint }],
    });
  }

  // Antennas, pitot, AoA vanes.
  const ant = new Mesh();
  ant.append(bladeAntenna(v(1.2, 0, crown(1.2) - 0.01), v(0, 0, -1), 0.16, 0.18, 0.6));
  ant.append(bladeAntenna(v(-0.6, 0, trunkBot(-0.6) + 0.01), v(0, 0, 1), 0.14, 0.16, 0.6));
  for (const s of [1, -1]) ant.append(plate([v(6.6, s * 0.3, 0.1), v(6.45, s * 0.36, 0.1), v(6.42, s * 0.36, 0.06), v(6.52, s * 0.3, 0.06)], v(0, 0, 1), 0.006));
  B.add(ant, M.matte);
  B.add(tube(v(XN - 0.05, 0, 0.12), v(XN + 0.75, 0, 0.13), 0.022, 0.012, 8), M.metal);

  lights(B, {
    left: v(-1.25, -0.72, 0.42),
    right: v(-1.25, 0.72, 0.42),
    tail: v(-6.96, 0, zTip + 0.02),
    beacons: [v(-5.6, 0, zTip + 0.05)],
    strobes: [v(-3.0, -TIP - 0.08, WZ - 0.02), v(-3.0, TIP + 0.08, WZ - 0.02)],
    size: 0.035,
  });
  B.out.cockpitHide = ['canopy', 'pilot'];
  B.painters.set('main', (P) => paintFighter(P, B.livery, body, { leAt, TE, TIP }));
}

// -------------------------------------------------------------------------------------------------
// Livery
// -------------------------------------------------------------------------------------------------

function paintFighter(P: PaintContext, l: Livery, body: Body, g: { leAt: (y: number) => number; TE: number; TIP: number }): void {
  const mil = l.scheme === 'military';
  const dark = l.scheme === 'dark';
  const pri = css(l.primary), sec2 = css(l.secondary), base = css(l.base);
  const upper = mil ? css(shade(l.base, 0.86)) : base;
  const fill = (b: (c: Ctx) => void, col: string | null, surf?: { rough?: number; metal?: number; ao?: number } | null, h?: number) => P.fill(b, col, surf ?? null, h ?? null);
  const poly = (c: Ctx, pts: Pt[]) => {
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
  };
  const surf = { rough: mil ? 0.62 : 0.38, metal: 0.05 };

  // Fuselage.
  P.use('fus');
  P.fillChart(base, surf);
  for (const s of [1, -1]) {
    if (mil) {
      // Counter-shading: darker grey on top, disruptive patches on the sides.
      fill((c) => body.bandPath(c, 6.6, XT, () => -2, (x) => crown(x) + 0.3, s), upper);
      fill((c) => body.sidePath(c, [[3.2, -0.2], [1.4, -0.5], [-0.8, -0.35], [-1.2, 0.0], [0.6, 0.1]], s), css(shade(l.base, 0.78)));
      fill((c) => body.sidePath(c, [[-2.0, -0.5], [-3.8, -0.6], [-5.0, -0.2], [-3.2, 0.0]], s), css(shade(l.base, 0.78)));
    } else {
      // Demo scheme: sweeping primary flash along the side, secondary pinstripe.
      const z0 = (x: number) => 0.18 - (x - 3) * 0.06;
      fill((c) => body.bandPath(c, 6.4, -5.85, (x) => z0(x) - 0.28 - Math.max(0, x - 4) * 0.08, (x) => z0(x), s), pri);
      fill((c) => body.bandPath(c, 6.4, -5.85, (x) => z0(x) + 0.04, (x) => z0(x) + 0.09, s), sec2);
    }
    // Panel lines: access doors, gun port (left), fuel caps.
    for (const pnl of [[[5.3, 0.1], [4.6, 0.1], [4.6, 0.38], [5.3, 0.38]], [[2.3, -0.3], [1.4, -0.3], [1.4, 0.1], [2.3, 0.1]], [[-1.6, -0.4], [-2.8, -0.4], [-2.8, 0.0], [-1.6, 0.0]], [[-3.4, -0.3], [-4.3, -0.3], [-4.3, 0.15], [-3.4, 0.15]]] as Pt[][]) {
      P.stroke((c) => body.sidePath(c, pnl, s), 'rgba(0,0,0,0.25)', 0.01, 0.2, 0.012);
      P.rivets(body.xz(pnl[0][0], pnl[0][1], s), body.xz(pnl[1][0], pnl[1][1], s), 0.06);
    }
    // Tail number on the intake side and a small national-style generic roundel.
    body.text(P, `OS-F${l.reg}`, 2.6, 0.35, s, 0.17, mil ? 'rgba(40,44,50,0.8)' : dark ? sec2 : 'rgba(22,24,28,0.9)', { weight: '700' });
    // Warning triangle near the canopy rail and boarding step stencil.
    body.text(P, 'RESCUE', 5.0, -0.45, s, 0.05, 'rgba(200,60,20,0.85)', { weight: '700' });
  }
  for (const x of [6.8, 6.1, 3.0, 0.5, -1.6, -3.4, -4.6]) body.frame(P, x, 0.55);
  // Radome slightly different shade, cockpit tub under the canopy, spine stripe.
  fill((c) => body.phiPath(c, [[XN + 0.1, -3.2], [XN + 0.1, 3.2], [6.82, 3.2], [6.82, -3.2]]), css(shade(l.base, mil ? 0.82 : 0.9)), { rough: 0.55 });
  fill((c) => body.phiPath(c, [[6.15, -0.6], [6.15, 0.6], [2.0, 0.6], [2.0, -0.6]]), '#18191c', { rough: 0.85, metal: 0 }, 0.5);
  if (!mil) fill((c) => body.phiPath(c, [[1.9, -0.12], [1.9, 0.12], [-4.4, 0.06], [-4.4, -0.06]]), pri);
  // Walkway markings and refuelling receptacle.
  P.stroke((c) => body.phiPath(c, [[0.4, -0.08], [0.4, 0.08], [0.0, 0.08], [0.0, -0.08]]), 'rgba(0,0,0,0.6)', 0.012, 0.2, 0.012);

  // Wings.
  const wp = (y: number, f: number): Pt => [-(g.leAt(y) - (g.leAt(y) - g.TE) * f), y];
  for (const nm of ['wing_up', 'wing_lo']) {
    P.use(nm);
    const up = nm === 'wing_up';
    P.fillChart(up ? upper : base, surf);
    if (!mil && up) {
      // Big primary flash from the LEX to the tip.
      fill((c) => poly(c, [wp(0.42, 0.05), wp(4.7, -0.1), wp(4.7, 0.65), wp(1.3, 0.55)]), pri);
      fill((c) => poly(c, [wp(1.3, 0.6), wp(4.7, 0.7), wp(4.7, 0.78), wp(1.3, 0.68)]), sec2);
    } else if (!mil) {
      fill((c) => poly(c, [wp(1.5, 0.0), wp(4.7, -0.1), wp(4.7, 0.35), wp(1.5, 0.35)]), sec2);
    } else if (up) {
      fill((c) => poly(c, [wp(1.6, 0.1), wp(3.2, 0.05), wp(3.9, 0.6), wp(2.0, 0.8)]), css(shade(l.base, 0.78)));
    }
    // LE flap line, flaperon outline, panel lines.
    const line = (f: number, y0: number, y1: number) => P.panelLine([wp(y0, f), wp(y1, f)], 0.7);
    line(0.16, 1.12, g.TIP);
    line(0.73, 1.2, 3.35);
    for (const y of [1.2, 3.35]) P.panelLine([wp(y, 0.73), wp(y, 1.0)], 0.7);
    for (const y of [1.6, 2.2, 2.8, 3.6]) P.panelLine([wp(y, 0.16), wp(y, 0.7)], 0.4);
    if (up) {
      P.text('NO STEP', wp(2.4, 0.45), [0, 1], [-1, 0], 0.07, 'rgba(30,30,30,0.6)');
      // Generic low-visibility emblem: ring with "OS".
      const c0 = wp(3.3, 0.4);
      P.stroke((c) => c.arc(c0[0], c0[1], 0.3, 0, Math.PI * 2), mil ? 'rgba(60,64,70,0.7)' : 'rgba(255,255,255,0.85)', 0.045);
      P.text('OS', c0, [0, 1], [-1, 0], 0.22, mil ? 'rgba(60,64,70,0.7)' : 'rgba(255,255,255,0.9)', { weight: '800' });
    }
  }

  // Fin & rudder.
  for (const [nm, sg] of [['fin_R', 1], ['fin_L', -1]] as [string, number][]) {
    P.use(nm);
    const X = (x: number) => sg * x;
    P.fillChart(upper, surf);
    if (!mil) {
      fill((c) => poly(c, [[X(-3.0), -1.2], [X(-7.2), -1.9], [X(-7.2), -3.0], [X(-4.5), -2.6]]), pri);
      fill((c) => poly(c, [[X(-3.0), -1.0], [X(-7.2), -1.7], [X(-7.2), -1.82], [X(-3.0), -1.12]]), sec2);
      P.text('OPENSKY', [X(-5.55), -2.3], [1, 0], [0, 1], 0.22, base, { weight: '800', italic: true });
    } else {
      P.text('OS', [X(-5.1), -2.25], [1, 0], [0, 1], 0.4, 'rgba(60,64,70,0.75)', { weight: '800' });
    }
    P.text(`F${l.reg}-02`, [X(-5.5), -1.4], [1, 0], [0, 1], 0.14, mil ? 'rgba(50,54,60,0.75)' : dark ? sec2 : 'rgba(25,27,32,0.9)', { weight: '700' });
  }
  for (const nm of ['stab_up', 'stab_lo']) {
    P.use(nm);
    P.fillChart(nm === 'stab_up' ? upper : base, surf);
    if (!mil && nm === 'stab_up') fill((c) => poly(c, [[5.6, 1.8], [7.4, 1.8], [7.4, 2.9], [6.2, 2.9]]), pri);
  }
  P.use('misc');
  P.fillChart(base, surf);
}
