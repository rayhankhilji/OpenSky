// OS-1: high-wing, strut-braced, four-seat single-piston trainer (C172 class), 8.3 m long, 11 m span.

import { aircraftById } from '../aircraft';
import { Body, roundPoly, roundRectPts, type Pt } from './body';
import { ellipsoid, hermite, loft, Mesh, panel, project, roundTip, samples, tube, v, type Section, type Station } from './gltf';
import { css, type Ctx, type PaintContext } from './paint';
import { bladeAntenna, DEG, gearLeg, liftingSurface, lights, propeller, sec, strut, verticalTail, type Livery, type ModelBuilder } from './parts';

const XN = 2.12; // cowling front
const XT = -6.02;

const crown = hermite([[XN, -0.27, 0.42], [1.6, -0.45, 0.2], [1.13, -0.51, 0.12], [0.85, -0.71, 0.72], [0.52, -0.915, 0.3], [0.3, -0.945, 0.0], [-1.05, -0.945, 0], [-1.9, -0.74, -0.3], [-2.8, -0.56, -0.14], [-4.6, -0.42, -0.05], [XT, -0.3, -0.09]]);
const keel = hermite([[XN, 0.36, -0.45], [1.7, 0.52, -0.18], [1.0, 0.6, -0.03], [0.0, 0.61, 0], [-1.2, 0.56, 0.1], [-2.6, 0.31, 0.17], [-4.5, 0.12, 0.06], [XT, 0.03, 0.05]]);
const width = hermite([[XN, 0.33, -0.3], [1.7, 0.46, -0.2], [1.1, 0.54, -0.06], [0.4, 0.565, 0], [-0.9, 0.555, 0], [-1.7, 0.47, 0.13], [-3.0, 0.3, 0.11], [-5.0, 0.15, 0.06], [XT, 0.06, 0.08]]);
const axis = hermite([[XN, 0.05, 0], [0.5, 0.0, 0], [-1.0, 0.0, 0], [-2.6, -0.1, 0.05], [XT, -0.14, 0.0]]);
const expo = hermite([[XN, 2.3, 0], [1.2, 2.7, 0], [-1.2, 2.9, 0], [-2.6, 2.6, 0], [XT, 2.3, 0]]);

export function trainerFuselage(x: number): Station {
  const zc = axis(x);
  const e = expo(x);
  return { x, w: width(x), top: zc - crown(x), bot: keel(x) - zc, z: zc, e, eb: e * 0.92 };
}

