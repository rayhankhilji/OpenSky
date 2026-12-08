import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';

const FT_PER_M = 3.28084;
const C = {
  sky: '#2f6fb6',
  skyTop: '#1d4f8f',
  ground: '#7a4f2a',
  groundBot: '#5a3518',
  white: '#f4f7fb',
  tape: 'rgba(30,34,44,0.82)',
  amber: '#ffb238',
  magenta: '#ff5af0',
  green: '#36e07a',
  cyan: '#4ee6ff',
  red: '#ff3b3b',
  yellow: '#ffe14a',
};

export class PrimaryFlightDisplay {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private w = 392;
  private h = 310;
  private iasHist: { t: number; v: number }[] = [];

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pfd';
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(t: Telemetry, def: AircraftDef, ap: AutopilotState, now: number): void {
    const ctx = this.ctx;
    const { w, h } = this;
    ctx.clearRect(0, 0, w, h);
    // Speed trend over the last second.
    this.iasHist.push({ t: now, v: t.ias });
    while (this.iasHist.length > 2 && now - this.iasHist[0].t > 1000) this.iasHist.shift();
    const h0 = this.iasHist[0];
    const trend = now - h0.t > 200 ? ((t.ias - h0.v) / (now - h0.t)) * 1000 * 10 : 0; // kt in 10 s

    const ax = 70, ay = 24, aw = 230, ah = 222;
    this.attitude(t, ax, ay, aw, ah, ap);
    this.speedTape(t, def, ap, trend, 4, ay, 62, ah);
    this.altTape(t, ap, ax + aw + 6, ay, 62, ah);
    this.vsi(t, ap, ax + aw + 70, ay + 20, 14, ah - 40);
    this.headingTape(t, ap, ax, ay + ah + 6, aw, 34);
    this.fma(t, ap, 0, 0, w, 20);
    // Bottom info line.
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = C.green;
    ctx.fillText(`M${t.mach.toFixed(2).slice(1)}`, 6, h - 30);
    ctx.fillStyle = Math.abs(t.gLoad) > def.maxG * 0.85 ? C.amber : C.white;
    ctx.fillText(`G ${t.gLoad.toFixed(1)}`, 6, h - 16);
    ctx.fillStyle = C.white;
    ctx.fillText(`GS ${Math.round(t.groundSpeed / 0.514444)}`, 6, h - 2);
    ctx.textAlign = 'right';
    ctx.fillText(`AoA ${t.alpha.toFixed(1)}°`, w - 4, h - 16);
    ctx.fillText(`TRK ${String(Math.round(t.track) % 360).padStart(3, '0')}`, w - 4, h - 2);
  }

