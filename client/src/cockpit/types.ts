import type { Group } from 'three';
import type { Telemetry } from '../sim/flightModel';
import type { Quat, V3 } from '../sim/math';
import type { AircraftDef, AutopilotState, ControlInputs } from '../sim/types';
import type { Traffic } from '../ui/navDisplay';
import type { GaugeData } from './gauges';

/** Per-frame input to the cockpit renderer. */
export interface CockpitFrame {
  /** Aircraft position (ECEF, m) and attitude (body -> ECEF), as used to place the camera. */
  pos: V3;
  q: Quat;
  tel: Telemetry;
  inputs: ControlInputs;
  ap: AutopilotState;
  /** Optional override: force night lighting (instrument backlight on). Otherwise from the sun. */
  night?: boolean;
  /** Optional sun direction in body frame (unit vector towards the sun). Otherwise computed. */
  sunDirBody?: V3;
  /** Optional geodetic position (deg) for the nav display; computed from `pos` when omitted. */
  lat?: number;
  lon?: number;
  traffic?: Traffic[];
}

/** Values derived once per frame and shared by all cockpit parts. */
export interface CockpitContext {
  def: AircraftDef;
  frame: CockpitFrame;
  gauges: GaugeData;
  dt: number;
  now: number;
  /** 0 = full daylight, 1 = night (instrument lighting fully on). */
  night: number;
  lat: number;
  lon: number;
}

export interface CockpitModel {
  /** Root, already transformed into the aircraft body frame. */
  readonly root: Group;
  /** Approximate centre (body frame) and radius used to fit the sun shadow camera. */
  readonly shadowCenter: V3;
  readonly shadowRadius: number;
  update(c: CockpitContext): void;
  dispose(): void;
}
