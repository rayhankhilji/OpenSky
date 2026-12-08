/**
 * OSM city layer: real 3D buildings, trees, roads and airport surfaces worldwide from
 * OpenStreetMap via OpenFreeMap vector tiles (free, keyless; OpenMapTiles schema).
 *
 * Usage:
 *   const city = new CityLayer(scene, { sampleHeights: (ll) => world.sampleHeights(ll) });
 *   city.setOptions({ buildings: true, roads: true, airportDetail: true, trees: true, quality: 'high' });
 *   // every frame:
 *   city.update(scene.camera.positionWC, performance.now(), night);   // night optional
 *   city.stats();   // { tilesLive, buildings, triangles, gpuMB, ... }
 *   city.destroy();
 *
 * - Buildings/trees: z14 tiles streamed around the camera (nearest and view direction first), meshed
 *   in Web Workers into one interleaved vertex buffer + one DrawCommand per tile, seated on terrain
 *   heights from `sampleHeights` (Terrarium z15 tiles or Cesium ion terrain), with a custom shader
 *   (facade atlas, sun lighting, lit windows at night, shadows, fog).
 * - Roads, aprons and taxiways: an imagery overlay rasterised in the workers (drapes exactly on the
 *   terrain, zero per-frame cost). OSM runways are not drawn (airports.ts paints those).
 * - Street lights: orange points along major roads near the camera, only at night.
 * Attribution "© OpenFreeMap © OpenMapTiles Data from OpenStreetMap" is shown via Cesium credits.
 * Hide the layer (setOptions with everything false) when photorealistic 3D tiles are shown.
 */
import * as Cesium from 'cesium';
import { CityMeshPrimitive } from './buildingRenderer';
import { OsmOverlayProvider } from './overlayProvider';
import { lonLatToTile, TILE_Z, TILEJSON_URL, tileKey, tileToLonLat, type BuildResult, type RasterLayers } from './shared';
import { WorkerPool } from './workerPool';

export type CityQuality = 'low' | 'medium' | 'high' | 'ultra';

export interface CityOptions {
  buildings: boolean;
  roads: boolean;
  airportDetail: boolean;
  trees: boolean;
  /** Reserved (satellite imagery already shows water); currently has no effect. */
  water: boolean;
  /** Building radius in km; defaults to the quality preset. */
  radiusKm?: number;
  quality: CityQuality;
}

export interface CityLayerDeps {
  /** Batched terrain heights for [lon, lat, ...] (degrees); NaN where unknown. */
  sampleHeights(lonlat: Float64Array): Promise<Float64Array>;
}

export interface CityStats {
  tilesLive: number;
  tilesLoading: number;
  tilesQueued: number;
  buildings: number;
  triangles: number;
  gpuMB: number;
  overlayTiles: number;
  lights: number;
  /** Worker time to decode/process the densest tile so far (ms). */
  maxPrepareMs: number;
  /** Worker time to mesh the densest tile so far (ms). */
  maxBuildMs: number;
  lastBuildMs: number;
  /** Slowest terrain height batch (ms, includes terrain tile downloads). */
  maxHeightsMs: number;
  /** Largest tile so far (triangles). */
  maxTileTriangles: number;
}

const PRESETS: Record<CityQuality, { radius: number; lod0: number; maxTiles: number; treeCap: number; lightRadius: number; concurrency: number }> = {
  low: { radius: 2, lod0: 1.2, maxTiles: 16, treeCap: 0, lightRadius: 1.5, concurrency: 3 },
  medium: { radius: 3.5, lod0: 1.8, maxTiles: 36, treeCap: 1200, lightRadius: 2.5, concurrency: 4 },
  high: { radius: 5, lod0: 2.6, maxTiles: 64, treeCap: 2500, lightRadius: 3.5, concurrency: 6 },
  ultra: { radius: 8, lod0: 3.6, maxTiles: 150, treeCap: 4000, lightRadius: 5, concurrency: 6 },
};

