// Navigation display in the style of a modern airliner ND (heading-up ARC mode): compass arc with
// lubber line, track diamond and selected-heading bug, range arcs, airports and runways, TCAS-style
// traffic with relative altitude, ground speed / true airspeed and the nearest airport's bearing and
// distance.
//
//   new NavDisplay(parentElement)                         // DOM panel, 260x260 CSS px, click cycles range
//   new NavDisplay(null, { width: 512, height: 512 })     // offscreen canvas for cockpit screens
//   nd.draw(tel, lat, lon, traffic[, apHeading])
//
// `cycleRange()` / `rangeIndex` are shared by both modes.

import { bearing, distance, nearbyAirports } from '../world/airports';
import type { Telemetry } from '../sim/flightModel';
import { AV, AVIONICS_FONT } from './pfd';

export interface Traffic {
  callsign: string;
  lat: number;
  lon: number;
  altFt: number;
  heading: number;
}

export interface NdOptions {
  width?: number;
  height?: number;
  pixelScale?: number;
  canvas?: HTMLCanvasElement;
  opaque?: boolean;
}

const RANGES_NM = [2, 5, 10, 20, 40, 80, 160];
const NM = 1852;

export class NavDisplay {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private w: number;
  private h: number;
  private dom: boolean;
  private opaque: boolean;
  rangeIndex = 2;

  constructor(parent: HTMLElement | null, opts: NdOptions = {}) {
    this.dom = !!parent && !opts.canvas;
    this.w = opts.width ?? (this.dom ? 260 : 512);
    this.h = opts.height ?? (this.dom ? 260 : 512);
    this.opaque = opts.opaque ?? !this.dom;
    this.canvas = opts.canvas ?? document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d')!;
    const k = this.dom ? Math.min(2.5, window.devicePixelRatio || 1) : (opts.pixelScale ?? 1);
    this.canvas.width = Math.round(this.w * k);
    this.canvas.height = Math.round(this.h * k);
    this.ctx.setTransform(k, 0, 0, k, 0, 0);
    if (this.dom) {
      this.canvas.className = 'nd';
      this.canvas.style.width = `${this.w}px`;
      this.canvas.style.height = `${this.h}px`;
      this.canvas.title = 'Navigation display - click or press N to change range';
      this.canvas.addEventListener('click', () => this.cycleRange());
      parent!.appendChild(this.canvas);
    }
  }

  cycleRange(): number {
    this.rangeIndex = (this.rangeIndex + 1) % RANGES_NM.length;
    return RANGES_NM[this.rangeIndex];
  }

  draw(t: Telemetry, lat: number, lon: number, traffic: Traffic[], selHeading?: number): void {
    const ctx = this.ctx;
    const { w: W, h: H } = this;
    const u = Math.min(W, H) / 500;
    const cx = W / 2, cy = H * 0.8;
    const R = H * 0.62;
    const rangeNm = RANGES_NM[this.rangeIndex];
    const pxPerM = R / (rangeNm * NM);
    const up = t.heading; // heading-up
    const rad = (d: number) => (d * Math.PI) / 180;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (this.opaque) {
      ctx.fillStyle = AV.bg;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.beginPath();
      ctx.roundRect(0, 0, W, H, 14 * u);
      ctx.clip();
      ctx.fillStyle = 'rgba(0,0,0,0.88)';
      ctx.fillRect(0, 0, W, H);
    }
    const text = (s: string, x: number, y: number, px: number, color: string, align: CanvasTextAlign = 'center', weight = 600) => {
      ctx.font = `${weight} ${px}px ${AVIONICS_FONT}`;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(s, x, y);
    };
    const toXY = (la: number, lo: number) => {
      const d = distance(lat, lon, la, lo);
      const b = rad(bearing(lat, lon, la, lo) - up);
      return { x: cx + Math.sin(b) * d * pxPerM, y: cy - Math.cos(b) * d * pxPerM, d };
    };

    // Map content is clipped to the compass arc sector.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, rad(-90 - 62), rad(-90 + 62));
    ctx.lineTo(cx + Math.cos(rad(-28)) * R, H);
    ctx.lineTo(cx - Math.cos(rad(-28)) * R, H);
    ctx.closePath();
    ctx.rect(0, cy - 10 * u, W, H);
    ctx.clip();

    // Range arcs (dashed) with labels.
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.4 * u;
    ctx.setLineDash([6 * u, 8 * u]);
    for (const f of [0.25, 0.5, 0.75]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * f, rad(-90 - 60), rad(-90 + 60));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const f of [0.5]) {
      const lx = cx + Math.cos(rad(-90 - 50)) * R * f, ly = cy + Math.sin(rad(-90 - 50)) * R * f;
      text(String(Math.round(rangeNm * f * 10) / 10), lx - 4 * u, ly, 15 * u, AV.cyan, 'right');
    }

