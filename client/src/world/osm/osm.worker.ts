/// <reference lib="webworker" />
// OSM city worker: fetches OpenMapTiles vector tiles, turns buildings/trees into one interleaved
// mesh per z14 tile (after the main thread has sampled terrain heights) and rasterises roads and
// airport surfaces into overlay imagery tiles.
import { classifyRings, VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { PbfReader } from 'pbf';
import { centroid, clipRing, hash2, onBorder, pointInPolygon, ringBBox, rng, signedArea, simplifyRing, type Ring } from './geom';
import {
  EnuFrame,
  EXTENT,
  KIND,
  STYLE,
  STYLES,
  TILE_Z,
  tileKey,
  tileToLonLat,
  VERTEX_BYTES,
  type BuildResult,
  type PrepareOptions,
  type PrepareResult,
  type RasterLayers,
  type WorkerRequest,
  type WorkerResponse,
} from './shared';

declare const self: DedicatedWorkerGlobalScope;

let urlTemplate = '';

// ---------------------------------------------------------------------------------------------
// Tile fetching (small LRU of decoded tiles shared by meshing and rasterising)
// ---------------------------------------------------------------------------------------------

const vtCache = new Map<string, Promise<VectorTile | null>>();
const VT_CACHE = 10;

function getTile(z: number, x: number, y: number): Promise<VectorTile | null> {
  const key = tileKey(z, x, y);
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
      return buf.byteLength ? new VectorTile(new PbfReader(new Uint8Array(buf))) : null;
    })
    .catch((e) => {
      vtCache.delete(key);
      throw e;
    });
  vtCache.set(key, p);
  while (vtCache.size > VT_CACHE) vtCache.delete(vtCache.keys().next().value!);
  return p;
}

/** Feature geometry as flat open rings / lines in tile units. */
function flatRings(geom: { x: number; y: number }[][], closed: boolean): Ring[] {
  return geom.map((line) => {
    let n = line.length;
    if (closed && n > 1 && line[0].x === line[n - 1].x && line[0].y === line[n - 1].y) n--;
    const r: Ring = new Array(n * 2);
    for (let i = 0; i < n; i++) {
      r[2 * i] = line[i].x;
      r[2 * i + 1] = line[i].y;
    }
    return r;
  });
}

function polygons(layer: VectorTileLayer, i: number): Ring[][] {
  const f = layer.feature(i);
  if (f.type !== 3) return [];
  return classifyRings(f.loadGeometry()).map((poly) => flatRings(poly, true));
}

// ---------------------------------------------------------------------------------------------
// Building classification and styling
// ---------------------------------------------------------------------------------------------

const enum Cls {
  Unknown,
  Residential,
  Commercial,
  Industrial,
  Airport,
  Institutional,
}

const LANDUSE_CLASS: Record<string, Cls> = {
  residential: Cls.Residential,
  suburb: Cls.Residential,
  neighbourhood: Cls.Residential,
  commercial: Cls.Commercial,
  retail: Cls.Commercial,
  industrial: Cls.Industrial,
  railway: Cls.Industrial,
  quarry: Cls.Industrial,
  garages: Cls.Industrial,
  school: Cls.Institutional,
  university: Cls.Institutional,
  college: Cls.Institutional,
  hospital: Cls.Institutional,
  kindergarten: Cls.Institutional,
  library: Cls.Institutional,
};

type RGB = [number, number, number];
const P = {
  resWall: [[214, 196, 170], [228, 216, 194], [200, 186, 160], [236, 232, 222], [222, 206, 160], [196, 190, 182], [214, 180, 150], [188, 196, 188]] as RGB[],
  brick: [[158, 84, 62], [172, 98, 72], [138, 72, 56], [186, 122, 92], [150, 100, 80]] as RGB[],
  frame: [[205, 205, 205], [160, 165, 170], [96, 100, 106], [222, 220, 212], [126, 134, 144], [70, 74, 80], [214, 204, 184], [196, 184, 166], [236, 234, 228], [124, 100, 84], [176, 160, 140]] as RGB[],
  stone: [[212, 198, 172], [192, 178, 152], [226, 216, 196], [176, 164, 148], [200, 192, 180]] as RGB[],
  industrial: [[196, 200, 202], [172, 182, 192], [212, 206, 190], [152, 162, 166], [204, 194, 172], [130, 150, 170]] as RGB[],
  terminal: [[226, 228, 230], [204, 208, 214], [188, 194, 200]] as RGB[],
  roofFlat: [[118, 118, 116], [140, 138, 132], [96, 96, 100], [164, 162, 156], [182, 182, 180], [106, 102, 96], [150, 150, 146]] as RGB[],
  roofPitched: [[152, 72, 52], [124, 62, 46], [84, 84, 90], [62, 62, 68], [112, 92, 82], [166, 92, 62], [100, 70, 60]] as RGB[],
  roofLight: [[206, 208, 210], [184, 188, 190], [160, 164, 160], [220, 220, 216]] as RGB[],
};

const NAMED: Record<string, RGB> = {
  white: [238, 236, 230], black: [60, 60, 60], grey: [150, 150, 150], gray: [150, 150, 150], silver: [190, 190, 190],
  red: [170, 80, 66], brown: [140, 96, 70], maroon: [128, 64, 56], yellow: [222, 204, 140], beige: [222, 208, 176],
  tan: [210, 180, 140], orange: [210, 140, 90], pink: [220, 176, 170], blue: [130, 150, 176], green: [140, 162, 130],
  ivory: [240, 236, 220], cream: [238, 228, 200], sandstone: [214, 190, 150], lightgrey: [200, 200, 200], darkgrey: [96, 96, 96],
};

function parseColour(c: unknown): RGB | null {
  if (typeof c !== 'string') return null;
  const s = c.trim().toLowerCase();
  if (s[0] === '#') {
    if (s.length === 7) return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
    if (s.length === 4) return [parseInt(s[1] + s[1], 16), parseInt(s[2] + s[2], 16), parseInt(s[3] + s[3], 16)];
    return null;
  }
  return NAMED[s] ?? null;
}

const pick = <T>(arr: T[], r: () => number): T => arr[Math.floor(r() * arr.length) % arr.length];
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const jitter = (c: RGB, r: () => number, amt = 0.08): RGB => {
  const k = 1 + (r() * 2 - 1) * amt;
  return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];
};

interface Building {
  /** Rings in local metres: [x, y, z0] triplets; ring 0 outer (CCW), others holes (CW). */
  rings: number[][];
  border: Uint8Array[];
  h: number;
  minH: number;
  style: number;
  seed: number;
  wall: RGB;
  roof: RGB;
  lit: number;
  roofType: 0 | 1 | 2;
  sample: number;
}

