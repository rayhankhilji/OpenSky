import * as Cesium from 'cesium';
import { DEG, FT, RAD } from '../sim/math';
import { runwayFlattener } from './runwayFlatten';
import { RunwayOverlayProvider } from './runwayOverlay';

export interface RunwayEnd {
  ident: string;
  lat: number;
  lon: number;
  displacedFt: number;
}

export interface Runway {
  le: RunwayEnd;
  he: RunwayEnd;
  lengthFt: number;
  widthFt: number;
  hard: boolean;
  lighted: boolean;
}

export interface Airport {
  ident: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  elevFt: number;
  type: 0 | 1 | 2;
  iata: string;
  runways: Runway[];
}

type RawRunway = [string, number, number, string, number, number, number, number, number, number, number, number];
type RawAirport = [string, string, string, string, number, number, number, 0 | 1 | 2, string, RawRunway[]];

let airports: Airport[] = [];
const grid = new Map<string, Airport[]>();
const cellKey = (lat: number, lon: number) => `${Math.floor(lat)}:${Math.floor(lon)}`;

let loading: Promise<Airport[]> | null = null;

/** Loads the airport database once (concurrent callers share the request). */
export function loadAirports(): Promise<Airport[]> {
  if (!loading) {
    loading = fetchAirports();
    loading.catch(() => (loading = null));
  }
  return loading;
}

async function fetchAirports(): Promise<Airport[]> {
  if (airports.length) return airports;
  const res = await fetch(`${import.meta.env.BASE_URL}data/airports.json`);
  const json = (await res.json()) as { airports: RawAirport[] };
  airports = json.airports.map((a) => ({
    ident: a[0],
    name: a[1],
    city: a[2],
    country: a[3],
    lat: a[4],
    lon: a[5],
    elevFt: a[6],
    type: a[7],
    iata: a[8],
    runways: a[9].map((r) => ({
      le: { ident: r[0], lat: r[1], lon: r[2], displacedFt: r[10] },
      he: { ident: r[3], lat: r[4], lon: r[5], displacedFt: r[11] },
      lengthFt: r[6],
      widthFt: r[7],
      hard: r[8] === 0,
      lighted: r[9] === 1,
    })),
  }));
  for (const a of airports) {
    const k = cellKey(a.lat, a.lon);
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(a);
  }
  return airports;
}

export function airportByIdent(ident: string): Airport | undefined {
  const u = ident.toUpperCase();
  return airports.find((a) => a.ident === u || a.iata === u);
}

export function searchAirports(query: string, limit = 30): Airport[] {
  const q = query.trim().toLowerCase();
  if (!q) return airports.filter((a) => a.type === 0).slice(0, limit);
  const scored: [number, Airport][] = [];
  for (const a of airports) {
    let s = 0;
    const id = a.ident.toLowerCase();
    const iata = a.iata.toLowerCase();
    if (id === q || iata === q) s = 1000;
    else if (id.startsWith(q)) s = 500;
    else if (iata && iata.startsWith(q)) s = 400;
    else {
      const name = a.name.toLowerCase();
      const city = a.city.toLowerCase();
      if (city.startsWith(q)) s = 300;
      else if (name.startsWith(q)) s = 250;
      else if (city.includes(q)) s = 150;
      else if (name.includes(q)) s = 100;
    }
    if (s > 0) scored.push([s + (2 - a.type) * 30, a]);
  }
  scored.sort((x, y) => y[0] - x[0]);
  return scored.slice(0, limit).map((x) => x[1]);
}

/** Great-circle distance in metres. */
export function distance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * DEG, p2 = lat2 * DEG;
  const dp = p2 - p1, dl = (lon2 - lon1) * DEG;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing in degrees true. */
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * DEG, p2 = lat2 * DEG, dl = (lon2 - lon1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * RAD) % 360 + 360) % 360;
}

