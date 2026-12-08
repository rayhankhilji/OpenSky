// OS-320: single-aisle twin-turbofan airliner (A320 class), 37.6 m long, 34 m span.

import { aircraftById } from '../aircraft';
import { vadd, vnorm, vscale, vsub, type V3 } from '../sim/math';
import {
  airfoilPoint,
  cap,
  disc,
  hermite,
  ellipsoid,
  lathe,
  loft,
  Mesh,
  panel,
  plate,
  project,
  roundTip,
  samples,
  sectionPoint,
  sectionT,
  smoothstep,
  tube,
  v,
  type ChartRef,
  type Part,
  type ProfilePoint,
  type Section,
  type Station,
} from './gltf';
import { css, mix, shade, type Ctx, type PaintContext } from './paint';
import { bladeAntenna, DEG, gearLeg, liftingSurface, lights, sec, surfacePlate, type ModelBuilder, type SurfaceBay } from './parts';

const XN = 17.0; // nose tip
const XT = -20.6; // tail tip
const XN0 = 10.2; // start of nose taper
const XT0 = -8.4; // start of tail cone
const XCAP = 15.55; // start of the rounded radome cap
const W = 1.98, TOP = 2.04, BOT = 1.98;
const VS = 2.0; // fuselage chart: v = loop angle * VS (metres at the nominal radius)

// Nose profile lines before the radome cap (body z of crown and keel, half width, axis height).
const noseCrown = hermite([[XN0, -TOP, 0], [12.4, -1.97, 0.07], [13.7, -1.79, 0.24], [14.75, -1.3, 0.62], [15.55, -0.82, 0.58], [17.0, -0.1, 0.45]]);
const noseKeel = hermite([[XN0, BOT, 0], [12.6, 1.93, -0.06], [14.6, 1.66, -0.2], [17.0, 1.02, -0.32]]);
const noseWidth = hermite([[XN0, W, 0], [12.6, 1.93, -0.07], [14.3, 1.72, -0.2], [15.55, 1.42, -0.3], [17.0, 0.95, -0.32]]);
const noseAxis = hermite([[XN0, 0, 0], [13.0, 0.06, 0.04], [17.0, 0.45, 0.12]]);

/** Fuselage cross-section at body station x. */
export function airlinerFuselage(x: number): Station {
  if (x > XN0) {
    const zc = noseAxis(x);
    const cap = x > XCAP ? Math.sqrt(Math.max(0, 1 - Math.pow((x - XCAP) / (XN - XCAP), 2))) : 1;
    const top = (zc - noseCrown(x)) * cap, bot = (noseKeel(x) - zc) * cap, w = noseWidth(x) * cap;
    return { x, w: Math.max(0.002, w), top: Math.max(0.002, top), bot: Math.max(0.002, bot), z: zc, e: 2 };
  }
  if (x < XT0) {
    const s = (XT0 - x) / (XT0 - XT);
    const zb = BOT + (-0.78 - BOT) * Math.pow(s, 1.32);
    const zt = -TOP + (-1.13 + TOP) * Math.pow(s, 2.3);
    const w = W + (0.17 - W) * Math.pow(s, 1.5);
    const zc = (zt + zb) / 2 + 0.03 * (1 - s) * (1 - s);
    return { x, w, top: zc - zt, bot: zb - zc, z: zc, e: 2 };
  }
  return { x, w: W, top: TOP, bot: BOT, z: 0, e: 2 };
}

/** Fuselage chart helpers for the painter (chart u = metres aft of the nose, v = loop angle * VS). */
const F = {
  xt(x: number, t: number): [number, number] {
    let tt = t;
    while (tt < Math.PI / 2 - 1e-6) tt += Math.PI * 2;
    while (tt > Math.PI * 2.5 + 1e-6) tt -= Math.PI * 2;
    return [XN - x, (tt - Math.PI / 2) * VS];
  },
  /** Point at height z on one side (+1 right, -1 left). */
  xz(x: number, z: number, side: number): [number, number] {
    let t = sectionT(airlinerFuselage(x), z, side);
    // Right side lives in [3PI/2, 5PI/2] (the seam is at the bottom).
    if (side > 0 && t <= Math.PI / 2 + 1e-6) t += Math.PI * 2;
    return F.xt(x, t);
  },
  /** Point at angle phi from the top centre line (+ = right). */
  xp(x: number, phi: number): [number, number] {
    return F.xt(x, Math.PI * 1.5 + phi);
  },
  /** 3D point on the skin. */
  p3(x: number, z: number, side: number): V3 {
    return sectionPoint(airlinerFuselage(x), sectionT(airlinerFuselage(x), z, side));
  },
};

