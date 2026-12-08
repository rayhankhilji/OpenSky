// Free global terrain from the AWS Open Data "Terrarium" elevation tiles (Mapzen/Tilezen joerd).
// https://registry.opendata.aws/terrain-tiles/ - no API key required.
import * as Cesium from 'cesium';

const URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const MAX_DATA_ZOOM = 15;
const SAMPLES = 65;
const MAX_CONCURRENT = 10;
const CACHE_SIZE = 160;

type Tile = Float32Array | null;

export function createTerrariumTerrainProvider(): Cesium.CustomHeightmapTerrainProvider {
  const cache = new Map<string, Promise<Tile>>();
  let inFlight = 0;

  const decode = async (blob: Blob): Promise<Tile> => {
    const bmp = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    bmp.close();
    const out = new Float32Array(bmp.width * bmp.height);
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
    const p = fetch(`${URL}/${key}.png`)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? decode(b) : null))
      .catch(() => null)
      .finally(() => {
        inFlight--;
      });
    cache.set(key, p);
    p.then((t) => {
      if (t === null) cache.delete(key); // allow retry later
    });
    while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    return p;
  };

  return new Cesium.CustomHeightmapTerrainProvider({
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
}
