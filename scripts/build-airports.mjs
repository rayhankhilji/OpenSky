#!/usr/bin/env node
// Builds client/public/data/airports.json from the public-domain OurAirports dataset
// (https://ourairports.com/data/). Run with: npm run data:airports
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://davidmegginson.github.io/ourairports-data';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'client', 'public', 'data', 'airports.json');

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const HARD = /^(asp|asph|asphalt|con|conc|concrete|pem|bit|bitumen|tar|paved|pav|hard|cop|com|asp-con|con-asp|mac|bit-con)/i;
const WATER = /water/i;
function surfaceCode(s) {
  if (!s) return 1;
  if (WATER.test(s)) return 2;
  if (HARD.test(s.trim())) return 0;
  return 1;
}

async function get(name) {
  const res = await fetch(`${BASE}/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return parseCsv(await res.text());
}

const num = (v) => (v === '' || v === undefined ? NaN : Number(v));
const r6 = (v) => Math.round(v * 1e6) / 1e6;

const [airports, runways] = await Promise.all([get('airports.csv'), get('runways.csv')]);
const byId = new Map();
for (const a of airports) {
  if (!['large_airport', 'medium_airport', 'small_airport'].includes(a.type)) continue;
  byId.set(a.id, { a, rwys: [] });
}
for (const r of runways) {
  const entry = byId.get(r.airport_ref);
  if (!entry || r.closed === '1') continue;
  const la = num(r.le_latitude_deg), lo = num(r.le_longitude_deg);
  const ha = num(r.he_latitude_deg), ho = num(r.he_longitude_deg);
  const len = num(r.length_ft), wid = num(r.width_ft);
  if (![la, lo, ha, ho, len].every(Number.isFinite) || len < 1000) continue;
  const surf = surfaceCode(r.surface);
  if (surf === 2) continue;
  // Small airports are only included when they have a hard-surface runway of at least 2500 ft.
  if (entry.a.type === 'small_airport' && (surf !== 0 || len < 2500)) continue;
  entry.rwys.push([
    r.le_ident, r6(la), r6(lo), r.he_ident, r6(ha), r6(ho),
    Math.round(len), Math.round(Number.isFinite(wid) && wid > 0 ? wid : len > 6000 ? 150 : 75),
    surf, r.lighted === '1' ? 1 : 0,
    Math.round(num(r.le_displaced_threshold_ft) || 0), Math.round(num(r.he_displaced_threshold_ft) || 0),
  ]);
}
const TYPE = { large_airport: 0, medium_airport: 1, small_airport: 2 };
const out = [];
for (const { a, rwys } of byId.values()) {
  if (!rwys.length) continue;
  out.push([
    a.ident, a.name, a.municipality || '', a.iso_country || '', r6(num(a.latitude_deg)), r6(num(a.longitude_deg)),
    Math.round(num(a.elevation_ft) || 0), TYPE[a.type], a.iata_code || '', rwys,
  ]);
}
out.sort((x, y) => x[7] - y[7] || x[0].localeCompare(y[0]));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  source: 'OurAirports (public domain) - https://ourairports.com/data/',
  format: 'ident,name,city,country,lat,lon,elevFt,type(0=large,1=medium,2=small),iata,runways[leIdent,leLat,leLon,heIdent,heLat,heLon,lengthFt,widthFt,surface(0=hard,1=soft),lighted,leDispFt,heDispFt]',
  generated: new Date().toISOString().slice(0, 10),
  airports: out,
}));
const counts = out.reduce((m, a) => ((m[a[7]] = (m[a[7]] || 0) + 1), m), {});
console.log(`Wrote ${out.length} airports (${JSON.stringify(counts)}) to ${OUT}`);
