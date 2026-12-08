// Free global terrain from the AWS Open Data "Terrarium" elevation tiles (Mapzen/Tilezen joerd).
// https://registry.opendata.aws/terrain-tiles/ - no API key required.
import * as Cesium from 'cesium';
import { loadAirports } from './airports';
import { runwayFlattener, type FlatRunway } from './runwayFlatten';
import { ALL_LAND, WaterMasks, type WaterMask } from './waterMask';

const URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const MAX_DATA_ZOOM = 15;
const SAMPLES = 65;
const MAX_CONCURRENT = 10;
const CACHE_SIZE = 400;

type Tile = Float32Array | null;

export interface Terrarium {
  provider: Cesium.CustomHeightmapTerrainProvider;
  /**
   * Height (m) at a point from the most detailed tile already decoded, independent of what the
   * globe happens to be rendering. Requests full-detail data around the point when missing.
   */
  heightAt(lonDeg: number, latDeg: number): number | undefined;
  /**
   * Batched terrain heights (m) for [lon0, lat0, lon1, lat1, ...] (degrees) from full-detail
   * (z15) tiles, with its own cache. NaN where the data could not be loaded.
   */
  sampleHeights(lonlat: Float64Array): Promise<Float64Array>;
  /** Water mask generator feeding the provider (toggle with `water.enabled`). */
  water: WaterMasks;
}

/** Terrain levels from which runways are flattened (coarser tiles cannot show a runway anyway). */
const FLATTEN_MIN_LEVEL = 10;
/** From this level a tile waits for the runway profiles (below it only resolved ones are applied). */
const FLATTEN_WAIT_LEVEL = 12;

const mercYToLatDeg = (yNorm: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * yNorm))) * (180 / Math.PI);

/** Resolves with undefined if the promise takes longer than ms. */
const within = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);

const PHYS_ZOOM = 15;
const PHYS_CACHE = 48;
const SAMPLE_ZOOM = 15;
const SAMPLE_CACHE = 96;

