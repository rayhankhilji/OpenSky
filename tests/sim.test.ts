import { describe, expect, it } from 'vitest';
import { AIRCRAFT, aircraftById } from '../client/src/aircraft';
import { FlightModel, type Telemetry } from '../client/src/sim/flightModel';
import { DEG, KT, qaxis, qfromBasis, qmul, v3, type V3 } from '../client/src/sim/math';
import { defaultAutopilot, defaultInputs, type AircraftDef, type ControlInputs, type PhysEnv } from '../client/src/sim/types';

// Flat-earth test world: x = east, y = north, z = up. Ground at z = 0.
const env = (pos: V3): PhysEnv => ({
  up: v3(0, 0, 1),
  north: v3(0, 1, 0),
  east: v3(1, 0, 0),
  refPos: pos,
  refAltitude: pos.z,
  groundPoint: v3(0, 0, 0),
  groundNormal: v3(0, 0, 1),
  groundValid: true,
  wind: v3(),
  tempOffset: 0,
});

function attitude(pitch: number) {
  const base = qfromBasis(v3(0, 1, 0), v3(1, 0, 0), v3(0, 0, -1)); // heading north, level
  return qmul(base, qaxis(v3(0, 1, 0), pitch));
}

function spawnGround(def: AircraftDef) {
  const fm = new FlightModel(def);
  const pitch = FlightModel.groundPitch(def);
  fm.reset(v3(0, 0, FlightModel.groundHeight(def) + 0.05), attitude(pitch), v3(), true);
  return fm;
}

function spawnAir(def: AircraftDef, alt: number, kt: number) {
  const fm = new FlightModel(def);
  fm.reset(v3(0, 0, alt), attitude(3 * DEG), v3(0, kt * KT, 0), false);
  fm.setEngineState(0.6, 0, false);
  fm.gearPos = def.retractableGear ? 0 : 1;
  return fm;
}

function run(
  fm: FlightModel,
  seconds: number,
  control: (t: number, tel: Telemetry, inp: ControlInputs) => void,
  ap = defaultAutopilot(),
): Telemetry[] {
  const inp = defaultInputs();
  inp.gearDown = fm.gearPos > 0.5;
  const out: Telemetry[] = [];
  const dt = 1 / 60;
  let tel = fm.telemetry(env(fm.pos));
  for (let t = 0; t < seconds; t += dt) {
    control(t, tel, inp);
    const e = env(fm.pos);
    fm.step(dt, inp, e, ap);
    tel = fm.telemetry(e);
    out.push(tel);
    if (fm.crashed) break;
  }
  return out;
}

