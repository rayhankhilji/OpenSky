// Runway surfaces and markings as an imagery overlay. Being imagery (rather than classification
// ground primitives) runways are lit by the sun like the terrain (golden at sunset, dark at night),
// receive aircraft shadows, and drape exactly on the flattened terrain at every level of detail.
import * as Cesium from 'cesium';
import { nearbyAirports, runwayShapes, type Runway } from './airports';

const TILE = 512;
const MIN_LEVEL = 12;

type Quad = { xy: Float64Array; css: string; alpha: number }; // normalised Web Mercator corners
const shapeCache = new WeakMap<Runway, { base: Quad[]; paint: Quad[]; bbox: [number, number, number, number] }>();

const merc = (lon: number, lat: number): [number, number] => {
  const la = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return [(lon + 180) / 360, (1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2];
};

function shapesOf(r: Runway) {
  let s = shapeCache.get(r);
  if (s) return s;
  const { base, paint } = runwayShapes(r);
  const bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const conv = (list: typeof base): Quad[] =>
    list.map((q) => {
      const xy = new Float64Array(q.pts.length * 2);
      q.pts.forEach((p, i) => {
        const [x, y] = merc(p.lon, p.lat);
        xy[2 * i] = x;
        xy[2 * i + 1] = y;
        bbox[0] = Math.min(bbox[0], x);
        bbox[1] = Math.min(bbox[1], y);
        bbox[2] = Math.max(bbox[2], x);
        bbox[3] = Math.max(bbox[3], y);
      });
      const c = q.color;
      return { xy, css: `rgb(${Math.round(c.red * 255)},${Math.round(c.green * 255)},${Math.round(c.blue * 255)})`, alpha: c.alpha };
    });
  s = { base: conv(base), paint: conv(paint), bbox };
  shapeCache.set(r, s);
  return s;
}

let empty: HTMLCanvasElement | null = null;
const emptyTile = () => {
  if (!empty) {
    empty = document.createElement('canvas');
    empty.width = empty.height = 1;
  }
  return empty;
};

export class RunwayOverlayProvider {
  readonly tilingScheme = new Cesium.WebMercatorTilingScheme();
  readonly rectangle = this.tilingScheme.rectangle;
  readonly tileWidth = TILE;
  readonly tileHeight = TILE;
  readonly maximumLevel = 19;
  readonly minimumLevel = 0;
  readonly tileDiscardPolicy = undefined;
  readonly errorEvent = new Cesium.Event();
  readonly credit = new Cesium.Credit('Runways: OurAirports', false);
  readonly proxy = undefined;
  readonly hasAlphaChannel = true;

  getTileCredits(): Cesium.Credit[] {
    return [];
  }

  requestImage(x: number, y: number, level: number): Promise<HTMLCanvasElement> | undefined {
    if (level < MIN_LEVEL) return Promise.resolve(emptyTile());
    const n = 2 ** level;
    const x0 = x / n, y0 = y / n, x1 = (x + 1) / n, y1 = (y + 1) / n;
    const lon = ((x + 0.5) / n) * 360 - 180;
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
    const radius = (40075016 * Math.cos((lat * Math.PI) / 180)) / n + 7000;
    const runways: Runway[] = [];
    for (const a of nearbyAirports(lat, lon, radius)) {
      for (const r of a.runways) {
        const b = shapesOf(r).bbox;
        if (b[2] >= x0 && b[0] <= x1 && b[3] >= y0 && b[1] <= y1) runways.push(r);
      }
    }
    if (!runways.length) return Promise.resolve(emptyTile());
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const ctx = canvas.getContext('2d')!;
    const s = TILE * n;
    const draw = (q: Quad) => {
      ctx.globalAlpha = q.alpha;
      ctx.fillStyle = q.css;
      ctx.beginPath();
      for (let i = 0; i < q.xy.length; i += 2) {
        const px = (q.xy[i] - x0) * s, py = (q.xy[i + 1] - y0) * s;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    };
    // All surfaces first so crossing runways keep their markings.
    for (const r of runways) shapesOf(r).base.forEach(draw);
    // Markings are sub-pixel at low levels; skip them where they would only add grey noise.
    if (level >= 14) for (const r of runways) shapesOf(r).paint.forEach(draw);
    return Promise.resolve(canvas);
  }

  pickFeatures(): undefined {
    return undefined;
  }
}