/** Above this height over the tile terrain nothing new is streamed (cities are invisible anyway). */
const MAX_ALTITUDE = 9000;

interface Tile {
  x: number;
  y: number;
  key: string;
  /** LOD of what is on screen (-1 = nothing yet). */
  lod: number;
  /** LOD being built, or -1. */
  loading: number;
  gen: number;
  dist: number;
  score: number;
  retryAt: number;
  modelMatrix: Cesium.Matrix4;
  lights: Float32Array | null;
  lightPoints: Cesium.PointPrimitiveCollection | null;
}

export class CityLayer {
  private opts: CityOptions = { buildings: true, roads: true, airportDetail: true, trees: true, water: false, quality: 'high' };
  private pool: WorkerPool | null = null;
  private ready = false;
  private failed = false;
  private mesh = new CityMeshPrimitive();
  private tiles = new Map<string, Tile>();
  private active = 0;
  private overlay: Cesium.ImageryLayer | null = null;
  private overlayProvider: OsmOverlayProvider | null = null;
  private lastPlan = 0;
  private lastPlanPos = new Cesium.Cartesian3();
  private nightLevel = 0;
  private lastUpdate = 0;
  private lastBuildMs = 0;
  private maxBuildMs = 0;
  private maxPrepareMs = 0;
  private maxHeightsMs = 0;
  private maxTileTriangles = 0;
  private destroyed = false;

  constructor(
    private scene: Cesium.Scene,
    private deps: CityLayerDeps,
  ) {
    scene.primitives.add(this.mesh as unknown as Cesium.Primitive);
    void this.init();
  }

