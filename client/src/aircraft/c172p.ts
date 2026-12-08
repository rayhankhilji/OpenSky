import { DEG, v3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';
import { trainer } from './trainer';

// JSBSim structural frame (inches, x aft, z up) to body frame relative to the CG, which is the
// position JSBSim reports (metres, x fwd, z down).
const CG = { x: 41, z: 36.5 };
const IN = 0.0254;
/** Origin of the converted FlightGear model (its FDM's VRP at 34, 0, 35.75 in), body frame relative to the CG. */
const FG_ORIGIN = v3(-(34 - 41) * 0.0254, 0, -(35.75 - 36.5) * 0.0254);
const b = (x: number, y: number, z: number) => v3(-(x - CG.x) * IN, y * IN, -(z - CG.z) * IN);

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
  // FlightGear pilot view: 0.36 m aft, 0.21 m left and 0.273 m up of the model origin (VRP).
  eye: v3(FG_ORIGIN.x - 0.36, -0.21, FG_ORIGIN.z - 0.273),
  chase: { distance: 13, height: 2.4 },
  speeds: { vr: 55, vref: 65, cruise: 110, vne: 163, stall: 44 },
  jsbsim: 'c172p',
  fgModel: { id: 'c172p', origin: FG_ORIGIN },
  fgLiveries: [
    { id: '4X-CHV', name: 'Skyhawk Blue', base: [0.95, 0.95, 0.96], primary: [0.1, 0.16, 0.42], secondary: [0.55, 0.6, 0.7] },
    { id: 'N35799', name: 'N35799', base: [0.95, 0.95, 0.95], primary: [0.69, 0.06, 0.06], secondary: [0.82, 0.56, 0.56] },
    { id: 'D-EEQA', name: 'D-EEQA', base: [0.95, 0.95, 0.95], primary: [0.69, 0.19, 0.06], secondary: [0.3, 0.3, 0.32] },
    { id: 'OH-CTL', name: 'OH-CTL', base: [0.97, 0.97, 0.97], primary: [0.94, 0.06, 0.06], secondary: [0.15, 0.15, 0.17] },
  ],
};