export function buildAirliner(B: ModelBuilder): void {
  const def = aircraftById('airliner');
  const M = B.M;
  const L = B.livery;
  B.charts.atlas('fus', 4096, 1024, 2);
  B.charts.atlas('main', 2048, 2048, 2);
  const fusChart = B.charts.rawChart('fus', 'fus', { rect: [0, 0, 4096, 1024], bounds: [0, 0, XN - XT, Math.PI * 2 * VS] });
  const paintFus = M.paint('fus');
  const paint = M.paint('main');

  // ----------------------------------------------------------------------------------------------
  // Fuselage
  // ----------------------------------------------------------------------------------------------
  const xs = [
    ...samples(XN, XCAP, 12, 'start'),
    ...samples(XCAP - 0.25, XN0, 16, 'none'),
    8.0, 5.0, 2.0, -1.0, -4.0, -6.5,
    ...samples(XT0, XT, 26, 'none'),
  ].filter((x, i, a) => i === 0 || Math.abs(x - a[i - 1]) > 1e-6);
  const stations = xs.map(airlinerFuselage);
  B.add(loft(stations, { seg: 72, chart: fusChart.id, uOrigin: XN, vScale: VS }), paintFus);
  // APU exhaust at the tail tip.
  const tail = airlinerFuselage(XT);
  B.add(cap(Array.from({ length: 24 }, (_, j) => sectionPoint(tail, (j / 24) * Math.PI * 2)), v(-1, 0, 0)), M.burnt);
  B.add(tube(v(XT + 0.05, 0, tail.z), v(XT - 0.08, 0, tail.z), 0.13, 0.125, 16, false), M.burnt);
  B.add(disc(v(XT - 0.02, 0, tail.z), 0.125, 0, 16, v(-1, 0, 0), false), M.black);

  // Fuselage-skin projection for parts that sit on the fuselage (belly fairing, doors...).
  const fusProj = (c: V3): ChartRef => {
    const st = airlinerFuselage(c.x);
    const tc = Math.atan2((c.z - st.z) / Math.max(0.01, c.z > st.z ? st.bot : st.top), c.y / Math.max(0.01, st.w));
    const tcn = tc < Math.PI / 2 ? tc + Math.PI * 2 : tc;
    return {
      id: fusChart.id,
      variant: tcn > Math.PI * 1.5 ? 'hi' : 'lo',
      map: (p) => {
        const s2 = airlinerFuselage(p.x);
        let t = Math.atan2((p.z - s2.z) / Math.max(0.01, p.z > s2.z ? s2.bot : s2.top), p.y / Math.max(0.01, s2.w));
        while (t - tcn > Math.PI) t -= Math.PI * 2;
        while (t - tcn < -Math.PI) t += Math.PI * 2;
        return [XN - p.x, (t - Math.PI / 2) * VS];
      },
    };
  };

  // Wing-to-body (belly) fairing.
  const fairing: Station[] = samples(6.4, -8.0, 24, 'both').map((x) => {
    const f = (x - 6.4) / (-8.0 - 6.4);
    const bulge = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, (f - 0.02) / 0.96))), 0.55);
    const fore = smoothstep(0, 0.35, f), aft = 1 - smoothstep(0.62, 1, f);
    const k = Math.min(fore, aft) * 0.6 + bulge * 0.4;
    return { x, w: 1.6 + 0.52 * k, top: 0.95, bot: 0.92 + 0.48 * k, z: 1.02, e: 2.3, eb: 2.1 };
  });
  B.add(project(loft(fairing, { seg: 48 }), (c) => fusProj(c)), paintFus);

  // Cockpit side window frames are painted; the glass gets a separate very thin clear-coated overlay
  // so reflections look like real glazing (only on the outside; backfaces are culled from inside).

  // ----------------------------------------------------------------------------------------------
  // Wings
  // ----------------------------------------------------------------------------------------------
  const wingUp = B.charts.chart('main', 'wing_up', (p) => [-p.x, Math.abs(p.y)]);
  const wingLo = B.charts.chart('main', 'wing_lo', (p) => [-p.x, Math.abs(p.y)]);
  const sweep = Math.tan(27.2 * DEG);
  const dih = Math.tan(5.1 * DEG);
  const leAt = (y: number) => v(4.2 - (y - 1.95) * sweep, y, 1.15 - (y - 1.95) * dih);
  const chordAt = (y: number) => (y <= 6.3 ? 7.0 - (y - 1.95) * (2.6 / 4.35) : 4.4 - (y - 6.3) * (2.85 / 10.6));
  const tAt = (y: number) => (y <= 6.3 ? 0.152 - ((y - 1.95) / 4.35) * 0.027 : 0.125 - ((y - 6.3) / 10.6) * 0.018);
  const wsec = (y: number): Section => sec(leAt(y), chordAt(y), tAt(y), { camber: 0.018, twist: (2.2 - ((y - 1.2) / 15.7) * 4.0) * DEG });
  const TIP = 16.9;
  const flapC = 0.73, ailC = 0.77, slatC = 0.14;
  const fowler = (y: number) => v(-0.12 * chordAt(y), 0, 0.42 + 0.05 * chordAt(y));
  // Flap track fairings (carried by the flaps).
  const canoe = (y: number, side: number): Mesh => {
    const s = wsec(y);
    const lower = (x: number) => airfoilPoint(s, x, -1);
    const x0 = 0.52, x1 = 1.2;
    const st: Station[] = samples(x0, x1, 14, 'both').map((cx) => {
      const f = (cx - x0) / (x1 - x0);
      const base = cx <= 1 ? lower(cx) : vadd(lower(1), v(-(cx - 1) * s.chord, 0, 0));
      const depth = 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.05)), 0.7) * (1 - 0.35 * f) + 0.02;
      const w = 0.17 * Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.03)), 0.6) + 0.015;
      return { x: base.x, y: y * side, w, top: 0.08, bot: depth, z: base.z, e: 2.2 };
    });
    return loft(st, { seg: 16 });
  };
  const flapIn: Part[] = [{ mesh: project(canoe(4.3, 1), () => wingLo), material: paint }];
  const flapOut: Part[] = [7.4, 9.9].map((y) => ({ mesh: project(canoe(y, 1), () => wingLo), material: paint }));
  const ailExtra: Part[] = [{ mesh: project(canoe(12.35, 1), () => wingLo), material: paint }];
  const bays: SurfaceBay[] = [];
  const bay = (y0: number, y1: number, pieces: SurfaceBay['pieces']) => bays.push({ a: wsec(y0), b: wsec(y1), pieces });
  bay(1.0, 1.95, [{ range: [0, 1] }]);
  bay(1.95, 2.35, [{ range: [0, flapC] }, { range: [flapC, 1], kind: 'flap', name: 'flap_in', max: 35 * DEG, hingeOffset: fowler(4), extras: flapIn }]);
  bay(2.35, 5.15, [
    { range: [0, slatC], kind: 'flap', name: 'slat_in', max: -18 * DEG, hingeOffset: v(-0.9, 0, 0.55) },
    { range: [slatC, flapC] },
    { range: [flapC, 1], kind: 'flap', name: 'flap_in', max: 35 * DEG, hingeOffset: fowler(4) },
  ]);
  bay(5.15, 6.3, [{ range: [0, flapC] }, { range: [flapC, 1], kind: 'flap', name: 'flap_in', max: 35 * DEG, hingeOffset: fowler(4) }]);
  bay(6.3, 6.65, [{ range: [0, flapC] }, { range: [flapC, 1], kind: 'flap', name: 'flap_out', max: 35 * DEG, hingeOffset: fowler(9), extras: flapOut }]);
  bay(6.65, 12.2, [
    { range: [0, slatC], kind: 'flap', name: 'slat_out', max: -20 * DEG, hingeOffset: v(-0.75, 0, 0.45) },
    { range: [slatC, flapC] },
    { range: [flapC, 1], kind: 'flap', name: 'flap_out', max: 35 * DEG, hingeOffset: fowler(9) },
  ]);
  bay(12.2, 15.9, [
    { range: [0, slatC], kind: 'flap', name: 'slat_out', max: -20 * DEG, hingeOffset: v(-0.75, 0, 0.45) },
    { range: [slatC, ailC] },
    { range: [ailC, 1], kind: 'aileronR', name: 'aileron', max: 25 * DEG, extras: ailExtra },
  ]);
  bay(15.9, 16.45, [
    { range: [0, slatC], kind: 'flap', name: 'slat_out', max: -20 * DEG, hingeOffset: v(-0.75, 0, 0.45) },
    { range: [slatC, 1] },
  ]);
  bay(16.45, TIP, [{ range: [0, 1] }]);
  liftingSurface(B, bays, { material: paint, upper: wingUp, lower: wingLo, chordSeg: 16, mirror: true });

  // Spoilers (5 per side) on the upper surface ahead of the flaps.
  const spoilerY = [[4.35, 5.6], [6.75, 8.1], [8.2, 9.55], [9.65, 11.0], [11.1, 12.15]];
  for (const side of [1, -1]) {
    spoilerY.forEach(([y0, y1], i) => {
      const a = wsec(y0), b = wsec(y1);
      const c0 = 0.57, c1 = flapC + 0.015;
      let m = surfacePlate(a, b, c0, c1, 0.006, 0.03, wingUp, 3);
      let ha = vadd(airfoilPoint(a, c0, 1), v(0, 0, 0.0)), hb = airfoilPoint(b, c0, 1);
      if (side < 0) {
        m = m.mirrored();
        ha = { ...ha, y: -ha.y };
        hb = { ...hb, y: -hb.y };
      }
      const hinge = vscale(vadd(ha, hb), 0.5);
      let axis = vnorm(vsub(hb, ha));
      if (axis.y < 0) axis = vscale(axis, -1);
      const name = `spoiler_${side > 0 ? 'R' : 'L'}_${i + 1}`;
      B.node({ name, translation: hinge, parts: [{ mesh: m.translate(vscale(hinge, -1)), material: paint }] });
      B.art({ node: name, kind: 'spoiler', hinge, axis, scale: 45 * DEG });
    });
  }

  // Sharklets: blended upward curve then a swept, tapered blade.
  const winglet = B.charts.chart('main', 'winglet', (p) => [-p.x, p.z]);
  {
    const tip = wsec(TIP);
    const R = 0.7;
    const secs: Section[] = [];
    const N = 7;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * (Math.PI / 2) * 0.93;
      const arc = R * a;
      const le = vadd(tip.le, v(-arc * 0.75, R * Math.sin(a), -R * (1 - Math.cos(a))));
      secs.push({ le, chord: tip.chord - arc * 0.32, t: tip.t * (1 - 0.15 * (i / N)), camber: 0.01, twist: tip.twist, up: v(0, -Math.sin(a), -Math.cos(a)) });
    }
    const top = secs[N];
    const H = 2.15;
    const upDir = v(0, Math.sin(0.07), -Math.cos(0.07));
    secs.push({ ...top, le: vadd(vadd(top.le, vscale(upDir, H)), v(-H * 1.12, 0, 0)), chord: 0.42, t: 0.085 });
    const wm = new Mesh();
    for (let i = 0; i < secs.length - 1; i++) wm.append(panel(secs[i], secs[i + 1], { chordSeg: 14, spanSeg: 1 }));
    wm.append(roundTip(secs[secs.length - 1], upDir, 0.06, {}, 3));
    const wl = project(wm, () => winglet);
    B.add(wl, paint);
    B.add(wl.mirrored(), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Engines
  // ----------------------------------------------------------------------------------------------
  const nacChart = B.charts.rawChart('main', 'nacelle');
  const pylonChart = B.charts.chart('main', 'pylon', (p) => [-p.x, p.z]);
  for (const side of [1, -1]) {
    const ey = def.engine.positions[0].y * side;
    const ez = def.engine.positions[0].z;
    const c = v(0, ey, ez);
    const L0 = { centre: c, seg: 48, phase: side > 0 ? 0 : Math.PI };
    // Outer fan cowl (painted, cylindrical chart).
    const cowl: ProfilePoint[] = [
      [5.95, 1.075], [5.6, 1.1], [5.0, 1.115], [4.3, 1.1], [3.6, 1.04], [3.0, 0.955], [2.55, 0.875],
    ];
    B.add(lathe(cowl, { ...L0, cyl: { id: nacChart.id, u0: 6.2, vLen: 2 * Math.PI * 1.1 } }), paint);
    // Intake lip (polished) and inner barrel.
    B.add(lathe([[5.6, 0.885], [5.95, 0.875], [6.1, 0.9], [6.17, 0.965], [6.14, 1.03], [6.05, 1.065], [5.95, 1.075]], L0), M.polished);
    B.add(lathe([[5.32, 0.87], [5.6, 0.885]], L0), M.gearPaint);
    // Fan face, spinner and blades.
    B.add(disc(v(5.12, ey, ez), 0.88, 0, 48, v(1, 0, 0), false), M.black);
    B.add(lathe([[5.82, 0], [5.78, 0.08], [5.66, 0.19], [5.5, 0.27], [5.3, 0.31], [5.12, 0.31]], { ...L0, seg: 32 }), M.black);
    const fan = new Mesh();
    const nb = 36;
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2;
      const sAt = (r: number): Section => {
        const beta = (62 - (r - 0.3) * 55) * DEG;
        const aft = v(-Math.sin(beta), 0, -Math.cos(beta));
        const up = v(Math.cos(beta), 0, -Math.sin(beta));
        return { le: vadd(v(5.33, r, 0), vscale(aft, -0.11)), chord: 0.2 + (r - 0.3) * 0.08, t: 0.05, aft, up };
      };
      const bm = panel(sAt(0.29), sAt(0.865), { chordSeg: 3, capTip: true });
      const ca = Math.cos(a), sa = Math.sin(a);
      bm.transform((p) => ({ x: p.x, y: p.y * ca - p.z * sa, z: p.y * sa + p.z * ca }));
      fan.append(bm.translate(v(0, ey, ez)));
    }
    B.add(fan, M.titanium);
    // Bypass nozzle trailing edge, duct, core cowl, core nozzle and plug.
    B.add(lathe([[2.55, 0.875], 'corner', [2.55, 0.875], [2.6, 0.83], [3.4, 0.86]], L0), M.darkMetal);
    B.add(disc(v(3.35, ey, ez), 0.86, 0.6, 48, v(-1, 0, 0), false), M.black);
    B.add(lathe([[3.4, 0.6], [2.9, 0.635], [2.4, 0.62], [1.95, 0.55], [1.5, 0.45]], L0), M.engineGrey);
    B.add(lathe([[1.5, 0.45], 'corner', [1.5, 0.45], [1.47, 0.41], [1.75, 0.38]], L0), M.burnt);
    B.add(disc(v(1.72, ey, ez), 0.39, 0.0, 32, v(-1, 0, 0), false), M.black);
    B.add(lathe([[1.72, 0.33], [1.4, 0.3], [1.05, 0.22], [0.8, 0.12], [0.62, 0.0]], { ...L0, seg: 32 }), M.burnt);
    // Pylon: vertical fairing between the nacelle and the wing, plus the aft fairing under the wing.
    const pylon = new Mesh();
    const pz0 = ez - 1.0, pz1 = leAt(Math.abs(ey)).z + 0.12;
    const ps = (z: number, le: number, ch: number): Section => ({ le: v(le, ey, z), chord: ch, t: 0.075, up: v(0, 1, 0), aft: v(-1, 0, 0) });
    pylon.append(panel(ps(pz0 + 0.05, 4.75, 5.2), ps(pz1 - 0.15, 3.0, 5.6), { chordSeg: 10 }));
    const aftF: Station[] = samples(0.2, -2.6, 10, 'both').map((x, i, arr) => {
      const f = i / (arr.length - 1);
      return { x, y: ey, w: 0.26 * Math.pow(Math.sin(Math.PI * (0.15 + 0.85 * f)), 0.6) + 0.02, top: 0.2, bot: 0.55 * (1 - f) + 0.05, z: leAt(Math.abs(ey)).z + 0.38 + f * 0.1, e: 2.2 };
    });
    pylon.append(loft(aftF, { seg: 16 }));
    B.add(project(pylon, () => pylonChart), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Tail
  // ----------------------------------------------------------------------------------------------
  const finR = B.charts.chart('main', 'fin_R', (p) => [p.x, p.z]);
  const finL = B.charts.chart('main', 'fin_L', (p) => [-p.x, p.z]);
  const finSec = (z: number): Section => {
    const f = (z - -1.3) / (-7.75 - -1.3);
    const le = -11.75 - f * 5.45;
    return { le: v(le, 0, z), chord: 6.3 - f * 4.45, t: 0.115 - 0.02 * f, up: v(0, 1, 0), aft: v(-1, 0, 0) };
  };
  const finMesh = (z0: number, z1: number, range: [number, number]) => panel(finSec(z0), finSec(z1), { range, chordSeg: 14 });
  const finProj = (m: Mesh) => project(m, (_c, n) => (n.y >= 0 ? finR : finL));
  const rudderC = 0.69;
  B.add(finProj(finMesh(-1.3, -7.6, [0, rudderC])), paint);
  B.add(finProj(finMesh(-7.6, -7.75, [0, 1])), paint);
  B.add(finProj(roundTip(finSec(-7.75), v(0, 0, -1), 0.12, {}, 3)), paint);
  {
    const rm = finProj(panel(finSec(-2.1), finSec(-7.6), { range: [rudderC, 1], chordSeg: 10, capRoot: true, capTip: true }));
    const ha = vadd(airfoilPoint(finSec(-2.1), rudderC, 0), v(0, 0, 0)), hb = airfoilPoint(finSec(-7.6), rudderC, 0);
    const hinge = vscale(vadd(ha, hb), 0.5);
    let axis = vnorm(vsub(hb, ha));
    if (axis.z > 0) axis = vscale(axis, -1);
    B.node({ name: 'rudder', translation: hinge, parts: [{ mesh: rm.translate(vscale(hinge, -1)), material: paint }] });
    B.art({ node: 'rudder', kind: 'rudder', hinge, axis, scale: 25 * DEG });
    // Fixed fin trailing part below the rudder.
    B.add(finProj(panel(finSec(-1.3), finSec(-2.1), { range: [rudderC, 1], chordSeg: 10 })), paint);
  }
  // Dorsal fillet.
  B.add(finProj(panel({ le: v(-9.3, 0, -1.95), chord: 3.4, t: 0.09, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { le: v(-12.35, 0, -2.5), chord: 0.9, t: 0.3, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { chordSeg: 8 })), paint);

  // Horizontal stabiliser with elevators.
  const stabUp = B.charts.chart('main', 'stab_up', (p) => [-p.x, Math.abs(p.y)]);
  const stabLo = B.charts.chart('main', 'stab_lo', (p) => [-p.x, Math.abs(p.y)]);
  const sSweep = Math.tan(32 * DEG), sDih = Math.tan(6 * DEG);
  const stabSec = (y: number): Section => sec(v(-14.85 - (y - 0.5) * sSweep, y, -0.6 - (y - 0.5) * sDih), 3.75 - (y - 0.5) * (2.45 / 5.75), 0.11 - (y - 0.5) * 0.003, { camber: -0.01 });
  liftingSurface(
    B,
    [
      { a: stabSec(0.5), b: stabSec(1.3), pieces: [{ range: [0, 1] }] },
      { a: stabSec(1.3), b: stabSec(6.0), pieces: [{ range: [0, 0.7] }, { range: [0.7, 1], kind: 'elevator', name: 'elevator', max: 25 * DEG }] },
      { a: stabSec(6.0), b: stabSec(6.25), pieces: [{ range: [0, 1] }] },
    ],
    { material: paint, upper: stabUp, lower: stabLo, mirror: true, chordSeg: 12 },
  );
  for (const side of [1, -1]) {
    const t = roundTip(stabSec(6.25), v(0, 1, 0), 0.08, { upper: stabUp, lower: stabLo }, 3);
    B.add(side > 0 ? t : t.mirrored(), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Landing gear
  // ----------------------------------------------------------------------------------------------
  const misc = B.charts.chart('main', 'misc', (p) => [-p.x * 0.05, p.z * 0.05]);
  const g = def.gear;
  {
    const p = g[0].pos;
    const r = g[0].wheelRadius;
    const az = p.z - r;
    const doors: Part[] = [];
    for (const s of [1, -1]) {
      // Aft gear-well doors stay open beside the strut.
      const y = 0.44 * s;
      doors.push({ mesh: project(plate([v(p.x - 0.15, y, 1.92), v(p.x - 1.0, y, 1.92), v(p.x - 0.95, y + s * 0.04, 2.3), v(p.x - 0.2, y + s * 0.04, 2.3)], v(0, 1, 0), 0.025), () => misc), material: paint });
    }
    gearLeg(B, {
      index: 0, hinge: v(p.x, 0, 1.7), wheels: [v(p.x, -0.245, az), v(p.x, 0.245, az)], radius: r, width: 0.23,
      style: 'oleo', strutR: 0.085, pistonLen: 0.38, steer: true, retractAxis: v(0, 1, 0), retract: 1.65,
      legParts: doors, top: v(p.x, 0, 1.75),
    });
  }
  for (const i of [1, 2]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    const r = g[i].wheelRadius;
    const az = p.z - r;
    const hinge = v(p.x, p.y - s * 0.05, 1.28);
    // Leg door on the outboard side of the strut and a side brace into the wing.
    const door = project(plate([v(p.x + 0.42, p.y + s * 0.2, 1.35), v(p.x - 0.42, p.y + s * 0.2, 1.35), v(p.x - 0.38, p.y + s * 0.22, 2.45), v(p.x + 0.38, p.y + s * 0.22, 2.45)], v(0, 1, 0), 0.03), () => misc);
    const brace = tube(v(p.x - 0.05, p.y, 2.0), v(p.x + 0.1, p.y - s * 1.05, 1.25), 0.05, 0.05, 8);
    gearLeg(B, {
      index: i, hinge, wheels: [v(p.x, p.y - 0.455, az), v(p.x, p.y + 0.455, az)], radius: r, width: 0.41,
      style: 'oleo', strutR: 0.13, pistonLen: 0.42, retractAxis: v(1, 0, 0), retract: s * 1.55,
      legParts: [{ mesh: door, material: paint }, { mesh: brace, material: M.gearPaint }],
    });
  }

  // ----------------------------------------------------------------------------------------------
  // Details: antennas, probes, lights
  // ----------------------------------------------------------------------------------------------
  const ant = new Mesh();
  ant.append(bladeAntenna(v(6.0, 0, -2.03), v(0, 0, -1), 0.32, 0.38));
  ant.append(bladeAntenna(v(-4.2, 0, -2.03), v(0, 0, -1), 0.24, 0.3));
  ant.append(bladeAntenna(v(8.5, 0, 1.97), v(0, 0, 1), 0.28, 0.34));
  ant.append(bladeAntenna(v(-9.5, 0, 1.93), v(0, 0, 1), 0.22, 0.3));
  B.add(project(ant, () => misc), paint);
  const probes = new Mesh();
  for (const s of [1, -1]) {
    const base = F.p3(14.4, 0.15, s);
    probes.append(tube(base, vadd(base, v(0.22, s * 0.04, 0)), 0.018, 0.012, 6));
    const b2 = F.p3(14.9, -0.25, s);
    probes.append(tube(b2, vadd(b2, v(0.12, s * 0.06, 0)), 0.012, 0.01, 6));
  }
  B.add(probes, M.metal);
  // Satcom/top fairing hump.
  B.add(project(ellipsoid(v(-1.6, 0, -2.02), v(0.9, 0.42, 0.12), 10), (c) => fusProj(c)), paintFus);

  const tipLE = leAt(TIP);
  lights(B, {
    left: vadd({ ...tipLE, y: -TIP - 0.04 }, v(-0.35, 0, -0.04)),
    right: vadd(tipLE, v(-0.35, 0.04, -0.04)),
    tail: v(XT - 0.12, 0, tail.z - 0.24),
    beacons: [v(-2.6, 0, -2.06), v(1.8, 0, 2.43)],
    strobes: [vadd({ ...tipLE, y: -TIP - 0.05 }, v(-chordAt(TIP) + 0.05, 0, 0)), vadd(tipLE, v(-chordAt(TIP) + 0.05, 0.05, 0)), v(XT - 0.12, 0, tail.z + 0.12)],
    size: 0.07,
  });
  // Landing / taxi lights on the nose gear and wing roots.
  B.add(ellipsoid(vadd(F.p3(4.6, 1.0, 1), v(0, 0.02, 0)), v(0.1, 0.05, 0.1), 6), M.landing);
  B.add(ellipsoid(vadd(F.p3(4.6, 1.0, -1), v(0, -0.02, 0)), v(0.1, 0.05, 0.1), 6), M.landing);

  B.out.cockpitHide = ['canopy', 'prop_blur'];

  // ----------------------------------------------------------------------------------------------
  // Livery
  // ----------------------------------------------------------------------------------------------
  B.painters.set('fus', (P) => paintFuselage(P, B.livery));
  B.painters.set('main', (P) => paintMain(P, B.livery, { leAt, chordAt, TIP, flapC, ailC, slatC, spoilerY }));
  void L;
}

// -------------------------------------------------------------------------------------------------
// Fuselage painting
// -------------------------------------------------------------------------------------------------

type Pt = [number, number];

/** Map a side-view outline (x, z) on one side onto the fuselage chart, subdividing edges. */
function sidePath(c: Ctx, pts: Pt[], side: number, close = true, step = 0.2): void {
  const out: Pt[] = [];
  const n = close ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!close) out.push(pts[pts.length - 1]);
  out.forEach((p, i) => {
    const q = F.xz(p[0], p[1], side);
    if (i === 0) c.moveTo(q[0], q[1]);
    else c.lineTo(q[0], q[1]);
  });
  if (close) c.closePath();
}

/** Band between two height curves zTop(x) <= zBot(x) over x range, on one side. */
function bandPath(c: Ctx, x0: number, x1: number, zTop: (x: number) => number, zBot: (x: number) => number, side: number, step = 0.15): void {
  const n = Math.max(2, Math.ceil(Math.abs(x1 - x0) / step));
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    pts.push(F.xz(x, zTop(x), side));
  }
  for (let i = n; i >= 0; i--) {
    const x = x0 + ((x1 - x0) * i) / n;
    pts.push(F.xz(x, zBot(x), side));
  }
  pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
  c.closePath();
}

/** Text on the fuselage side, reading towards the nose on the right and towards the tail on the left. */
function fusText(P: PaintContext, str: string, x: number, z: number, side: number, h: number, color: string, o: Parameters<PaintContext['text']>[6] = {}): void {
  const a = F.xz(x, z, side);
  const p0 = F.p3(x, z, side);
  const dx = 0.05;
  const b = F.xz(x + side * dx, z, side);
  const pb = F.p3(x + side * dx, z, side);
  const cz = F.xz(x, z + dx, side);
  const pc = F.p3(x, z + dx, side);
  const la = Math.hypot(pb.x - p0.x, pb.y - p0.y, pb.z - p0.z) || dx;
  const lc = Math.hypot(pc.x - p0.x, pc.y - p0.y, pc.z - p0.z) || dx;
  P.text(str, a, [(b[0] - a[0]) / la, (b[1] - a[1]) / la], [(cz[0] - a[0]) / lc, (cz[1] - a[1]) / lc], h, color, o);
}

const roundRectPts = (cx: number, cz: number, w: number, h: number, r: number, n = 4): Pt[] => {
  const pts: Pt[] = [];
  const corners: [number, number, number][] = [
    [cx + w / 2 - r, cz - h / 2 + r, -Math.PI / 2],
    [cx + w / 2 - r, cz + h / 2 - r, 0],
    [cx - w / 2 + r, cz + h / 2 - r, Math.PI / 2],
    [cx - w / 2 + r, cz - h / 2 + r, Math.PI],
  ];
  for (const [ox, oz, a0] of corners) {
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      pts.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
    }
  }
  return pts;
};

const WIN_Z = -0.42;
const DOORS = [
  { x: 11.65, w: 0.82, kind: 'pax' },
  { x: -12.05, w: 0.82, kind: 'pax' },
  { x: -0.35, w: 0.52, kind: 'exit' },
  { x: -1.25, w: 0.52, kind: 'exit' },
];

export function paintFuselage(P: PaintContext, l: Parameters<typeof paintMain>[1]): void {
  P.use('fus');
  const base = l.base, pri = l.primary, sec2 = l.secondary;
  const dark = l.scheme === 'dark';
  const mil = l.scheme === 'military';
  const bodyCol = dark ? shade(base, 0.9) : base;
  P.fillChart(css(bodyCol), { rough: 0.45, metal: 0.05 });
  const both = (fn: (side: number) => void) => [1, -1].forEach(fn);
  const fill = (build: (c: Ctx) => void, col: string, surf?: { rough?: number; metal?: number } | null, h?: number) => P.fill(build, col, surf ?? null, h ?? null);

  // Lower fuselage colour for some schemes, grey belly for others.
  const bellyGrey = mix(base, [0.55, 0.57, 0.6, 1], dark ? 0.2 : 0.55);
  both((side) => {
    if (l.scheme === 'belly' || dark) {
      fill((c) => bandPath(c, XN - 0.3, XT + 0.3, (x) => (x > 12 ? 0.25 + (x - 12) * 0.03 : x < -9 ? 0.25 - (-9 - x) * 0.11 : 0.25), () => 3, side), css(dark ? shade(pri, 1.0) : pri));
      fill((c) => bandPath(c, XN - 0.4, XT + 0.6, (x) => (x > 12 ? 0.13 + (x - 12) * 0.03 : x < -9 ? 0.13 - (-9 - x) * 0.11 : 0.13), (x) => (x > 12 ? 0.21 + (x - 12) * 0.03 : x < -9 ? 0.21 - (-9 - x) * 0.11 : 0.21), side), css(sec2));
    } else if (!mil) {
      // Subtle grey belly.
      fill((c) => bandPath(c, 15.6, XT0 - 2, (x) => 1.45 - Math.max(0, x - 13) * 0.08, () => 3, side), css(bellyGrey));
    }
  });

  if (l.scheme === 'cheatline') {
    both((side) => {
      const d = (x: number) => Math.max(0, x - 11.0);
      const zt = (x: number) => (x < -10 ? -0.7 - (-10 - x) * 0.04 : -0.7 + d(x) * 0.2);
      const zb = (x: number) => (x < -10 ? -0.1 - (-10 - x) * 0.06 : -0.1 - d(x) * 0.03);
      fill((c) => bandPath(c, 11.0 + 0.6 / 0.23, -16.5, zt, zb, side), css(pri));
      fill((c) => bandPath(c, 11.0 + 0.12 / 0.05, -16.2, (x) => zb(x) + 0.08, (x) => zb(x) + 0.2 - d(x) * 0.05, side), css(sec2));
    });
  } else if (l.scheme === 'swoosh' || l.scheme === 'band') {
    both((side) => {
      // Sweeping swoosh from the lower forward fuselage up to the tail.
      const top = (x: number) => {
        const f = (8 - x) / 28;
        return 1.2 - 3.4 * Math.pow(Math.max(0, f), 1.6);
      };
      fill((c) => bandPath(c, 8, -20.4, top, (x) => top(x) + 0.55 + Math.max(0, -x - 4) * 0.12, side), css(pri));
      fill((c) => bandPath(c, 6.5, -20.4, (x) => top(x) - 0.28, (x) => top(x) - 0.12, side), css(sec2));
    });
  } else if (l.scheme === 'sweep') {
    both((side) => {
      // Gradient sweep on the rear fuselage running into the tail.
      const c = P.color;
      const g0 = F.xz(-4, 0, side), g1 = F.xz(-17, 0, side);
      const grad = c.createLinearGradient(g0[0], g0[1], g1[0], g1[1]);
      grad.addColorStop(0, css(sec2, 0));
      grad.addColorStop(0.3, css(sec2));
      grad.addColorStop(1, css(pri));
      c.beginPath();
      bandPath(c, -4, -20.5, () => -2.2, (x) => -0.2 - Math.max(0, -6 - x) * 0.14, side);
      c.fillStyle = grad;
      c.fill();
      fill((cc) => bandPath(cc, 15.0, -6, (x) => 0.05 + Math.max(0, x - 13) * 0.18, (x) => 0.13 + Math.max(0, x - 13) * 0.18, side), css(pri));
    });
  } else if (dark) {
    both((side) => {
      fill((c) => bandPath(c, 15.4, -19, (x) => (x > 13 ? -0.82 + (x - 13) * 0.18 : -0.82), (x) => (x > 13 ? -0.76 + (x - 13) * 0.18 : -0.76), side), css(sec2));
    });
  }

  // Tail cone in the tail colour (all but plain schemes).
  if (!mil && l.scheme !== 'sweep') {
    both((side) => fill((c) => bandPath(c, -14.6, -20.6, () => -2.2, (x) => -0.9 + Math.max(0, -16 - x) * 0.05, side), css(pri)));
  }

  // Panel lines: frames and stringer laps.
  for (const x of [15.2, 14.0, 12.4, 10.1, 7.6, 5.0, 2.6, 0.4, -3.0, -5.6, -8.2, -10.8, -13.4, -15.8, -18.0]) {
    for (const side of [1, -1]) {
      const pts: Pt[] = [];
      for (let k = 0; k <= 24; k++) pts.push(F.xt(x, side > 0 ? Math.PI * 1.5 + (k / 24) * Math.PI : Math.PI / 2 + (k / 24) * Math.PI));
      P.panelLine(pts, 0.7);
    }
  }
  for (const phi of [-2.3, -1.25, -0.42, 0.42, 1.25, 2.3]) {
    const pts: Pt[] = [];
    for (let x = 14.5; x > -17; x -= 0.5) pts.push(F.xp(x, phi));
    P.panelLine(pts, 0.55);
  }
  // Rivet rows along the frames.
  for (const x of [12.4, 7.6, 2.6, -3.0, -8.2, -13.4]) {
    P.rivets(F.xp(x, -Math.PI * 0.95), F.xp(x, -0.05), 0.12);
    P.rivets(F.xp(x, 0.05), F.xp(x, Math.PI * 0.95), 0.12);
  }

  // Passenger windows.
  const winCol = '#11161c';
  const sealCol = mix(bodyCol, [0.35, 0.37, 0.4, 1], 0.6);
  const skip = (x: number) => DOORS.some((d) => Math.abs(x - d.x) < d.w / 2 + 0.25) || x > 11.2 || x < -11.4;
  both((side) => {
    for (let x = 10.95; x > -11.5; x -= 0.533) {
      if (skip(x)) continue;
      const pts = roundRectPts(x, WIN_Z, 0.235, 0.33, 0.1);
      fill((c) => sidePath(c, roundRectPts(x, WIN_Z, 0.3, 0.4, 0.13), side), css(sealCol));
      fill((c) => sidePath(c, pts, side), winCol, { rough: 0.06, metal: 0.0 }, 0.35);
    }
  });

  // Doors and exits.
  const doorLine = 'rgba(30,32,36,0.75)';
  both((side) => {
    for (const d of DOORS) {
      const h = d.kind === 'pax' ? 1.85 : 1.0;
      const zc = d.kind === 'pax' ? -0.18 : -0.38;
      const pts = roundRectPts(d.x, zc, d.w, h, d.kind === 'pax' ? 0.16 : 0.12);
      P.stroke((c) => sidePath(c, pts, side), doorLine, 0.022, 0.15, 0.035);
      // Door window.
      const wz = d.kind === 'pax' ? -0.55 : WIN_Z;
      fill((c) => sidePath(c, roundRectPts(d.x, wz, d.kind === 'pax' ? 0.2 : 0.235, d.kind === 'pax' ? 0.24 : 0.33, 0.08), side), winCol, { rough: 0.06 }, 0.35);
      if (d.kind === 'pax') {
        // Handle and placard.
        fill((c) => sidePath(c, roundRectPts(d.x + side * 0.0, 0.18, 0.3, 0.05, 0.02), side), 'rgba(40,40,45,0.7)');
        fusText(P, 'EXIT', d.x, -0.98, side, 0.07, 'rgba(200,30,30,0.9)');
      } else {
        P.stroke((c) => sidePath(c, roundRectPts(d.x, zc, d.w + 0.08, h + 0.08, 0.14), side), 'rgba(220,40,40,0.7)', 0.025);
      }
    }
    // Cargo doors (right side only on the real aircraft; both look fine but keep it realistic).
    if (side > 0) {
      for (const [x, w] of [[8.6, 1.82], [-6.4, 1.82], [-9.4, 0.95]] as [number, number][]) {
        P.stroke((c) => sidePath(c, roundRectPts(x, 1.0, w, 1.25, 0.12), side), doorLine, 0.02, 0.15, 0.03);
      }
    }
    // Static ports and small placards near the nose.
    fill((c) => sidePath(c, roundRectPts(12.9, -0.15, 0.16, 0.16, 0.08), side), 'rgba(70,70,75,0.55)');
  });

  // Cockpit windows.
  const glass = '#0e1318';
  const frameCol = css(mix(bodyCol, [0.15, 0.15, 0.17, 1], 0.12));
  // Front panes in (x, phi) and side windows in (x, z).
  const front: Pt[] = [
    [14.1, 0.045],
    [14.08, 0.6],
    [14.55, 0.7],
    [14.8, 0.045],
  ];
  for (const s of [1, -1]) {
    const pts = front.map(([x, ph]) => F.xp(x, ph * s));
    fill((c) => {
      // Subdivide in (x, phi): chart is linear in both, so straight lines are exact.
      pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
      c.closePath();
    }, glass, { rough: 0.04, metal: 0 }, 0.3);
  }
  both((side) => {
    // Window 2 (sliding) and window 3 (rear), outlines in side view.
    const w1: Pt[] = [[14.5, -1.1], [14.06, -1.03], [14.0, -1.5], [14.3, -1.47]];
    const w2: Pt[] = [[13.92, -1.52], [13.3, -1.56], [13.28, -1.02], [13.95, -1.03]];
    const w3: Pt[] = [[13.2, -1.56], [12.8, -1.55], [12.84, -1.08], [13.18, -1.02]];
    for (const w of [w1, w2, w3]) fill((c) => sidePath(c, w, side, true, 0.05), glass, { rough: 0.04, metal: 0 }, 0.3);
    void frameCol;
    // Wipers.
    P.stroke((c) => sidePath(c, [[14.7, -1.12], [14.45, -1.2]], side, false, 0.05), 'rgba(20,20,20,0.9)', 0.025);
  });

  // Titles and registration.
  const titleCol = dark ? css(sec2) : mil ? 'rgba(60,64,70,0.8)' : css(pri);
  both((side) => {
    if (!mil) fusText(P, 'OpenSky', 6.2, -1.12, side, 0.78, titleCol, { italic: true, weight: '800', font: '"Trebuchet MS", "Segoe UI", Verdana, sans-serif' });
    else fusText(P, 'OPENSKY AIR TRANSPORT', 6.0, -1.15, side, 0.32, titleCol, { weight: '700' });
    const reg = `OS-L${l.reg}`;
    fusText(P, reg, -13.6, -0.62, side, 0.4, dark ? css(sec2) : 'rgba(35,38,45,0.95)', { weight: '700' });
  });
  // Underside: wheel well doors and antenna patches.
  for (const side of [1, -1]) {
    const pts: Pt[] = [];
    for (let k = 0; k <= 8; k++) pts.push(F.xt(12.6 + (k / 8) * 1.6 - 0.8, Math.PI / 2 + side * 0.26));
    P.panelLine(pts, 1.2);
  }
  // Nose gear doors.
  P.stroke((c) => {
    const a = F.xt(13.55, Math.PI / 2 + 0.26), b = F.xt(11.7, Math.PI / 2 + 0.26), cc = F.xt(11.7, Math.PI * 2.5 - 0.26), d = F.xt(13.55, Math.PI * 2.5 - 0.26);
    c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]);
    c.moveTo(cc[0], cc[1]); c.lineTo(d[0], d[1]);
  }, 'rgba(30,30,30,0.5)', 0.02, 0.2, 0.03);
  // Main wheel bays (open when the gear is down) on the belly fairing.
  for (const side of [1, -1]) {
    const cx = -1.0;
    const centre = F.xt(cx, side > 0 ? Math.PI * 2.5 - 0.62 : Math.PI / 2 + 0.62);
    P.fill((c) => {
      c.ellipse(centre[0], centre[1], 0.78, 0.95, 0, 0, Math.PI * 2);
    }, '#1c1e22', { rough: 0.7, metal: 0.2, ao: 0.4 }, 0.2);
  }
}

