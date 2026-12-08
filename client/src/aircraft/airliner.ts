import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';

/** Single-aisle, twin-turbofan, fly-by-wire airliner (A320 class). */
export const airliner: AircraftDef = {
  id: 'airliner',
  name: 'OS-320 Airliner',
  short: 'Airliner',
  role: 'Twin-jet airliner',
  description: '64 t narrow-body with fly-by-wire "normal law": stick commands pitch rate, flight path is held hands-off, bank, AoA and g protections.',
  mass: 64000,
  inertia: { xx: 1.2e6, yy: 3.9e6, zz: 4.9e6, xz: 0 },
  aero: {
    S: 122.6, b: 34.1, c: 4.29,
    CL0: 0.24, CLa: 5.6, CLq: 8, CLde: -0.25,
    alphaStall: 13.5 * DEG, alphaStallNeg: 10 * DEG, CLflat: 1.0,
    CD0: 0.021, e: 0.8, CDflat: 1.2, CDbeta: 0.5, CDgear: 0.018,
    Cm0: 0.04, Cma: -1.0, Cmq: -22, Cmde: 0.55, Cmtrim: 0.08,
    CYb: -0.9, CYdr: -0.12,
    Clb: -0.15, Clp: -0.42, Clr: 0.18, Clda: 0.055, Cldr: -0.005,
    Cnb: 0.16, Cnr: -0.26, Cnp: -0.03, Cnda: -0.003, Cndr: 0.08,
    mcrit: 0.78, waveDrag: 0.06,
    spoilers: { dCL: 0.45, dCD: 0.05 },
  },
  engine: {
    type: 'jet', positions: [v3(3.0, -5.75, 2.1), v3(3.0, 5.75, 2.1)], staticThrust: 112000,
    reverseFraction: 0.4, spoolTime: 4.5,
  },
  flaps: {
    labels: ['UP', '1', '2', '3', 'FULL'], positions: [0, 0.25, 0.5, 0.75, 1],
    dCL: 1.1, dCD: 0.085, dCm: -0.1, dAlphaStall: -3 * DEG, rate: 0.1,
  },
  gear: [
    { name: 'nose', pos: v3(12.6, 0, 3.75), travel: 0.45, k: 232000, c: 40000, steer: 0.9, brake: false, wheelRadius: 0.38 },
    { name: 'left', pos: v3(-1.0, -3.8, 3.75), travel: 0.45, k: 1.45e6, c: 250000, steer: 0, brake: true, wheelRadius: 0.57 },
    { name: 'right', pos: v3(-1.0, 3.8, 3.75), travel: 0.45, k: 1.45e6, c: 250000, steer: 0, brake: true, wheelRadius: 0.57 },
  ],
  retractableGear: true,
  gearTransitTime: 8,
  contacts: [
    { name: 'tail', pos: v3(-13, 0, 1.25), scrape: true },
    { name: 'left engine', pos: v3(3.2, -5.75, 3.12) },
    { name: 'right engine', pos: v3(3.2, 5.75, 3.12) },
    { name: 'left wing', pos: v3(-8.6, -17, -0.3) },
    { name: 'right wing', pos: v3(-8.6, 17, -0.3) },
    { name: 'nose', pos: v3(15.5, 0, 1.7) },
    { name: 'belly', pos: v3(0, 0, 1.98) },
    { name: 'fin', pos: v3(-18, 0, -7.5) },
  ],
  surfaceRate: 2.5,
  fbw: {
    qMax: 0.12, pMax: 0.26, nMax: 2.5, nMin: -1, alphaMax: 12.5 * DEG,
    bankHold: 33 * DEG, bankMax: 67 * DEG, pitchMax: 30 * DEG, pitchMin: -15 * DEG,
  },
  crashSpeed: 3.3,
  maxG: 3,
  hasSpoilers: true,
  hasSmoke: false,
  eye: v3(15.6, -0.55, -0.75),
  chase: { distance: 58, height: 9 },
  speeds: { vr: 145, vref: 140, cruise: 450, vne: 350, stall: 120 },
  apMaxVs: 12,
};
