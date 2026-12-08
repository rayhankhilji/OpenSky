// Procedural 3D models for every aircraft, generated at runtime as GLB.
// Geometry is in the body frame (x fwd, y right, z down) and shares dimensions with the physics
// definitions in ../aircraft so the wheels sit exactly where the simulated tyres touch the ground.
//
// Liveries are painted procedurally into texture atlases. `loadAircraftModel` (browser) paints them on
// a canvas and embeds PNGs; `buildAircraftModel` is synchronous and uses tiny solid-colour textures
// (for tests and environments without a canvas).

import { buildAirliner } from './airliner';
import { buildTrainer } from './trainer';
import { buildAerobat } from './aerobat';
import { buildFighter } from './fighter';
import { buildGlb, type GlbImage } from './gltf';
import { canPaint, fallbackAtlas, renderAtlas } from './paint';
import { ModelBuilder, type BuiltModel, type Livery } from './parts';

export type { Articulation, ArticulationKind, BuiltModel, Livery } from './parts';

export const LIVERIES: Livery[] = [
  { id: 'classic', name: 'Classic Blue', primary: [0.06, 0.22, 0.55, 1], secondary: [0.85, 0.12, 0.12, 1], base: [0.95, 0.95, 0.95, 1], scheme: 'cheatline', reg: 'CB' },
  { id: 'sunset', name: 'Sunset', primary: [0.93, 0.36, 0.05, 1], secondary: [0.98, 0.78, 0.12, 1], base: [0.97, 0.96, 0.93, 1], scheme: 'sweep', reg: 'SN' },
  { id: 'racing', name: 'Racing Green', primary: [0.04, 0.33, 0.18, 1], secondary: [0.9, 0.75, 0.22, 1], base: [0.93, 0.94, 0.9, 1], scheme: 'belly', reg: 'RG' },
  { id: 'crimson', name: 'Crimson', primary: [0.66, 0.04, 0.09, 1], secondary: [0.14, 0.14, 0.16, 1], base: [0.95, 0.95, 0.95, 1], scheme: 'swoosh', reg: 'CR' },
  { id: 'midnight', name: 'Midnight', primary: [0.08, 0.085, 0.11, 1], secondary: [0.92, 0.66, 0.16, 1], base: [0.18, 0.19, 0.22, 1], scheme: 'dark', reg: 'MN' },
  { id: 'arctic', name: 'Arctic', primary: [0.1, 0.6, 0.82, 1], secondary: [0.04, 0.18, 0.38, 1], base: [0.98, 0.98, 1.0, 1], scheme: 'band', reg: 'AR' },
  { id: 'violet', name: 'Violet', primary: [0.4, 0.16, 0.68, 1], secondary: [0.95, 0.3, 0.6, 1], base: [0.96, 0.95, 0.97, 1], scheme: 'swoosh', reg: 'VI' },
  { id: 'grey', name: 'Air Superiority Grey', primary: [0.36, 0.4, 0.45, 1], secondary: [0.15, 0.17, 0.2, 1], base: [0.55, 0.59, 0.63, 1], scheme: 'military', reg: 'GR' },
];

export function liveryById(id: string): Livery {
  return LIVERIES.find((l) => l.id === id) ?? LIVERIES[0];
}

const BUILDERS: Record<string, (B: ModelBuilder) => void> = {
  trainer: buildTrainer,
  aerobatic: buildAerobat,
  airliner: buildAirliner,
  fighter: buildFighter,
};

function assemble(aircraftId: string, liveryId: string): ModelBuilder {
  const id = BUILDERS[aircraftId] ? aircraftId : 'trainer';
  const B = new ModelBuilder(id, liveryById(liveryId));
  BUILDERS[id](B);
  return B;
}

function finish(B: ModelBuilder, images: Map<string, GlbImage>, t0: number, textured: boolean): BuiltModel {
  const root = B.root();
  const glb = buildGlb(root, images);
  let tris = 0;
  const walk = (n: typeof root) => {
    n.parts?.forEach((p) => (tris += p.mesh.triangleCount));
    n.children?.forEach(walk);
  };
  walk(root);
  return { ...B.out, glb, stats: { triangles: tris, buildMs: Math.round(performance.now() - t0), textured } };
}

const cache = new Map<string, BuiltModel>();

/** Synchronous build with placeholder (solid colour) textures. */
export function buildAircraftModel(aircraftId: string, liveryId: string): BuiltModel {
  const key = `${aircraftId}:${liveryId}`;
  let m = cache.get(key);
  if (!m) {
    const t0 = performance.now();
    const B = assemble(aircraftId, liveryId);
    B.charts.finalize(B.root());
    const images = new Map<string, GlbImage>();
    for (const a of B.charts.atlases.keys()) fallbackAtlas(a, a === 'prop' ? [0.1, 0.1, 0.1, 0.2] : B.livery.base, images);
    m = finish(B, images, t0, false);
    cache.set(key, m);
  }
  return m;
}

const asyncCache = new Map<string, Promise<BuiltModel>>();
const detailCache = new Map<string, Promise<[Uint8Array, Uint8Array]>>();

/** Build with procedurally painted livery textures (browser). Falls back to the synchronous build. */
export function loadAircraftModel(aircraftId: string, liveryId: string): Promise<BuiltModel> {
  if (!canPaint()) return Promise.resolve(buildAircraftModel(aircraftId, liveryId));
  const key = `${aircraftId}:${liveryId}`;
  let p = asyncCache.get(key);
  if (!p) {
    p = (async () => {
      const t0 = performance.now();
      const B = assemble(aircraftId, liveryId);
      B.charts.finalize(B.root());
      const images = new Map<string, GlbImage>();
      const jobs: Promise<void>[] = [];
      for (const a of B.charts.atlases.keys()) {
        const painter = B.painters.get(a);
        if (!painter) {
          fallbackAtlas(a, B.livery.base, images);
          continue;
        }
        // Detail maps (ORM + normal) are shared between liveries; matte military schemes get their own.
        jobs.push(renderAtlas(B.charts, a, painter, images, detailCache, `${aircraftId}:${a}:${B.livery.scheme === 'military' ? 'matte' : 'gloss'}`));
      }
      await Promise.all(jobs);
      return finish(B, images, t0, true);
    })();
    p.catch(() => asyncCache.delete(key));
    asyncCache.set(key, p);
  }
  return p;
}