/** Point at a distance (m) and bearing (deg) from a start point. */
export function destination(lat: number, lon: number, brgDeg: number, dist: number): { lat: number; lon: number } {
  const R = 6371008.8;
  const d = dist / R, b = brgDeg * DEG, p1 = lat * DEG, l1 = lon * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * RAD, lon: (((l2 * RAD) + 540) % 360) - 180 };
}

export function nearbyAirports(lat: number, lon: number, radiusM: number): Airport[] {
  const out: Airport[] = [];
  const dLat = Math.ceil(radiusM / 111000);
  const dLon = Math.ceil(radiusM / (111000 * Math.max(0.1, Math.cos(lat * DEG))));
  for (let i = -dLat; i <= dLat; i++) {
    for (let j = -dLon; j <= dLon; j++) {
      const list = grid.get(cellKey(lat + i, lon + j));
      if (!list) continue;
      for (const a of list) if (distance(lat, lon, a.lat, a.lon) <= radiusM) out.push(a);
    }
  }
  return out;
}

export interface RunwayStart {
  lat: number;
  lon: number;
  heading: number;
  runway: Runway;
  end: 'le' | 'he';
  lengthM: number;
}

/** Take-off position on a runway end (a little past the threshold, lined up). */
export function runwayStart(rwy: Runway, end: 'le' | 'he'): RunwayStart {
  const a = end === 'le' ? rwy.le : rwy.he;
  const b = end === 'le' ? rwy.he : rwy.le;
  const hdg = bearing(a.lat, a.lon, b.lat, b.lon);
  const p = destination(a.lat, a.lon, hdg, a.displacedFt * FT * 0.3 + 35);
  return { lat: p.lat, lon: p.lon, heading: hdg, runway: rwy, end, lengthM: distance(a.lat, a.lon, b.lat, b.lon) };
}

/** Longest hard runway of an airport, preferring the end most into the given wind. */
export function bestRunway(ap: Airport, windFrom = 270): RunwayStart {
  const sorted = [...ap.runways].sort((x, y) => Number(y.hard) - Number(x.hard) || y.lengthFt - x.lengthFt);
  const rwy = sorted[0];
  const le = runwayStart(rwy, 'le');
  const he = runwayStart(rwy, 'he');
  const into = (h: number) => Math.cos((h - windFrom) * DEG);
  return into(le.heading) >= into(he.heading) ? le : he;
}

// ---------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------

interface AirportVisual {
  ground: Cesium.GroundPrimitive[];
  lights: Cesium.PointPrimitiveCollection;
  papiLights: Cesium.PointPrimitiveCollection;
  papis: { points: Cesium.PointPrimitive[]; thr: Cesium.Cartesian3; angles: number[] }[];
  label: Cesium.Label;
}

const ASPHALT = new Cesium.Color(0.2, 0.2, 0.21, 0.88);
const CONCRETE = new Cesium.Color(0.5, 0.5, 0.49, 0.82);
const GRASS = new Cesium.Color(0.36, 0.42, 0.26, 0.45);
const PAINT = new Cesium.Color(0.95, 0.95, 0.93, 1);

