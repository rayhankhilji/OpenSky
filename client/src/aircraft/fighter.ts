import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';

/** Single-engine, fly-by-wire multirole fighter (F-16 class). */
export const fighter: AircraftDef = {
  id: 'fighter',
  name: 'OS-F2 Fighter',
  short: 'Fighter',
  role: 'Supersonic jet fighter',
  description: '125 kN with afterburner (throttle past 90%), 9 g fly-by-wire with 25° AoA limiter, 230°/s roll rate, Mach 2 capable.',
  mass: 12000,
  inertia: { xx: 12875, yy: 75674, zz: 85552, xz: 1331 },
  aero: {
    S: 27.87, b: 9.45, c: 3.45,
    CL0: 0.05, CLa: 3.4, CLq: 4, CLde: -0.12,
    alphaStall: 28 * DEG, alphaStallNeg: 15 * DEG, CLflat: 1.1,
    CD0: 0.019, e: 0.85, CDflat: 1.3, CDbeta: 0.6, CDgear: 0.015,
    Cm0: 0.0, Cma: -0.3, Cmq: -5, Cmde: 0.5, Cmtrim: 0.05,
    CYb: -1.0, CYdr: -0.06,
    Clb: -0.06, Clp: -0.3, Clr: 0.05, Clda: 0.06, Cldr: 0.003,
    Cnb: 0.15, Cnr: -0.3, Cnp: 0, Cnda: 0, Cndr: 0.05,
    mcrit: 0.9, waveDrag: 0.03,
  },
  engine: {
    type: 'jet', positions: [v3(-6.0, 0, 0)], staticThrust: 76000, afterburnerThrust: 125000, spoolTime: 3.5,
  },
  flaps: {
    labels: ['AUTO', 'LAND'], positions: [0, 1],
    dCL: 0.35, dCD: 0.03, dCm: -0.02, dAlphaStall: -2 * DEG, rate: 0.5,
  },
  gear: [
    { name: 'nose', pos: v3(3.6, 0, 1.75), travel: 0.3, k: 120000, c: 17000, steer: 0.55, brake: false, wheelRadius: 0.24 },
    { name: 'left', pos: v3(-0.6, -1.2, 1.75), travel: 0.3, k: 360000, c: 51000, steer: 0, brake: true, wheelRadius: 0.34 },
    { name: 'right', pos: v3(-0.6, 1.2, 1.75), travel: 0.3, k: 360000, c: 51000, steer: 0, brake: true, wheelRadius: 0.34 },
  ],
  retractableGear: true,
  gearTransitTime: 4,
  contacts: [
    { name: 'nozzle', pos: v3(-6.6, 0, 0.55), scrape: true },
    { name: 'left wing', pos: v3(-2.6, -4.75, 0.2) },
    { name: 'right wing', pos: v3(-2.6, 4.75, 0.2) },
    { name: 'nose', pos: v3(7.6, 0, 0.3) },
    { name: 'belly', pos: v3(1.5, 0, 1.0) },
    { name: 'fin', pos: v3(-6.0, 0, -3.6) },
  ],
  surfaceRate: 6,
  fbw: {
    qMax: 0.5, pMax: 4.0, nMax: 9, nMin: -3, alphaMax: 25 * DEG,
    bankHold: Math.PI, bankMax: Math.PI * 2, pitchMax: 100 * DEG, pitchMin: -100 * DEG,
  },
  crashSpeed: 4.5,
  maxG: 9,
  hasSpoilers: false,
  hasSmoke: true,
  eye: v3(4.7, 0, -0.95),
  chase: { distance: 22, height: 4 },
  speeds: { vr: 150, vref: 145, cruise: 480, vne: 800, stall: 125 },
  apMaxVs: 30,
};
