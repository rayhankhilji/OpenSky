// Runway flattening: real runways are (nearly) planar, SRTM-derived terrain is not. Every hard runway
// gets a linear elevation profile between its two ends; terrain inside the runway rectangle (plus
// overrun and shoulders) is replaced by that profile and blended smoothly into the surroundings.
// The same function is applied to the rendered terrain tiles and to every physics height query, so
// wheels sit exactly on the painted runway.
import type { Airport } from './airports';

const R = 6378137;
const DEG = Math.PI / 180;
const FT = 0.3048;
/** Extra flat length past each threshold (matches the painted -30 m .. len + 30 m polygon). */
const OVERRUN_M = 40;
/** Flat strip either side of the runway edge (shoulders, edge lights, a wandering main gear). */
const SHOULDER_M = 14;
/** Width of the smooth blend from the flat strip to the natural terrain. */
export const BLEND_M = 45;
const CELL = 0.25; // index cell size, degrees
/** Steepest profile accepted (anything steeper is a data artefact for all but a handful of altiports). */
const MAX_SLOPE = 0.06;
/** Zoom of the raw terrain used to find the runway end elevations. */
const PROFILE_ZOOM = 14;
/** Largest deviation of the raw terrain from the end-to-end profile still treated as real. */
const UNRELIABLE_M = 10;

export interface FlatRunway {
  lon0: number;
  lat0: number;
  /** Metres per degree of longitude at lat0. */
  mx: number;
  /** Unit direction LE -> HE in local (east, north) metres. */
  de: number;
  dn: number;
  halfLen: number;
  halfWid: number;
  /** Bounding box including the blend zone (degrees). */
  west: number;
  south: number;
  east: number;
  north: number;
  airportElev: number;
  /** Profile h(u) = hc + slope * u, u along the runway from the centre. Undefined until resolved. */
  hc?: number;
  slope?: number;
  pending?: Promise<void>;
}

/** Raw (unflattened) terrain heights for [lon0, lat0, lon1, lat1, ...] at a zoom; NaN when unknown. */
export type RawSampler = (lonlat: Float64Array, zoom: number) => Promise<Float64Array>;

export class RunwayFlattener {
  private cells = new Map<number, FlatRunway[]>();
  private sampler: RawSampler | null = null;
  private built = false;

  get ready(): boolean {
    return this.built;
  }

  setSampler(s: RawSampler): void {
    this.sampler = s;
  }

  /** Index every hard runway of the airport database. */
  build(airports: Airport[]): void {
    if (this.built) return;
    this.built = true;
    for (const a of airports) {
      for (const r of a.runways) {
        if (!r.hard) continue;
        const lat0 = (r.le.lat + r.he.lat) / 2;
        const lon0 = (r.le.lon + r.he.lon) / 2;
        const mx = R * DEG * Math.cos(lat0 * DEG);
        const my = R * DEG;
        const e = (r.he.lon - r.le.lon) * mx;
        const n = (r.he.lat - r.le.lat) * my;
        const len = Math.hypot(e, n);
        if (len < 200 || len > 6000) continue;
        const width = r.widthFt > 0 ? Math.max(15, r.widthFt * FT) : 30;
        const rw: FlatRunway = {
          lon0,
          lat0,
          mx,
          de: e / len,
          dn: n / len,
          halfLen: len / 2 + OVERRUN_M,
          halfWid: width / 2 + SHOULDER_M,
          west: 0,
          south: 0,
          east: 0,
          north: 0,
          airportElev: a.elevFt * FT,
        };
        const ext = Math.hypot(rw.halfLen, rw.halfWid) + BLEND_M;
        rw.west = lon0 - ext / mx;
        rw.east = lon0 + ext / mx;
        rw.south = lat0 - ext / my;
        rw.north = lat0 + ext / my;
        for (let cy = Math.floor(rw.south / CELL); cy <= Math.floor(rw.north / CELL); cy++) {
          for (let cx = Math.floor(rw.west / CELL); cx <= Math.floor(rw.east / CELL); cx++) {
            const k = cellId(cx, cy);
            let list = this.cells.get(k);
            if (!list) this.cells.set(k, (list = []));
            list.push(rw);
          }
        }
      }
    }
  }