export function buildTrainer(B: ModelBuilder): void {
  const def = aircraftById('trainer');
  const M = B.M;
  B.charts.atlas('main', 2048, 2048, 2);
  const paint = M.paint('main');
  const body = new Body(trainerFuselage, XN, 0.75, 'fus');
  const fusChart = B.charts.rawChart('main', 'fus');
  const xs = [...samples(XN, 0.3, 26, 'start'), ...samples(0.1, -1.0, 4), ...samples(-1.25, XT, 22)];
  B.add(body.build(xs, 56, fusChart), paint);
  // Cowling front face with the two cooling air inlets.
  const front = B.charts.chart('main', 'cowlfront', (p) => [p.y, p.z]);
  const st0 = trainerFuselage(XN);
  // Slightly domed front face (a flat disc reads as a dark hole against the sky).
  const dome = [0, 0.3, 0.55, 0.75, 0.9, 1].map((f) => {
    const k = Math.sqrt(1 - f * f);
    return { ...st0, x: XN + 0.06 * f, w: st0.w * k + 0.005, top: st0.top * k + 0.005, bot: st0.bot * k + 0.005 };
  });
  B.add(project(loft(dome, { seg: 56 }), () => front), paint);
  // Exhaust stub and air filter scoop under the cowl.
  B.add(tube(v(1.3, 0.24, 0.5), v(1.12, 0.26, 0.64), 0.035, 0.035, 10), M.burnt);
  B.add(project(ellipsoid(v(1.85, 0, 0.42), v(0.16, 0.1, 0.06), 8), () => front), paint);

  // ----------------------------------------------------------------------------------------------
  // Wing: constant chord inboard, tapered outboard, 1.7 deg dihedral, struts.
  // ----------------------------------------------------------------------------------------------
  const wingUp = B.charts.chart('main', 'wing_up', (p) => [-p.x, Math.abs(p.y)]);
  const wingLo = B.charts.chart('main', 'wing_lo', (p) => [-p.x, Math.abs(p.y)]);
  const dih = Math.tan(1.7 * DEG);
  const wz = (y: number) => -0.985 - Math.max(0, y - 0.5) * dih;
  const chordAt = (y: number) => (y <= 2.6 ? 1.62 : 1.62 - ((y - 2.6) / 2.9) * 0.48);
  const leX = (y: number) => (y <= 2.6 ? 0.42 : 0.42 - ((y - 2.6) / 2.9) * 0.08);
  const ws = (y: number): Section => sec(v(leX(y), y, wz(y)), chordAt(y), 0.125, { camber: 0.022, twist: (1.5 - (y / 5.5) * 3) * DEG });
  const TIP = 5.42;
  liftingSurface(
    B,
    [
      { a: ws(0), b: ws(0.55), pieces: [{ range: [0, 1] }] },
      { a: ws(0.55), b: ws(2.6), pieces: [{ range: [0, 0.74] }, { range: [0.74, 1], kind: 'flap', name: 'flap', max: 30 * DEG, hingeOffset: v(-0.05, 0, 0.12) }] },
      { a: ws(2.6), b: ws(2.75), pieces: [{ range: [0, 1] }] },
      { a: ws(2.75), b: ws(5.15), pieces: [{ range: [0, 0.75] }, { range: [0.75, 1], kind: 'aileronR', name: 'aileron', max: 20 * DEG }] },
      { a: ws(5.15), b: ws(TIP), pieces: [{ range: [0, 1] }] },
    ],
    { material: paint, upper: wingUp, lower: wingLo, mirror: true, chordSeg: 14 },
  );
  for (const s of [1, -1]) {
    const t = project(roundTip(ws(TIP), v(0, 1, 0), 0.12, {}, 4), (_c, n) => (n.z < 0 ? wingUp : wingLo));
    B.add(s > 0 ? t : t.mirrored(), paint);
    // Lift strut and a short jury strut.
    const st = strut(v(0.06, 0.5, 0.43), v(0.06, 2.62, wz(2.62) + 0.075), 0.13, 0.32, wingLo);
    B.add(s > 0 ? st : st.mirrored(), paint);
    // Fuel caps.
    const fc = tube(v(0.0, 0.95, wz(0.95) - 0.075), v(0.0, 0.95, wz(0.95) - 0.095), 0.045, 0.045, 10);
    B.add(s > 0 ? fc : fc.mirrored(), M.metal);
  }
  // Pitot tube under the left wing, landing light in the left leading edge.
  B.add(tube(v(0.28, -2.4, wz(2.4) + 0.08), v(0.62, -2.4, wz(2.4) + 0.12), 0.01, 0.01, 6), M.metal);
  B.add(tube(v(0.28, -2.4, wz(2.4) + 0.06), v(0.28, -2.4, wz(2.4) + 0.13), 0.012, 0.012, 6), M.metal);
  B.add(ellipsoid(v(0.425, -2.2, wz(2.2) + 0.01), v(0.02, 0.1, 0.035), 6), M.landing);

  // ----------------------------------------------------------------------------------------------
  // Tail
  // ----------------------------------------------------------------------------------------------
  const finR = B.charts.chart('main', 'fin_R', (p) => [p.x, p.z]);
  const finL = B.charts.chart('main', 'fin_L', (p) => [-p.x, p.z]);
  const finSec = (z: number): Section => {
    const f = (z + 0.32) / (-1.92 + 0.32);
    return { le: v(-4.38 - f * 0.98, 0, z), chord: 1.62 - f * 0.86, t: 0.11, up: v(0, 1, 0), aft: v(-1, 0, 0) };
  };
  verticalTail(B, finSec, { zRoot: -0.32, zRud: -0.45, zTip: -1.92, rudC: 0.6, material: paint, finR, finL, max: 20 * DEG, tip: 0.07, chordSeg: 10 });
  // Dorsal fin.
  B.add(
    project(panel({ le: v(-2.55, 0, -0.52), chord: 1.95, t: 0.05, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { le: v(-4.2, 0, -0.78), chord: 0.35, t: 0.25, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { chordSeg: 8 }), (_c, n) => (n.y >= 0 ? finR : finL)),
    paint,
  );
  const stabUp = B.charts.chart('main', 'stab_up', (p) => [-p.x, Math.abs(p.y)]);
  const stabLo = B.charts.chart('main', 'stab_lo', (p) => [-p.x, Math.abs(p.y)]);
  const stabSec = (y: number): Section => sec(v(-4.82 - y * 0.17, y, -0.3), 1.16 - y * 0.24, 0.1);
  liftingSurface(
    B,
    [
      { a: stabSec(0), b: stabSec(0.2), pieces: [{ range: [0, 1] }] },
      { a: stabSec(0.2), b: stabSec(1.68), pieces: [{ range: [0, 0.56] }, { range: [0.56, 1], kind: 'elevator', name: 'elevator', max: 25 * DEG }] },
    ],
    { material: paint, upper: stabUp, lower: stabLo, mirror: true, chordSeg: 10 },
  );
  for (const s of [1, -1]) {
    const t = project(roundTip(stabSec(1.68), v(0, 1, 0), 0.07, {}, 3), (_c, n) => (n.z < 0 ? stabUp : stabLo));
    B.add(s > 0 ? t : t.mirrored(), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Gear: oleo nose leg and spring-steel mains, all with wheel fairings.
  // ----------------------------------------------------------------------------------------------
  const g = def.gear;
  {
    const p = g[0].pos;
    const r = g[0].wheelRadius;
    gearLeg(B, { index: 0, hinge: v(p.x, 0, 0.46), top: v(p.x, 0, 0.46), wheels: [v(p.x, 0, p.z - r)], radius: r, width: 0.12, style: 'oleo', strutR: 0.038, pistonLen: 0.1, steer: true, fork: true, pant: M.primary, strutMat: M.gearPaint });
  }
  for (const i of [1, 2]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    const r = g[i].wheelRadius;
    const top = v(p.x, s * 0.42, 0.52);
    const step = tube(v(p.x + 0.02, s * 0.8, 0.82), v(p.x + 0.02, s * 0.95, 0.8), 0.015, 0.015, 6);
    step.append(tube(v(p.x - 0.03, s * 0.95, 0.8), v(p.x + 0.09, s * 0.95, 0.8), 0.02, 0.02, 6));
    gearLeg(B, { index: i, hinge: top, top, wheels: [v(p.x, p.y, p.z - r)], radius: r, width: 0.14, style: 'spring', strutR: 0.05, pant: M.primary, strutMat: M.gearPaint, legParts: [{ mesh: step, material: M.darkMetal }] });
  }
  propeller(B, v(2.2, 0, 0.02), { radius: def.engine.propDiameter! / 2, blades: 2, spinnerR: 0.165, spinnerLen: 0.3, spinnerMat: M.primary, pitch: 1.6, chord: 0.15 });

  // Antennas.
  const ant = new Mesh();
  ant.append(bladeAntenna(v(-1.45, 0, crown(-1.45) + 0.01), v(0, 0, -1), 0.2, 0.16, 0.5));
  ant.append(tube(v(-2.2, 0.08, crown(-2.2)), v(-2.6, 0.08, crown(-2.2) - 0.42), 0.006, 0.004, 5));
  ant.append(bladeAntenna(v(-2.0, 0, keel(-2.0) - 0.01), v(0, 0, 1), 0.14, 0.12, 0.5));
  B.add(ant, M.matte);

  lights(B, {
    left: v(0.18, -TIP - 0.12, wz(TIP)),
    right: v(0.18, TIP + 0.12, wz(TIP)),
    tail: v(-5.98, 0, -0.32),
    beacons: [v(-5.38, 0, -1.98)],
    size: 0.035,
  });
  B.out.cockpitHide = ['canopy', 'prop_blur'];
  B.painters.set('main', (P) => paintTrainer(P, B.livery, body, { wz, chordAt, leX, TIP }));
}

// -------------------------------------------------------------------------------------------------
// Livery
// -------------------------------------------------------------------------------------------------

function paintTrainer(P: PaintContext, l: Livery, body: Body, g: { wz: (y: number) => number; chordAt: (y: number) => number; leX: (y: number) => number; TIP: number }): void {
  const pri = l.primary, sec2 = l.secondary, base = l.base;
  const dark = l.scheme === 'dark', mil = l.scheme === 'military';
  const bodyCol = base;
  const both = (fn: (s: number) => void) => [1, -1].forEach(fn);
  const fill = (b: (c: Ctx) => void, col: string | null, surf?: { rough?: number; metal?: number; ao?: number } | null, h?: number) => P.fill(b, col, surf ?? null, h ?? null);
  const glass = '#0d1217';

  // Fuselage.
  P.use('fus');
  P.fillChart(css(bodyCol), { rough: 0.42, metal: 0.04 });
  both((s) => {
    if (l.scheme === 'belly' || dark || mil) {
      fill((c) => body.bandPath(c, XN, XT, (x) => 0.12 - Math.max(0, -x - 1.2) * 0.04, () => 2, s), css(pri));
      fill((c) => body.bandPath(c, XN, -5.6, (x) => 0.04 - Math.max(0, -x - 1.2) * 0.04, (x) => 0.09 - Math.max(0, -x - 1.2) * 0.04, s), css(sec2));
    } else {
      // Classic sweeping side stripe from the cowl to the tail.
      const zt = (x: number) => 0.0 - Math.max(0, -x - 0.5) * 0.075 + Math.max(0, x - 1.2) * 0.12;
      fill((c) => body.bandPath(c, XN - 0.02, -5.95, zt, (x) => zt(x) + 0.17, s), css(pri));
      fill((c) => body.bandPath(c, XN - 0.02, -5.95, (x) => zt(x) + 0.21, (x) => zt(x) + 0.26, s), css(sec2));
      if (l.scheme === 'swoosh' || l.scheme === 'sweep') fill((c) => body.bandPath(c, -3.2, XT, () => -0.6, (x) => zt(x) - 0.04, s), css(pri));
    }
  });
  // Cowling: panel lines, oil door, louvres.
  body.frame(P, 1.13, 1.2);
  body.stringer(P, XN, 1.13, 0, 0.8);
  for (const s of [1, -1]) {
    body.stringer(P, XN, 1.13, s * 1.55, 0.8);
    for (let i = 0; i < 5; i++) {
      const x = 1.45 - i * 0.05;
      P.stroke((c) => body.sidePath(c, [[x, 0.38], [x - 0.02, 0.46]], s, false, 0.02), 'rgba(20,20,20,0.45)', 0.012, 0.15, 0.015);
    }
  }
  P.stroke((c) => body.phiPath(c, [[1.6, -0.25], [1.9, -0.25], [1.9, 0.25], [1.6, 0.25]]), 'rgba(0,0,0,0.25)', 0.008, 0.2, 0.012);
  // Cabin & tail frames.
  for (const x of [-1.15, -2.0, -2.9, -3.8, -4.7, -5.4]) body.frame(P, x, 0.6);
  for (const phi of [-1.6, 1.6]) body.stringer(P, -1.15, -5.8, phi, 0.5);
  for (const x of [-2.0, -2.9, -3.8, -4.7]) {
    P.rivets(body.xp(x, -2.9), body.xp(x, -0.05), 0.05);
    P.rivets(body.xp(x, 0.05), body.xp(x, 2.9), 0.05);
  }

  // Windshield (wraps around the front of the cabin) with a centre strip.
  for (const s of [1, -1]) {
    const pts: Pt[] = [];
    for (let i = 0; i <= 8; i++) pts.push([1.08 - i * 0.002, s * (0.025 + (i / 8) * 1.38)]);
    for (let i = 8; i >= 0; i--) pts.push([0.52 + (i / 8) * 0.0, s * (0.025 + (i / 8) * 1.2)]);
    fill((c) => body.phiPath(c, pts), glass, { rough: 0.04, metal: 0 }, 0.4);
  }
  both((s) => {
    // Door window and rear side window.
    const door: Pt[] = roundPoly([[0.38, -0.88], [-0.5, -0.88], [-0.5, -0.32], [0.18, -0.32], [0.42, -0.5]], 0.07);
    const rear: Pt[] = roundPoly([[-0.62, -0.88], [-1.12, -0.88], [-1.5, -0.62], [-1.5, -0.4], [-0.62, -0.36]], 0.07);
    fill((c) => body.sidePath(c, door, s), glass, { rough: 0.04, metal: 0 }, 0.4);
    fill((c) => body.sidePath(c, rear, s), glass, { rough: 0.04, metal: 0 }, 0.4);
    // Door outline, handle, step plate.
    P.stroke((c) => body.sidePath(c, roundPoly([[0.45, -0.92], [-0.56, -0.92], [-0.56, 0.3], [0.42, 0.3]], 0.06), s), 'rgba(20,22,26,0.7)', 0.01, 0.15, 0.015);
    fill((c) => body.sidePath(c, roundRectPts(-0.45, -0.1, 0.1, 0.025, 0.01), s), 'rgba(50,50,55,0.9)', { rough: 0.2, metal: 0.9 });
    // Registration on the tail cone.
    body.text(P, `OS-T${l.reg}`, -3.5, -0.18, s, 0.34, dark ? css(sec2) : mil ? 'rgba(40,44,50,0.85)' : 'rgba(25,28,34,0.95)', { weight: '700' });
  });
  // Rear window on the top of the cabin behind the wing.
  fill((c) => body.phiPath(c, [[-1.22, -0.75], [-1.22, 0.75], [-1.75, 0.55], [-1.75, -0.55]]), glass, { rough: 0.04 }, 0.4);

  // Cowl front: grey face with air inlets.
  P.use('cowlfront');
  P.fillChart(css(bodyCol), { rough: 0.4 });
  for (const s of [1, -1]) {
    fill((c) => c.ellipse(s * 0.22, -0.02, 0.1, 0.085, 0, 0, Math.PI * 2), '#0a0a0b', { rough: 0.8, ao: 0.3 }, 0.1);
  }
  fill((c) => c.ellipse(0, 0.25, 0.08, 0.04, 0, 0, Math.PI * 2), '#0a0a0b', { rough: 0.8, ao: 0.3 }, 0.1);

  // Wings.
  const wp = (y: number, f: number): Pt => [-(g.leX(y) - g.chordAt(y) * f), y];
  const chordLine = (f: number, y0: number, y1: number) => {
    const pts: Pt[] = [];
    for (let i = 0; i <= 10; i++) pts.push(wp(y0 + ((y1 - y0) * i) / 10, f));
    return pts;
  };
  for (const nm of ['wing_up', 'wing_lo']) {
    P.use(nm);
    P.fillChart(css(bodyCol), { rough: 0.42 });
    // Coloured tips.
    const tip = [...chordLine(-0.2, 4.55, 6), ...chordLine(1.2, 4.55, 6).reverse()];
    fill((c) => tip.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))), css(pri));
    fill((c) => {
      const a = [...chordLine(-0.2, 4.4, 4.48), ...chordLine(1.2, 4.4, 4.48).reverse()];
      a.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    }, css(sec2));
    for (const f of [0.25, 0.68]) P.panelLine(chordLine(f, 0.0, g.TIP), 0.8);
    for (let y = 0.55; y < g.TIP; y += 0.62) {
      P.panelLine([wp(y, 0.0), wp(y, 0.74)], 0.5);
      P.rivets(wp(y, 0.02), wp(y, 0.72), 0.05);
    }
  }
  P.use('wing_up');
  P.text('NO STEP', wp(2.0, 0.85), [0, 1], [-1, 0], 0.045, 'rgba(30,30,30,0.7)');

  // Fin and stabiliser.
  for (const [nm, sg] of [['fin_R', 1], ['fin_L', -1]] as [string, number][]) {
    P.use(nm);
    const X = (x: number) => sg * x;
    P.fillChart(css(bodyCol));
    if (mil || dark) {
      fill((c) => c.rect(Math.min(X(-3), X(-7)), -2.2, 4, 1.2), css(pri));
    } else {
      // Diagonal stripes.
      const stripe = (z0: number, w: number, col: string) =>
        fill((c) => {
          c.moveTo(X(-4.0), z0);
          c.lineTo(X(-6.4), z0 - 0.75);
          c.lineTo(X(-6.4), z0 - 0.75 - w);
          c.lineTo(X(-4.0), z0 - w);
          c.closePath();
        }, col);
      stripe(-0.95, 0.24, css(pri));
      stripe(-1.27, 0.08, css(sec2));
    }
    P.panelLine([[X(-4.38 - 0.4 * 0.98 - 0.4 * 0), -0.5], [X(-5.6), -1.92]], 0.3);
  }
  for (const nm of ['stab_up', 'stab_lo']) {
    P.use(nm);
    P.fillChart(css(bodyCol));
    fill((c) => c.rect(4.9, 1.3, 1.5, 0.6), css(pri));
  }
}