    // Airports & runways.
    const aps = nearbyAirports(lat, lon, rangeNm * NM * 1.6);
    let nearest: { ident: string; d: number; b: number } | null = null;
    for (const ap of aps) {
      if (rangeNm > 40 && ap.type === 2) continue;
      const p = toXY(ap.lat, ap.lon);
      if (!nearest || p.d < nearest.d) nearest = { ident: ap.ident, d: p.d, b: bearing(lat, lon, ap.lat, ap.lon) };
      if (rangeNm <= 20) {
        for (const r of ap.runways) {
          const a = toXY(r.le.lat, r.le.lon);
          const b = toXY(r.he.lat, r.he.lon);
          ctx.strokeStyle = AV.white;
          ctx.lineWidth = (rangeNm <= 5 ? 4 : 2.5) * u;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      if (rangeNm <= 40 || ap.type === 0) {
        star(ctx, p.x, p.y, 7 * u, AV.magenta, 1.8 * u);
        text(ap.ident, p.x + 10 * u, p.y + 16 * u, 15 * u, AV.magenta, 'left');
      }
    }

    // Traffic (TCAS symbology).
    for (const tr of traffic) {
      const p = toXY(tr.lat, tr.lon);
      if (p.d > rangeNm * NM * 1.3) continue;
      const rel = Math.round((tr.altFt - t.altitude * 3.28084) / 100);
      const close = Math.abs(rel) < 10 && p.d < 3 * NM;
      const ta = Math.abs(rel) < 20 && p.d < 6 * NM;
      const col = close ? AV.red : ta ? AV.amber : AV.white;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.fillStyle = col;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.8 * u;
      const s = 7 * u;
      ctx.beginPath();
      if (close) ctx.rect(-s * 0.8, -s * 0.8, s * 1.6, s * 1.6);
      else if (ta) ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
      else {
        ctx.moveTo(0, -s);
        ctx.lineTo(s, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s, 0);
        ctx.closePath();
      }
      if (close || ta) ctx.fill();
      else ctx.stroke();
      ctx.restore();
      text(`${rel >= 0 ? '+' : '-'}${String(Math.abs(rel)).padStart(2, '0')}`, p.x, rel >= 0 ? p.y - 11 * u : p.y + 22 * u, 14 * u, col);
      text(tr.callsign, p.x + 12 * u, p.y + 5 * u, 12 * u, 'rgba(255,255,255,0.7)', 'left', 500);
    }
    ctx.restore();

    // Compass arc.
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(cx, cy, R, rad(-90 - 60), rad(-90 + 60));
    ctx.stroke();
    for (let d = 0; d < 360; d += 5) {
      const rel = ((d - up + 540) % 360) - 180;
      if (Math.abs(rel) > 60) continue;
      const a = rad(rel - 90);
      const l = (d % 10 === 0 ? 16 : 9) * u;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.lineTo(cx + Math.cos(a) * (R - l), cy + Math.sin(a) * (R - l));
      ctx.stroke();
      if (d % 10 === 0) {
        ctx.save();
        ctx.translate(cx + Math.cos(a) * (R - 32 * u), cy + Math.sin(a) * (R - 32 * u));
        ctx.rotate(rad(rel));
        text(String(d / 10), 0, 7 * u, (d % 30 === 0 ? 22 : 17) * u, AV.white);
        ctx.restore();
      }
    }
    // Track diamond.
    const trRel = ((t.track - up + 540) % 360) - 180;
    if (Math.abs(trRel) < 60 && t.groundSpeed > 2) {
      const a = rad(trRel - 90);
      ctx.save();
      ctx.translate(cx + Math.cos(a) * (R + 9 * u), cy + Math.sin(a) * (R + 9 * u));
      ctx.rotate(rad(trRel));
      ctx.strokeStyle = AV.green;
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.moveTo(0, -8 * u);
      ctx.lineTo(6 * u, 0);
      ctx.lineTo(0, 8 * u);
      ctx.lineTo(-6 * u, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      // Track line.
      ctx.strokeStyle = 'rgba(44,255,90,0.6)';
      ctx.setLineDash([4 * u, 6 * u]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Selected heading.
    if (selHeading !== undefined) {
      const rel = ((selHeading - up + 540) % 360) - 180;
      if (Math.abs(rel) < 60) {
        const a = rad(rel - 90);
        ctx.save();
        ctx.translate(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.rotate(rad(rel));
        ctx.fillStyle = AV.cyan;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-8 * u, -13 * u);
        ctx.lineTo(8 * u, -13 * u);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else text(String(Math.round(selHeading) % 360).padStart(3, '0'), rel < 0 ? 40 * u : W - 40 * u, cy - R * 0.62, 18 * u, AV.cyan);
    }
    // Lubber line.
    ctx.fillStyle = AV.yellow;
    ctx.fillRect(cx - 2 * u, cy - R - 22 * u, 4 * u, 26 * u);
    // Own aircraft.
    ctx.strokeStyle = AV.yellow;
    ctx.lineWidth = 4 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 18 * u);
    ctx.lineTo(cx, cy + 22 * u);
    ctx.moveTo(cx - 20 * u, cy - 2 * u);
    ctx.lineTo(cx + 20 * u, cy - 2 * u);
    ctx.moveTo(cx - 8 * u, cy + 18 * u);
    ctx.lineTo(cx + 8 * u, cy + 18 * u);
    ctx.stroke();
    ctx.lineCap = 'butt';

    // Data fields.
    const gs = Math.round(t.groundSpeed / 0.514444);
    const tas = Math.round(t.tas / 0.514444);
    text('GS', 10 * u, 26 * u, 16 * u, AV.white, 'left');
    text(String(gs), 40 * u, 26 * u, 21 * u, AV.green, 'left', 700);
    text('TAS', 98 * u, 26 * u, 16 * u, AV.white, 'left');
    text(String(tas), 136 * u, 26 * u, 21 * u, AV.green, 'left', 700);
    // Wind estimate from drift (track vs heading).
    const drift = ((t.track - t.heading + 540) % 360) - 180;
    if (t.tas > 25 && !t.onGround) {
      text(`${drift >= 0 ? 'R' : 'L'}${Math.abs(drift).toFixed(0)}°`, 10 * u, 50 * u, 16 * u, AV.green, 'left');
    }
    if (nearest) {
      text(nearest.ident, W - 10 * u, 26 * u, 19 * u, AV.white, 'right', 700);
      text(`${String(Math.round(nearest.b) % 360).padStart(3, '0')}°`, W - 10 * u, 50 * u, 18 * u, AV.green, 'right');
      text(`${(nearest.d / NM).toFixed(nearest.d < 10 * NM ? 1 : 0)} NM`, W - 10 * u, 74 * u, 18 * u, AV.green, 'right');
    }
    text(`${rangeNm} NM`, W - 10 * u, H - 12 * u, 16 * u, AV.cyan, 'right');
    text(`HDG ${String(Math.round(t.heading) % 360).padStart(3, '0')}`, 10 * u, H - 12 * u, 16 * u, AV.green, 'left');
    if (traffic.length) text(`TFC ${traffic.length}`, 10 * u, H - 36 * u, 14 * u, AV.white, 'left', 500);
    ctx.restore();
  }
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, lw: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 4;
    ctx.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.stroke();
}