interface Tree {
  x: number;
  y: number;
  z0: number;
  h: number;
  r: number;
  conifer: boolean;
  color: RGB;
  sample: number;
}

interface Light {
  x: number;
  y: number;
  z0: number;
  sample: number;
}

interface Prepared {
  frame: EnuFrame;
  buildings: Building[];
  trees: Tree[];
  lights: Light[];
  lod: number;
  samples: number;
}

const pending = new Map<string, Prepared>();

function styleFor(cls: Cls, h: number, area: number, r: () => number): number {
  const S = STYLE;
  switch (cls) {
    case Cls.Airport:
      if (area > 2500 && h >= 8) return r() < 0.75 ? S.TERMINAL : S.OFFICE_RIBBON;
      if (area > 1200) return S.INDUSTRIAL;
      return r() < 0.5 ? S.OFFICE_RIBBON : S.OFFICE_GRID;
    case Cls.Industrial:
      if (area > 600 || h < 9) return r() < 0.65 ? S.INDUSTRIAL : S.WAREHOUSE;
      return pick([S.WAREHOUSE, S.OFFICE_RIBBON, S.RES_BRICK], r);
    case Cls.Residential:
      if (h <= 10 && area < 300) return r() < 0.7 ? S.HOUSE : S.RES_PLASTER;
      if (h <= 28) return pick([S.RES_BRICK, S.RES_PLASTER, S.RES_MODERN, S.MIXED, S.RES_BRICK], r);
      return pick([S.RES_TOWER, S.RES_MODERN, S.OFFICE_GRID, S.RES_TOWER], r);
    case Cls.Institutional:
      return pick([S.CLASSIC, S.RES_BRICK, S.OFFICE_GRID, S.OFFICE_RIBBON], r);
    case Cls.Commercial:
    case Cls.Unknown:
    default:
      if (h >= 60) return pick([S.OFFICE_GLASS, S.OFFICE_DARK, S.OFFICE_GLASS, S.OFFICE_GRID, S.OFFICE_RIBBON, S.RES_TOWER], r);
      if (h >= 25) return pick([S.OFFICE_GRID, S.OFFICE_RIBBON, S.CLASSIC, S.OFFICE_GLASS, S.RES_TOWER, S.MIXED], r);
      if (area > 2500 && h < 15) return pick([S.INDUSTRIAL, S.WAREHOUSE, S.OFFICE_RIBBON], r);
      if (cls === Cls.Unknown && h <= 9 && area < 250) return r() < 0.75 ? S.HOUSE : S.RES_PLASTER;
      return pick([S.MIXED, S.CLASSIC, S.RES_BRICK, S.RES_PLASTER, S.OFFICE_RIBBON], r);
  }
}

function coloursFor(style: number, cls: Cls, osm: RGB | null, r: () => number): { wall: RGB; roof: RGB; lit: number } {
  const S = STYLE;
  let wall: RGB;
  let roof: RGB = jitter(pick(P.roofFlat, r), r);
  let lit = 0.3 + r() * 0.25;
  switch (style) {
    case S.RES_BRICK:
    case S.WAREHOUSE:
      wall = pick(P.brick, r);
      break;
    case S.OFFICE_GLASS:
    case S.OFFICE_DARK:
    case S.OFFICE_RIBBON:
    case S.OFFICE_GRID:
      wall = pick(P.frame, r);
      lit = 0.12 + r() * 0.3;
      break;
    case S.CLASSIC:
    case S.MIXED:
      wall = pick(P.stone, r);
      break;
    case S.INDUSTRIAL:
      wall = pick(P.industrial, r);
      roof = pick(P.roofLight, r);
      lit = 0.12;
      break;
    case S.TERMINAL:
      wall = pick(P.terminal, r);
      roof = pick(P.roofLight, r);
      lit = 0.85;
      break;
    default:
      wall = pick(P.resWall, r);
  }
  if (cls === Cls.Airport) roof = pick(P.roofLight, r);
  if (osm) wall = mixRGB(wall, osm, 0.55);
  return { wall: jitter(wall, r, 0.07), roof, lit };
}

/** Height (m) for buildings without height tags (OpenMapTiles reports 5 m for those). */
function defaultHeight(cls: Cls, area: number, r: () => number): number {
  switch (cls) {
    case Cls.Residential:
      return area < 250 ? 5.5 + r() * 3 : area < 800 ? 7 + r() * 6 : 10 + r() * 9;
    case Cls.Commercial:
      return area < 300 ? 7 + r() * 5 : 9 + r() * 10;
    case Cls.Industrial:
      return 6 + r() * 6;
    case Cls.Airport:
      return area > 5000 ? 14 + r() * 8 : 8 + r() * 6;
    case Cls.Institutional:
      return 9 + r() * 8;
    default:
      return area < 150 ? 5 + r() * 2.5 : area < 600 ? 7 + r() * 6 : 8 + r() * 8;
  }
}

// ---------------------------------------------------------------------------------------------
// Prepare: parse the tile, decide what to build and which terrain heights are needed
// ---------------------------------------------------------------------------------------------

const ROAD_WIDTH: Record<string, number> = { motorway: 11, trunk: 11, primary: 13, secondary: 11, tertiary: 9, minor: 7, service: 4.5 };
const LIGHT_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