  private async init(): Promise<void> {
    try {
      const res = await fetch(TILEJSON_URL);
      const json = (await res.json()) as { tiles?: string[] };
      const url = json.tiles?.[0];
      if (!url) throw new Error('TileJSON without tiles');
      const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) >> 1));
      this.pool = new WorkerPool(n);
      await this.pool.init(url);
      if (this.destroyed) return this.pool.destroy();
      this.ready = true;
      this.syncOverlay();
    } catch (e) {
      console.warn('OSM city layer unavailable', e);
      this.failed = true;
    }
  }

  setOptions(o: Partial<CityOptions>): void {
    const prev = this.opts;
    this.opts = { ...this.opts, ...o };
    if (prev.quality !== this.opts.quality || prev.radiusKm !== this.opts.radiusKm) this.lastPlan = 0;
    // Content options change what a tile contains: rebuild everything.
    if (prev.buildings !== this.opts.buildings || prev.trees !== this.opts.trees) this.clearTiles();
    this.mesh.show = this.opts.buildings || this.opts.trees;
    this.syncOverlay();
  }

  get options(): Readonly<CityOptions> {
    return this.opts;
  }

  private preset() {
    return PRESETS[this.opts.quality] ?? PRESETS.high;
  }

  private radiusM(): number {
    return (this.opts.radiusKm ?? this.preset().radius) * 1000;
  }

  private syncOverlay(): void {
    if (!this.ready || !this.pool) return;
    const layers: RasterLayers = { roads: this.opts.roads, airport: this.opts.airportDetail };
    const want = layers.roads || layers.airport;
    const cur = this.overlayProvider?.layers;
    if (this.overlay && (!want || cur?.roads !== layers.roads || cur?.airport !== layers.airport)) {
      this.scene.imageryLayers.remove(this.overlay, true);
      this.overlay = null;
      this.overlayProvider = null;
    }
    if (want && !this.overlay) {
      this.overlayProvider = new OsmOverlayProvider(this.pool, layers);
      this.overlay = new Cesium.ImageryLayer(this.overlayProvider as unknown as Cesium.ImageryProvider, { minimumTerrainLevel: 11 });
      this.scene.imageryLayers.add(this.overlay);
    }
  }

  /**
   * Call once per frame. `night` (optional) switches window and street lights; when omitted it is
   * derived from the sun elevation at the camera.
   */
  update(cameraPositionWC: Cesium.Cartesian3, now: number, night?: boolean): void {
    if (this.destroyed) return;
    const dt = Math.min(0.5, Math.max(0, (now - (this.lastUpdate || now)) / 1000));
    this.lastUpdate = now;

    const target = night === undefined ? this.autoNight(cameraPositionWC) : night ? 1 : 0;
    this.nightLevel += (target - this.nightLevel) * Math.min(1, dt * 0.8);
    if (Math.abs(target - this.nightLevel) < 0.002) this.nightLevel = target;
    this.mesh.night = this.nightLevel;
    this.mesh.shadows = this.scene.shadowMap?.enabled ?? false;

    if (!this.ready || this.failed) return;
    const moved = Cesium.Cartesian3.distance(cameraPositionWC, this.lastPlanPos);
    if (now - this.lastPlan > 400 || moved > 150) {
      this.lastPlan = now;
      Cesium.Cartesian3.clone(cameraPositionWC, this.lastPlanPos);
      this.plan(cameraPositionWC);
    }
    this.updateLights();
  }

  private autoNight(pos: Cesium.Cartesian3): number {
    const us = (this.scene as unknown as { context?: { uniformState?: { sunDirectionWC?: Cesium.Cartesian3 } } }).context?.uniformState;
    const sun = us?.sunDirectionWC;
    if (!sun) return 0;
    const up = Cesium.Cartesian3.normalize(pos, new Cesium.Cartesian3());
    const elev = Math.asin(Cesium.Cartesian3.dot(up, sun)) * Cesium.Math.DEGREES_PER_RADIAN;
    return Math.min(1, Math.max(0, (3 - elev) / 7));
  }

  private plan(cam: Cesium.Cartesian3): void {
    const carto = Cesium.Cartographic.fromCartesian(cam);
    if (!carto) return;
    const lon = carto.longitude * Cesium.Math.DEGREES_PER_RADIAN;
    const lat = carto.latitude * Cesium.Math.DEGREES_PER_RADIAN;
    const p = this.preset();
    const radius = this.radiusM();
    const tileM = (40075016.686 * Math.cos(carto.latitude)) / 2 ** TILE_Z;
    const [fx, fy] = lonLatToTile(lon, lat, TILE_Z);
    const contentOn = this.opts.buildings || this.opts.trees;
    // Height above the local ground (rough: terrain height of the nearest ready tile is unknown here,
    // so use the lowest of ellipsoid height and the camera's height over the globe).
    const groundH = this.scene.globe.getHeight(carto) ?? 0;
    const agl = carto.height - groundH;
    const streaming = contentOn && agl < MAX_ALTITUDE;

    // View direction (horizontal) to prioritise what the camera looks at.
    const camDir = this.scene.camera.directionWC;
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(cam);
    const inv = Cesium.Matrix4.inverseTransformation(enu, new Cesium.Matrix4());
    const dLocal = Cesium.Matrix4.multiplyByPointAsVector(inv, camDir, new Cesium.Cartesian3());
    const dh = Math.hypot(dLocal.x, dLocal.y) || 1;
    const vx = dLocal.x / dh, vy = dLocal.y / dh;

    const reach = Math.ceil(radius / tileM) + 1;
    const cx = Math.floor(fx), cy = Math.floor(fy);
    const n = 2 ** TILE_Z;
    const keep = new Set<string>();
    if (streaming) {
      for (let ty = cy - reach; ty <= cy + reach; ty++) {
        if (ty < 0 || ty >= n) continue;
        for (let tx0 = cx - reach; tx0 <= cx + reach; tx0++) {
          const tx = ((tx0 % n) + n) % n;
          // Distance (m) from the camera's ground point to the tile rectangle.
          const ddx = Math.max(tx0 - fx, 0, fx - (tx0 + 1)) * tileM;
          const ddy = Math.max(ty - fy, 0, fy - (ty + 1)) * tileM;
          const dist = Math.hypot(ddx, ddy, Math.max(0, agl - 300) * 0.5);
          if (dist > radius) continue;
          const key = tileKey(TILE_Z, tx, ty);
          keep.add(key);
          // East = +x, north = -y in tile space.
          const ex = tx0 + 0.5 - fx, ny = fy - (ty + 0.5);
          const el = Math.hypot(ex, ny) || 1;
          const facing = (ex * vx + ny * vy) / el;
          let t = this.tiles.get(key);
          if (!t) {
            const [lon0, lat0] = tileToLonLat(tx + 0.5, ty + 0.5, TILE_Z);
            t = {
              x: tx,
              y: ty,
              key,
              lod: -1,
              loading: -1,
              gen: 0,
              dist,
              score: 0,
              retryAt: 0,
              modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(lon0, lat0, 0)),
              lights: null,
              lightPoints: null,
            };
            this.tiles.set(key, t);
          }
          t.dist = dist;
          t.score = dist - Math.max(0, facing) * Math.min(radius * 0.35, 1500) + (facing < -0.3 && dist > tileM ? radius * 0.25 : 0);
        }
      }
    }

    // Unload tiles that left the radius (with hysteresis) or exceed the cap.
    const unloadDist = radius * 1.25 + tileM * 0.5;
    for (const t of this.tiles.values()) {
      if (!keep.has(t.key)) {
        const ex = Math.max(t.x - fx, 0, fx - (t.x + 1)) * tileM;
        const ey = Math.max(t.y - fy, 0, fy - (t.y + 1)) * tileM;
        t.dist = Math.hypot(ex, ey);
        if (!streaming && contentOn && agl < MAX_ALTITUDE * 1.5 && t.lod >= 0) continue;
        if (t.dist > unloadDist || !contentOn) this.removeTile(t);
      }
    }
    if (this.tiles.size > p.maxTiles) {
      const sorted = [...this.tiles.values()].sort((a, b) => b.dist - a.dist);
      for (let i = 0; i < sorted.length && this.tiles.size > p.maxTiles; i++) this.removeTile(sorted[i]);
    }

    // Start new jobs: missing tiles first, then LOD upgrades, best score first.
    if (!streaming) return;
    const now = performance.now();
    const want = (t: Tile) => (t.dist < p.lod0 * 1000 ? 0 : 1);
    const queue = [...this.tiles.values()]
      .filter((t) => keep.has(t.key) && t.loading < 0 && now >= t.retryAt && (t.lod < 0 || want(t) < t.lod))
      .sort((a, b) => (a.lod < 0 ? 0 : 1e6) + a.score - ((b.lod < 0 ? 0 : 1e6) + b.score));
    for (const t of queue) {
      if (this.active >= p.concurrency) break;
      void this.loadTile(t, want(t));
    }
  }

  private async loadTile(t: Tile, lod: number): Promise<void> {
    const pool = this.pool!;
    const gen = ++t.gen;
    t.loading = lod;
    this.active++;
    const p = this.preset();
    const alive = () => !this.destroyed && this.tiles.get(t.key) === t && t.gen === gen;
    try {
      const prep = await pool.prepare(t.x, t.y, {
        buildings: this.opts.buildings,
        trees: this.opts.trees && p.treeCap > 0,
        lights: true,
        lod,
        treeCap: p.treeCap,
      });
      if (!alive()) return pool.drop(t.x, t.y);
      this.maxPrepareMs = Math.max(this.maxPrepareMs, prep.ms);
      const th = performance.now();
      const heights = prep.samples.length ? await this.deps.sampleHeights(prep.samples) : new Float64Array(0);
      if (!alive()) return pool.drop(t.x, t.y);
      this.maxHeightsMs = Math.max(this.maxHeightsMs, performance.now() - th);
      let bad = 0;
      for (let i = 0; i < heights.length; i++) if (!Number.isFinite(heights[i])) bad++;
      if (heights.length && bad > heights.length * 0.3) {
        pool.drop(t.x, t.y);
        t.retryAt = performance.now() + 4000;
        return;
      }
      const res: BuildResult = await pool.build(t.x, t.y, heights);
      if (!alive()) return;
      this.lastBuildMs = res.ms;
      this.maxBuildMs = Math.max(this.maxBuildMs, res.ms);
      this.maxTileTriangles = Math.max(this.maxTileTriangles, res.triangles);
      this.mesh.queue({ key: t.key, result: res, modelMatrix: t.modelMatrix });
      t.lod = lod;
      t.lights = res.lights;
      this.destroyLights(t);
    } catch (e) {
      if (alive()) t.retryAt = performance.now() + 6000;
      if (!(e instanceof Error && e.message === 'destroyed')) console.warn('OSM tile failed', t.key, e);
    } finally {
      if (t.gen === gen) t.loading = -1;
      this.active--;
    }
  }

  private removeTile(t: Tile): void {
    this.tiles.delete(t.key);
    t.gen++;
    this.mesh.remove(t.key);
    this.destroyLights(t);
  }

  private clearTiles(): void {
    for (const t of [...this.tiles.values()]) this.removeTile(t);
  }

  // Street lights: built lazily for near tiles at night only.
  private updateLights(): void {
    const on = this.nightLevel > 0.3 && this.opts.roads;
    const r = this.preset().lightRadius * 1000;
    for (const t of this.tiles.values()) {
      const want = on && t.lights && t.lights.length && t.dist < r;
      if (want && !t.lightPoints) {
        const pts = new Cesium.PointPrimitiveCollection();
        const l = t.lights!;
        const color = Cesium.Color.fromBytes(255, 178, 92, 255);
        const scale = new Cesium.NearFarScalar(200, 1.5, 5000, 0.5);
        const fade = new Cesium.NearFarScalar(r * 0.7, 1, r, 0);
        const p = new Cesium.Cartesian3();
        for (let i = 0; i < l.length; i += 3) {
          p.x = l[i];
          p.y = l[i + 1];
          p.z = l[i + 2];
          pts.add({
            position: Cesium.Matrix4.multiplyByPoint(t.modelMatrix, p, new Cesium.Cartesian3()),
            color,
            pixelSize: 3.2,
            scaleByDistance: scale,
            translucencyByDistance: fade,
          });
        }
        t.lightPoints = this.scene.primitives.add(pts);
      } else if (!want && t.lightPoints) this.destroyLights(t);
    }
  }

  private destroyLights(t: Tile): void {
    if (t.lightPoints) {
      this.scene.primitives.remove(t.lightPoints);
      t.lightPoints = null;
    }
  }

  stats(): CityStats {
    const m = this.mesh.stats();
    let loading = 0, queued = 0, lights = 0;
    for (const t of this.tiles.values()) {
      if (t.loading >= 0) loading++;
      else if (t.lod < 0) queued++;
      if (t.lightPoints) lights += t.lightPoints.length;
    }
    return {
      tilesLive: m.tiles,
      tilesLoading: loading,
      tilesQueued: queued,
      buildings: m.buildings,
      triangles: m.triangles,
      gpuMB: Math.round((m.bytes / 1048576) * 10) / 10,
      overlayTiles: this.overlayProvider?.tilesDrawn ?? 0,
      lights,
      maxPrepareMs: Math.round(this.maxPrepareMs),
      maxBuildMs: Math.round(this.maxBuildMs),
      lastBuildMs: Math.round(this.lastBuildMs),
      maxHeightsMs: Math.round(this.maxHeightsMs),
      maxTileTriangles: this.maxTileTriangles,
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTiles();
    if (this.overlay) this.scene.imageryLayers.remove(this.overlay, true);
    this.overlay = null;
    this.scene.primitives.remove(this.mesh as unknown as Cesium.Primitive);
    this.pool?.destroy();
    this.pool = null;
  }
}
