import type { V3 } from './math';

export interface GearDef {
  name: string;
  /** Body-frame position of the tyre contact point when the strut is fully extended (m). */
  pos: V3;
  /** Strut travel before bottoming out (m). */
  travel: number;
  /** Spring stiffness (N/m) and damping (N*s/m). */
  k: number;
  c: number;
  /** Max steering angle (rad) driven by the rudder pedals; 0 = fixed, castoring not modelled. */
  steer: number;
  brake: boolean;
  wheelRadius: number;
}

export interface ContactDef {
  name: string;
  pos: V3;
  /** Scrape points (tail skids, tail strike) survive light contact; others crash on any real impact. */
  scrape?: boolean;
}

export interface EngineDef {
  type: 'prop' | 'jet';
  /** Body-frame thrust application points, one per engine. */
  positions: V3[];
  /** Static thrust per engine at sea level, full throttle, no afterburner (N). */
  staticThrust: number;
  /** Prop only: shaft power (W) and efficiency; sets thrust falloff with airspeed. */
  power?: number;
  propEfficiency?: number;
  propDiameter?: number;
  maxRpm?: number;
  idleRpm?: number;
  /** Prop only: yawing moment per N of thrust at low speed (P-factor/slipstream), m. Positive yaws left. */
  propYaw?: number;
  /** Jet only: afterburner static thrust per engine (N). */
  afterburnerThrust?: number;
  /** Fraction of thrust available in reverse. */
  reverseFraction?: number;
  /** Time constant of spool response (s). */
  spoolTime: number;
}

export interface FlapsDef {
  /** Labels for each detent, e.g. ["UP", "10", "20", "30"]. */
  labels: string[];
  /** Fractional position for each detent (0..1). */
  positions: number[];
  dCL: number;
  dCD: number;
  dCm: number;
  /** Change in stall angle of attack at full flap (rad, usually negative). */
  dAlphaStall: number;
  /** Flap travel speed (fraction per second). */
  rate: number;
}

export interface AeroDef {
  S: number; // wing area m^2
  b: number; // span m
  c: number; // mean aerodynamic chord m
  CL0: number;
  CLa: number; // per rad
  CLq: number;
  /** Change in CL per unit of pitch input (+ = pull). Usually small negative (tail download). */
  CLde: number;
  alphaStall: number; // rad, positive stall AoA (clean)
  alphaStallNeg: number; // rad, magnitude of negative stall AoA
  /** Post-stall flat plate lift amplitude. */
  CLflat: number;
  CD0: number;
  e: number; // Oswald efficiency
  CDflat: number; // flat-plate drag at 90 deg AoA
  CDbeta: number;
  CDgear: number;
  Cm0: number;
  Cma: number;
  Cmq: number;
  /** Pitch moment coefficient per unit pitch input (+ = nose up). */
  Cmde: number;
  /** Pitch moment per unit trim. */
  Cmtrim: number;
  CYb: number;
  /** Side force per unit rudder input (+ = right pedal). */
  CYdr: number;
  Clb: number;
  Clp: number;
  Clr: number;
  /** Roll moment per unit roll input (+ = right). */
  Clda: number;
  Cldr: number;
  Cnb: number;
  Cnr: number;
  Cnp: number;
  Cnda: number;
  Cndr: number;
  /** Critical Mach number where wave drag starts, and its peak added drag. */
  mcrit: number;
  waveDrag: number;
  spoilers?: { dCL: number; dCD: number };
}

export interface FbwDef {
  /** Max commanded pitch rate (rad/s) at full stick. */
  qMax: number;
  /** Max commanded roll rate (rad/s). */
  pMax: number;
  nMax: number;
  nMin: number;
  alphaMax: number;
  /** Bank angle beyond which neutral stick returns toward this value (rad). PI = no return. */
  bankHold: number;
  bankMax: number;
  pitchMax: number;
  pitchMin: number;
}

export interface AircraftDef {
  id: string;
  name: string;
  short: string;
  description: string;
  role: string;
  mass: number; // kg
  inertia: { xx: number; yy: number; zz: number; xz: number };
  aero: AeroDef;
  engine: EngineDef;
  flaps: FlapsDef;
  gear: GearDef[];
  retractableGear: boolean;
  gearTransitTime: number;
  contacts: ContactDef[];
  /** Normalised control surface travel rate per second (actuator speed). */
  surfaceRate: number;
  fbw: FbwDef | null;
  /** Vertical speed at touchdown that destroys the gear (m/s, positive). */
  crashSpeed: number;
  maxG: number;
  hasSpoilers: boolean;
  hasSmoke: boolean;
  /** Pilot eye point in body frame (cockpit camera). */
  eye: V3;
  chase: { distance: number; height: number };
  /** Reference speeds for the UI, knots. */
  speeds: { vr: number; vref: number; cruise: number; vne: number; stall: number };
  /** Autopilot vertical speed limit (m/s). */
  apMaxVs: number;
  /** When set, the aircraft flies on JSBSim with this model from public/jsbsim/data. */
  jsbsim?: string;
  /**
   * When set, the exterior and cockpit come from a converted FlightGear model in public/aircraft/<id>/;
   * origin is where the model's origin sits in the body frame relative to the flight model position.
   */
  fgModel?: { id: string; origin: V3 };
  /** Liveries of the FlightGear model (texture sets); colours are only for the menu swatches. */
  fgLiveries?: { id: string; name: string; base: number[]; primary: number[]; secondary: number[] }[];
}

export interface ControlInputs {
  /** -1..1, positive = pull (nose up). */
  pitch: number;
  /** -1..1, positive = roll right. */
  roll: number;
  /** -1..1, positive = yaw right. */
  yaw: number;
  /** 0..1 */
  throttle: number;
  flapIndex: number;
  gearDown: boolean;
  /** 0..1 wheel brakes. */
  brakes: number;
  parkingBrake: boolean;
  spoilers: number;
  /** -1..1 elevator trim, positive = nose up. */
  trim: number;
  reverse: boolean;
}

export const defaultInputs = (): ControlInputs => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0,
  flapIndex: 0,
  gearDown: true,
  brakes: 0,
  parkingBrake: false,
  spoilers: 0,
  trim: 0,
  reverse: false,
});

/** Per-frame environment the flight model needs. Everything is expressed in the simulation's world frame. */
export interface PhysEnv {
  /** Geodetic "up" at the aircraft. */
  up: V3;
  north: V3;
  east: V3;
  /** Altitude above mean sea level of `refPos`, used with `up` to get altitude during sub-steps. */
  refPos: V3;
  refAltitude: number;
  /** Local ground plane under the aircraft. `groundValid` false means terrain is not loaded yet. */
  groundPoint: V3;
  groundNormal: V3;
  groundValid: boolean;
  /** Air mass velocity in world frame, m/s (includes gusts). */
  wind: V3;
  tempOffset: number;
}

export interface AutopilotState {
  engaged: boolean;
  hdgMode: boolean;
  altMode: boolean;
  vsMode: boolean;
  spdMode: boolean;
  heading: number; // deg true
  altitude: number; // m MSL
  vs: number; // m/s
  speed: number; // knots IAS
}

export const defaultAutopilot = (): AutopilotState => ({
  engaged: false,
  hdgMode: true,
  altMode: true,
  vsMode: false,
  spdMode: false,
  heading: 0,
  altitude: 1000,
  vs: 0,
  speed: 120,
});