async function prepare(x: number, y: number, opts: PrepareOptions): Promise<PrepareResult> {
  const vt = await getTile(TILE_Z, x, y);
  const t0 = performance.now();
  const key = tileKey(TILE_Z, x, y);
  const [lon0, lat0] = tileToLonLat(x + 0.5, y + 0.5, TILE_Z);
  const frame = new EnuFrame(lon0, lat0);
  const prep: Prepared = { frame, buildings: [], trees: [], lights: [], lod: opts.lod, samples: 0 };
  const samples: number[] = [];
  const mPerPx = (40075016.686 * Math.cos((lat0 * Math.PI) / 180)) / 2 ** TILE_Z / EXTENT;
  const tmp = new Float64Array(3);
  const toLocal = (px: number, py: number, out: number[]) => {
    const [lon, lat] = tileToLonLat(x + px / EXTENT, y + py / EXTENT, TILE_Z);
    frame.toLocal(lon, lat, 0, tmp);
    out.push(tmp[0], tmp[1], tmp[2]);
  };
  const addSample = (px: number, py: number) => {
    const [lon, lat] = tileToLonLat(x + px / EXTENT, y + py / EXTENT, TILE_Z);
    samples.push(lon, lat);
    return samples.length / 2 - 1;
  };

  if (!vt) {
    pending.set(key, prep);
    return { samples: new Float64Array(0), buildings: 0, ms: 0 };
  }

  // Landuse zones for building classification (pixel space).
  const zones: { rings: Ring[]; bbox: number[]; cls: Cls; area: number }[] = [];
  const addZones = (layer: VectorTileLayer | undefined, map: (cls: string) => Cls | undefined) => {
    if (!layer) return;
    for (let i = 0; i < layer.length; i++) {
      const c = map(String(layer.feature(i).properties.class ?? ''));
      if (c === undefined) continue;
      for (const rings of polygons(layer, i)) {
        const bbox = ringBBox(rings[0]);
        zones.push({ rings, bbox, cls: c, area: (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]) });
      }
    }
  };
  addZones(vt.layers.landuse, (c) => LANDUSE_CLASS[c]);
  addZones(vt.layers.aeroway, (c) => (c === 'aerodrome' ? Cls.Airport : undefined));
  zones.sort((a, b) => a.area - b.area);
  const classify = (px: number, py: number): Cls => {
    for (const z of zones) {
      const b = z.bbox;
      if (px < b[0] || px > b[2] || py < b[1] || py > b[3]) continue;
      if (pointInPolygon(px, py, z.rings)) return z.cls;
    }
    return Cls.Unknown;
  };

  // Buildings.
  const bl = vt.layers.building;
  if (opts.buildings && bl) {
    const tol = (opts.lod > 0 ? 2.5 : 0.35) / mPerPx;
    // Far (LOD 1) tiles drop small low buildings, more so in dense areas.
    const minArea = bl.length > 2500 ? 400 : bl.length > 1000 ? 200 : 100;
    for (let i = 0; i < bl.length; i++) {
      const f = bl.feature(i);
      const props = f.properties;
      if (f.type !== 3 || props.hide_3d) continue;
      let h = Number(props.render_height);
      const minH = Math.max(0, Number(props.render_min_height) || 0);
      for (const poly of classifyRings(f.loadGeometry())) {
        const raw = flatRings(poly, true);
        const clipped: Ring[] = [];
        for (let k = 0; k < raw.length; k++) {
          if (raw[k].length < 6) continue;
          const c = clipRing(simplifyRing(raw[k], tol), EXTENT);
          if (c.length >= 6 && Math.abs(signedArea(c)) > 0.5) clipped.push(c);
          else if (k === 0) break;
        }
        if (!clipped.length || raw[0].length < 6) continue;
        const outer = clipped[0];
        const areaPx = Math.abs(signedArea(outer));
        const area = areaPx * mPerPx * mPerPx;
        if (area < 6) continue;
        const [cx, cy] = centroid(outer);
        const seed = hash2(cx + x * EXTENT, cy + y * EXTENT);
        const r = rng(seed);
        const cls = classify(cx, cy);
        // Border edges (from clipping at the tile edge) get no walls; the building continues in
        // the neighbouring tile. Such buildings take their reference height from a border point,
        // which both tiles share, so the two halves line up.
        const border = clipped.map((ring) => {
          const n = ring.length / 2;
          const flags = new Uint8Array(n);
          for (let a = 0; a < n; a++) flags[a] = onBorder(ring, 2 * a, 2 * ((a + 1) % n), EXTENT) ? 1 : 0;
          return flags;
        });
        const unknownHeight = !Number.isFinite(h) || h <= 0 || (h === 5 && minH === 0);
        // Thin untagged footprints (jet bridges, walls, covered walkways) stay low.
        // (Border edges are excluded: a clipped piece may be only the protrusions of a big outline.)
        let perim = 0;
        for (let a = 0, b = outer.length - 2; a < outer.length; b = a, a += 2) {
          if (!onBorder(outer, b, a, EXTENT)) perim += Math.hypot(outer[a] - outer[b], outer[a + 1] - outer[b + 1]);
        }
        const thin = (2 * areaPx) / Math.max(1e-6, perim) * mPerPx < 4.5;
        const height = unknownHeight ? (thin ? (cls === Cls.Airport ? 5 : 3.5) : defaultHeight(cls, area, r)) : h;
        if (opts.lod > 0 && area < minArea && height < 15) continue;
        if (height - minH < 1) continue;
        const style = styleFor(cls, height, area, r);
        const { wall, roof, lit } = coloursFor(style, cls, parseColour(props.colour), r);

        let refX = cx, refY = cy;
        const bflags = border[0];
        for (let a = 0; a < bflags.length; a++) {
          if (bflags[a]) {
            const b = (a + 1) % bflags.length;
            refX = Math.round((outer[2 * a] + outer[2 * b]) / 2);
            refY = Math.round((outer[2 * a + 1] + outer[2 * b + 1]) / 2);
            break;
          }
        }
        const [bx0, by0, bx1, by1] = ringBBox(outer);
        const s = addSample(refX, refY);
        addSample(bx0, by0);
        addSample(bx1, by0);
        addSample(bx1, by1);
        addSample(bx0, by1);

        // Local metres, outer CCW and holes CW (pixel y points south, so orientation flips).
        const rings = clipped.map((ring, k) => {
          const out: number[] = [];
          for (let a = 0; a < ring.length; a += 2) toLocal(ring[a], ring[a + 1], out);
          const flat: number[] = [];
          for (let a = 0; a < out.length; a += 3) flat.push(out[a], out[a + 1]);
          const ccw = signedArea(flat) > 0;
          if (ccw !== (k === 0)) {
            reverseTriplets(out);
            reverseFlags(border[k]);
          }
          return out;
        });

        let roofType: 0 | 1 | 2 = 0;
        if (
          opts.lod === 0 &&
          (style === STYLE.HOUSE || (style === STYLE.RES_PLASTER && height < 12)) &&
          rings.length === 1 &&
          rings[0].length === 12 &&
          !border[0].some((b) => b) &&
          area < 450 &&
          nearRectangle(rings[0])
        ) {
          roofType = r() < 0.55 ? 2 : 1;
        }
        const roofCol = roofType ? jitter(pick(P.roofPitched, r), r, 0.1) : roof;
        prep.buildings.push({ rings, border, h: height, minH, style, seed: seed & 255, wall, roof: roofCol, lit, roofType, sample: s });
      }
    }
  }

  // Trees in woods and parks.
  const lc = vt.layers.landcover;
  if (opts.trees && opts.lod === 0 && lc) {
    const r = rng(x * 7919 + y * 104729);
    const pxArea = mPerPx * mPerPx;
    let budget = opts.treeCap;
    for (let i = 0; i < lc.length && budget > 0; i++) {
      const p = lc.feature(i).properties;
      const wood = p.class === 'wood';
      const park = p.class === 'grass' && (p.subclass === 'park' || p.subclass === 'garden' || p.subclass === 'recreation_ground');
      if (!wood && !park) continue;
      for (const rings of polygons(lc, i)) {
        const outer = clipRing(rings[0], EXTENT);
        if (outer.length < 6) continue;
        const areaM = Math.abs(signedArea(outer)) * pxArea;
        let n = Math.min(budget, Math.round(areaM / (wood ? 70 : 260)));
        if (n <= 0) continue;
        const [x0, y0, x1, y1] = ringBBox(outer);
        const clippedRings = [outer, ...rings.slice(1)];
        let tries = n * 4;
        while (n > 0 && tries-- > 0) {
          const px = x0 + r() * (x1 - x0), py = y0 + r() * (y1 - y0);
          if (!pointInPolygon(px, py, clippedRings)) continue;
          const out: number[] = [];
          toLocal(px, py, out);
          const conifer = wood && r() < 0.45;
          const hgt = conifer ? 9 + r() * 10 : 7 + r() * 9;
          const g = 0.75 + r() * 0.5;
          const color: RGB = conifer ? [44 * g, 72 * g, 44 * g] : [70 * g, 98 * g, 50 * g];
          prep.trees.push({ x: out[0], y: out[1], z0: out[2], h: hgt, r: conifer ? hgt * 0.22 : hgt * 0.36, conifer, color, sample: addSample(px, py) });
          n--;
          budget--;
        }
      }
    }
  }

  // Street lights along major roads.
  const tl = vt.layers.transportation;
  if (opts.lights && tl) {
    let budget = 2500;
    for (let i = 0; i < tl.length && budget > 0; i++) {
      const f = tl.feature(i);
      const p = f.properties;
      const cls = String(p.class);
      if (f.type !== 2 || !LIGHT_CLASSES.has(cls) || p.brunnel === 'tunnel' || Number(p.layer) < 0) continue;
      const w = (p.ramp ? 6 : ROAD_WIDTH[cls] ?? 8) / mPerPx;
      const spacing = (cls === 'motorway' || cls === 'trunk' ? 55 : 38) / mPerPx;
      for (const line of flatRings(f.loadGeometry(), false)) {
        let carry = spacing * 0.5;
        let side = 1;
        for (let a = 0; a + 3 < line.length && budget > 0; a += 2) {
          const ax = line[a], ay = line[a + 1], dx = line[a + 2] - ax, dy = line[a + 3] - ay;
          const len = Math.hypot(dx, dy);
          if (len < 1e-6) continue;
          const nx = -dy / len, ny = dx / len;
          let t = carry;
          while (t < len) {
            const off = (w / 2 + 1.5 / mPerPx) * side;
            const px = ax + (dx * t) / len + nx * off, py = ay + (dy * t) / len + ny * off;
            if (px >= 0 && py >= 0 && px < EXTENT && py < EXTENT) {
              const out: number[] = [];
              toLocal(px, py, out);
              prep.lights.push({ x: out[0], y: out[1], z0: out[2], sample: addSample(px, py) });
              budget--;
            }
            side = -side;
            t += spacing;
          }
          carry = t - len;
        }
      }
    }
  }

  prep.samples = samples.length / 2;
  pending.set(key, prep);
  return { samples: new Float64Array(samples), buildings: prep.buildings.length, ms: performance.now() - t0 };
}