/** 7-segment style glyphs for runway designators: segments as [x0,y0,x1,y1] in a 3x5 cell. */
const GLYPHS: Record<string, number[][]> = {
  '0': [[0, 0, 3, 0.6], [0, 4.4, 3, 5], [0, 0, 0.7, 5], [2.3, 0, 3, 5]],
  '1': [[1.2, 0, 1.9, 5], [0.6, 0, 2.5, 0.6]],
  '2': [[0, 4.4, 3, 5], [2.3, 2.5, 3, 5], [0, 2.2, 3, 2.8], [0, 0, 0.7, 2.5], [0, 0, 3, 0.6]],
  '3': [[0, 4.4, 3, 5], [0, 2.2, 3, 2.8], [0, 0, 3, 0.6], [2.3, 0, 3, 5]],
  '4': [[0, 2.2, 0.7, 5], [0, 2.2, 3, 2.8], [2.3, 0, 3, 5]],
  '5': [[0, 4.4, 3, 5], [0, 2.5, 0.7, 5], [0, 2.2, 3, 2.8], [2.3, 0, 3, 2.5], [0, 0, 3, 0.6]],
  '6': [[0, 4.4, 3, 5], [0, 0, 0.7, 5], [0, 2.2, 3, 2.8], [2.3, 0, 3, 2.5], [0, 0, 3, 0.6]],
  '7': [[0, 4.4, 3, 5], [2.3, 0, 3, 5]],
  '8': [[0, 0, 3, 0.6], [0, 2.2, 3, 2.8], [0, 4.4, 3, 5], [0, 0, 0.7, 5], [2.3, 0, 3, 5]],
  '9': [[0, 4.4, 3, 5], [0, 2.5, 0.7, 5], [0, 2.2, 3, 2.8], [2.3, 0, 3, 5], [0, 0, 3, 0.6]],
  L: [[0, 0, 0.7, 5], [0, 0, 3, 0.6]],
  R: [[0, 0, 0.7, 5], [0, 4.4, 3, 5], [2.3, 2.5, 3, 5], [0, 2.2, 3, 2.8], [1.6, 0, 2.3, 2.5], [2.3, 0, 3, 1.4]],
  C: [[0, 0, 0.7, 5], [0, 4.4, 3, 5], [0, 0, 3, 0.6]],
};


export interface RunwayShape {
  /** Corner points (degrees). */
  pts: { lat: number; lon: number }[];
  color: Cesium.Color;
}