  /** Runways whose blend zone overlaps a lon/lat box (degrees). */
  query(west: number, south: number, east: number, north: number, out: FlatRunway[] = []): FlatRunway[] {
    out.length = 0;
    if (!this.built) return out;
    const cx0 = Math.floor(west / CELL), cx1 = Math.floor(east / CELL);
    const cy0 = Math.floor(south / CELL), cy1 = Math.floor(north / CELL);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 64) return out; // only for small (z >= 10) areas
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const list = this.cells.get(cellId(cx, cy));
        if (!list) continue;
        for (const r of list) {
          if (r.east < west || r.west > east || r.north < south || r.south > north) continue;
          if (!out.includes(r)) out.push(r);
        }
      }
    }
    return out;
  }

  /** Resolve the elevation profiles of runways (end elevations from raw terrain). */
  resolve(list: FlatRunway[]): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const r of list) {
      if (r.hc !== undefined) continue;
      if (!r.pending) r.pending = this.resolveOne(r);
      waits.push(r.pending);
    }
    return waits.length ? Promise.all(waits).then(() => undefined) : Promise.resolve();
  }

  private async resolveOne(r: FlatRunway): Promise<void> {
    const N = 24;
    const L = r.halfLen - OVERRUN_M;
    const ll = new Float64Array(N * 2);
    const us = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const u = -L + (2 * L * i) / (N - 1);
      us[i] = u;
      ll[2 * i] = r.lon0 + (u * r.de) / r.mx;
      ll[2 * i + 1] = r.lat0 + (u * r.dn) / (R * DEG);
    }
    let h: Float64Array | null = null;
    try {
      if (this.sampler) h = await this.sampler(ll, PROFILE_ZOOM);
    } catch {
      h = null;
    }
    // Mean elevation over the first and last 15% of the runway (robust against single-pixel noise).
    const end = (from: number, to: number): [number, number] | null => {
      let su = 0, sh = 0, n = 0;
      for (let i = from; i < to; i++) {
        if (!h || !Number.isFinite(h[i])) continue;
        su += us[i];
        sh += h[i];
        n++;
      }
      return n ? [su / n, sh / n] : null;
    };
    const k = Math.max(2, Math.round(N * 0.15));
    const a = end(0, k);
    const b = end(N - k, N);
    if (a && b && b[0] - a[0] > 1) {
      let slope = (b[1] - a[1]) / (b[0] - a[0]);
      slope = Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, slope));
      const hc = (a[1] + b[1]) / 2 - slope * ((a[0] + b[0]) / 2);
      // Where the elevation model is wrong along the runway (runways on platforms or bridges,
      // cliffs, mesas: tens of metres of noise) the ends are not trustworthy either; use the
      // published airport elevation, level.
      let dev = 0;
      for (let i = 0; i < N; i++) if (h && Number.isFinite(h[i])) dev = Math.max(dev, Math.abs(h[i] - (hc + slope * us[i])));
      if (dev > UNRELIABLE_M) {
        r.slope = 0;
        r.hc = r.airportElev;
      } else {
        r.slope = slope;
        r.hc = hc;
      }
    } else {
      r.slope = 0;
      r.hc = r.airportElev;
    }
    r.pending = undefined;
  }

  /**
   * Flattened height at a point given the raw terrain height there. Unresolved runways are ignored
   * (callers that need exactness resolve first). Returns raw unchanged away from runways.
   */
  apply(lon: number, lat: number, raw: number, list: FlatRunway[]): number {
    let sumW = 0, sumWT = 0, maxW = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.hc === undefined || lon < r.west || lon > r.east || lat < r.south || lat > r.north) continue;
      const x = (lon - r.lon0) * r.mx;
      const y = (lat - r.lat0) * (R * DEG);
      const u = x * r.de + y * r.dn;
      const v = -x * r.dn + y * r.de;
      const du = Math.max(0, Math.abs(u) - r.halfLen);
      const dv = Math.max(0, Math.abs(v) - r.halfWid);
      const d = du > 0 && dv > 0 ? Math.hypot(du, dv) : du + dv;
      if (d >= BLEND_M) continue;
      const t = d / BLEND_M;
      const w = 1 - t * t * (3 - 2 * t);
      const target = r.hc + r.slope! * Math.max(-r.halfLen, Math.min(r.halfLen, u));
      sumW += w;
      sumWT += w * target;
      if (w > maxW) maxW = w;
    }
    if (maxW <= 0) return raw;
    return raw * (1 - maxW) + (sumWT / sumW) * maxW;
  }

  /** Whether a point lies in a runway's flat zone (grown by pad metres). */
  inside(r: FlatRunway, lon: number, lat: number, pad = 0): boolean {
    const x = (lon - r.lon0) * r.mx;
    const y = (lat - r.lat0) * (R * DEG);
    const u = x * r.de + y * r.dn;
    const v = -x * r.dn + y * r.de;
    return Math.abs(u) <= r.halfLen + pad && Math.abs(v) <= r.halfWid + pad;
  }

  /** True when every runway near a point has a resolved profile (starts resolving otherwise). */
  readyAt(lon: number, lat: number): boolean {
    const list = this.query(lon, lat, lon, lat, scratch);
    let ok = true;
    for (const r of list) {
      if (r.hc === undefined) {
        ok = false;
        void this.resolve([r]);
      }
    }
    return ok;
  }

  /** Convenience: flattened height at a single point (runway list looked up). */
  heightAt(lon: number, lat: number, raw: number): number {
    const list = this.query(lon, lat, lon, lat, scratch);
    return list.length ? this.apply(lon, lat, raw, list) : raw;
  }
}

const scratch: FlatRunway[] = [];
const cellId = (cx: number, cy: number) => (cy + 1000) * 4000 + (cx + 2000);

/** Shared instance: the terrain provider, physics queries and the airport renderer all use it. */
export const runwayFlattener = new RunwayFlattener();