function reverseTriplets(a: number[]): void {
  const n = a.length / 3;
  for (let i = 0, j = n - 1; i < j; i++, j--) {
    for (let k = 0; k < 3; k++) {
      const t = a[3 * i + k];
      a[3 * i + k] = a[3 * j + k];
      a[3 * j + k] = t;
    }
  }
}

/** Reverses per-edge flags to match a reversed ring (edge i->i+1 becomes edge n-2-i). */
function reverseFlags(f: Uint8Array): void {
  const n = f.length;
  const old = f.slice();
  for (let i = 0; i < n; i++) f[i] = old[(2 * n - 2 - i) % n];
}

function nearRectangle(r: number[]): boolean {
  for (let i = 0; i < 4; i++) {
    const a = (i + 3) % 4, b = (i + 1) % 4;
    const ux = r[3 * a] - r[3 * i], uy = r[3 * a + 1] - r[3 * i + 1];
    const vx = r[3 * b] - r[3 * i], vy = r[3 * b + 1] - r[3 * i + 1];
    const c = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) + 1e-9);
    if (Math.abs(c) > 0.26) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Mesh building
// ---------------------------------------------------------------------------------------------

class Mesh {
  private buf = new ArrayBuffer(VERTEX_BYTES * 8192);
  private f32 = new Float32Array(this.buf);
  private i8 = new Int8Array(this.buf);
  private u8 = new Uint8Array(this.buf);
  private idx = new Uint32Array(16384);
  n = 0;
  ni = 0;
  min = [Infinity, Infinity, Infinity];
  max = [-Infinity, -Infinity, -Infinity];

  private grow(verts: number, inds: number): void {
    if ((this.n + verts) * VERTEX_BYTES > this.buf.byteLength) {
      const nb = new ArrayBuffer(Math.max(this.buf.byteLength * 2, (this.n + verts) * VERTEX_BYTES));
      new Uint8Array(nb).set(this.u8);
      this.buf = nb;
      this.f32 = new Float32Array(nb);
      this.i8 = new Int8Array(nb);
      this.u8 = new Uint8Array(nb);
    }
    if (this.ni + inds > this.idx.length) {
      const ni = new Uint32Array(Math.max(this.idx.length * 2, this.ni + inds));
      ni.set(this.idx);
      this.idx = ni;
    }
  }