describe.each(AIRCRAFT.map((a) => [a.id, a] as const))('%s', (_id, def) => {
  it('rests stably on its gear', () => {
    const fm = spawnGround(def);
    const tel = run(fm, 8, (_t, _tel, inp) => {
      inp.parkingBrake = true;
    });
    const last = tel[tel.length - 1];
    expect(fm.crashed).toBeNull();
    expect(last.onGround).toBe(true);
    expect(last.groundSpeed).toBeLessThan(0.2);
    expect(Math.abs(last.pitch - FlightModel.groundPitch(def) / DEG)).toBeLessThan(2);
    expect(Math.abs(last.bank)).toBeLessThan(0.5);
  });

  it('takes off and climbs', () => {
    const fm = spawnGround(def);
    const takeoffFlap = Math.min(1, def.flaps.positions.length - 1);
    const gp = FlightModel.groundPitch(def) / DEG;
    let liftoffT = -1;
    let liftoffDist = 0;
    let liftoffDrift = 0;
    let rotateStart = -1;
    const tel = run(fm, 90, (t, tel, inp) => {
      inp.throttle = def.engine.afterburnerThrust ? 0.88 : 1;
      inp.flapIndex = tel.agl > 150 ? 0 : takeoffFlap;
      // Pilot: rudder holds the runway heading (north), rotate at Vr at ~3 deg/s to 10 deg.
      const hdgErr = ((tel.heading + 540) % 360) - 180;
      inp.yaw = Math.max(-1, Math.min(1, -hdgErr * 0.3 - (fm.w.z * 57.3) * 0.15));
      if (tel.ias > def.speeds.vr && rotateStart < 0) rotateStart = t;
      // Taildraggers lift the tail first.
      let targetPitch = gp > 3 ? (tel.ias > def.speeds.vr * 0.6 ? 2 : gp) : gp;
      if (rotateStart >= 0) targetPitch = Math.min(10, gp + (t - rotateStart) * 3);
      const k = def.fbw ? 0.12 : 0.1;
      inp.pitch = Math.max(-1, Math.min(1, (targetPitch - tel.pitch) * k - (fm.w.y * 57.3) * 0.05));
      inp.roll = Math.max(-1, Math.min(1, -tel.bank * 0.05));
      if (!tel.onGround && liftoffT < 0 && tel.agl > 3) {
        liftoffT = t;
        liftoffDist = fm.pos.y;
        liftoffDrift = fm.pos.x;
      }
      if (tel.agl > 50) inp.gearDown = false;
    });
    const last = tel[tel.length - 1];
    expect(fm.crashed).toBeNull();
    expect(liftoffT).toBeGreaterThan(0);
    expect(last.agl).toBeGreaterThan(150);
    // Directional control on the ground: stay on a 45 m wide runway.
    expect(Math.abs(liftoffDrift)).toBeLessThan(15);
    console.log(
      `${def.id}: liftoff ${liftoffT.toFixed(1)} s, ${Math.round(liftoffDist)} m, drift ${liftoffDrift.toFixed(1)} m; after 90 s alt ${Math.round(last.agl)} m, ${Math.round(last.ias)} kt, vs ${Math.round(last.vs * 196.85)} fpm`,
    );
  });

  it('autopilot holds altitude, heading and speed', () => {
    const cruise = def.id === 'airliner' ? 280 : def.id === 'fighter' ? 350 : def.speeds.cruise;
    const fm = spawnAir(def, 2000, cruise);
    const ap = defaultAutopilot();
    Object.assign(ap, { engaged: true, hdgMode: true, altMode: true, spdMode: true, heading: 30, altitude: 2200, speed: cruise });
    const tel = run(fm, 120, () => {}, ap);
    const last = tel[tel.length - 1];
    expect(fm.crashed).toBeNull();
    expect(ap.engaged).toBe(true);
    expect(Math.abs(last.altitude - 2200)).toBeLessThan(30);
    expect(Math.abs(((last.heading - 30 + 540) % 360) - 180)).toBeLessThan(3);
    expect(Math.abs(last.ias - cruise)).toBeLessThan(8);
  });

  it('survives a full-aft-stick stall without numerical trouble', () => {
    const fm = spawnAir(def, 3000, def.speeds.stall * 1.4);
    let warned = false;
    let maxAlpha = 0;
    const tel = run(fm, 40, (t, tel, inp) => {
      inp.throttle = 0;
      inp.pitch = t > 2 && t < 20 ? 1 : 0;
      if (tel.stallWarning) warned = true;
      maxAlpha = Math.max(maxAlpha, tel.alpha);
    });
    expect(fm.crashed).toBeNull();
    expect(warned || def.fbw !== null).toBe(true);
    if (def.fbw) expect(maxAlpha).toBeLessThan(def.aero.alphaStall / DEG);
    expect(tel.every((t) => Number.isFinite(t.altitude))).toBe(true);
  });
});

describe('fighter', () => {
  it('fly-by-wire limits load factor to ~9 g', () => {
    const def = aircraftById('fighter');
    const fm = spawnAir(def, 1000, 500);
    let maxG = 0;
    run(fm, 10, (t, tel, inp) => {
      inp.throttle = 1;
      inp.pitch = t > 1 ? 1 : 0;
      maxG = Math.max(maxG, tel.gLoad);
    });
    expect(fm.crashed).toBeNull();
    expect(maxG).toBeGreaterThan(7.5);
    expect(maxG).toBeLessThan(9.8);
  });
});

describe('airliner', () => {
  it('holds bank and flight path with neutral stick', () => {
    const def = aircraftById('airliner');
    const fm = spawnAir(def, 3000, 250);
    const tel = run(fm, 30, (t, _tel, inp) => {
      inp.throttle = 0.62;
      inp.roll = t < 2 ? 1 : 0;
    });
    const last = tel[tel.length - 1];
    expect(fm.crashed).toBeNull();
    expect(Math.abs(last.bank)).toBeGreaterThan(15);
    expect(Math.abs(last.bank)).toBeLessThan(34);
    expect(Math.abs(last.vs)).toBeLessThan(5);
  });
});
