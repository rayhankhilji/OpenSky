// Shared between the main thread and the OSM worker: tile maths, facade styles, vertex layout and
// the worker message protocol. Must not import Cesium (the worker stays small).

/** Zoom level the city layer works at (OpenMapTiles carries buildings at z14 only). */
export const TILE_Z = 14;
/** MVT coordinate extent used by OpenMapTiles. */
export const EXTENT = 4096;

export const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const OSM_ATTRIBUTION = '© OpenFreeMap © OpenMapTiles Data from OpenStreetMap';

// ---------------------------------------------------------------------------------------------
// Web Mercator tile maths
// ---------------------------------------------------------------------------------------------

/** Fractional tile coordinates of a lon/lat (degrees) at zoom z. */
export function lonLatToTile(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const la = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(la) + 1 / Math.cos(la)) / Math.PI) / 2) * n];
}

/** Lon/lat (degrees) of fractional tile coordinates at zoom z. */
export function tileToLonLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z;
  const lon = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lon, lat];
}

export const tileKey = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

// ---------------------------------------------------------------------------------------------
// WGS84 local frames (matches Cesium.Transforms.eastNorthUpToFixedFrame)
// ---------------------------------------------------------------------------------------------

const WGS_A = 6378137;
const WGS_E2 = 0.00669437999014;

export function geodeticToEcef(lonDeg: number, latDeg: number, h: number, out: Float64Array, o = 0): void {
  const lon = (lonDeg * Math.PI) / 180;
  const lat = (latDeg * Math.PI) / 180;
  const sl = Math.sin(lat), cl = Math.cos(lat);
  const N = WGS_A / Math.sqrt(1 - WGS_E2 * sl * sl);
  out[o] = (N + h) * cl * Math.cos(lon);
  out[o + 1] = (N + h) * cl * Math.sin(lon);
  out[o + 2] = (N * (1 - WGS_E2) + h) * sl;
}

/** Converts geodetic points to a local east-north-up frame anchored on the ellipsoid at (lon0, lat0, 0). */
export class EnuFrame {
  private origin = new Float64Array(3);
  private e: number[];
  private n: number[];
  private u: number[];
  private tmp = new Float64Array(3);
  constructor(readonly lon0: number, readonly lat0: number) {
    geodeticToEcef(lon0, lat0, 0, this.origin);
    const lo = (lon0 * Math.PI) / 180, la = (lat0 * Math.PI) / 180;
    const so = Math.sin(lo), co = Math.cos(lo), sa = Math.sin(la), ca = Math.cos(la);
    this.e = [-so, co, 0];
    this.n = [-sa * co, -sa * so, ca];
    this.u = [ca * co, ca * so, sa];
  }
  /** Writes local [east, north, up] of a geodetic point into out[o..o+2]. */
  toLocal(lon: number, lat: number, h: number, out: Float64Array | Float32Array, o = 0): void {
    const t = this.tmp;
    geodeticToEcef(lon, lat, h, t);
    const dx = t[0] - this.origin[0], dy = t[1] - this.origin[1], dz = t[2] - this.origin[2];
    out[o] = dx * this.e[0] + dy * this.e[1] + dz * this.e[2];
    out[o + 1] = dx * this.n[0] + dy * this.n[1] + dz * this.n[2];
    out[o + 2] = dx * this.u[0] + dy * this.u[1] + dz * this.u[2];
  }
}

// ---------------------------------------------------------------------------------------------
// Facade styles. The atlas has 4x4 cells; each facade cell holds 4 bays x 4 floors of windows.
// Mesh u is measured in bays and v in floors, so windows always fit walls exactly.
// ---------------------------------------------------------------------------------------------

export interface FacadeStyle {
  name: string;
  /** Bay (window column) width, metres. */
  bay: number;
  /** Floor height, metres. */
  floor: number;
}