export function createTerrarium(): Terrarium {
  const cache = new Map<string, Promise<Tile>>();
  // Decoded full-detail tiles for physics, kept apart from the render cache so they survive LOD churn.
  const phys = new Map<string, Tile | 'loading'>();
  let inFlight = 0;

  const decode = async (blob: Blob): Promise<Tile> => {
    const bmp = await createImageBitmap(blob);
    const w = bmp.width;
    const h0 = bmp.height;
    const canvas = new OffscreenCanvas(w, h0);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const px = ctx.getImageData(0, 0, w, h0).data;
    if (w !== h0 || w < 2) return null;
    const out = new Float32Array(w * h0);
    for (let i = 0, j = 0; i < out.length; i++, j += 4) {
      const h = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
      // Bathymetry is clamped so the sea surface sits at sea level.
      out[i] = h > 0 ? h : 0;
    }
    return out;
  };

  const load = (z: number, x: number, y: number): Promise<Tile> | undefined => {
    const key = `${z}/${x}/${y}`;
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    if (inFlight >= MAX_CONCURRENT) return undefined;
    inFlight++;
    const p = fetchTile(z, x, y).finally(() => {
        inFlight--;
      });
    cache.set(key, p);
    p.then((t) => {
      if (t === null) cache.delete(key); // allow retry later
    });
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    return p;
  };

  const fetchTile = (z: number, x: number, y: number): Promise<Tile> =>
    fetch(`${URL}/${z}/${x}/${y}.png`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? decode(b) : null))
      .catch(() => null);

  const physTile = (x: number, y: number): Tile | undefined => {
    const key = `${x}/${y}`;
    const t = phys.get(key);
    if (t === 'loading') return undefined;
    if (t !== undefined) {
      phys.delete(key);
      phys.set(key, t);
      return t;
    }
    phys.set(key, 'loading');
    void fetchTile(PHYS_ZOOM, x, y).then((d) => {
      if (d) phys.set(key, d);
      else setTimeout(() => phys.delete(key), 3000); // retry later
      while (phys.size > PHYS_CACHE) phys.delete(phys.keys().next().value!);
    });
    return undefined;
  };

  const sample = (data: Float32Array, fx: number, fy: number): number => {
    const N = Math.round(Math.sqrt(data.length));
    const u = fx * N - 0.5;
    const v = fy * N - 0.5;
    const x0 = Math.max(0, Math.min(N - 1, Math.floor(u)));
    const y0 = Math.max(0, Math.min(N - 1, Math.floor(v)));
    const x1 = Math.min(N - 1, x0 + 1);
    const y1 = Math.min(N - 1, y0 + 1);
    const tx = Math.max(0, Math.min(1, u - x0));
    const ty = Math.max(0, Math.min(1, v - y0));
    const a = data[y0 * N + x0] * (1 - tx) + data[y0 * N + x1] * tx;
    const b = data[y1 * N + x0] * (1 - tx) + data[y1 * N + x1] * tx;
    return a * (1 - ty) + b * ty;
  };

  let airportsSettled = false;
  const heightAt = (lonDeg: number, latDeg: number): number | undefined => {
    const lat = Math.max(-85.05, Math.min(85.05, latDeg)) * (Math.PI / 180);
    const mx = (lonDeg + 180) / 360;
    const my = (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2;
    const n = 1 << PHYS_ZOOM;
    const X = mx * n;
    const Y = my * n;
    const tx = Math.floor(X);
    const ty = Math.floor(Y);
    // Prefetch the neighbouring tile in the direction of the nearest edge.
    physTile(X - tx < 0.5 ? tx - 1 : tx + 1, ty);
    physTile(tx, Y - ty < 0.5 ? ty - 1 : ty + 1);
    const d = physTile(tx, ty);
    if (!d) return undefined;
    const raw = sample(d, X - tx, Y - ty);
    // Until the airport database has settled the runway data is unknown: report "not ready" rather
    // than a raw height that would later step to the flattened one under a parked aircraft.
    if (!airportsSettled) return undefined;
    if (!runwayFlattener.ready) return raw;
    // Not ready until the profiles of nearby runways are known, so the wheels never see raw SRTM
    // where the painted runway is flat.
    if (!runwayFlattener.readyAt(lonDeg, latDeg)) return undefined;
    return runwayFlattener.heightAt(lonDeg, latDeg, raw);
  };

  // Batched sampling (city layer building bases etc.), separate LRU so it never evicts physics tiles.
  const sampleCache = new Map<string, Promise<Tile>>();
  const sampleTile = (x: number, y: number): Promise<Tile> => {
    const key = `${x}/${y}`;
    const p = phys.get(key);
    if (p && p !== 'loading') return Promise.resolve(p);
    // Share downloads with the globe's own z15 tiles when it has them.
    const rendered = cache.get(`${SAMPLE_ZOOM}/${x}/${y}`);
    if (rendered) return rendered;
    const hit = sampleCache.get(key);
    if (hit) {
      sampleCache.delete(key);
      sampleCache.set(key, hit);
      return hit;
    }
    const req = fetchTile(SAMPLE_ZOOM, x, y);
    sampleCache.set(key, req);
    void req.then((d) => {
      if (!d) sampleCache.delete(key); // retry on a later request
    });
    while (sampleCache.size > SAMPLE_CACHE) sampleCache.delete(sampleCache.keys().next().value!);
    return req;
  };

  /** Any-zoom raw tile through the render cache, without the render concurrency cap. */
  const anyTile = (z: number, x: number, y: number): Promise<Tile> => {
    if (z === SAMPLE_ZOOM) return sampleTile(x, y);
    const key = `${z}/${x}/${y}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const p = fetchTile(z, x, y);
    cache.set(key, p);
    void p.then((t) => {
      if (t === null) cache.delete(key);
    });
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    return p;
  };

  /** Raw (unflattened) heights at a zoom, NaN where the data could not be loaded. */
  const rawSample = async (lonlat: Float64Array, zoom: number): Promise<Float64Array> => {
    const n = lonlat.length >> 1;
    const out = new Float64Array(n).fill(NaN);
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);
    const groups = new Map<string, { x: number; y: number; idx: number[] }>();
    const zn = 1 << zoom;
    for (let i = 0; i < n; i++) {
      const lat = Math.max(-85.05, Math.min(85.05, lonlat[2 * i + 1])) * (Math.PI / 180);
      const X = ((lonlat[2 * i] + 180) / 360) * zn;
      const Y = ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * zn;
      const tx = Math.min(zn - 1, Math.max(0, Math.floor(X)));
      const ty = Math.min(zn - 1, Math.max(0, Math.floor(Y)));
      fx[i] = X - tx;
      fy[i] = Y - ty;
      const key = `${tx}/${ty}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { x: tx, y: ty, idx: [] }));
      g.idx.push(i);
    }
    await Promise.all(
      [...groups.values()].map(async (g) => {
        const d = await anyTile(zoom, g.x, g.y);
        if (!d) return;
        for (const i of g.idx) out[i] = sample(d, fx[i], fy[i]);
      }),
    );
    return out;
  };
  runwayFlattener.setSampler(rawSample);
  const airportsReady = loadAirports()
    .then((a) => runwayFlattener.build(a))
    .catch(() => undefined)
    .finally(() => (airportsSettled = true));

  const sampleHeights = async (lonlat: Float64Array): Promise<Float64Array> => {
    const out = await rawSample(lonlat, SAMPLE_ZOOM);
    if (!runwayFlattener.ready) return out;
    const n = lonlat.length >> 1;
    let w = Infinity, s = Infinity, e = -Infinity, nn = -Infinity;
    for (let i = 0; i < n; i++) {
      const lo = lonlat[2 * i], la = lonlat[2 * i + 1];
      if (lo < w) w = lo;
      if (lo > e) e = lo;
      if (la < s) s = la;
      if (la > nn) nn = la;
    }
    const list = runwayFlattener.query(w, s, e, nn);
    if (!list.length) return out;
    await runwayFlattener.resolve(list);
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(out[i])) out[i] = runwayFlattener.apply(lonlat[2 * i], lonlat[2 * i + 1], out[i], list);
    }
    return out;
  };

  /** Flatten runways in a SAMPLES x SAMPLES tile heightmap (row 0 north, Web Mercator rows). */
  const flattenTile = async (h: Float32Array, x: number, y: number, level: number): Promise<void> => {
    if (level < FLATTEN_MIN_LEVEL) return;
    await airportsReady;
    const n = 2 ** level;
    const west = (x / n) * 360 - 180;
    const east = ((x + 1) / n) * 360 - 180;
    const north = mercYToLatDeg(y / n);
    const south = mercYToLatDeg((y + 1) / n);
    const list: FlatRunway[] = runwayFlattener.query(west, south, east, north);
    if (!list.length) return;
    if (level >= FLATTEN_WAIT_LEVEL) await runwayFlattener.resolve(list);
    else void runwayFlattener.resolve(list);
    for (const r of list) {
      if (r.hc === undefined) continue;
      // Only the rows / columns inside this runway's blend box.
      const i0 = Math.max(0, Math.floor(((r.west - west) / (east - west)) * (SAMPLES - 1)));
      const i1 = Math.min(SAMPLES - 1, Math.ceil(((r.east - west) / (east - west)) * (SAMPLES - 1)));
      if (i0 > i1) continue;
      for (let j = 0; j < SAMPLES; j++) {
        const lat = mercYToLatDeg((y + j / (SAMPLES - 1)) / n);
        if (lat < r.south || lat > r.north) continue;
        for (let i = i0; i <= i1; i++) {
          const lon = west + ((east - west) * i) / (SAMPLES - 1);
          const k = j * SAMPLES + i;
          // Each vertex is flattened once with every runway around it (crossing runways blend).
          if (flatDone[k] === stamp) continue;
          flatDone[k] = stamp;
          h[k] = runwayFlattener.apply(lon, lat, h[k], list);
        }
      }
    }
    stamp = (stamp + 1) | 0 || 1;
  };
  const flatDone = new Int32Array(SAMPLES * SAMPLES);
  let stamp = 1;

  const water = new WaterMasks();

  /** Runways are never water (coastal runways otherwise pick up blurred coastline pixels). */
  const dryRunways = (mask: WaterMask, x: number, y: number, level: number): WaterMask => {
    if (mask.length === 4 || (mask.length === 1 && mask[0] === 0)) return mask;
    const n = 2 ** level;
    const west = (x / n) * 360 - 180;
    const east = ((x + 1) / n) * 360 - 180;
    const north = mercYToLatDeg(y / n);
    const south = mercYToLatDeg((y + 1) / n);
    const list = runwayFlattener.query(west, south, east, north);
    if (!list.length) return mask;
    const S = 256;
    let out: Uint8Array | null = null;
    const pxLon = (east - west) / S, pxLat = (north - south) / S;
    for (const r of list) {
      const i0 = Math.max(0, Math.floor((r.west - west) / pxLon));
      const i1 = Math.min(S - 1, Math.ceil((r.east - west) / pxLon));
      const j0 = Math.max(0, Math.floor((north - r.north) / pxLat));
      const j1 = Math.min(S - 1, Math.ceil((north - r.south) / pxLat));
      // Half a pixel of margin so filtering does not pull water onto the edge.
      const padM = 0.5 * pxLat * 111320;
      for (let j = j0; j <= j1; j++) {
        const lat = north - (j + 0.5) * pxLat;
        for (let i = i0; i <= i1; i++) {
          const lon = west + (i + 0.5) * pxLon;
          if (!runwayFlattener.inside(r, lon, lat, padM)) continue;
          if (!out) {
            out = new Uint8Array(S * S);
            if (mask.length === 1) out.fill(mask[0]);
            else out.set(mask);
          }
          out[j * S + i] = 0;
        }
      }
    }
    return out ?? mask;
  };

  const provider = new Cesium.CustomHeightmapTerrainProvider({
    width: SAMPLES,
    height: SAMPLES,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: 'Terrain: Mapzen / AWS Terrain Tiles (SRTM, GMTED, ETOPO1 and others)',
    callback: (x, y, level) => {
      const z = Math.min(level, MAX_DATA_ZOOM);
      const d = level - z;
      const tx = x >> d;
      const ty = y >> d;
      const sub = 1 << d;
      const ox = x - (tx << d);
      const oy = y - (ty << d);
      const p = load(z, tx, ty);
      if (!p) return undefined;
      return p.then((data) => {
        const out = new Float32Array(SAMPLES * SAMPLES);
        if (!data) return out;
        const N = Math.round(Math.sqrt(data.length));
        for (let j = 0; j < SAMPLES; j++) {
          const v = ((oy + j / (SAMPLES - 1)) / sub) * N - 0.5;
          const y0 = Math.max(0, Math.min(N - 1, Math.floor(v)));
          const y1 = Math.min(N - 1, y0 + 1);
          const fy = Math.max(0, Math.min(1, v - y0));
          for (let i = 0; i < SAMPLES; i++) {
            const u = ((ox + i / (SAMPLES - 1)) / sub) * N - 0.5;
            const x0 = Math.max(0, Math.min(N - 1, Math.floor(u)));
            const x1 = Math.min(N - 1, x0 + 1);
            const fx = Math.max(0, Math.min(1, u - x0));
            const a = data[y0 * N + x0] * (1 - fx) + data[y0 * N + x1] * fx;
            const b = data[y1 * N + x0] * (1 - fx) + data[y1 * N + x1] * fx;
            out[j * SAMPLES + i] = a * (1 - fy) + b * fy;
          }
        }
        return out;
      });
    },
  });
  // CustomHeightmapTerrainProvider has no water mask support: wrap its geometry requests so the
  // heightmap is runway-flattened and carries a water mask rasterised from OpenFreeMap.
  Object.defineProperty(provider, 'hasWaterMask', { get: () => true });
  const heights = (x: number, y: number, level: number) =>
    (provider as unknown as { _callback: (x: number, y: number, l: number) => Promise<Float32Array> | undefined })._callback(x, y, level);
  provider.requestTileGeometry = (x: number, y: number, level: number) => {
    const hp = heights(x, y, level);
    if (!hp) return undefined;
    const mp = water.enabled ? water.get(level, x, y) : undefined;
    return hp.then(async (h) => {
      await flattenTile(h, x, y, level);
      // Never hold terrain back for long on slow vector tiles: without its own mask a tile uses
      // its nearest ancestor's (Cesium scales it), and the mask is cached for the next request.
      let waterMask: WaterMask | undefined = mp ? await within(mp, level < 5 ? 10000 : 2500) : undefined;
      if (!waterMask && mp) {
        water.stats.late++;
        waterMask = water.peek(level, x, y);
        if (waterMask) water.stats.fallback++;
      }
      // Still nothing: let Cesium reuse the nearest ancestor tile's mask texture (every tile has
      // one, see ALL_LAND); only the root levels need an explicit one.
      if (!waterMask && level < 2) waterMask = ALL_LAND;
      if (waterMask && level >= FLATTEN_MIN_LEVEL) waterMask = dryRunways(waterMask, x, y, level);
      return new Cesium.HeightmapTerrainData({ buffer: h, width: SAMPLES, height: SAMPLES, waterMask });
    });
  };
  return { provider, heightAt, sampleHeights, water };
}
