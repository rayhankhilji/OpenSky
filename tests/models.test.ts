import { describe, expect, it } from 'vitest';
// @ts-expect-error - gltf-validator ships without types
import validator from 'gltf-validator';
import { AIRCRAFT } from '../client/src/aircraft';
import { buildAircraftModel, LIVERIES } from '../client/src/models/aircraftModels';

describe('procedural aircraft models', () => {
  it.each(AIRCRAFT.map((a) => a.id))('%s builds a valid glTF', async (id) => {
    const model = buildAircraftModel(id, LIVERIES[0].id);
    expect(model.glb.byteLength).toBeGreaterThan(10000);
    const report = await validator.validateBytes(new Uint8Array(model.glb));
    const errors = report.issues.messages.filter((m: { severity: number }) => m.severity === 0);
    if (errors.length) console.log(errors.slice(0, 5));
    expect(errors.length).toBe(0);
    const names = new Set<string>();
    // Every articulation must refer to a node that exists.
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(model.glb, 20, new DataView(model.glb).getUint32(12, true))));
    for (const n of json.nodes) names.add(n.name);
    for (const a of model.articulations) expect(names.has(a.node)).toBe(true);
    console.log(`${id}: ${(model.glb.byteLength / 1024).toFixed(0)} KB, ${json.nodes.length} nodes, ${report.info.totalTriangleCount ?? '?'} triangles`);
  });
});
