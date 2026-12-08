import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';
import { trainer } from './trainer';

// JSBSim structural frame (inches, x aft, z up) to body frame relative to the VRP (metres, x fwd, z down).
const VRP = { x: 42.6, z: 38.5 };
const IN = 0.0254;
const b = (x: number, y: number, z: number) => v3(-(x - VRP.x) * IN, y * IN, -(z - VRP.z) * IN);

/**
 * Cessna 172P Skyhawk. Flight dynamics are JSBSim's c172p model (LGPL); the aero, engine and
 * gear fields here only feed the UI, camera and spawn helpers.
 */
export const c172p: AircraftDef = {
  ...trainer,
  id: 'c172p',
  name: 'Cessna 172P Skyhawk',
  short: 'C172P',
  role: 'Single-engine piston',
  description: 'The classic four-seat trainer, flown by JSBSim: real aerodynamics tables, Lycoming O-320 with mixture and magnetos, ground handling from the FlightGear model.',
  mass: 1043,
  engine: { ...trainer.engine, positions: [b(-37.7, 0, 26.6)], maxRpm: 2700, idleRpm: 700 },
  flaps: { ...trainer.flaps, labels: ['UP', '10°', '20°', '30°'], positions: [0, 1 / 3, 2 / 3, 1] },
  gear: [
    { name: 'nose', pos: b(-6.8, 0, -19.5), travel: 0.1, k: 26300, c: 7300, steer: 10 * DEG, brake: false, wheelRadius: 0.17 },
    { name: 'left', pos: b(58.2, -43, -15.5), travel: 0.1, k: 78800, c: 23300, steer: 0, brake: true, wheelRadius: 0.19 },
    { name: 'right', pos: b(58.2, 43, -15.5), travel: 0.1, k: 78800, c: 23300, steer: 0, brake: true, wheelRadius: 0.19 },
  ],
  contacts: [
    { name: 'tail', pos: b(188, 0, 8), scrape: true },
    { name: 'propeller', pos: b(-37.7, 0, 26.6) },
    { name: 'left wing', pos: b(43.2, -214.8, 59.4) },
    { name: 'right wing', pos: b(43.2, 214.8, 59.4) },
  ],
  eye: v3(0.14, -0.26, -0.3),
  chase: { distance: 13, height: 2.4 },
  speeds: { vr: 55, vref: 65, cruise: 110, vne: 163, stall: 44 },
  jsbsim: 'c172p',
  fgModel: 'c172p',
};
