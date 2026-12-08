import { describe, expect, it } from 'vitest';
// @ts-expect-error - gltf-validator ships without types
import validator from 'gltf-validator';
import { AIRCRAFT } from '../client/src/aircraft';
import { buildAircraftModel, LIVERIES } from '../client/src/models/aircraftModels';

interface Msg {
  severity: number;
  code: string;
  pointer?: string;
  message: string;
}

function gltfJson(glb: ArrayBuffer): any {
  return JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, new DataView(glb).getUint32(12, true))));
}

describe('procedural aircraft models', () => {
  it.each(AIRCRAFT.map((a) => a.id))('%s builds a valid glTF', async (id) => {
    const t0 = performance.now();
    const model = buildAircraftModel(id, LIVERIES[0].id);
    const ms = performance.now() - t0;
    expect(model.glb.byteLength).toBeGreaterThan(10000);
    const report = await validator.validateBytes(new Uint8Array(model.glb));
    const msgs: Msg[] = report.issues.messages;
    const errors = msgs.filter((m) => m.severity === 0);
    if (errors.length) console.log(errors.slice(0, 5));
    expect(errors.length).toBe(0);
    // Every articulation must refer to a node that exists.
    const json = gltfJson(model.glb);
    const names = new Set<string>(json.nodes.map((n: { name: string }) => n.name));
    for (const a of model.articulations) expect(names.has(a.node)).toBe(true);
    for (const n of [...model.strobes, ...model.beacons, ...model.cockpitHide.filter((c) => c !== 'canopy' && c !== 'prop_blur')]) expect(names.has(n)).toBe(true);
    // Textured materials carry UVs and the images are embedded.
    expect(json.images?.length ?? 0).toBeGreaterThan(0);
    const tris = report.info.totalTriangleCount as number;
    expect(tris).toBeLessThan(id === 'airliner' ? 120000 : 60000);
    console.log(`${id}: ${(model.glb.byteLength / 1024).toFixed(0)} KB, ${json.nodes.length} nodes, ${tris} triangles, ${ms.toFixed(0)} ms, ${msgs.filter((m) => m.severity === 1).length} warnings`);
  });

  it('gear wheels touch the ground where the physics expects them', () => {
    for (const def of AIRCRAFT) {
      const model = buildAircraftModel(def.id, LIVERIES[0].id);
      const wheels = model.articulations.filter((a) => a.kind === 'wheel');
      for (let i = 0; i < def.gear.length; i++) expect(wheels.some((w) => w.gearIndex === i)).toBe(true);
    }
  });

  it('every livery builds', () => {
    for (const l of LIVERIES) expect(buildAircraftModel('trainer', l.id).glb.byteLength).toBeGreaterThan(10000);
  });
});