export const STYLE = {
  RES_BRICK: 0,
  RES_PLASTER: 1,
  RES_MODERN: 2,
  RES_TOWER: 3,
  OFFICE_GLASS: 4,
  OFFICE_DARK: 5,
  OFFICE_RIBBON: 6,
  OFFICE_GRID: 7,
  CLASSIC: 8,
  MIXED: 9,
  INDUSTRIAL: 10,
  WAREHOUSE: 11,
  TERMINAL: 12,
  HOUSE: 13,
  ROOF_FLAT: 14,
  ROOF_TILES: 15,
} as const;

export const STYLES: FacadeStyle[] = [
  { name: 'res-brick', bay: 3.2, floor: 3.0 },
  { name: 'res-plaster', bay: 3.0, floor: 2.9 },
  { name: 'res-modern', bay: 3.6, floor: 3.0 },
  { name: 'res-tower', bay: 3.3, floor: 2.9 },
  { name: 'office-glass', bay: 3.0, floor: 3.8 },
  { name: 'office-dark', bay: 3.0, floor: 3.9 },
  { name: 'office-ribbon', bay: 3.2, floor: 3.7 },
  { name: 'office-grid', bay: 3.0, floor: 3.8 },
  { name: 'classic', bay: 3.6, floor: 4.0 },
  { name: 'mixed', bay: 3.3, floor: 3.4 },
  { name: 'industrial', bay: 6.0, floor: 6.0 },
  { name: 'warehouse', bay: 4.5, floor: 4.5 },
  { name: 'terminal', bay: 4.0, floor: 5.0 },
  { name: 'house', bay: 3.4, floor: 2.8 },
  { name: 'roof-flat', bay: 12, floor: 12 },
  { name: 'roof-tiles', bay: 4, floor: 4 },
];

/** Atlas layout (pixels). */
export const ATLAS = { cells: 4, cell: 256, inner: 224, gutter: 16, size: 1024 } as const;

/** Vertex kinds (params.z). */
export const KIND = { WALL: 0, ROOF: 1, PITCHED: 2, TREE: 3, TRUNK: 4 } as const;

// Interleaved vertex layout, 32 bytes:
//   0  position   float32 x3 (local ENU metres)
//   12 normal     int8 x4 normalized (w unused)
//   16 uv         float32 x2 (walls: bays/floors; roofs: metres / roof texture scale)
//   24 color      uint8 x4 normalized (rgb tint, a = window light probability)
//   28 params     uint8 x4 (style, seed, kind, top floor)
export const VERTEX_BYTES = 32;

// ---------------------------------------------------------------------------------------------
// Worker protocol
// ---------------------------------------------------------------------------------------------

export interface PrepareOptions {
  buildings: boolean;
  trees: boolean;
  lights: boolean;
  /** 0 = full detail, 1 = simplified (far tiles). */
  lod: number;
  /** Max trees per tile. */
  treeCap: number;
}

export interface PrepareResult {
  /** lon,lat pairs (degrees) whose terrain heights the worker needs to build the tile. */
  samples: Float64Array;
  buildings: number;
  /** Fetch + decode + feature processing time in the worker, ms. */
  ms: number;
}

export interface BuildResult {
  /** Interleaved vertices (VERTEX_BYTES stride). */
  vertices: ArrayBuffer;
  indices: Uint32Array;
  /** Tile-local bounding sphere centre and radius. */
  center: [number, number, number];
  radius: number;
  /** Street light positions, local ENU metres xyz. */
  lights: Float32Array;
  buildings: number;
  triangles: number;
  ms: number;
}

export interface RasterLayers {
  roads: boolean;
  airport: boolean;
}

export type WorkerRequest =
  | { id: number; type: 'init'; url: string }
  | { id: number; type: 'prepare'; x: number; y: number; opts: PrepareOptions }
  | { id: number; type: 'build'; x: number; y: number; heights: Float64Array }
  | { id: number; type: 'drop'; x: number; y: number }
  | { id: number; type: 'raster'; z: number; x: number; y: number; size: number; layers: RasterLayers };

export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