  private fma(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(10,12,18,0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    const cols = [
      ap.engaged && ap.spdMode ? `SPD ${ap.speed}` : t.autothrottle ? 'A/THR' : 'MAN THR',
      ap.engaged && ap.hdgMode ? `HDG ${String(Math.round(ap.heading)).padStart(3, '0')}` : t.fbwActive ? 'NORMAL' : 'DIRECT',
      ap.engaged && ap.vsMode ? `V/S ${Math.round(ap.vs * 196.85)}` : ap.engaged && ap.altMode ? `ALT ${Math.round((ap.altitude * FT_PER_M) / 10) * 10}` : '',
      ap.engaged ? 'AP1' : '',
    ];
    cols.forEach((c, i) => {
      ctx.fillStyle = i === 3 ? C.white : ap.engaged ? C.green : C.cyan;
      ctx.fillText(c, x + (w / 4) * (i + 0.5), y + 14);
    });
  }

  private attitude(t: Telemetry, x: number, y: number, w: number, h: number, ap: AutopilotState): void {
    const ctx = this.ctx;
    const cx = x + w / 2, cy = y + h / 2;
    const ppd = 4.2; // pixels per degree of pitch
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate((-t.bank * Math.PI) / 180);
    const off = t.pitch * ppd;
    const R = 600;
    const sky = ctx.createLinearGradient(0, -R + off, 0, off);
    sky.addColorStop(0, C.skyTop);
    sky.addColorStop(1, C.sky);
    ctx.fillStyle = sky;
    ctx.fillRect(-R, -R + off, 2 * R, R);
    const gr = ctx.createLinearGradient(0, off, 0, off + R);
    gr.addColorStop(0, C.ground);
    gr.addColorStop(1, C.groundBot);
    ctx.fillStyle = gr;
    ctx.fillRect(-R, off, 2 * R, R);
    ctx.strokeStyle = C.white;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-R, off);
    ctx.lineTo(R, off);
    ctx.stroke();
    // Pitch ladder.
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = C.white;
    ctx.lineWidth = 1.5;
    for (let p = -90; p <= 90; p += 2.5) {
      if (p === 0) continue;
      const yy = off - p * ppd;
      if (Math.abs(yy) > h * 0.42) continue;
      const major = p % 10 === 0;
      const mid = p % 5 === 0;
      const len = major ? 34 : mid ? 18 : 8;
      ctx.beginPath();
      ctx.moveTo(-len, yy);
      ctx.lineTo(len, yy);
      ctx.stroke();
      if (major) {
        ctx.textAlign = 'right';
        ctx.fillText(String(Math.abs(p)), -len - 4, yy + 3.5);
        ctx.textAlign = 'left';
        ctx.fillText(String(Math.abs(p)), len + 4, yy + 3.5);
      }
    }
    ctx.restore();

    // Bank scale.
    ctx.save();
    ctx.translate(cx, cy);
    const r = h * 0.44;
    ctx.strokeStyle = C.white;
    ctx.fillStyle = C.white;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r, (-150 * Math.PI) / 180, (-30 * Math.PI) / 180);
    ctx.stroke();
    for (const b of [-60, -45, -30, -20, -10, 10, 20, 30, 45, 60]) {
      const a = ((b - 90) * Math.PI) / 180;
      const l = Math.abs(b) % 30 === 0 ? 10 : 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.lineTo(Math.cos(a) * (r + l), Math.sin(a) * (r + l));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(-6, -r - 9);
    ctx.lineTo(6, -r - 9);
    ctx.closePath();
    ctx.fill();
    // Bank pointer + slip indicator.
    ctx.rotate((-t.bank * Math.PI) / 180);
    ctx.fillStyle = Math.abs(t.bank) > 35 ? C.amber : C.yellow;
    ctx.beginPath();
    ctx.moveTo(0, -r + 1);
    ctx.lineTo(-7, -r + 11);
    ctx.lineTo(7, -r + 11);
    ctx.closePath();
    ctx.fill();
    const slip = Math.max(-12, Math.min(12, -t.beta * 1.5));
    ctx.fillRect(-7 + slip, -r + 13, 14, 4);
    ctx.restore();

    // Flight path vector.
    if (!t.onGround && t.tas > 15) {
      const fx = cx + Math.max(-w / 2 + 20, Math.min(w / 2 - 20, (((t.track - t.heading + 540) % 360) - 180) * ppd));
      const fy = cy - (t.gamma - t.pitch) * ppd;
      ctx.strokeStyle = C.green;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(fx, fy, 6, 0, Math.PI * 2);
      ctx.moveTo(fx - 16, fy);
      ctx.lineTo(fx - 6, fy);
      ctx.moveTo(fx + 6, fy);
      ctx.lineTo(fx + 16, fy);
      ctx.moveTo(fx, fy - 6);
      ctx.lineTo(fx, fy - 12);
      ctx.stroke();
    }

    // Aircraft symbol.
    ctx.fillStyle = '#111';
    ctx.strokeStyle = C.yellow;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 70, cy);
    ctx.lineTo(cx - 28, cy);
    ctx.lineTo(cx - 28, cy + 10);
    ctx.moveTo(cx + 70, cy);
    ctx.lineTo(cx + 28, cy);
    ctx.lineTo(cx + 28, cy + 10);
    ctx.stroke();
    ctx.fillStyle = C.yellow;
    ctx.fillRect(cx - 3, cy - 3, 6, 6);