/** Surface and markings of a runway as coloured quads (degrees), drawn by the runway overlay. */
export function runwayShapes(rwy: Runway): { base: RunwayShape[]; paint: RunwayShape[] } {
  const base: RunwayShape[] = [];
  const paint: RunwayShape[] = [];
  const len = distance(rwy.le.lat, rwy.le.lon, rwy.he.lat, rwy.he.lon);
  if (len < 200) return { base, paint };
  const hdg = bearing(rwy.le.lat, rwy.le.lon, rwy.he.lat, rwy.he.lon);
  const width = Math.max(15, rwy.widthFt * FT);
  // Local runway frame: u along the runway from the LE threshold, v to the right.
  const pt = (u: number, v: number) => {
    const p = destination(rwy.le.lat, rwy.le.lon, hdg, u);
    return destination(p.lat, p.lon, hdg + 90, v);
  };
  const addRect = (list: RunwayShape[], u0: number, v0: number, u1: number, v1: number, color: Cesium.Color) =>
    list.push({ pts: [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)], color });
  const instancesBase = base;
  const instancesPaint = paint;
  const surface = rwy.hard ? (rwy.widthFt >= 140 ? ASPHALT : CONCRETE) : GRASS;
  addRect(instancesBase, -30, -width / 2 - 2, len + 30, width / 2 + 2, rwy.hard ? surface : GRASS);
  if (!rwy.hard) return { base, paint };

    // Markings for both ends (the HE end mirrors the frame).
    const endMarks = (fromLe: boolean, ident: string, dispM: number) => {
      const U = (u: number) => (fromLe ? u : len - u);
      const V = (v: number) => (fromLe ? v : -v);
      const r = (u0: number, v0: number, u1: number, v1: number) => {
        const a0 = U(u0), a1 = U(u1), b0 = V(v0), b1 = V(v1);
        addRect(instancesPaint, Math.min(a0, a1), Math.min(b0, b1), Math.max(a0, a1), Math.max(b0, b1), PAINT);
      };
      const t0 = dispM;
      // Threshold "piano keys".
      const keys = width >= 45 ? 16 : width >= 30 ? 12 : 8;
      const kw = Math.min(1.8, (width - 6) / (keys * 2));
      const span = keys * 2 * kw;
      for (let i = 0; i < keys; i++) {
        const v0 = -span / 2 + i * 2 * kw + kw * 0.5;
        if (Math.abs(v0 + kw / 2) < kw) continue;
        r(t0 + 6, v0, t0 + 36, v0 + kw);
      }
      // Designator.
      const glyphs = ident.replace(/^0/, '').toUpperCase().split('').filter((c) => GLYPHS[c]);
      const scale = Math.min(width / 16, 3.2);
      const gw = 3 * scale, gh = 5 * scale * 1.9;
      const digits = glyphs.filter((c) => /\d/.test(c));
      const letters = glyphs.filter((c) => !/\d/.test(c));
      const drawWord = (word: string[], uBase: number) => {
        const total = word.length * gw + (word.length - 1) * scale;
        word.forEach((c, i) => {
          const vLeft = -total / 2 + i * (gw + scale);
          for (const [x0, y0, x1, y1] of GLYPHS[c]) {
            // Glyph y runs along the runway (readable from the approach), x across.
            r(uBase + y0 * scale * 1.9, vLeft + x0 * scale, uBase + y1 * scale * 1.9, vLeft + x1 * scale);
          }
        });
      };
      // Seen from the approach the letter sits below the number, i.e. nearer the threshold.
      if (letters.length) {
        drawWord(letters, t0 + 50);
        drawWord(digits, t0 + 50 + gh + 6);
      } else drawWord(digits, t0 + 50);
      // Touchdown zone and aiming point.
      if (len > 1200) {
        const lw = Math.min(10, width * 0.22);
        r(t0 + 300, -width * 0.28 - lw, t0 + 360, -width * 0.28);
        r(t0 + 300, width * 0.28, t0 + 360, width * 0.28 + lw);
        for (const u of [150, 450, 600]) {
          if (u + 22 > len / 2) break;
          r(t0 + u, -width * 0.3 - 3, t0 + u + 22, -width * 0.3);
          r(t0 + u, width * 0.3, t0 + u + 22, width * 0.3 + 3);
        }
      }
      // Displaced threshold bar.
      if (dispM > 5) r(t0, -width / 2, t0 + 1.5, width / 2);
    };
    const leDisp = rwy.le.displacedFt * FT;
    const heDisp = rwy.he.displacedFt * FT;
    endMarks(true, rwy.le.ident, leDisp);
    endMarks(false, rwy.he.ident, heDisp);
    // Centre line dashes & edge lines.
    const start = leDisp + 120, end = len - heDisp - 120;
    for (let u = start; u + 30 < end; u += 50) addRect(instancesPaint, u, -0.45, u + 30, 0.45, PAINT);
    if (width >= 30) {
      addRect(instancesPaint, 0, -width / 2 + 0.3, len, -width / 2 + 1.2, PAINT);
      addRect(instancesPaint, 0, width / 2 - 1.2, len, width / 2 - 0.3, PAINT);
    }

  return { base, paint };
}

export class AirportRenderer {
  private visuals = new Map<string, AirportVisual>();
  private lastUpdate = 0;
  private labels: Cesium.LabelCollection;
  private nightVisible = false;

  private overlay: Cesium.ImageryLayer;

  constructor(private scene: Cesium.Scene, private terrain: () => Cesium.TerrainProvider) {
    this.labels = scene.primitives.add(new Cesium.LabelCollection({ scene }));
    this.overlay = new Cesium.ImageryLayer(new RunwayOverlayProvider() as unknown as Cesium.ImageryProvider, { minimumTerrainLevel: 10 });
    scene.imageryLayers.add(this.overlay);
  }