  reserve(verts: number, inds: number): void {
    this.grow(verts, inds);
  }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, col: RGB, a: number, style: number, seed: number, kind: number, top: number): number {
    const o = this.n * VERTEX_BYTES;
    const f = o >> 2;
    this.f32[f] = x;
    this.f32[f + 1] = y;
    this.f32[f + 2] = z;
    this.i8[o + 12] = Math.round(nx * 127);
    this.i8[o + 13] = Math.round(ny * 127);
    this.i8[o + 14] = Math.round(nz * 127);
    this.f32[f + 4] = u;
    this.f32[f + 5] = w;
    this.u8[o + 24] = col[0];
    this.u8[o + 25] = col[1];
    this.u8[o + 26] = col[2];
    this.u8[o + 27] = Math.round(a * 255);
    this.u8[o + 28] = style;
    this.u8[o + 29] = seed;
    this.u8[o + 30] = kind;
    this.u8[o + 31] = Math.max(0, Math.min(255, top));
    if (x < this.min[0]) this.min[0] = x;
    if (y < this.min[1]) this.min[1] = y;
    if (z < this.min[2]) this.min[2] = z;
    if (x > this.max[0]) this.max[0] = x;
    if (y > this.max[1]) this.max[1] = y;
    if (z > this.max[2]) this.max[2] = z;
    return this.n++;
  }

  tri(a: number, b: number, c: number): void {
    this.idx[this.ni++] = a;
    this.idx[this.ni++] = b;
    this.idx[this.ni++] = c;
  }

  finish(): { vertices: ArrayBuffer; indices: Uint32Array } {
    return { vertices: this.buf.slice(0, this.n * VERTEX_BYTES), indices: this.idx.slice(0, this.ni) };
  }
}

const SKIRT = 4;
const FLAT_ROOF_M = 6; // metres per roof texture unit (cell = 4 units)
const TILE_ROOF_M = 1.5;

