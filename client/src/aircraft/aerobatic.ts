import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';

/** Unlimited-category aerobatic monoplane with a tailwheel (Extra 300 class). */
export const aerobatic: AircraftDef = {
  id: 'aerobatic',
  name: 'OS-3 Aerobat',
  short: 'Aerobat',
  role: 'Aerobatic taildragger',
  description: '300 hp, ±10 g, 400°/s roll rate. Symmetric wing, tailwheel, smoke system (press K). Watch the ground loops!',
  mass: 750,
  inertia: { xx: 900, yy: 1100, zz: 1800, xz: 0 },
  aero: {
    S: 10.7, b: 7.5, c: 1.45,
    CL0: 0.0, CLa: 4.8, CLq: 3.5, CLde: -0.2,
    alphaStall: 17 * DEG, alphaStallNeg: 17 * DEG, CLflat: 1.05,
    CD0: 0.03, e: 0.8, CDflat: 1.25, CDbeta: 0.5, CDgear: 0,
    Cm0: 0.0, Cma: -0.5, Cmq: -10, Cmde: 0.6, Cmtrim: 0.06,
    CYb: -0.4, CYdr: -0.08,
    Clb: -0.02, Clp: -0.42, Clr: 0.08, Clda: 0.11, Cldr: 0.002,
    Cnb: 0.08, Cnr: -0.12, Cnp: -0.02, Cnda: -0.002, Cndr: 0.045,
    mcrit: 0.7, waveDrag: 0.02,
  },
  engine: {
    type: 'prop', positions: [v3(2.1, 0, 0)], staticThrust: 4800, power: 224000, propEfficiency: 0.8,
    propDiameter: 1.98, maxRpm: 2700, idleRpm: 800, propYaw: 0.18, spoolTime: 0.35,
  },
  flaps: { labels: ['—'], positions: [0], dCL: 0, dCD: 0, dCm: 0, dAlphaStall: 0, rate: 1 },
  gear: [
    { name: 'left', pos: v3(0.55, -0.9, 1.3), travel: 0.12, k: 50000, c: 4900, steer: 0, brake: true, wheelRadius: 0.21 },
    { name: 'right', pos: v3(0.55, 0.9, 1.3), travel: 0.12, k: 50000, c: 4900, steer: 0, brake: true, wheelRadius: 0.21 },
    { name: 'tail', pos: v3(-4.55, 0, 0.5), travel: 0.08, k: 16000, c: 1400, steer: 0.45, brake: false, wheelRadius: 0.08 },
  ],
  retractableGear: false,
  gearTransitTime: 1,
  contacts: [
    { name: 'propeller', pos: v3(2.12, 0, 0.98) },
    { name: 'left wing', pos: v3(-0.3, -3.75, 0.05) },
    { name: 'right wing', pos: v3(-0.3, 3.75, 0.05) },
    { name: 'tail', pos: v3(-4.9, 0, 0.15), scrape: true },
    { name: 'canopy', pos: v3(-0.6, 0, -1.05) },
    { name: 'fin', pos: v3(-4.8, 0, -1.2) },
  ],
  surfaceRate: 5,
  fbw: null,
  crashSpeed: 3.8,
  maxG: 10,
  hasSpoilers: false,
  hasSmoke: true,
  eye: v3(-0.55, 0, -0.72),
  chase: { distance: 12, height: 2.2 },
  speeds: { vr: 60, vref: 75, cruise: 160, vne: 220, stall: 55 },
  apMaxVs: 5,
};
