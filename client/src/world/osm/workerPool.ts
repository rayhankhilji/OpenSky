// Small pool of OSM workers with tile affinity (a z14 tile is always handled by the same worker, so
// meshing and overlay rasterising share its decoded-tile cache).
import type { BuildResult, PrepareOptions, PrepareResult, RasterLayers, WorkerRequest, WorkerResponse } from './shared';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
// Distributive Omit so each request variant keeps its own fields.
type RequestBody = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

export class WorkerPool {
  private workers: Worker[] = [];
  private pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(size: number) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./osm.worker.ts', import.meta.url), { type: 'module', name: `osm-${i}` });
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const m = ev.data;
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.ok) p.resolve(m.result);
        else p.reject(new Error(m.error));
      };
      this.workers.push(w);
    }
  }

  private call<T>(worker: number, msg: RequestBody, transfer: Transferable[] = []): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.workers[worker].postMessage({ ...msg, id }, transfer);
    });
  }

  private affinity(x14: number, y14: number): number {
    return (((x14 * 73856093) ^ (y14 * 19349663)) >>> 0) % this.workers.length;
  }

  init(url: string): Promise<unknown> {
    return Promise.all(this.workers.map((_, i) => this.call(i, { type: 'init', url })));
  }

  prepare(x: number, y: number, opts: PrepareOptions): Promise<PrepareResult> {
    return this.call(this.affinity(x, y), { type: 'prepare', x, y, opts });
  }

  build(x: number, y: number, heights: Float64Array): Promise<BuildResult> {
    return this.call(this.affinity(x, y), { type: 'build', x, y, heights }, [heights.buffer]);
  }

  drop(x: number, y: number): void {
    void this.call(this.affinity(x, y), { type: 'drop', x, y }).catch(() => undefined);
  }

  raster(z: number, x: number, y: number, size: number, layers: RasterLayers): Promise<ImageBitmap | null> {
    const s = Math.max(0, z - 14);
    return this.call(this.affinity(x >> s, y >> s), { type: 'raster', z, x, y, size, layers });
  }

  destroy(): void {
    for (const w of this.workers) w.terminate();
    for (const p of this.pending.values()) p.reject(new Error('destroyed'));
    this.pending.clear();
    this.workers = [];
  }
}