  update(lat: number, lon: number, now: number, night: boolean, eye: Cesium.Cartesian3): void {
    if (night !== this.nightVisible) {
      this.nightVisible = night;
      for (const v of this.visuals.values()) v.lights.show = night;
    }
    if (now - this.lastUpdate > 2000) {
      this.lastUpdate = now;
      // Keep runways above other overlays (OSM aprons / taxiways are added later).
      const layers = this.scene.imageryLayers;
      if (layers.indexOf(this.overlay) !== layers.length - 1) layers.raiseToTop(this.overlay);
      const near = nearbyAirports(lat, lon, 35000);
      const keep = new Set(near.map((a) => a.ident));
      for (const [id, v] of this.visuals) {
        if (!keep.has(id)) {
          v.ground.forEach((g) => this.scene.groundPrimitives.remove(g));
          this.scene.primitives.remove(v.lights);
          this.scene.primitives.remove(v.papiLights);
          this.labels.remove(v.label);
          this.visuals.delete(id);
        }
      }
      for (const a of near) if (!this.visuals.has(a.ident)) this.build(a);
    }
    // PAPI lights change colour with the viewer's glide path angle.
    {
      for (const v of this.visuals.values()) {
        for (const papi of v.papis) {
          const d = Cesium.Cartesian3.distance(eye, papi.thr);
          if (d > 15000) continue;
          const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(papi.thr, new Cesium.Cartesian3());
          const rel = Cesium.Cartesian3.subtract(eye, papi.thr, new Cesium.Cartesian3());
          const angle = Math.asin(Cesium.Cartesian3.dot(rel, up) / Math.max(1, d)) * RAD;
          papi.points.forEach((p, i) => {
            p.color = angle > papi.angles[i] ? Cesium.Color.WHITE : Cesium.Color.RED;
          });
        }
      }
    }
  }

