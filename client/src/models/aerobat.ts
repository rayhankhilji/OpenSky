// OS-3: unlimited-category aerobatic taildragger (Extra 300 class), 7.1 m long, 7.5 m span.
// Big round cowling, three-blade prop, one-piece bubble canopy, symmetric mid wing with aileron
// spades, titanium spring gear with speed fairings, steerable tailwheel.

import { aircraftById } from '../aircraft';
import { Body, type Pt } from './body';
import { ellipsoid, hermite, loft, Mesh, panel, plate, project, roundTip, samples, sectionPoint, tube, v, type Part, type Section, type Station } from './gltf';
import { css, type Ctx, type PaintContext } from './paint';
import { bladeAntenna, DEG, gearLeg, liftingSurface, lights, propeller, sec, verticalTail, type Livery, type ModelBuilder } from './parts';

const XN = 2.06;
const XT = -4.98;
const SILL = -0.45;

const crown = hermite([[XN, -0.36, 0.5], [1.6, -0.45, 0.1], [1.0, -0.47, 0.02], [0.5, -0.47, 0], [-0.9, -0.47, 0], [-1.35, -0.58, -0.3], [-1.7, -0.63, -0.02], [-2.4, -0.55, 0.1], [-4.0, -0.38, 0.07], [XT, -0.31, 0.04]]);
const keel = hermite([[XN, 0.34, -0.5], [1.6, 0.46, -0.12], [1.0, 0.5, -0.02], [0.0, 0.5, 0.02], [-1.0, 0.44, 0.08], [-2.5, 0.3, 0.09], [-4.0, 0.19, 0.06], [XT, 0.12, 0.05]]);
const width = hermite([[XN, 0.36, -0.4], [1.6, 0.44, -0.1], [1.0, 0.45, 0], [0.0, 0.42, 0.02], [-1.0, 0.38, 0.06], [-2.4, 0.26, 0.08], [-4.0, 0.13, 0.07], [XT, 0.06, 0.05]]);
const axis = hermite([[XN, 0.0, 0], [0.5, 0.0, 0], [-2.0, -0.08, 0.04], [XT, -0.1, 0.0]]);
const expo = hermite([[XN, 2.05, 0], [1.4, 2.2, 0], [0.0, 2.6, 0], [-2.0, 2.4, 0], [XT, 2.2, 0]]);

export function aerobatFuselage(x: number): Station {
  const zc = axis(x);
  const e = expo(x);
  return { x, w: width(x), top: zc - crown(x), bot: keel(x) - zc, z: zc, e, eb: e * 0.95 };
}

// Canopy bubble: sill at SILL, matching the cockpit interior's canopy.
const canopyTop = hermite([[0.56, SILL - 0.02, -0.4], [0.32, -0.78, -1.0], [0.0, -0.93, -0.3], [-0.45, -0.98, 0], [-0.9, -0.94, 0.15], [-1.3, -0.8, 0.45], [-1.6, -0.6, 0.6]]);
const canopyW = hermite([[0.56, 0.3, -0.2], [0.3, 0.355, -0.1], [-0.3, 0.37, 0], [-0.9, 0.355, 0.05], [-1.6, 0.26, 0.15]]);

