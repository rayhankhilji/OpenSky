/// <reference lib="webworker" />
// Water mask worker: rasterises the OpenMapTiles `water` layer (ocean, lakes, river areas) of
// OpenFreeMap vector tiles into Cesium terrain water masks (256x256 bytes, 255 = water).
//
// Cesium samples the mask with geographic (latitude-linear) texture coordinates, row 0 at the
// north edge of the tile, so rows are laid out linearly in latitude even though our tiles use
// the Web Mercator tiling scheme.
import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { EXTENT } from './osm/shared';

declare const self: DedicatedWorkerGlobalScope;

const MASK_SIZE = 256;
/** OpenFreeMap carries vector tiles up to z14. */
const MAX_VZ = 14;
const VT_CACHE = 12;

export type WaterRequest = { id: number; type: 'init'; url: string } | { id: number; type: 'mask'; z: number; x: number; y: number };
/** kind: 0 all land, 1 all water, 2 mixed (mask holds MASK_SIZE^2 bytes). */
export type WaterResponse = { id: number; ok: true; kind: 0 | 1 | 2; mask?: Uint8Array } | { id: number; ok: false; error: string };

let urlTemplate = '';

type Poly = number[][]; // rings of [x, y, x, y, ...] in tile units
const vtCache = new Map<string, Promise<Poly[] | null>>();

/** Water polygons of a vector tile (null when the tile is empty / missing). */
function waterOf(z: number, x: number, y: number): Promise<Poly[] | null> {
  const key = `${z}/${x}/${y}`;
  const hit = vtCache.get(key);
  if (hit) {
    vtCache.delete(key);
    vtCache.set(key, hit);
    return hit;
  }
  const url = urlTemplate.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const p = fetch(url)
    .then(async (r) => {
      if (r.status === 204 || r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = await r.arrayBuffer();
      if (!buf.byteLength) return null;
      const vt = new VectorTile(new PbfReader(new Uint8Array(buf)));
      const layer = vt.layers.water;
      if (!layer) return [];
      const polys: Poly[] = [];
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3) continue;
        const p = f.properties;
        if (p.brunnel === 'tunnel' || p.intermittent === 1 || p.class === 'swimming_pool') continue;
        for (const poly of classifyRings(f.loadGeometry())) {
          polys.push(poly.map((ring) => {
            const out = new Array<number>(ring.length * 2);
            for (let k = 0; k < ring.length; k++) {
              out[2 * k] = ring[k].x;
              out[2 * k + 1] = ring[k].y;
            }
            return out;
          }));
        }
      }
      return polys;
    })
    .catch((e) => {
      vtCache.delete(key);
      throw e;
    });
  vtCache.set(key, p);
  while (vtCache.size > VT_CACHE) vtCache.delete(vtCache.keys().next().value!);
  return p;
}

const mercYToLat = (yNorm: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * yNorm)));

async function mask(z: number, x: number, y: number): Promise<{ kind: 0 | 1 | 2; mask?: Uint8Array }> {
  const vz = Math.min(z, MAX_VZ);
  const sub = z - vz;
  const vx = x >> sub, vy = y >> sub;
  const polys = await waterOf(vz, vx, vy);
  if (!polys || !polys.length) return { kind: 0 };
  const n = 2 ** z;
  const north = mercYToLat(y / n);
  const south = mercYToLat((y + 1) / n);
  const latSpan = north - south;
  // Vector tile units -> mask pixels. x is linear; y goes through latitude.
  const span = EXTENT / 2 ** sub;
  const ox = (x - (vx << sub)) * span;
  const sx = MASK_SIZE / span;
  const vn = 2 ** vz;
  const toRow = (ty: number) => ((north - mercYToLat((vy + ty / EXTENT) / vn)) / latSpan) * MASK_SIZE;
  const oy = (y - (vy << sub)) * span;
  const pad = span * 0.02;

  const canvas = new OffscreenCanvas(MASK_SIZE, MASK_SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  let drew = false;
  for (const poly of polys) {
    // Skip polygons entirely outside this (sub-)tile.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const outer = poly[0];
    for (let k = 0; k < outer.length; k += 2) {
      const px = outer[k], py = outer[k + 1];
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    if (x1 < ox - pad || x0 > ox + span + pad || y1 < oy - pad || y0 > oy + span + pad) continue;
    ctx.beginPath();
    for (const ring of poly) {
      for (let k = 0; k < ring.length; k += 2) {
        const px = (ring[k] - ox) * sx;
        const py = toRow(ring[k + 1]);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }
    ctx.fill('evenodd');
    drew = true;
  }
  if (!drew) return { kind: 0 };
  const px = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
  const out = new Uint8Array(MASK_SIZE * MASK_SIZE);
  let min = 255, max = 0;
  for (let i = 0, j = 3; i < out.length; i++, j += 4) {
    const a = px[j];
    out[i] = a;
    if (a < min) min = a;
    if (a > max) max = a;
  }
  if (max === 0) return { kind: 0 };
  if (min === 255) return { kind: 1 };
  return { kind: 2, mask: out };
}

self.onmessage = async (ev: MessageEvent<WaterRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      urlTemplate = msg.url;
      self.postMessage({ id: msg.id, ok: true, kind: 0 } satisfies WaterResponse);
      return;
    }
    const res = await mask(msg.z, msg.x, msg.y);
    const reply: WaterResponse = { id: msg.id, ok: true, kind: res.kind, mask: res.mask };
    self.postMessage(reply, res.mask ? [res.mask.buffer] : []);
  } catch (e) {
    self.postMessage({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies WaterResponse);
  }
};
