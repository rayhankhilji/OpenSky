import type { AircraftDef } from '../sim/types';
import { aerobatic } from './aerobatic';
import { c172p } from './c172p';
import { airliner } from './airliner';
import { fighter } from './fighter';
import { trainer } from './trainer';

export const AIRCRAFT: AircraftDef[] = [c172p, trainer, aerobatic, airliner, fighter];

export function aircraftById(id: string): AircraftDef {
  return AIRCRAFT.find((a) => a.id === id) ?? trainer;
}
