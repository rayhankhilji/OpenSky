import type { AircraftDef } from '../sim/types';
import { buildTrainerCockpit } from './trainer';
import type { CockpitModel } from './types';

export function buildFighterCockpit(def: AircraftDef): CockpitModel {
  return buildTrainerCockpit(def);
}