    // Radio altitude.
    if (t.agl < 2500 * 0.3048 && !t.onGround) {
      ctx.font = '700 14px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = t.agl < 60 ? C.amber : C.green;
      ctx.fillText(String(Math.round((t.agl * FT_PER_M) / 10) * 10), cx, y + h - 10);
    }
    if (ap.engaged) {
      ctx.font = '700 10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = C.green;
      ctx.textAlign = 'left';
      ctx.fillText('AP', x + 8, y + 16);
    }
  }

  private speedTape(t: Telemetry, def: AircraftDef, ap: AutopilotState, trend: number, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    const cy = y + h / 2;
    const ppk = 3.2; // pixels per knot
    ctx.save();
    ctx.fillStyle = C.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const yOf = (kt: number) => cy - (kt - t.ias) * ppk;
    // Coloured bands: stall (red), flap operating range (white), Vne (red).
    const band = (from: number, to: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(x + w - 6, yOf(to), 5, yOf(from) - yOf(to));
    };
    band(0, def.speeds.stall, C.red);
    band(def.speeds.stall, def.speeds.vref * 1.15, 'rgba(255,255,255,0.85)');
    band(def.speeds.vne, def.speeds.vne + 400, C.red);
    ctx.strokeStyle = C.white;
    ctx.fillStyle = C.white;
    ctx.font = '600 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.lineWidth = 1.5;
    const start = Math.floor((t.ias - 45) / 10) * 10;
    for (let k = Math.max(0, start); k < t.ias + 45; k += 5) {
      const yy = yOf(k);
      ctx.beginPath();
      ctx.moveTo(x + w - 14, yy);
      ctx.lineTo(x + w - 7, yy);
      ctx.stroke();
      if (k % 20 === 0) ctx.fillText(String(k), x + w - 17, yy + 4);
    }
    // Trend arrow.
    if (Math.abs(trend) > 2) {
      ctx.strokeStyle = C.green;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + w - 3, cy);
      ctx.lineTo(x + w - 3, yOf(t.ias + trend));
      ctx.stroke();
    }
    // AP speed bug.
    if (ap.engaged && ap.spdMode) {
      ctx.fillStyle = C.magenta;
      const yy = Math.max(y + 4, Math.min(y + h - 4, yOf(ap.speed)));
      ctx.beginPath();
      ctx.moveTo(x + w - 1, yy);
      ctx.lineTo(x + w - 9, yy - 5);
      ctx.lineTo(x + w - 9, yy + 5);
      ctx.fill();
    }
    ctx.restore();
    // Readout.
    this.readout(x - 2, cy, w - 4, String(Math.max(0, Math.round(t.ias))), t.overspeed || t.stallWarning ? C.red : C.white, 'right');
    ctx.font = '700 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = C.cyan;
    ctx.fillText('KT', x + w / 2, y - 3);
  }

  private altTape(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    const cy = y + h / 2;
    const alt = t.altitude * FT_PER_M;
    const ppf = 0.22; // px per foot
    ctx.save();
    ctx.fillStyle = C.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const yOf = (ft: number) => cy - (ft - alt) * ppf;
    ctx.strokeStyle = C.white;
    ctx.fillStyle = C.white;
    ctx.lineWidth = 1.5;
    ctx.font = '600 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    const start = Math.floor((alt - 600) / 100) * 100;
    for (let a = start; a < alt + 600; a += 100) {
      const yy = yOf(a);
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.lineTo(x + (a % 500 === 0 ? 10 : 6), yy);
      ctx.stroke();
      if (a % 200 === 0) ctx.fillText(String(a), x + 13, yy + 4);
    }
    // Ground (amber hatch below terrain elevation).
    const gnd = alt - t.agl * FT_PER_M;
    const gy = yOf(gnd);
    if (gy < y + h) {
      ctx.fillStyle = 'rgba(255,178,56,0.35)';
      ctx.fillRect(x, gy, w, y + h - gy);
    }
    if (ap.engaged && ap.altMode) {
      ctx.fillStyle = C.magenta;
      const yy = Math.max(y + 4, Math.min(y + h - 4, yOf(ap.altitude * FT_PER_M)));
      ctx.fillRect(x, yy - 6, 5, 12);
    }
    ctx.restore();
    this.readout(x + 2, cy, w + 6, String(Math.round(alt)), C.white, 'left');
    ctx.font = '700 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = C.cyan;
    ctx.fillText('FT', x + w / 2, y - 3);
  }

  private vsi(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    const cy = y + h / 2;
    const fpm = t.vs * 196.85;
    const scale = (v: number) => Math.sign(v) * Math.min(1, Math.sqrt(Math.abs(v) / 6000));
    ctx.fillStyle = C.tape;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    for (const v of [-6000, -2000, -1000, -500, 0, 500, 1000, 2000, 6000]) {
      const yy = cy - scale(v) * (h / 2 - 4);
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.lineTo(x + 5, yy);
      ctx.stroke();
    }
    ctx.strokeStyle = Math.abs(fpm) > 6000 ? C.amber : C.green;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + w, cy);
    ctx.lineTo(x + 2, cy - scale(fpm) * (h / 2 - 4));
    ctx.stroke();
    if (ap.engaged && ap.vsMode) {
      ctx.fillStyle = C.magenta;
      ctx.fillRect(x, cy - scale(ap.vs * 196.85) * (h / 2 - 4) - 2, w, 4);
    }
    if (Math.abs(fpm) > 200) {
      ctx.font = '600 10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = C.green;
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(fpm / 100) * 100), x + w / 2 - 6, fpm > 0 ? y - 4 : y + h + 11);
    }
  }

  private headingTape(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number): void {
    const ctx = this.ctx;
    const cx = x + w / 2;
    const ppd = 3.2;
    ctx.save();
    ctx.fillStyle = C.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = C.white;
    ctx.fillStyle = C.white;
    ctx.font = '600 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.lineWidth = 1.5;
    const start = Math.floor((t.heading - 40) / 5) * 5;
    for (let d = start; d < t.heading + 40; d += 5) {
      const xx = cx + (d - t.heading) * ppd;
      const hd = ((d % 360) + 360) % 360;
      ctx.beginPath();
      ctx.moveTo(xx, y);
      ctx.lineTo(xx, y + (hd % 10 === 0 ? 9 : 5));
      ctx.stroke();
      if (hd % 30 === 0) {
        const lbl = hd === 0 ? 'N' : hd === 90 ? 'E' : hd === 180 ? 'S' : hd === 270 ? 'W' : String(hd / 10);
        ctx.fillText(lbl, xx, y + 22);
      }
    }
    if (ap.engaged && ap.hdgMode) {
      let d = ((ap.heading - t.heading + 540) % 360) - 180;
      d = Math.max(-36, Math.min(36, d));
      ctx.fillStyle = C.magenta;
      ctx.fillRect(cx + d * ppd - 5, y, 10, 5);
    }
    // Track diamond.
    const tr = ((t.track - t.heading + 540) % 360) - 180;
    ctx.strokeStyle = C.green;
    ctx.beginPath();
    const tx = cx + Math.max(-36, Math.min(36, tr)) * ppd;
    ctx.moveTo(tx, y + 2);
    ctx.lineTo(tx + 4, y + 7);
    ctx.lineTo(tx, y + 12);
    ctx.lineTo(tx - 4, y + 7);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = C.yellow;
    ctx.beginPath();
    ctx.moveTo(cx, y + 1);
    ctx.lineTo(cx - 5, y - 6);
    ctx.lineTo(cx + 5, y - 6);
    ctx.fill();
    ctx.font = '700 11px ui-monospace, Menlo, monospace';
    ctx.fillStyle = C.white;
    ctx.textAlign = 'center';
    ctx.fillText(String(Math.round(t.heading) % 360).padStart(3, '0') + '°', cx, y + h - 1);
  }

  private readout(x: number, cy: number, w: number, text: string, color: string, align: 'left' | 'right'): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#05070b';
    ctx.strokeStyle = C.white;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x, cy - 12, w, 24, 4);
    ctx.fill();
    ctx.stroke();
    ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(text, align === 'right' ? x + w - 6 : x + 6, cy + 5);
  }
}
