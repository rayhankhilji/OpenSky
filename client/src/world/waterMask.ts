// Main-thread side of the water mask pipeline: a small worker pool rasterising OpenFreeMap water
// polygons into Cesium terrain water masks, with an LRU cache, a concurrency cap and a newest-first
// queue (stale requests for tiles the globe no longer wants are dropped).
import { TILEJSON_URL } from './osm/shared';
import type { WaterRequest, WaterResponse } from './water.worker';

/** A Cesium water mask: 1 byte (0 land / 255 water) or 256x256 bytes, row 0 at the north edge. */
export type WaterMask = Uint8Array;

/**
 * All-land tiles get a real (2x2, zero) mask texture rather than Cesium's single-byte "land"
 * shortcut: the globe material reads materialInput.waterMask, which is left uninitialised on
 * tiles without a mask texture (garbage on some GPUs/ANGLE back ends, i.e. water everywhere).
 */
export const ALL_LAND = new Uint8Array(4);
const ALL_WATER = new Uint8Array([255]);
const CACHE = 320;
const MAX_IN_FLIGHT = 8;
const MAX_QUEUE = 400;

type Job = { z: number; x: number; y: number; resolve: (m: WaterMask | undefined) => void };
type Body = WaterRequest extends infer R ? (R extends WaterRequest ? Omit<R, 'id'> : never) : never;

export class WaterMasks {
  /** When false no new masks are generated (tiles fall back to their ancestors' masks / none). */
  enabled = true;
  private workers: Worker[] = [];
  private ready: Promise<boolean> | null = null;
  private pending = new Map<number, (r: WaterResponse) => void>();
  private nextId = 1;
  private cache = new Map<string, WaterMask>();
  private inflight = new Map<string, Promise<WaterMask | undefined>>();
  private queue: Job[] = [];
  private running = 0;
  /** Stats for profiling. */
  stats = { requested: 0, built: 0, failed: 0, dropped: 0, ms: 0, late: 0, fallback: 0 };

  private init(): Promise<boolean> {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      try {
        const res = await fetch(TILEJSON_URL);
        const json = (await res.json()) as { tiles?: string[] };
        const url = json.tiles?.[0];
        if (!url) throw new Error('TileJSON without tiles');
        const n = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) >> 1));
        for (let i = 0; i < n; i++) {
          const w = new Worker(new URL('./water.worker.ts', import.meta.url), { type: 'module', name: `water-${i}` });
          w.onmessage = (ev: MessageEvent<WaterResponse>) => {
            const cb = this.pending.get(ev.data.id);
            this.pending.delete(ev.data.id);
            cb?.(ev.data);
          };
          this.workers.push(w);
        }
        await Promise.all(this.workers.map((_, i) => this.call(i, { type: 'init', url })));
        return true;
      } catch (e) {
        console.warn('Water masks unavailable', e);
        return false;
      }
    })();
    return this.ready;
  }

  private call(worker: number, body: Body): Promise<WaterResponse> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.workers[worker].postMessage({ ...body, id } as WaterRequest);
    });
  }

  /** Water mask of terrain tile (z, x, y) in the Web Mercator tiling; undefined when unavailable. */
  get(z: number, x: number, y: number): Promise<WaterMask | undefined> {
    const key = `${z}/${x}/${y}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return Promise.resolve(hit);
    }
    const running = this.inflight.get(key);
    if (running) return running;
    this.stats.requested++;
    const p = new Promise<WaterMask | undefined>((resolve) => {
      this.queue.push({ z, x, y, resolve });
      // Newest first; the oldest requests are the ones the globe has most likely moved past.
      while (this.queue.length > MAX_QUEUE) {
        this.stats.dropped++;
        this.queue.shift()!.resolve(undefined);
      }
    });
    this.inflight.set(key, p);
    void p.then(() => this.inflight.delete(key));
    this.pump();
    return p;
  }

  /**
   * Best mask available right now without waiting: the cached mask of the tile, else the nearest
   * cached ancestor's, cropped and upscaled to this tile (so a slow vector tile never leaves a
   * hole in the water).
   */
  peek(z: number, x: number, y: number): WaterMask | undefined {
    const own = this.cache.get(`${z}/${x}/${y}`);
    if (own) return own;
    for (let d = 1; d <= z; d++) {
      const a = this.cache.get(`${z - d}/${x >> d}/${y >> d}`);
      if (!a) continue;
      if (a.length <= 4) return a;
      // Crop the ancestor's sub-square for this tile. Rows are latitude-linear in both, which is
      // close enough within a parent tile for a fallback.
      const S = 256;
      const span = S / 2 ** d;
      const ox = (x - ((x >> d) << d)) * span;
      const oy = (y - ((y >> d) << d)) * span;
      const out = new Uint8Array(S * S);
      let min = 255, max = 0;
      for (let j = 0; j < S; j++) {
        const v = oy + ((j + 0.5) / S) * span - 0.5;
        const y0 = Math.max(0, Math.min(S - 1, Math.floor(v)));
        const y1 = Math.min(S - 1, y0 + 1);
        const fy = Math.max(0, Math.min(1, v - y0));
        for (let i = 0; i < S; i++) {
          const u = ox + ((i + 0.5) / S) * span - 0.5;
          const x0 = Math.max(0, Math.min(S - 1, Math.floor(u)));
          const x1 = Math.min(S - 1, x0 + 1);
          const fx = Math.max(0, Math.min(1, u - x0));
          const top = a[y0 * S + x0] * (1 - fx) + a[y0 * S + x1] * fx;
          const bot = a[y1 * S + x0] * (1 - fx) + a[y1 * S + x1] * fx;
          const m = top * (1 - fy) + bot * fy;
          out[j * S + i] = m;
          if (m < min) min = m;
          if (m > max) max = m;
        }
      }
      if (max === 0) return ALL_LAND;
      if (min === 255) return ALL_WATER;
      return out;
    }
    return undefined;
  }

  private pump(): void {
    while (this.running < MAX_IN_FLIGHT && this.queue.length) {
      // Coarsest level first (every finer tile can fall back to a cropped ancestor), newest first
      // within a level (the globe has most likely moved past the oldest requests).
      let best = this.queue.length - 1;
      for (let i = this.queue.length - 2; i >= 0; i--) if (this.queue[i].z < this.queue[best].z) best = i;
      const job = this.queue.splice(best, 1)[0];
      this.running++;
      void this.run(job).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async run(job: Job): Promise<void> {
    const t0 = performance.now();
    if (!(await this.init()) || !this.workers.length) return job.resolve(undefined);
    // Tile affinity on the z14 ancestor so the vector tile cache is shared by its descendants.
    const s = Math.max(0, job.z - 14);
    const w = (((job.x >> s) * 73856093) ^ ((job.y >> s) * 19349663)) >>> 0;
    const r = await this.call(w % this.workers.length, { type: 'mask', z: job.z, x: job.x, y: job.y });
    if (!r.ok) {
      this.stats.failed++;
      return job.resolve(undefined);
    }
    const m = r.kind === 0 ? ALL_LAND : r.kind === 1 ? ALL_WATER : r.mask!;
    this.stats.built++;
    this.stats.ms += performance.now() - t0;
    const key = `${job.z}/${job.x}/${job.y}`;
    this.cache.set(key, m);
    while (this.cache.size > CACHE) this.cache.delete(this.cache.keys().next().value!);
    job.resolve(m);
  }
}