export function buildAerobat(B: ModelBuilder): void {
  const def = aircraftById('aerobatic');
  const M = B.M;
  const L = B.livery;
  B.charts.atlas('main', 2048, 2048, 2);
  const paint = M.paint('main');
  const body = new Body(aerobatFuselage, XN, 0.8, 'fus');
  const fusChart = B.charts.rawChart('main', 'fus');
  const xs = [...samples(XN, 0.6, 22, 'start'), ...samples(0.45, -1.0, 6), ...samples(-1.15, XT, 22)];
  B.add(body.build(xs, 56, fusChart), paint);
  // Domed cowl front.
  const front = B.charts.chart('main', 'cowlfront', (p) => [p.y, p.z]);
  const st0 = aerobatFuselage(XN);
  const dome = [0, 0.3, 0.55, 0.75, 0.9, 1].map((f) => {
    const k = Math.sqrt(1 - f * f);
    return { ...st0, x: XN + 0.07 * f, w: st0.w * k + 0.005, top: st0.top * k + 0.005, bot: st0.bot * k + 0.005 };
  });
  B.add(project(loft(dome, { seg: 56 }), () => front), paint);
  // Exhaust stacks under the cowl, oil cooler scoop.
  for (const s of [1, -1]) {
    for (const dx of [0, -0.12]) B.add(tube(v(1.1 + dx, s * 0.2, 0.42), v(0.95 + dx, s * 0.22, 0.56), 0.03, 0.03, 10), M.burnt);
  }
  B.add(project(ellipsoid(v(1.2, 0, 0.46), v(0.3, 0.1, 0.07), 10), () => front), paint);

  // ----------------------------------------------------------------------------------------------
  // Canopy (one-piece bubble), pilot, cockpit tub.
  // ----------------------------------------------------------------------------------------------
  {
    const cs: Station[] = samples(0.56, -1.6, 18).map((x) => ({ x, w: canopyW(x), top: SILL - canopyTop(x), bot: 0.03, z: SILL, e: 2.1, eb: 2 }));
    const glass = loft(cs, { seg: 40 });
    const frame = new Mesh();
    // Windscreen bow and sill rails.
    const bow = (x: number, r: number) => {
      const st = cs.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
      const pts: ReturnType<typeof sectionPoint>[] = [];
      for (let i = 0; i <= 16; i++) pts.push(sectionPoint({ ...st, w: st.w + 0.004, top: st.top + 0.004 }, Math.PI + (i / 16) * Math.PI));
      for (let i = 0; i < pts.length - 1; i++) frame.append(tube(pts[i], pts[i + 1], r, r, 8, false));
    };
    bow(0.3, 0.016);
    for (const s of [1, -1]) {
      const pts = cs.map((st) => v(st.x, s * (st.w + 0.008), SILL - 0.005));
      for (let i = 0; i < pts.length - 1; i++) frame.append(tube(pts[i], pts[i + 1], 0.018, 0.018, 8, false));
    }
    B.node({ name: 'canopy', parts: [{ mesh: glass, material: M.canopy }, { mesh: frame, material: M.secondary }] });
    // Pilot (rear seat).
    const pilot: Part[] = [
      { mesh: ellipsoid(v(-0.63, 0, -0.76), v(0.14, 0.12, 0.135), 14), material: M.helmet },
      { mesh: ellipsoid(v(-0.52, 0, -0.75), v(0.05, 0.1, 0.055), 10), material: M.visor },
      { mesh: ellipsoid(v(-0.74, 0, -0.5), v(0.15, 0.21, 0.2), 12), material: M.flight },
      { mesh: tube(v(-0.95, 0, -0.85), v(-0.95, 0, -0.3), 0.03, 0.03, 8), material: M.interior },
      { mesh: ellipsoid(v(-0.96, 0, -0.55), v(0.05, 0.24, 0.3), 10), material: M.seat },
      // Glareshield.
      { mesh: ellipsoid(v(0.25, 0, SILL + 0.02), v(0.18, 0.3, 0.06), 12), material: M.interior },
    ];
    B.node({ name: 'pilot', parts: pilot });
  }

  // ----------------------------------------------------------------------------------------------
  // Wing: symmetric section, straight trailing edge, full-span ailerons with spades.
  // ----------------------------------------------------------------------------------------------
  const wingUp = B.charts.chart('main', 'wing_up', (p) => [-p.x, Math.abs(p.y)]);
  const wingLo = B.charts.chart('main', 'wing_lo', (p) => [-p.x, Math.abs(p.y)]);
  const TIP = 3.7;
  const dih = Math.tan(1.2 * DEG);
  const wz = (y: number) => 0.13 - y * dih;
  const chordAt = (y: number) => 1.92 - (y / TIP) * 0.98;
  const teX = -1.06;
  const leX = (y: number) => teX + chordAt(y);
  const ws = (y: number): Section => sec(v(leX(y), y, wz(y)), chordAt(y), 0.16 - (y / TIP) * 0.04);
  const ailC = 0.74;
  const spades: Part[] = [];
  {
    const y = 2.75;
    const s0 = ws(y);
    const hx = s0.le.x - s0.chord * ailC;
    const arm = tube(v(hx - 0.02, y, wz(y) + 0.06), v(hx + 0.12, y, wz(y) + 0.24), 0.012, 0.012, 6);
    arm.append(tube(v(hx - 0.02, y + 0.1, wz(y) + 0.06), v(hx + 0.12, y + 0.1, wz(y) + 0.24), 0.012, 0.012, 6));
    const pz = wz(y) + 0.245;
    const sp = plate([v(hx + 0.26, y - 0.04, pz), v(hx + 0.26, y + 0.16, pz), v(hx + 0.04, y + 0.16, pz), v(hx + 0.02, y - 0.04, pz)], v(0, 0, 1), 0.012);
    spades.push({ mesh: arm, material: M.darkMetal }, { mesh: sp, material: M.matte });
  }
  liftingSurface(
    B,
    [
      { a: ws(0), b: ws(0.62), pieces: [{ range: [0, 1] }] },
      { a: ws(0.62), b: ws(3.62), pieces: [{ range: [0, ailC] }, { range: [ailC, 1], kind: 'aileronR', name: 'aileron', max: 28 * DEG, extras: spades }] },
      { a: ws(3.62), b: ws(TIP), pieces: [{ range: [0, 1] }] },
    ],
    { material: paint, upper: wingUp, lower: wingLo, mirror: true, chordSeg: 14 },
  );
  for (const s of [1, -1]) {
    const t = project(roundTip(ws(TIP), v(0, 1, 0), 0.06, {}, 3), (_c, n) => (n.z < 0 ? wingUp : wingLo));
    B.add(s > 0 ? t : t.mirrored(), paint);
  }
  // Wing root fairing (fillet along the fuselage side).
  for (const s of [1, -1]) {
    const f: Station[] = samples(leX(0) + 0.05, teX - 0.35, 12).map((x) => {
      const k = Math.sin(Math.PI * Math.min(1, Math.max(0, (leX(0) + 0.05 - x) / (leX(0) - teX + 0.4))));
      return { x, w: 0.03 + 0.1 * Math.pow(k, 0.6), top: 0.04 + 0.11 * Math.pow(k, 0.6), bot: 0.04 + 0.08 * Math.pow(k, 0.6), z: wz(0) - 0.01, y: s * (aerobatFuselage(x).w - 0.04), e: 2 };
    });
    B.add(project(loft(f, { seg: 16 }), (_c, n) => (n.z < 0 ? wingUp : wingLo)), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Tail
  // ----------------------------------------------------------------------------------------------
  const finR = B.charts.chart('main', 'fin_R', (p) => [p.x, p.z]);
  const finL = B.charts.chart('main', 'fin_L', (p) => [-p.x, p.z]);
  const finSec = (z: number): Section => {
    const f = (z + 0.33) / (-1.28 + 0.33);
    return { le: v(-3.62 - f * 0.78, 0, z), chord: 1.36 - f * 0.5, t: 0.12, up: v(0, 1, 0), aft: v(-1, 0, 0) };
  };
  verticalTail(B, finSec, { zRoot: -0.33, zRud: -0.33, zTip: -1.28, rudC: 0.48, material: paint, finR, finL, max: 30 * DEG, tip: 0.1, chordSeg: 10 });
  // Rudder extension below the fuselage line (Extra-style) is part of the tail cone; add a small dorsal.
  B.add(project(panel({ le: v(-2.7, 0, -0.5), chord: 1.0, t: 0.05, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { le: v(-3.62, 0, -0.42), chord: 0.25, t: 0.22, up: v(0, 1, 0), aft: v(-1, 0, 0) }, { chordSeg: 8 }), (_c, n) => (n.y >= 0 ? finR : finL)), paint);
  const stabUp = B.charts.chart('main', 'stab_up', (p) => [-p.x, Math.abs(p.y)]);
  const stabLo = B.charts.chart('main', 'stab_lo', (p) => [-p.x, Math.abs(p.y)]);
  const stabSec = (y: number): Section => sec(v(-3.72 - y * 0.12, y, -0.2), 1.0 - y * 0.24, 0.11);
  liftingSurface(
    B,
    [
      { a: stabSec(0), b: stabSec(0.16), pieces: [{ range: [0, 1] }] },
      { a: stabSec(0.16), b: stabSec(1.55), pieces: [{ range: [0, 0.52] }, { range: [0.52, 1], kind: 'elevator', name: 'elevator', max: 30 * DEG }] },
    ],
    { material: paint, upper: stabUp, lower: stabLo, mirror: true, chordSeg: 10 },
  );
  for (const s of [1, -1]) {
    const t = project(roundTip(stabSec(1.55), v(0, 1, 0), 0.06, {}, 3), (_c, n) => (n.z < 0 ? stabUp : stabLo));
    B.add(s > 0 ? t : t.mirrored(), paint);
  }

  // ----------------------------------------------------------------------------------------------
  // Gear: spring mains with speed fairings, steerable tailwheel.
  // ----------------------------------------------------------------------------------------------
  const g = def.gear;
  for (const i of [0, 1]) {
    const p = g[i].pos;
    const s = Math.sign(p.y);
    const r = g[i].wheelRadius;
    const top = v(p.x + 0.04, s * 0.3, keel(p.x) - 0.06);
    gearLeg(B, { index: i, hinge: top, top, wheels: [v(p.x, p.y, p.z - r)], radius: r, width: 0.13, style: 'spring', strutR: 0.055, pant: M.primary, strutMat: M.secondary });
  }
  {
    const p = g[2].pos;
    const r = g[2].wheelRadius;
    const top = v(p.x + 0.25, 0, keel(p.x + 0.25) - 0.02);
    gearLeg(B, { index: 2, hinge: top, top, wheels: [v(p.x, 0, p.z - r)], radius: r, width: 0.05, style: 'tail', strutR: 0.018, steer: true, strutMat: M.darkMetal });
  }
  propeller(B, v(XN + 0.11, 0, 0), { radius: def.engine.propDiameter! / 2, blades: 3, spinnerR: 0.19, spinnerLen: 0.36, spinnerMat: L.scheme === 'dark' ? M.secondary : M.primary, pitch: 2.0, chord: 0.17 });

  const ant = new Mesh();
  ant.append(bladeAntenna(v(-2.2, 0, keel(-2.2) - 0.01), v(0, 0, 1), 0.12, 0.12, 0.5));
  ant.append(bladeAntenna(v(-1.9, 0, crown(-1.9) + 0.01), v(0, 0, -1), 0.1, 0.1, 0.5));
  B.add(ant, M.matte);
  // Smoke pipe at the exhaust.
  B.add(tube(v(0.75, 0.12, 0.52), v(0.3, 0.12, 0.5), 0.012, 0.012, 6), M.metal);

  lights(B, {
    left: v(leX(TIP) - chordAt(TIP) * 0.3, -TIP - 0.06, wz(TIP)),
    right: v(leX(TIP) - chordAt(TIP) * 0.3, TIP + 0.06, wz(TIP)),
    tail: v(-4.98, 0, -0.3),
    beacons: [v(-2.6, 0, keel(-2.6) + 0.02)],
    size: 0.03,
  });
  B.out.cockpitHide = ['canopy', 'pilot', 'prop_blur'];
  B.painters.set('main', (P) => paintAerobat(P, B.livery, body, { leX, chordAt, TIP, teX }));
}

// -------------------------------------------------------------------------------------------------
// Livery: sunburst rays on the wing and fuselage, contrasting underside for orientation.
// -------------------------------------------------------------------------------------------------

function paintAerobat(P: PaintContext, l: Livery, body: Body, g: { leX: (y: number) => number; chordAt: (y: number) => number; TIP: number; teX: number }): void {
  const pri = css(l.primary), sec2 = css(l.secondary), base = css(l.base);
  const dark = l.scheme === 'dark', mil = l.scheme === 'military';
  const fill = (b: (c: Ctx) => void, col: string | null, surf?: { rough?: number; metal?: number; ao?: number } | null, h?: number) => P.fill(b, col, surf ?? null, h ?? null);
  const poly = (c: Ctx, pts: Pt[]) => {
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
  };

  // Fuselage.
  P.use('fus');
  P.fillChart(base, { rough: 0.35, metal: 0.04 });
  for (const s of [1, -1]) {
    // Cowl in the primary colour with a swept rear edge.
    fill((c) => body.sidePath(c, [[2.2, -0.6], [1.15, -0.6], [0.75, 0.6], [2.2, 0.6]], s), pri);
    if (!mil) {
      // Sunburst rays from the cowl down the fuselage side, with base-colour gaps.
      for (let i = 0; i < 4; i++) {
        const a0 = -0.15 + i * 0.08, a1 = a0 + 0.035;
        const ox = 1.05, oz = 0.12;
        const len = 3.7;
        const pts: Pt[] = [[ox, oz - 0.02], [ox - len, oz + Math.tan(a0) * len], [ox - len, oz + Math.tan(a1) * len], [ox, oz + 0.02]];
        fill((c) => body.sidePath(c, pts.map(([x, z]) => [Math.max(x, -4.95), Math.max(-0.9, Math.min(0.6, z))] as Pt), s, true, 0.06), i % 2 ? sec2 : pri);
      }
    } else {
      fill((c) => body.bandPath(c, 0.9, -4.95, () => 0.12, () => 0.6, s), pri);
    }
    // Cowl panel lines, fasteners and inlet lips.
    P.stroke((c) => body.sidePath(c, [[1.15, -0.6], [0.95, 0.0], [0.75, 0.6]], s, false, 0.03), 'rgba(0,0,0,0.3)', 0.008, 0.2, 0.012);
    for (const x of [1.4, 1.65, 1.9]) P.rivets(body.xz(x, -0.4, s), body.xz(x, 0.35, s), 0.08);
    // Registration on the rear fuselage.
    body.text(P, `OS-A${l.reg}`, -3.55, -0.1, s, 0.2, dark ? sec2 : 'rgba(24,26,30,0.95)', { weight: '700' });
    // Canopy release handle, step.
    P.stroke((c) => body.sidePath(c, [[-0.2, -0.38], [0.05, -0.38]], s, false), 'rgba(200,30,30,0.9)', 0.02, 0, 0.02);
  }
  // Cockpit tub visible through the canopy: dark interior on the top surface under the bubble.
  fill((c) => body.phiPath(c, [[0.58, -1.05], [0.58, 1.05], [-1.42, 1.05], [-1.42, -1.05]]), '#1a1b1e', { rough: 0.85, metal: 0 }, 0.5);
  for (const x of [1.1, -1.5, -2.4, -3.3, -4.2]) body.frame(P, x, 0.5);
  // Belly: contrasting colour for orientation.
  // (Two halves: the chart seam runs along the bottom centre line.)
  if (!mil) for (const s of [1, -1]) fill((c) => body.phiPath(c, [[1.0, s * (Math.PI - 0.5)], [1.0, s * (Math.PI - 1e-4)], [-4.2, s * (Math.PI - 1e-4)], [-4.2, s * (Math.PI - 0.25)]]), sec2);

  // Cowl front.
  P.use('cowlfront');
  P.fillChart(pri, { rough: 0.35 });
  for (const s of [1, -1]) fill((c) => c.ellipse(s * 0.24, -0.12, 0.085, 0.085, 0, 0, Math.PI * 2), '#08080a', { rough: 0.9, ao: 0.2 }, 0.1);
  fill((c) => c.ellipse(0, 0.27, 0.07, 0.04, 0, 0, Math.PI * 2), '#08080a', { rough: 0.9, ao: 0.2 }, 0.1);

  // Wings: sunburst on top, chevrons underneath.
  const wp = (y: number, f: number): Pt => [-(g.leX(y) - g.chordAt(y) * f), y];
  for (const nm of ['wing_up', 'wing_lo']) {
    P.use(nm);
    P.fillChart(base, { rough: 0.35 });
    const up = nm === 'wing_up';
    if (mil) {
      fill((c) => poly(c, [wp(2.9, -0.1), wp(4, -0.1), wp(4, 1.1), wp(2.9, 1.1)]), pri);
    } else if (up) {
      // Rays fanning out from the wing root trailing edge.
      const o: Pt = [-g.teX + 0.1, 0];
      const n = 7;
      for (let i = 0; i < n; i += 2) {
        const a0 = ((i / n) * 0.95 + 0.05) * (Math.PI / 2), a1 = (((i + 1) / n) * 0.95 + 0.05) * (Math.PI / 2);
        const R = 6;
        fill((c) => poly(c, [o, [o[0] - Math.cos(a0) * R, Math.sin(a0) * R], [o[0] - Math.cos(a1) * R, Math.sin(a1) * R]]), i % 4 ? sec2 : pri);
      }
    } else {
      // Bold chevrons underneath.
      for (const [y, col] of [[1.0, pri], [2.2, sec2]] as [number, string][]) {
        fill((c) => poly(c, [wp(y, -0.2), wp(y + 0.45, -0.2), wp(y + 0.75, 1.2), wp(y + 0.3, 1.2)]), col);
      }
    }
    // Coloured tips.
    fill((c) => poly(c, [wp(3.45, -0.2), wp(4, -0.2), wp(4, 1.2), wp(3.45, 1.2)]), pri);
    P.panelLine([wp(0.62, 0.74), wp(g.TIP, 0.74)], 0.5);
    for (let y = 0.62; y < g.TIP; y += 0.6) P.panelLine([wp(y, 0.0), wp(y, 0.73)], 0.35);
  }

  // Fin & rudder: primary with a secondary stripe; registration-style tail number.
  for (const [nm, sg] of [['fin_R', 1], ['fin_L', -1]] as [string, number][]) {
    P.use(nm);
    const X = (x: number) => sg * x;
    P.fillChart(base);
    fill((c) => poly(c, [[X(-3.4), -0.75], [X(-5.2), -0.95], [X(-5.2), -1.6], [X(-3.4), -1.6]]), pri);
    fill((c) => poly(c, [[X(-3.4), -0.6], [X(-5.2), -0.8], [X(-5.2), -0.9], [X(-3.4), -0.7]]), sec2);
    P.text('OS-3', [X(-4.55), -1.06], [1, 0], [0, 1], 0.16, base, { weight: '800', italic: true });
  }
  for (const nm of ['stab_up', 'stab_lo']) {
    P.use(nm);
    P.fillChart(base);
    if (!mil) {
      fill((c) => poly(c, [[3.7, 0], [5.0, 0], [5.0, 0.35], [3.7, 0.8]]), nm === 'stab_up' ? pri : sec2);
    }
    fill((c) => c.rect(3.6, 1.25, 1.6, 0.5), pri);
  }
}