  private build(a: Airport): void {
    const lights = new Cesium.PointPrimitiveCollection();
    const papiLights = new Cesium.PointPrimitiveCollection();
    lights.show = this.nightVisible;
    const lightPositions: { lat: number; lon: number; color: Cesium.Color; size: number; papi?: { group: number; index: number } }[] = [];
    const papis: AirportVisual['papis'] = [];
    const papiGroups: { lat: number; lon: number }[] = [];

    for (const rwy of a.runways) {
      const len = distance(rwy.le.lat, rwy.le.lon, rwy.he.lat, rwy.he.lon);
      if (len < 200) continue;
      const hdg = bearing(rwy.le.lat, rwy.le.lon, rwy.he.lat, rwy.he.lon);
      const width = Math.max(15, rwy.widthFt * FT);
      const pt = (u: number, v: number) => {
        const p = destination(rwy.le.lat, rwy.le.lon, hdg, u);
        return destination(p.lat, p.lon, hdg + 90, v);
      };
      if (!rwy.hard) continue;
      const leDisp = rwy.le.displacedFt * FT;
      const heDisp = rwy.he.displacedFt * FT;
      const start = leDisp + 120, end = len - heDisp - 120;

      // Lights.
      const edge = (u: number, side: number, color: Cesium.Color) => {
        const p = pt(u, side * (width / 2 + 1));
        lightPositions.push({ lat: p.lat, lon: p.lon, color, size: 5 });
      };
      for (let u = 0; u <= len; u += 60) {
        const yellow = u > len - 600 ? Cesium.Color.fromCssColorString('#ffd36b') : Cesium.Color.fromCssColorString('#fff7e0');
        edge(u, 1, yellow);
        edge(u, -1, u < 600 ? Cesium.Color.fromCssColorString('#ffd36b') : Cesium.Color.fromCssColorString('#fff7e0'));
      }
      for (let v = -width / 2; v <= width / 2; v += 3) {
        const a1 = pt(leDisp - 1, v), a2 = pt(len - heDisp + 1, v);
        lightPositions.push({ lat: a1.lat, lon: a1.lon, color: Cesium.Color.LIME, size: 6 });
        lightPositions.push({ lat: a2.lat, lon: a2.lon, color: Cesium.Color.LIME, size: 6 });
        const e1 = pt(-1, v), e2 = pt(len + 1, v);
        lightPositions.push({ lat: e1.lat, lon: e1.lon, color: Cesium.Color.RED, size: 5 });
        lightPositions.push({ lat: e2.lat, lon: e2.lon, color: Cesium.Color.RED, size: 5 });
      }
      for (let u = start; u < end; u += 30) {
        const p = pt(u, 0);
        lightPositions.push({ lat: p.lat, lon: p.lon, color: Cesium.Color.WHITE.withAlpha(0.8), size: 3 });
      }
      // Approach lights (simplified ALS) and PAPI for both ends of long lit runways.
      if (len > 1500) {
        for (const fromLe of [true, false]) {
          const sign = fromLe ? 1 : -1;
          const base = fromLe ? leDisp : len - heDisp;
          for (let d = 60; d <= 900; d += 60) {
            for (let v = -4; v <= 4; v += 2) {
              const p = pt(base - sign * d, v);
              lightPositions.push({ lat: p.lat, lon: p.lon, color: Cesium.Color.WHITE, size: d % 300 === 0 ? 7 : 5 });
            }
          }
          const group = papiGroups.length;
          const ref = pt(base + sign * 300, 0);
          papiGroups.push(ref);
          for (let i = 0; i < 4; i++) {
            const p = pt(base + sign * 300, (fromLe ? -1 : 1) * (width / 2 + 15 + i * 9));
            lightPositions.push({ lat: p.lat, lon: p.lon, color: Cesium.Color.RED, size: 8, papi: { group, index: i } });
          }
        }
      }
    }

    // Runway surfaces and markings are drawn by the runway imagery overlay (lit, shadowed, and
    // draped exactly on the flattened terrain at every level of detail).
    const ground: Cesium.GroundPrimitive[] = [];

    const label = this.labels.add({
      position: Cesium.Cartesian3.fromDegrees(a.lon, a.lat, a.elevFt * FT + 120),
      text: a.ident,
      font: '600 15px Inter, system-ui, sans-serif',
      fillColor: Cesium.Color.fromCssColorString('#e8f4ff'),
      outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(3000, 60000),
      scaleByDistance: new Cesium.NearFarScalar(3000, 1.1, 60000, 0.7),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    const visual: AirportVisual = { ground, lights, papiLights, papis, label };
    this.visuals.set(a.ident, visual);
    this.scene.primitives.add(lights);
    this.scene.primitives.add(papiLights);

    // Place lights on the terrain once heights are known.
    const cartos = lightPositions.map((l) => Cesium.Cartographic.fromDegrees(l.lon, l.lat));
    const refs = papiGroups.map((g) => Cesium.Cartographic.fromDegrees(g.lon, g.lat));
    Cesium.sampleTerrain(this.terrain(), 13, [...cartos, ...refs])
      .catch(() => [...cartos, ...refs].map((c) => ((c.height = a.elevFt * FT), c)))
      .then(async (res) => {
        if (!this.visuals.has(a.ident)) return;
        const fallback = a.elevFt * FT;
        for (const c of res) if (!Number.isFinite(c.height)) c.height = fallback;
        // Lights on and around runways sit on the flattened runway surface, not the coarse mesh.
        if (runwayFlattener.ready) {
          const near = runwayFlattener.query(a.lon - 0.1, a.lat - 0.1, a.lon + 0.1, a.lat + 0.1);
          await runwayFlattener.resolve(near);
          if (!this.visuals.has(a.ident)) return;
          for (const c of res) c.height = runwayFlattener.apply(c.longitude * RAD, c.latitude * RAD, c.height, near);
        }
        const groupPts: Cesium.PointPrimitive[][] = papiGroups.map(() => []);
        lightPositions.forEach((l, i) => {
          const c = res[i];
          const p = (l.papi ? papiLights : lights).add({
            position: Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, c.height + 0.6),
            color: l.color,
            pixelSize: l.size,
            scaleByDistance: new Cesium.NearFarScalar(300, 1.4, 20000, 0.35),
            translucencyByDistance: new Cesium.NearFarScalar(20000, 1, 40000, 0),
          });
          if (l.papi) groupPts[l.papi.group][l.papi.index] = p;
        });
        papiGroups.forEach((_, g) => {
          const c = res[lightPositions.length + g];
          papis.push({
            points: groupPts[g],
            thr: Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, c.height + 2),
            // Index 0 is the light nearest the runway: on a 3° path the two inner lights show red.
            angles: [3.5, 3.17, 2.83, 2.5],
          });
        });
      });
  }
}