function buildTile(prep: Prepared, heights: Float64Array): BuildResult {
  const t0 = performance.now();
  const mesh = new Mesh();
  let built = 0;
  const H = (i: number) => {
    const v = heights[i];
    return Number.isFinite(v) ? v : NaN;
  };

  for (const b of prep.buildings) {
    let href = H(b.sample);
    let hmin = Infinity;
    for (let k = 0; k < 5; k++) {
      const v = H(b.sample + k);
      if (Number.isFinite(v) && v < hmin) hmin = v;
    }
    if (!Number.isFinite(hmin)) continue;
    if (!Number.isFinite(href)) href = hmin;
    const st = STYLES[b.style];
    const nFloors = Math.max(1, Math.round(b.h / st.floor));
    const fh = b.h / nFloors;
    const parts = b.roofType ? pitchedPlan(b) : null;
    const eave = parts ? parts.eave : b.h;
    const top = href + eave;
    const base = b.minH > 0 ? href + b.minH : Math.min(hmin, href) - SKIRT - (href - Math.min(hmin, href)) * 0.25;
    const vBase = (base - href) / fh;
    const vTop = eave / fh;
    const topFloor = Math.round(vTop);
    built++;

    // Walls.
    let uAcc = (b.seed % 4) * 1;
    for (let k = 0; k < b.rings.length; k++) {
      const ring = b.rings[k];
      const border = b.border[k];
      const n = ring.length / 3;
      mesh.reserve(n * 4, n * 6);
      for (let i = 0; i < n; i++) {
        if (border[i]) continue;
        const j = (i + 1) % n;
        const ax = ring[3 * i], ay = ring[3 * i + 1], az = ring[3 * i + 2];
        const bx = ring[3 * j], by = ring[3 * j + 1], bz = ring[3 * j + 2];
        const dx = bx - ax, dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len < 0.05) continue;
        const nx = dy / len, ny = -dx / len;
        let bays = Math.round(len / st.bay);
        if (bays < 1 && len > st.bay * 0.55) bays = 1;
        let u0 = uAcc, u1 = uAcc + bays;
        if (bays === 0) u0 = u1 = -1;
        else uAcc += bays;
        const v0 = mesh.v(ax, ay, az + base, nx, ny, 0, u0, vBase, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
        const v1 = mesh.v(bx, by, bz + base, nx, ny, 0, u1, vBase, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
        const v2 = mesh.v(bx, by, bz + top, nx, ny, 0, u1, vTop, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
        const v3 = mesh.v(ax, ay, az + top, nx, ny, 0, u0, vTop, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
        mesh.tri(v0, v1, v2);
        mesh.tri(v0, v2, v3);
      }
    }

    if (parts) {
      emitPitched(mesh, b, parts, href, fh, topFloor);
      continue;
    }

    // Flat roof.
    const flat: number[] = [];
    const holes: number[] = [];
    const zs: number[] = [];
    for (let k = 0; k < b.rings.length; k++) {
      if (k > 0) holes.push(flat.length / 2);
      const ring = b.rings[k];
      for (let i = 0; i < ring.length; i += 3) {
        flat.push(ring[i], ring[i + 1]);
        zs.push(ring[i + 2]);
      }
    }
    const tris = earcut(flat, holes.length ? holes : null, 2);
    const nv = flat.length / 2;
    mesh.reserve(nv, tris.length);
    const first = mesh.n;
    for (let i = 0; i < nv; i++) {
      const x = flat[2 * i], y = flat[2 * i + 1];
      mesh.v(x, y, zs[i] + top, 0, 0, 1, x / FLAT_ROOF_M, y / FLAT_ROOF_M, b.roof, 0, STYLE.ROOF_FLAT, b.seed, KIND.ROOF, 0);
    }
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i], c1 = tris[i + 1], c2 = tris[i + 2];
      const cross = (flat[2 * c1] - flat[2 * a]) * (flat[2 * c2 + 1] - flat[2 * a + 1]) - (flat[2 * c1 + 1] - flat[2 * a + 1]) * (flat[2 * c2] - flat[2 * a]);
      if (cross >= 0) mesh.tri(first + a, first + c1, first + c2);
      else mesh.tri(first + a, first + c2, first + c1);
    }
  }

  // Trees: low-poly crowns plus a trunk.
  for (const t of prep.trees) {
    const g = H(t.sample);
    if (!Number.isFinite(g)) continue;
    emitTree(mesh, t, g);
  }

  const lights = new Float32Array(prep.lights.length * 3);
  let nl = 0;
  for (const l of prep.lights) {
    const g = H(l.sample);
    if (!Number.isFinite(g)) continue;
    lights[nl++] = l.x;
    lights[nl++] = l.y;
    lights[nl++] = l.z0 + g + 9;
  }

  const { vertices, indices } = mesh.finish();
  const c: [number, number, number] = mesh.n
    ? [(mesh.min[0] + mesh.max[0]) / 2, (mesh.min[1] + mesh.max[1]) / 2, (mesh.min[2] + mesh.max[2]) / 2]
    : [0, 0, 0];
  const radius = mesh.n ? Math.hypot(mesh.max[0] - c[0], mesh.max[1] - c[1], mesh.max[2] - c[2]) : 0;
  return {
    vertices,
    indices,
    center: c,
    radius,
    lights: lights.slice(0, nl),
    buildings: built,
    triangles: indices.length / 3,
    ms: performance.now() - t0,
  };
}

interface PitchedPlan {
  eave: number;
  ridge: number;
  /** Corner indices with AB/CD the long sides. */
  A: number;
  B: number;
  C: number;
  D: number;
  hip: boolean;
}

function pitchedPlan(b: Building): PitchedPlan {
  const r = b.rings[0];
  const L = (i: number, j: number) => Math.hypot(r[3 * j] - r[3 * i], r[3 * j + 1] - r[3 * i + 1]);
  const longFirst = L(0, 1) + L(2, 3) >= L(1, 2) + L(3, 0);
  const [A, B, C, D] = longFirst ? [0, 1, 2, 3] : [1, 2, 3, 0];
  const short = (L(B, C) + L(D, A)) / 2;
  const ridge = Math.min(5.5, Math.max(1.5, short * (0.32 + ((b.seed % 7) / 7) * 0.16)));
  const eave = Math.max(2.6, b.h - ridge * 0.5);
  return { eave, ridge, A, B, C, D, hip: b.roofType === 2 };
}

function emitPitched(mesh: Mesh, b: Building, p: PitchedPlan, href: number, fh: number, topFloor: number): void {
  const r = b.rings[0];
  const P = (i: number): [number, number, number] => [r[3 * i], r[3 * i + 1], r[3 * i + 2] + href + p.eave];
  const A = P(p.A), B = P(p.B), C = P(p.C), D = P(p.D);
  const mid = (u: number[], v: number[]): [number, number, number] => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2 + p.ridge];
  let R1 = mid(D, A), R2 = mid(B, C);
  if (p.hip) {
    const dx = R2[0] - R1[0], dy = R2[1] - R1[1];
    const len = Math.hypot(dx, dy);
    const inset = Math.min(len / 2, (Math.hypot(B[0] - C[0], B[1] - C[1]) + Math.hypot(D[0] - A[0], D[1] - A[1])) / 4);
    const ux = dx / len, uy = dy / len;
    R1 = [R1[0] + ux * inset, R1[1] + uy * inset, R1[2]];
    R2 = [R2[0] - ux * inset, R2[1] - uy * inset, R2[2]];
  }
  const roofFace = (pts: [number, number, number][], e0: number[], e1: number[]) => {
    // Face normal from the first triangle; uv: along the eave and up the slope (metres).
    const [a, b2, c] = pts;
    const ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const ex = e1[0] - e0[0], ey = e1[1] - e0[1];
    const el = Math.hypot(ex, ey) || 1;
    const idx = pts.map((q) => {
      const qx = q[0] - e0[0], qy = q[1] - e0[1];
      const along = (qx * ex + qy * ey) / el;
      const across = Math.abs(qx * ey - qy * ex) / el;
      const up = q[2] - e0[2];
      return mesh.v(q[0], q[1], q[2], nx, ny, nz, along / TILE_ROOF_M, Math.hypot(across, up) / TILE_ROOF_M, b.roof, 0, STYLE.ROOF_TILES, b.seed, KIND.PITCHED, 0);
    });
    for (let i = 1; i + 1 < idx.length; i++) mesh.tri(idx[0], idx[i], idx[i + 1]);
  };
  mesh.reserve(20, 36);
  roofFace([A, B, R2, R1], A, B);
  roofFace([C, D, R1, R2], C, D);
  if (p.hip) {
    roofFace([B, C, R2], B, C);
    roofFace([D, A, R1], D, A);
  } else {
    // Gable ends continue the wall below.
    const st = STYLES[b.style];
    const gable = (e0: number[], e1: number[], top: number[]) => {
      const dx = e1[0] - e0[0], dy = e1[1] - e0[1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = dy / len, ny = -dx / len;
      const bays = Math.max(1, Math.round(len / st.bay));
      const v0 = p.eave / fh;
      const v1 = (p.eave + p.ridge) / fh;
      const i0 = mesh.v(e0[0], e0[1], e0[2], nx, ny, 0, 0, v0, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
      const i1 = mesh.v(e1[0], e1[1], e1[2], nx, ny, 0, bays, v0, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
      const i2 = mesh.v(top[0], top[1], top[2], nx, ny, 0, bays / 2, v1, b.wall, b.lit, b.style, b.seed, KIND.WALL, topFloor);
      mesh.tri(i0, i1, i2);
    };
    gable(B, C, R2);
    gable(D, A, R1);
  }
}

const TREE_RING = 6;
const TREE_COS = Array.from({ length: TREE_RING }, (_, i) => Math.cos((i / TREE_RING) * Math.PI * 2));
const TREE_SIN = Array.from({ length: TREE_RING }, (_, i) => Math.sin((i / TREE_RING) * Math.PI * 2));
const TRUNK: RGB = [74, 60, 46];

function emitTree(mesh: Mesh, t: Tree, ground: number): void {
  const z = t.z0 + ground;
  const crownBase = z + t.h * (t.conifer ? 0.12 : 0.28);
  const ringZ = z + t.h * (t.conifer ? 0.3 : 0.6);
  const topZ = z + t.h;
  mesh.reserve(TREE_RING + 2 + 6, TREE_RING * 6 + 18);
  const rot = (t.x * 13.1 + t.y * 7.7) % 6.283;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const first = mesh.n;
  // Crown: smooth-shaded double cone (top, ring, bottom).
  const top = mesh.v(t.x, t.y, topZ, 0, 0, 1, 0, 1, t.color, 0, 0, 0, KIND.TREE, 0);
  for (let i = 0; i < TREE_RING; i++) {
    const c = TREE_COS[i] * cr - TREE_SIN[i] * sr, s = TREE_SIN[i] * cr + TREE_COS[i] * sr;
    const k = 0.85 + ((i * 37 + Math.floor(t.x * 3)) % 7) * 0.05;
    mesh.v(t.x + c * t.r * k, t.y + s * t.r * k, ringZ, c * 0.8, s * 0.8, 0.45, 0, 0.5, t.color, 0, 0, 0, KIND.TREE, 0);
  }
  const bottom = mesh.v(t.x, t.y, crownBase, 0, 0, -1, 0, 0, t.color, 0, 0, 0, KIND.TREE, 0);
  for (let i = 0; i < TREE_RING; i++) {
    const a = first + 1 + i, b = first + 1 + ((i + 1) % TREE_RING);
    mesh.tri(top, a, b);
    mesh.tri(bottom, b, a);
  }
  // Trunk: thin triangular prism.
  const tr = Math.max(0.18, t.h * 0.025);
  const tb = mesh.n;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rot;
    const c = Math.cos(a), s = Math.sin(a);
    mesh.v(t.x + c * tr, t.y + s * tr, z - 0.5, c, s, 0, 0, 0, TRUNK, 0, 0, 0, KIND.TRUNK, 0);
    mesh.v(t.x + c * tr, t.y + s * tr, crownBase + 0.3, c, s, 0, 0, 1, TRUNK, 0, 0, 0, KIND.TRUNK, 0);
  }
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    mesh.tri(tb + 2 * i, tb + 2 * j, tb + 2 * j + 1);
    mesh.tri(tb + 2 * i, tb + 2 * j + 1, tb + 2 * i + 1);
  }
}

// ---------------------------------------------------------------------------------------------
// Overlay rasterisation (roads, aprons, taxiways)
// ---------------------------------------------------------------------------------------------

interface RasterRoad {
  order: number;
  cls: string;
  width: number;
  oneway: boolean;
  bridge: boolean;
  lines: Ring[];
}

interface RasterData {
  roads: RasterRoad[];
  aprons: Ring[][];
  taxiways: Ring[];
}

const rasterCache = new Map<string, Promise<RasterData | null>>();
const RASTER_CACHE = 40;

const ROAD_STYLE: Record<string, { order: number; width: number; color: string; minPx: number }> = {
  track: { order: 0, width: 3, color: '#7a6c58', minPx: 1.5 },
  service: { order: 1, width: 4.5, color: '#55575a', minPx: 1.2 },
  minor: { order: 2, width: 7, color: '#4c4e51', minPx: 0.9 },
  rail: { order: 3, width: 3.4, color: '#4a4440', minPx: 0.8 },
  transit: { order: 3, width: 2.6, color: '#4a4440', minPx: 0.8 },
  tertiary: { order: 4, width: 9, color: '#48494c', minPx: 0.7 },
  secondary: { order: 5, width: 11, color: '#46474a', minPx: 0.6 },
  primary: { order: 6, width: 13, color: '#444548', minPx: 0.5 },
  trunk: { order: 7, width: 11.5, color: '#424346', minPx: 0.5 },
  motorway: { order: 8, width: 11.5, color: '#404144', minPx: 0.5 },
};

function getRaster(z: number, x: number, y: number): Promise<RasterData | null> {
  const key = tileKey(z, x, y);
  const hit = rasterCache.get(key);
  if (hit) {
    rasterCache.delete(key);
    rasterCache.set(key, hit);
    return hit;
  }
  const p = getTile(z, x, y).then((vt) => {
    if (!vt) return null;
    const data: RasterData = { roads: [], aprons: [], taxiways: [] };
    const tl = vt.layers.transportation;
    if (tl) {
      for (let i = 0; i < tl.length; i++) {
        const f = tl.feature(i);
        if (f.type !== 2) continue;
        const p = f.properties;
        const cls = String(p.class);
        const st = ROAD_STYLE[cls];
        if (!st || p.brunnel === 'tunnel' || Number(p.layer) < 0) continue;
        if (cls === 'transit' && p.subclass === 'subway') continue;
        const ramp = !!p.ramp && (cls === 'motorway' || cls === 'trunk');
        data.roads.push({
          order: st.order,
          cls,
          width: ramp ? 6.5 : st.width,
          oneway: !!p.oneway || cls === 'motorway' || ramp,
          bridge: p.brunnel === 'bridge',
          lines: flatRings(f.loadGeometry(), false),
        });
      }
      data.roads.sort((a, b) => a.order - b.order);
    }
    const al = vt.layers.aeroway;
    if (al) {
      for (let i = 0; i < al.length; i++) {
        const f = al.feature(i);
        const cls = f.properties.class;
        if (cls === 'apron' && f.type === 3) data.aprons.push(...polygons(al, i));
        else if (cls === 'taxiway' && f.type === 2) data.taxiways.push(...flatRings(f.loadGeometry(), false));
      }
    }
    return data;
  });
  p.catch(() => rasterCache.delete(key));
  rasterCache.set(key, p);
  while (rasterCache.size > RASTER_CACHE) rasterCache.delete(rasterCache.keys().next().value!);
  return p;
}

async function raster(z: number, x: number, y: number, size: number, layers: RasterLayers): Promise<ImageBitmap | null> {
  const vz = Math.min(z, TILE_Z);
  const sub = z - vz;
  const vx = x >> sub, vy = y >> sub;
  const data = await getRaster(vz, vx, vy);
  if (!data) return null;
  const span = EXTENT / 2 ** sub; // vector units covered by this raster tile
  const ox = (x - (vx << sub)) * span, oy = (y - (vy << sub)) * span;
  const scale = size / span; // px per vector unit
  const [, latC] = tileToLonLat(x + 0.5, y + 0.5, z);
  const mPerPx = (40075016.686 * Math.cos((latC * Math.PI) / 180)) / 2 ** z / size;
  const pxPerM = 1 / mPerPx;

  const canvas = new OffscreenCanvas(size, size);
  const main = canvas.getContext('2d')!;
  // Each surface type is drawn opaque on a scratch layer, then composited with its own opacity
  // (so overlapping strokes do not darken, and the imagery shows through a little).
  const layer = new OffscreenCanvas(size, size);
  const ctx = layer.getContext('2d')!;
  const flush = (alpha: number) => {
    main.globalAlpha = alpha;
    main.drawImage(layer, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.setTransform(scale, 0, 0, scale, -ox * scale, -oy * scale);
  };
  ctx.setTransform(scale, 0, 0, scale, -ox * scale, -oy * scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const unitsPerM = pxPerM / scale;
  const pad = 64;
  const visible = (r: Ring) => {
    const [x0, y0, x1, y1] = ringBBox(r);
    return x1 >= ox - pad && y1 >= oy - pad && x0 <= ox + span + pad && y0 <= oy + span + pad;
  };
  const path = (lines: Ring[], closed: boolean) => {
    ctx.beginPath();
    for (const l of lines) {
      if (l.length < 4 || !visible(l)) continue;
      ctx.moveTo(l[0], l[1]);
      for (let i = 2; i < l.length; i += 2) ctx.lineTo(l[i], l[i + 1]);
      if (closed) ctx.closePath();
    }
  };
  let drew = false;

  if (layers.airport && data.aprons.length) {
    ctx.fillStyle = '#a2a29c';
    for (const poly of data.aprons) {
      path(poly, true);
      ctx.fill('evenodd');
    }
    // Concrete slab joints when close.
    if (pxPerM > 1.2) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.strokeStyle = 'rgba(60,60,56,0.5)';
      ctx.lineWidth = Math.max(0.6 / scale, 0.15 * unitsPerM);
      const step = 7.5 * unitsPerM;
      ctx.beginPath();
      for (let gx = Math.floor(ox / step) * step; gx < ox + span; gx += step) {
        ctx.moveTo(gx, oy);
        ctx.lineTo(gx, oy + span);
      }
      for (let gy = Math.floor(oy / step) * step; gy < oy + span; gy += step) {
        ctx.moveTo(ox, gy);
        ctx.lineTo(ox + span, gy);
      }
      ctx.stroke();
      ctx.restore();
    }
    flush(0.42);
    drew = true;
  }
  if (layers.airport && data.taxiways.length) {
    ctx.strokeStyle = '#4c4d50';
    ctx.lineWidth = Math.max(1 / scale, 23 * unitsPerM);
    path(data.taxiways, false);
    ctx.stroke();
    flush(0.55);
    drew = true;
  }

  if (layers.roads && data.roads.length) {
    const draw = (minOrder: number, filter: (r: RasterRoad) => boolean, widthFn: (r: RasterRoad) => number, color: (r: RasterRoad) => string, dash?: (r: RasterRoad) => number[] | null) => {
      for (const r of data.roads) {
        if (r.order < minOrder || !filter(r)) continue;
        const wpx = widthFn(r) * pxPerM;
        if (wpx < ROAD_STYLE[r.cls].minPx * 0.5) continue;
        ctx.strokeStyle = color(r);
        ctx.lineWidth = Math.max(ROAD_STYLE[r.cls].minPx, wpx) / scale;
        const d = dash?.(r);
        ctx.setLineDash(d ? d.map((v) => v * unitsPerM) : []);
        path(r.lines, false);
        ctx.stroke();
        drew = true;
      }
      ctx.setLineDash([]);
    };
    // Lower zooms only show the bigger roads, more transparently.
    const minOrder = z <= 12 ? 6 : z === 13 ? 4 : z === 14 ? 2 : 0;
    // Kerbs/shoulders, then asphalt.
    if (pxPerM > 0.5) draw(minOrder, (r) => r.order >= 2 && r.cls !== 'rail' && r.cls !== 'transit', (r) => r.width + 1.6, () => '#6d6d68');
    draw(minOrder, () => true, (r) => r.width, (r) => (r.bridge ? '#56575a' : ROAD_STYLE[r.cls].color));
    flush(z <= 13 ? 0.55 : 0.82);
    // Rail sleepers / markings when close.
    if (pxPerM > 1.2) {
      draw(minOrder, (r) => r.cls === 'rail' || r.cls === 'transit', () => 1.6, () => '#6f6a62', () => [0.4, 0.6]);
      // Edge lines on big roads.
      draw(minOrder, (r) => r.order >= 6, (r) => r.width - 1.2, () => '#d8d8cc');
      draw(minOrder, (r) => r.order >= 6, (r) => r.width - 1.6, (r) => ROAD_STYLE[r.cls].color);
      flush(0.82);
      // Centre / lane lines.
      draw(minOrder, (r) => r.order >= 4 && !r.oneway, () => 0.25, () => '#ecece2', () => [3, 6]);
      draw(minOrder, (r) => r.order >= 7 && r.oneway, () => 0.2, () => '#ecece2', () => [3, 9]);
      flush(0.7);
    }
  }

  if (layers.airport && data.taxiways.length && pxPerM > 0.15) {
    ctx.strokeStyle = '#e8c23a';
    ctx.lineWidth = Math.max(0.9, 0.45 * pxPerM) / scale;
    path(data.taxiways, false);
    ctx.stroke();
    if (pxPerM > 0.8) {
      // Taxiway edge markings.
      ctx.lineWidth = Math.max(0.8, 0.3 * pxPerM) / scale;
      ctx.setLineDash([]);
      for (const off of [-11, 11]) offsetStroke(ctx, data.taxiways, off * unitsPerM, visible);
    }
    flush(0.9);
  }

  if (!drew) return null;
  // WebGL ignores UNPACK_FLIP_Y for ImageBitmaps; Cesium expects them pre-flipped.
  return createImageBitmap(canvas, { imageOrientation: 'flipY' });
}

function offsetStroke(ctx: OffscreenCanvasRenderingContext2D, lines: Ring[], off: number, visible: (r: Ring) => boolean): void {
  ctx.beginPath();
  for (const l of lines) {
    if (l.length < 4 || !visible(l)) continue;
    for (let i = 0; i + 3 < l.length; i += 2) {
      const dx = l[i + 2] - l[i], dy = l[i + 3] - l[i + 1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const nx = (-dy / len) * off, ny = (dx / len) * off;
      ctx.moveTo(l[i] + nx, l[i + 1] + ny);
      ctx.lineTo(l[i + 2] + nx, l[i + 3] + ny);
    }
  }
  ctx.stroke();
}

// ---------------------------------------------------------------------------------------------
// Message loop
// ---------------------------------------------------------------------------------------------

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  const reply = (r: WorkerResponse, transfer: Transferable[] = []) => self.postMessage(r, transfer);
  try {
    switch (msg.type) {
      case 'init':
        urlTemplate = msg.url;
        reply({ id: msg.id, ok: true, result: null });
        break;
      case 'prepare': {
        const res = await prepare(msg.x, msg.y, msg.opts);
        reply({ id: msg.id, ok: true, result: res }, [res.samples.buffer]);
        break;
      }
      case 'build': {
        const key = tileKey(TILE_Z, msg.x, msg.y);
        const prep = pending.get(key);
        pending.delete(key);
        if (!prep) throw new Error('tile not prepared');
        const res = buildTile(prep, msg.heights);
        reply({ id: msg.id, ok: true, result: res }, [res.vertices, res.indices.buffer, res.lights.buffer]);
        break;
      }
      case 'drop':
        pending.delete(tileKey(TILE_Z, msg.x, msg.y));
        reply({ id: msg.id, ok: true, result: null });
        break;
      case 'raster': {
        const bmp = await raster(msg.z, msg.x, msg.y, msg.size, msg.layers);
        reply({ id: msg.id, ok: true, result: bmp }, bmp ? [bmp] : []);
        break;
      }
    }
  } catch (e) {
    reply({ id: msg.id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
};