// -------------------------------------------------------------------------------------------------
// Wings, tail, engines
// -------------------------------------------------------------------------------------------------

export function paintMain(
  P: PaintContext,
  l: { primary: readonly number[]; secondary: readonly number[]; base: readonly number[]; scheme: string; reg: string },
  g: { leAt: (y: number) => V3; chordAt: (y: number) => number; TIP: number; flapC: number; ailC: number; slatC: number; spoilerY: number[][] },
): void {
  const pri = l.primary, sec2 = l.secondary, base = l.base;
  const dark = l.scheme === 'dark';
  const mil = l.scheme === 'military';
  const wingGrey = dark ? [0.42, 0.44, 0.47, 1] : mil ? shade(base, 0.95) : [0.8, 0.81, 0.83, 1];
  const W2 = (x: number, y: number): Pt => [-x, Math.abs(y)];
  const chordPt = (y: number, f: number): Pt => {
    const le = g.leAt(y);
    return W2(le.x - g.chordAt(y) * f, y);
  };
  const chordLine = (f: number, y0: number, y1: number): Pt[] => {
    const pts: Pt[] = [];
    for (let i = 0; i <= 12; i++) pts.push(chordPt(y0 + ((y1 - y0) * i) / 12, f));
    return pts;
  };
  const poly = (pts: Pt[]) => (c: Ctx) => {
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
  };

  // Upper wing.
  P.use('wing_up');
  P.fillChart(css(wingGrey), { rough: 0.5, metal: 0.1 });
  // Leading edge (slats) slightly lighter/metallic.
  P.fill(poly([...chordLine(0, 2.3, g.TIP), ...chordLine(g.slatC, 2.3, g.TIP).reverse()]), css(mix(wingGrey, [0.9, 0.9, 0.92, 1], 0.35)), { rough: 0.35, metal: 0.35 });
  // Walkway near the root with black outline and NO STEP marks.
  P.stroke(poly([chordPt(2.1, 0.2), chordPt(4.9, 0.2), chordPt(4.9, 0.56), chordPt(2.1, 0.56)]), 'rgba(20,20,22,0.85)', 0.05);
  for (const [y, f] of [[7.5, 0.3], [10.5, 0.33]] as [number, number][]) {
    const p = chordPt(y, f);
    P.text('NO STEP', p, [0, 1], [-1, 0], 0.12, 'rgba(25,25,28,0.8)');
  }
  // Spar and rib lines, spoiler/flap outlines.
  for (const f of [0.15, 0.6]) P.panelLine(chordLine(f, 1.95, g.TIP), 1.2);
  for (let y = 3; y < g.TIP; y += 2.3) P.panelLine([chordPt(y, 0.15), chordPt(y, 0.6)], 0.3);
  for (const [y0, y1] of g.spoilerY) P.panelLine([chordPt(y0, 0.57), chordPt(y1, 0.57), chordPt(y1, g.flapC), chordPt(y0, g.flapC)], 1.5);
  // Fuel caps.
  for (const y of [6.2, 13.8]) {
    const p = chordPt(y, 0.45);
    P.fill((c) => c.arc(p[0], p[1], 0.07, 0, Math.PI * 2), 'rgba(60,60,65,0.6)', { rough: 0.3, metal: 0.8 }, 0.55);
  }
  // Wing tip in the tail colour for colourful schemes.
  if (!mil) P.fill(poly([...chordLine(0, 16.4, g.TIP + 0.2), ...chordLine(1.05, 16.4, g.TIP + 0.2).reverse()]), css(pri));
  // Lower wing.
  P.use('wing_lo');
  P.fillChart(css(mix(wingGrey, [0.7, 0.71, 0.73, 1], 0.4)), { rough: 0.5, metal: 0.1 });
  for (const f of [0.15, 0.6]) P.panelLine(chordLine(f, 1.95, g.TIP), 1);
  for (let y = 2.5; y < g.TIP; y += 1.8) P.panelLine([chordPt(y, 0.17), chordPt(y, 0.58)], 0.3);
  // Access panels.
  for (let y = 3.2; y < 15; y += 2.1) {
    const a = chordPt(y, 0.3), b = chordPt(y + 0.6, 0.42);
    P.stroke((c) => c.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]), 'rgba(0,0,0,0.12)', 0.02, 0.25, 0.03);
  }
  if (!mil) P.fill(poly([...chordLine(0, 16.4, g.TIP + 0.2), ...chordLine(1.05, 16.4, g.TIP + 0.2).reverse()]), css(pri));
  // Registration under the left wing is skipped (mirrored geometry shares the chart).

  // Winglets: tail colour with a disc emblem.
  P.use('winglet');
  P.fillChart(css(mil ? base : pri));
  {
    const s = P.current!;
    const cx = (s.u0 + s.u1) / 2 + 0.1, cz = (s.v0 + s.v1) / 2 - 0.2;
    P.fill((c) => c.arc(cx, cz, 0.32, 0, Math.PI * 2), css(mil ? shade(base, 0.8) : sec2));
    P.fill((c) => c.arc(cx, cz, 0.2, 0, Math.PI * 2), css(mil ? base : pri));
  }

  // Fin (tail art).
  for (const [name, sign] of [['fin_R', 1], ['fin_L', -1]] as [string, number][]) {
    P.use(name);
    const X = (x: number) => sign * x;
    P.fillChart(css(mil ? base : pri));
    if (!mil) {
      // Sweeping bands from the lower leading edge up to the top of the rudder, and a sun disc.
      const band = (dx: number, w: number, col: string) =>
        P.stroke((c) => {
          c.moveTo(X(-11.2 - dx), -1.2 + dx * 0.4);
          c.quadraticCurveTo(X(-15.0 - dx), -2.4 + dx * 0.2, X(-19.2 - dx * 0.4), -7.9 + dx * 0.9);
        }, col, w);
      if (l.scheme !== 'sweep') {
        band(0, 1.25, css(sec2));
        band(1.05, 0.32, css(base));
        P.fill((c) => c.arc(X(-15.6), -6.0, 0.62, 0, Math.PI * 2), css(base));
      }
      if (l.scheme === 'sweep') {
        const c = P.color;
        const grd = c.createLinearGradient(X(-13), -1.5, X(-18), -7.5);
        grd.addColorStop(0, css(sec2));
        grd.addColorStop(1, css(pri));
        P.fill((cc) => cc.rect(X(-21), -8.5, X(10) - X(0), 8), null);
        c.fillStyle = grd;
        c.beginPath();
        c.rect(Math.min(X(-21), X(-10)), -8.5, 11, 8);
        c.fill();
        // Sun disc.
        P.fill((cc) => cc.arc(X(-15.6), -4.4, 1.3, 0, Math.PI * 2), 'rgba(255,255,255,0.9)');
        P.fill((cc) => cc.rect(Math.min(X(-17.5), X(-13.6)), -4.2, 2.2, 0.16), css(mix(pri, sec2, 0.5)));
        P.fill((cc) => cc.rect(Math.min(X(-17.5), X(-13.6)), -3.8, 2.2, 0.16), css(mix(pri, sec2, 0.5)));
      }
    } else {
      P.text('OS', [X(-15.0), -4.4], [1, 0], [0, 1], 0.9, 'rgba(70,75,82,0.85)');
    }
    // Rudder hinge & panel lines, tip cap colour.
    const pl: Pt[] = [];
    for (let z = -2.1; z >= -7.6; z -= 0.5) {
      const f = (z + 1.3) / (-7.75 + 1.3);
      pl.push([X(-11.75 - f * 5.45 - (6.3 - f * 4.45) * 0.69), z]);
    }
    P.panelLine(pl, 1.4);
  }

  // Stabiliser.
  for (const nm of ['stab_up', 'stab_lo']) {
    P.use(nm);
    P.fillChart(css(nm === 'stab_up' ? wingGrey : mix(wingGrey, [0.7, 0.71, 0.73, 1], 0.4)), { rough: 0.5, metal: 0.1 });
  }

  // Nacelles: engine colour with a lip band and reverser seams. Chart u = metres aft of the intake,
  // v = around (0 at the top for the right engine).
  P.use('nacelle');
  const s = P.current!;
  const engCol = mil ? shade(base, 0.92) : dark ? pri : l.scheme === 'cheatline' || l.scheme === 'belly' ? pri : base;
  P.fillChart(css(engCol), { rough: 0.38, metal: 0.1 });
  if (!mil) P.fill((c) => c.rect(s.u0 - 1, s.v0 - 1, 0.55 + 1 - s.u0 + 0.0, s.v1 - s.v0 + 2), css(sec2));
  for (const u of [1.25, 2.6]) P.panelLine([[u, s.v0], [u, s.v1]], 1.5);
  P.panelLine([[1.25, (s.v0 + s.v1) / 2], [3.6, (s.v0 + s.v1) / 2]], 1.0);
  if (!mil) P.text('OpenSky', [1.9, (s.v0 + s.v1) * 0.25], [1, 0], [0, 1], 0.28, css(engCol === base ? pri : base), { italic: true, weight: '800', font: '"Trebuchet MS", "Segoe UI", Verdana, sans-serif' });

  P.use('pylon');
  P.fillChart(css(mil ? base : mix(wingGrey, base, 0.5)), { rough: 0.45, metal: 0.1 });
  P.use('misc');
  P.fillChart(css(base), { rough: 0.45 });
}
