import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JSBSim } from '../client/src/fdm/jsbsim';

const root = new URL('../client/public/jsbsim/', import.meta.url);
const read = async (f: string) => new Uint8Array(await readFile(new URL(`data/${f}`, root)));

async function c172(): Promise<JSBSim> {
  const sim = await JSBSim.load(pathToFileURL(new URL('jsbsim.mjs', root).pathname).href, read, 'c172p');
  expect(sim.init({ latDeg: 37.6, lonDeg: -122.38, altFtMsl: 17.5, terrainFtMsl: 13, headingDeg: 280, kcas: 0, pitchDeg: 0 })).toBe(true);
  sim.set('fcs/mixture-cmd-norm', 1);
  sim.set('propulsion/magneto_cmd', 3);
  sim.set('fcs/throttle-cmd-norm', 0.1);
  sim.set('propulsion/set-running', -1);
  return sim;
}

/** Simple pitch/roll hold so the test pilot doesn't dominate the result. */
function fly(sim: JSBSim, seconds: number, pitchTarget: (kias: number, agl: number) => number | null, log?: (t: number) => void) {
  for (let i = 0; i < seconds * 120; i++) {
    const kias = sim.get('velocities/vc-kts');
    const agl = sim.get('position/h-agl-ft');
    const tgt = pitchTarget(kias, agl);
    const theta = sim.get('attitude/theta-deg');
    const q = sim.get('velocities/q-rad_sec') * 57.3;
    sim.set('fcs/elevator-cmd-norm', tgt === null ? 0 : Math.max(-1, Math.min(1, -0.06 * (tgt - theta) + 0.03 * q)));
    const phi = sim.get('attitude/phi-deg');
    const p = sim.get('velocities/p-rad_sec') * 57.3;
    sim.set('fcs/aileron-cmd-norm', Math.max(-0.5, Math.min(0.5, -0.04 * phi - 0.02 * p)));
    sim.run(1);
    if (log && i % 120 === 0) log(i / 120);
  }
}

describe('JSBSim C172P (WebAssembly)', () => {
  it('sits on its gear with the engine idling', async () => {
    const sim = await c172();
    fly(sim, 3, () => null);
    for (const u of [0, 1, 2]) expect(sim.get(`gear/unit[${u}]/WOW`)).toBe(1);
    // Initial conditions are geodetic: the aircraft must stay where it was placed.
    expect(sim.get('position/lat-geod-deg')).toBeCloseTo(37.6, 4);
    expect(sim.get('position/long-gc-deg')).toBeCloseTo(-122.38, 4);
    expect(sim.get('propulsion/engine/engine-rpm')).toBeGreaterThan(600);
    expect(sim.get('velocities/vc-kts')).toBeLessThan(15);
  });

  it('takes off around 55-65 KIAS and climbs', async () => {
    const sim = await c172();
    sim.set('fcs/throttle-cmd-norm', 1);
    let liftoff: number | null = null;
    let t = 0;
    fly(
      sim,
      60,
      (kias, agl) => (kias > 55 ? (agl < 20 ? 7 : 7 + (kias - 72) * 0.6) : null),
      (s) => {
        t = s;
        if (liftoff === null && sim.get('position/h-agl-ft') > 6) liftoff = sim.get('velocities/vc-kts');
      },
    );
    expect(t).toBeGreaterThan(58);
    expect(liftoff).not.toBeNull();
    expect(liftoff!).toBeGreaterThan(50);
    expect(liftoff!).toBeLessThan(70);
    const fpm = sim.get('velocities/h-dot-fps') * 60;
    expect(fpm).toBeGreaterThan(400);
    expect(fpm).toBeLessThan(1600);
    expect(Math.abs(sim.get('attitude/phi-deg'))).toBeLessThan(5);
  });

  it('runs much faster than real time', async () => {
    const sim = await c172();
    const t0 = performance.now();
    sim.run(120 * 20);
    const msPerSimSecond = (performance.now() - t0) / 20;
    expect(msPerSimSecond).toBeLessThan(10);
  });
});
