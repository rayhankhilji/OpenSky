import { bearing, distance, nearbyAirports } from '../world/airports';
import type { Telemetry } from '../sim/flightModel';

export interface Traffic {
  callsign: string;
  lat: number;
  lon: number;
  altFt: number;
  heading: number;
}

const RANGES_NM = [2, 5, 10, 20, 40, 80, 160];
const NM = 1852;

export class NavDisplay {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private size = 260;
  rangeIndex = 2;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'nd';
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.size * dpr;
    this.canvas.height = this.size * dpr;
    this.canvas.style.width = `${this.size}px`;
    this.canvas.style.height = `${this.size}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.canvas.title = 'Navigation display - click or press N to change range';
    this.canvas.addEventListener('click', () => this.cycleRange());
  }

  cycleRange(): number {
    this.rangeIndex = (this.rangeIndex + 1) % RANGES_NM.length;
    return RANGES_NM[this.rangeIndex];
  }

  draw(t: Telemetry, lat: number, lon: number, traffic: Traffic[]): void {
    const ctx = this.ctx;
    const S = this.size;
    const cx = S / 2, cy = S * 0.62;
    const R = S * 0.52;
    const rangeNm = RANGES_NM[this.rangeIndex];
    const pxPerM = R / (rangeNm * NM);
    const up = t.track; // track-up
    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, S, S, 14);
    ctx.clip();
    ctx.fillStyle = 'rgba(6,10,18,0.88)';
    ctx.fillRect(0, 0, S, S);

    const toXY = (la: number, lo: number) => {
      const d = distance(lat, lon, la, lo);
      const b = ((bearing(lat, lon, la, lo) - up) * Math.PI) / 180;
      return { x: cx + Math.sin(b) * d * pxPerM, y: cy - Math.cos(b) * d * pxPerM, d };
    };

    // Range rings and compass arc.
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    for (const f of [0.5, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    for (let d = 0; d < 360; d += 10) {
      const a = ((d - up) * Math.PI) / 180;
      const l = d % 30 === 0 ? 9 : 5;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * R, cy - Math.cos(a) * R);
      ctx.lineTo(cx + Math.sin(a) * (R - l), cy - Math.cos(a) * (R - l));
      ctx.stroke();
      if (d % 30 === 0) {
        const lbl = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d / 10);
        ctx.fillText(lbl, cx + Math.sin(a) * (R - 18), cy - Math.cos(a) * (R - 18) + 4);
      }
    }

    // Airports.
    const aps = nearbyAirports(lat, lon, rangeNm * NM * 1.3);
    for (const ap of aps) {
      if (rangeNm > 40 && ap.type === 2) continue;
      for (const r of ap.runways) {
        const a = toXY(r.le.lat, r.le.lon);
        const b = toXY(r.he.lat, r.he.lon);
        ctx.strokeStyle = r.hard ? '#e8eef7' : '#7fae6a';
        ctx.lineWidth = rangeNm <= 10 ? 3 : 2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const p = toXY(ap.lat, ap.lon);
      if (rangeNm <= 40 || ap.type === 0) {
        ctx.fillStyle = ap.type === 0 ? '#4ee6ff' : '#9fb4c8';
        ctx.font = '600 10px ui-monospace, Menlo, monospace';
        ctx.fillText(ap.ident, p.x, p.y - 7);
      }
    }

    // Traffic.
    for (const tr of traffic) {
      const p = toXY(tr.lat, tr.lon);
      if (p.d > rangeNm * NM * 1.3) continue;
      const rel = Math.round((tr.altFt - t.altitude * 3.28084) / 100);
      const close = Math.abs(rel) < 10 && p.d < 5 * NM;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(((tr.heading - up) * Math.PI) / 180);
      ctx.fillStyle = close ? '#ffb238' : '#ff5af0';
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(5, 6);
      ctx.lineTo(0, 3);
      ctx.lineTo(-5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = close ? '#ffb238' : '#ff9cf5';
      ctx.font = '600 10px ui-monospace, Menlo, monospace';
      ctx.fillText(`${tr.callsign} ${rel >= 0 ? '+' : ''}${rel}`, p.x, p.y + 17);
    }

    // Own aircraft and heading line.
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([4, 4]);
    const ha = ((t.heading - up) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(ha) * R, cy - Math.cos(ha) * R);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffe14a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx + 8, cy + 8);
    ctx.lineTo(cx, cy + 4);
    ctx.lineTo(cx - 8, cy + 8);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#4ee6ff';
    ctx.textAlign = 'left';
    ctx.font = '700 11px ui-monospace, Menlo, monospace';
    ctx.fillText(`TRK ${String(Math.round(t.track) % 360).padStart(3, '0')}`, 8, 16);
    ctx.textAlign = 'right';
    ctx.fillText(`${rangeNm} NM`, S - 8, 16);
    ctx.fillText(`GS ${Math.round(t.groundSpeed / 0.514444)}`, S - 8, S - 8);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(`${traffic.length} traffic`, 8, S - 8);
    ctx.restore();
  }
}
