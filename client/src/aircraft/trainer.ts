import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';

/** High-wing, fixed-gear, four-seat piston trainer (C172 class). */
export const trainer: AircraftDef = {
  id: 'trainer',
  name: 'OS-1 Trainer',
  short: 'Trainer',
  role: 'Single-engine piston',
  description: 'Forgiving high-wing trainer. Fixed tricycle gear, 160 hp, stalls at 48 kt. The best place to start.',
  mass: 1050,
  inertia: { xx: 1285, yy: 1825, zz: 2667, xz: 0 },
  aero: {
    S: 16.2, b: 11.0, c: 1.49,
    CL0: 0.31, CLa: 5.1, CLq: 3.9, CLde: -0.18,
    alphaStall: 15.5 * DEG, alphaStallNeg: 12 * DEG, CLflat: 1.05,
    CD0: 0.032, e: 0.78, CDflat: 1.25, CDbeta: 0.4, CDgear: 0,
    Cm0: 0.02, Cma: -0.89, Cmq: -12.4, Cmde: 0.5, Cmtrim: 0.06,
    CYb: -0.31, CYdr: -0.05,
    Clb: -0.089, Clp: -0.47, Clr: 0.096, Clda: 0.055, Cldr: -0.004,
    Cnb: 0.065, Cnr: -0.099, Cnp: -0.03, Cnda: -0.004, Cndr: 0.025,
    mcrit: 0.7, waveDrag: 0.02,
  },
  engine: {
    type: 'prop', positions: [v3(2.0, 0, 0)], staticThrust: 2700, power: 120000, propEfficiency: 0.82,
    propDiameter: 1.9, maxRpm: 2700, idleRpm: 750, propYaw: 0.1, spoolTime: 0.5,
  },
  flaps: {
    labels: ['UP', '10°', '20°', '30°'], positions: [0, 0.33, 0.67, 1],
    dCL: 0.55, dCD: 0.06, dCm: -0.05, dAlphaStall: -2 * DEG, rate: 0.15,
  },
  gear: [
    { name: 'nose', pos: v3(1.55, 0, 1.17), travel: 0.15, k: 37000, c: 3700, steer: 0.35, brake: false, wheelRadius: 0.17 },
    { name: 'left', pos: v3(-0.45, -1.25, 1.17), travel: 0.15, k: 55000, c: 5600, steer: 0, brake: true, wheelRadius: 0.2 },
    { name: 'right', pos: v3(-0.45, 1.25, 1.17), travel: 0.15, k: 55000, c: 5600, steer: 0, brake: true, wheelRadius: 0.2 },
  ],
  retractableGear: false,
  gearTransitTime: 1,
  contacts: [
    { name: 'tail', pos: v3(-5.9, 0, 0.05), scrape: true },
    { name: 'propeller', pos: v3(2.05, 0, 0.93) },
    { name: 'left wing', pos: v3(-0.2, -5.5, -1.02) },
    { name: 'right wing', pos: v3(-0.2, 5.5, -1.02) },
    { name: 'belly', pos: v3(0.3, 0, 0.6) },
    { name: 'roof', pos: v3(0.2, 0, -1.2) },
  ],
  surfaceRate: 3,
  fbw: null,
  crashSpeed: 3.6,
  maxG: 5,
  hasSpoilers: false,
  hasSmoke: false,
  eye: v3(0.5, -0.27, -0.55),
  chase: { distance: 14, height: 2.5 },
  speeds: { vr: 55, vref: 65, cruise: 110, vne: 160, stall: 48 },
  apMaxVs: 3.5,
};
