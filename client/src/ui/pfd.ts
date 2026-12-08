// Primary flight display in the style of a modern airliner glass cockpit (Airbus-like layout and
// colour conventions): FMA strip, attitude sphere with pitch ladder and roll scale, speed tape with
// protections and trend vector, altitude tape with drum readout, vertical speed scale and heading
// tape.
//
// Two ways to use it:
//   new PrimaryFlightDisplay(parentElement)                 // DOM panel (HUD overlay), 392x310 CSS px
//   new PrimaryFlightDisplay(null, { width: 512, height: 512 })   // offscreen canvas (cockpit screens)
// then `draw(tel, def, ap, nowMs)` each refresh. `resize()` re-applies devicePixelRatio (DOM mode).
// In offscreen mode `canvas` is a fixed-resolution canvas suitable for a texture; `pixelScale`
// sets its pixel density (default 1 logical px = 1 canvas px).

import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';

const FT_PER_M = 3.28084;
export const AVIONICS_FONT = '"B612", "Roboto Condensed", "Arial Narrow", "Inter", "Helvetica Neue", Arial, sans-serif';
export const AVIONICS_MONO = '"B612 Mono", "Roboto Mono", "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';

export const AV = {
  bg: '#000000',
  sky: '#1d8ee8',
  skyTop: '#0f63b8',
  ground: '#8a5527',
  groundBot: '#5c3416',
  tape: '#4a4f57',
  tapeDark: '#30343a',
  white: '#ffffff',
  grey: '#a9b0b8',
  green: '#2cff5a',
  cyan: '#33e4ff',
  magenta: '#ff52ff',
  amber: '#ffae00',
  yellow: '#ffea00',
  red: '#ff2b2b',
};

export interface PfdOptions {
  /** Logical size (CSS px in DOM mode). */
  width?: number;
  height?: number;
  /** Offscreen only: canvas pixels per logical px. */
  pixelScale?: number;
  /** Draw a canvas you own instead of creating one (offscreen mode). */
  canvas?: HTMLCanvasElement;
  /** Show the small extra readouts (GS, G, AoA) in the corners. Default: true in DOM mode. */
  extras?: boolean;
  /** Draw on an opaque black background (screens) instead of a translucent panel. */
  opaque?: boolean;
}

export class PrimaryFlightDisplay {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private w: number;
  private h: number;
  private dom: boolean;
  private scale: number;
  private extras: boolean;
  private opaque: boolean;
  private iasHist: { t: number; v: number }[] = [];

  constructor(parent: HTMLElement | null, opts: PfdOptions = {}) {
    this.dom = !!parent && !opts.canvas;
    this.w = opts.width ?? (this.dom ? 392 : 512);
    this.h = opts.height ?? (this.dom ? 310 : 512);
    this.scale = opts.pixelScale ?? 1;
    this.extras = opts.extras ?? this.dom;
    this.opaque = opts.opaque ?? !this.dom;
    this.canvas = opts.canvas ?? document.createElement('canvas');
    if (this.dom) {
      this.canvas.className = 'pfd';
      parent!.appendChild(this.canvas);
    }
    this.ctx = this.canvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    const k = this.dom ? Math.min(2.5, window.devicePixelRatio || 1) : this.scale;
    this.canvas.width = Math.round(this.w * k);
    this.canvas.height = Math.round(this.h * k);
    if (this.dom) {
      this.canvas.style.width = `${this.w}px`;
      this.canvas.style.height = `${this.h}px`;
    }
    this.ctx.setTransform(k, 0, 0, k, 0, 0);
  }

  draw(t: Telemetry, def: AircraftDef, ap: AutopilotState, now: number): void {
    const ctx = this.ctx;
    const { w, h } = this;
    ctx.clearRect(0, 0, w, h);
    if (this.opaque) {
      ctx.fillStyle = AV.bg;
      ctx.fillRect(0, 0, w, h);
    }
    // Speed trend: change over the last second projected 10 s ahead.
    this.iasHist.push({ t: now, v: t.ias });
    while (this.iasHist.length > 2 && now - this.iasHist[0].t > 1000) this.iasHist.shift();
    const h0 = this.iasHist[0];
    const trend = now - h0.t > 200 ? ((t.ias - h0.v) / (now - h0.t)) * 1000 * 10 : 0;

    // Layout: everything scales with the height; the attitude area takes the spare width.
    const u = h / 500;
    const fmaH = 62 * u;
    const top = fmaH + 22 * u;
    const hdgH = 54 * u;
    const bottom = h - hdgH - 14 * u;
    const spdW = 78 * u;
    const altW = 74 * u;
    const vsW = 36 * u;
    const gap = 16 * u;
    const side = Math.max(6 * u, (w - (spdW + altW + vsW + gap * 3 + 300 * u)) / 2);
    const spdX = side;
    const attX = spdX + spdW + gap;
    const vsX = w - side - vsW;
    const altX = vsX - altW - 4 * u;
    const attW = altX - gap - attX;
    const attY = top;
    const attH = bottom - top;
    const cy = attY + attH * 0.5;

    this.attitude(t, ap, attX, attY, attW, attH, u);
    this.speedTape(t, def, ap, trend, spdX, attY + 8 * u, spdW, attH - 16 * u, cy, u);
    this.altTape(t, ap, altX, attY + 8 * u, altW, attH - 16 * u, cy, u);
    this.vsi(t, ap, vsX, attY + 24 * u, vsW, attH - 48 * u, u);
    this.headingTape(t, ap, attX + attW * 0.5 - 150 * u, h - hdgH - 4 * u, 300 * u, hdgH, u);
    this.fma(t, def, ap, 0, 0, w, fmaH, u);
    // Mach below the speed tape (green, Airbus convention) when meaningful.
    if (t.mach >= 0.45) this.text(`.${Math.round(t.mach * 1000).toString().padStart(3, '0').slice(0, 3)}`, spdX + spdW * 0.5, h - 26 * u, 22 * u, AV.green, 'center');
    this.text(baroLabel(t), altX + altW * 0.5, h - 26 * u, 18 * u, AV.cyan, 'center');
    if (this.extras) {
      const fs = 15 * u;
      this.text(`GS ${Math.round(t.groundSpeed / 0.514444)}`, 6 * u, h - 8 * u, fs, AV.white, 'left');
      const gc = Math.abs(t.gLoad) > def.maxG * 0.85 ? AV.amber : AV.white;
      this.text(`G ${t.gLoad.toFixed(1)}`, w - 6 * u, h - 30 * u, fs, gc, 'right');
      this.text(`AoA ${t.alpha.toFixed(1)}°`, w - 6 * u, h - 8 * u, fs, AV.white, 'right');
    }
  }

  // ------------------------------------------------------------------------------------------------

  private text(s: string, x: number, y: number, px: number, color: string, align: CanvasTextAlign = 'center', weight = 600, mono = false): void {
    const ctx = this.ctx;
    ctx.font = `${weight} ${px}px ${mono ? AVIONICS_MONO : AVIONICS_FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
  }

  private fma(t: Telemetry, def: AircraftDef, ap: AutopilotState, x: number, y: number, w: number, h: number, u: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = AV.bg;
    ctx.fillRect(x, y, w, h);
    const cols = 5;
    const cw = w / cols;
    ctx.strokeStyle = '#8a9098';
    ctx.lineWidth = 1.5 * u;
    ctx.beginPath();
    for (let i = 1; i < cols; i++) {
      ctx.moveTo(x + cw * i, y + 6 * u);
      ctx.lineTo(x + cw * i, y + h - 6 * u);
    }
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.stroke();
    const on = ap.engaged;
    const fs = Math.min(20 * u, cw / 6.2);
    const row = (i: number, r: number, s: string, c: string, boxed = false) => {
      if (!s) return;
      const cx = x + cw * (i + 0.5);
      const yy = y + (r === 0 ? 24 : 48) * u;
      this.text(s, cx, yy, fs, c, 'center', 600);
      if (boxed) {
        ctx.font = `600 ${fs}px ${AVIONICS_FONT}`;
        const tw = ctx.measureText(s).width;
        ctx.strokeStyle = AV.white;
        ctx.lineWidth = 1.5 * u;
        ctx.strokeRect(cx - tw / 2 - 4 * u, yy - fs * 0.95, tw + 8 * u, fs * 1.25);
      }
    };
    // Column 1: thrust.
    if (on && ap.spdMode) row(0, 0, 'SPEED', AV.green);
    else if (t.autothrottle) row(0, 0, 'SPEED', AV.green);
    else if (def.engine.type === 'jet' && t.throttle > 0.97) row(0, 0, 'MAN TOGA', AV.white, true);
    else if (def.engine.type === 'jet') row(0, 0, 'MAN THR', AV.white, true);
    // Column 2: vertical.
    if (on && ap.vsMode) row(1, 0, `V/S ${fmtVs(ap.vs * 196.85)}`, AV.green);
    else if (on && ap.altMode) {
      const near = Math.abs(t.altitude - ap.altitude) * FT_PER_M < 150;
      row(1, 0, near ? 'ALT' : 'ALT*', AV.green);
    } else if (on) row(1, 0, 'FPA', AV.green);
    if (on && ap.vsMode && ap.altMode) row(1, 1, 'ALT', AV.cyan);
    // Column 3: lateral.
    if (on && ap.hdgMode) row(2, 0, 'HDG', AV.green);
    else if (on) row(2, 0, 'ROLL', AV.green);
    // Column 4: approach capability / law.
    if (def.fbw) row(3, 0, t.fbwActive ? '' : 'DIRECT LAW', AV.amber);
    // Column 5: engagement status.
    if (on) row(4, 0, 'AP1', AV.white);
    row(4, 1, t.autothrottle || (on && ap.spdMode) ? 'A/THR' : '', AV.white);
  }

  private attitude(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number, u: number): void {
    const ctx = this.ctx;
    const cx = x + w / 2, cy = y + h / 2;
    const ppd = h / 46; // px per degree of pitch
    const bank = (t.bank * Math.PI) / 180;
    ctx.save();
    // Clip: rectangle with arched top and bottom.
    const arch = 14 * u;
    ctx.beginPath();
    ctx.moveTo(x, y + arch);
    ctx.quadraticCurveTo(cx, y - arch, x + w, y + arch);
    ctx.lineTo(x + w, y + h - arch);
    ctx.quadraticCurveTo(cx, y + h + arch, x, y + h - arch);
    ctx.closePath();
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-bank);
    const off = t.pitch * ppd;
    const R = Math.hypot(w, h);
    const sky = ctx.createLinearGradient(0, off - h, 0, off);
    sky.addColorStop(0, AV.skyTop);
    sky.addColorStop(1, AV.sky);
    ctx.fillStyle = sky;
    ctx.fillRect(-R, off - R * 2, R * 2, R * 2);
    const gr = ctx.createLinearGradient(0, off, 0, off + h);
    gr.addColorStop(0, AV.ground);
    gr.addColorStop(1, AV.groundBot);
    ctx.fillStyle = gr;
    ctx.fillRect(-R, off, R * 2, R * 2);
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 2.2 * u;
    ctx.beginPath();
    ctx.moveTo(-R, off);
    ctx.lineTo(R, off);
    ctx.stroke();
    // Heading ticks on the horizon line.
    ctx.lineWidth = 1.6 * u;
    for (let d = -40; d <= 40; d += 10) {
      const hd = Math.round(t.heading / 10) * 10 + d;
      const xx = (hd - t.heading) * ppd * 0.9;
      ctx.beginPath();
      ctx.moveTo(xx, off);
      ctx.lineTo(xx, off + 7 * u);
      ctx.stroke();
    }
    // Pitch ladder (clipped to a central window).
    ctx.save();
    ctx.beginPath();
    ctx.rect(-w * 0.42, -h * 0.36, w * 0.84, h * 0.72);
    ctx.clip();
    ctx.lineWidth = 2 * u;
    for (let p = -90; p <= 90; p += 2.5) {
      if (p === 0) continue;
      const yy = off - p * ppd;
      if (Math.abs(yy) > h * 0.4) continue;
      const major = p % 10 === 0;
      const mid = !major && p % 5 === 0;
      const len = (major ? 46 : mid ? 24 : 11) * u;
      ctx.beginPath();
      ctx.moveTo(-len, yy);
      ctx.lineTo(len, yy);
      ctx.stroke();
      if (major) {
        this.text(String(Math.abs(p)), -len - 6 * u, yy + 6 * u, 17 * u, AV.white, 'right');
        this.text(String(Math.abs(p)), len + 6 * u, yy + 6 * u, 17 * u, AV.white, 'left');
      }
    }
    ctx.restore();
    ctx.restore();

    // Roll scale (fixed) and moving roll index + sideslip.
    ctx.save();
    ctx.translate(cx, cy);
    const r = Math.min(h * 0.43, w * 0.5);
    ctx.strokeStyle = AV.white;
    ctx.fillStyle = AV.white;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(0, 0, r, (-135 * Math.PI) / 180, (-45 * Math.PI) / 180);
    ctx.stroke();
    for (const b of [-45, -30, -20, -10, 10, 20, 30, 45]) {
      const a = ((b - 90) * Math.PI) / 180;
      const l = (Math.abs(b) === 30 || Math.abs(b) === 45 ? 14 : 8) * u;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.lineTo(Math.cos(a) * (r + l), Math.sin(a) * (r + l));
      ctx.stroke();
    }
    // Bank limit marks (green '=' at 67 deg).
    ctx.strokeStyle = AV.green;
    for (const s of [-1, 1]) {
      const a = ((s * 67 - 90) * Math.PI) / 180;
      for (const dd of [-3, 3]) {
        const aa = a + (dd * u) / r;
        ctx.beginPath();
        ctx.moveTo(Math.cos(aa) * (r + 2 * u), Math.sin(aa) * (r + 2 * u));
        ctx.lineTo(Math.cos(aa) * (r + 10 * u), Math.sin(aa) * (r + 10 * u));
        ctx.stroke();
      }
    }
    // Fixed yellow index.
    ctx.fillStyle = AV.yellow;
    ctx.beginPath();
    ctx.moveTo(0, -r - 1 * u);
    ctx.lineTo(-9 * u, -r - 15 * u);
    ctx.lineTo(9 * u, -r - 15 * u);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(-bank);
    const warn = Math.abs(t.bank) > 35;
    ctx.fillStyle = warn ? AV.amber : AV.yellow;
    ctx.beginPath();
    ctx.moveTo(0, -r + 1 * u);
    ctx.lineTo(-9 * u, -r + 15 * u);
    ctx.lineTo(9 * u, -r + 15 * u);
    ctx.closePath();
    ctx.fill();
    const slip = Math.max(-18, Math.min(18, -t.beta * 2.2)) * u;
    ctx.beginPath();
    ctx.moveTo(-10 * u + slip, -r + 18 * u);
    ctx.lineTo(10 * u + slip, -r + 18 * u);
    ctx.lineTo(13 * u + slip, -r + 24 * u);
    ctx.lineTo(-13 * u + slip, -r + 24 * u);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Flight path vector ("bird").
    if (!t.onGround && t.tas > 15) {
      const dx = (((t.track - t.heading + 540) % 360) - 180) * ppd;
      const dy = -(t.gamma - t.pitch) * ppd;
      const fx = cx + Math.max(-w / 2 + 24 * u, Math.min(w / 2 - 24 * u, dx * Math.cos(bank) - dy * Math.sin(bank)));
      const fy = cy + Math.max(-h / 2 + 24 * u, Math.min(h / 2 - 24 * u, dx * Math.sin(bank) + dy * Math.cos(bank)));
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(-bank);
      ctx.strokeStyle = AV.green;
      ctx.lineWidth = 2.4 * u;
      ctx.beginPath();
      ctx.arc(0, 0, 7 * u, 0, Math.PI * 2);
      ctx.moveTo(-22 * u, 0);
      ctx.lineTo(-7 * u, 0);
      ctx.moveTo(7 * u, 0);
      ctx.lineTo(22 * u, 0);
      ctx.moveTo(0, -7 * u);
      ctx.lineTo(0, -16 * u);
      ctx.stroke();
      ctx.restore();
    }

    // Aircraft symbol: black bars outlined in yellow, centre square.
    ctx.lineWidth = 2.4 * u;
    ctx.strokeStyle = AV.yellow;
    ctx.fillStyle = AV.bg;
    const bar = (sx: number) => {
      ctx.beginPath();
      ctx.moveTo(cx + sx * 96 * u, cy - 4 * u);
      ctx.lineTo(cx + sx * 44 * u, cy - 4 * u);
      ctx.lineTo(cx + sx * 44 * u, cy + 16 * u);
      ctx.lineTo(cx + sx * 36 * u, cy + 16 * u);
      ctx.lineTo(cx + sx * 36 * u, cy + 4 * u);
      ctx.lineTo(cx + sx * 96 * u, cy + 4 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };
    bar(-1);
    bar(1);
    ctx.fillRect(cx - 5 * u, cy - 5 * u, 10 * u, 10 * u);
    ctx.strokeRect(cx - 5 * u, cy - 5 * u, 10 * u, 10 * u);

    // Radio altitude.
    if (t.agl < 2500 / FT_PER_M && !t.onGround) {
      const ra = t.agl * FT_PER_M;
      const s = ra < 50 ? String(Math.round(ra)) : ra < 200 ? String(Math.round(ra / 5) * 5) : String(Math.round(ra / 10) * 10);
      this.text(s, cx, y + h - 14 * u, 26 * u, ra < 400 ? AV.amber : AV.green, 'center', 700);
    }
    // Stall / overspeed flags.
    if (t.stallWarning) this.text('STALL', cx, y + h * 0.3, 26 * u, AV.red, 'center', 700);
    void ap;
  }

  private speedTape(t: Telemetry, def: AircraftDef, ap: AutopilotState, trend: number, x: number, y: number, w: number, h: number, cy: number, u: number): void {
    const ctx = this.ctx;
    const ias = Math.max(30, t.ias);
    const ppk = h / 84;
    const yOf = (kt: number) => cy - (kt - ias) * ppk;
    ctx.save();
    ctx.fillStyle = AV.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    // Low-speed protections: alpha max (red), alpha prot (amber/black), VLS line.
    const vs = def.speeds.stall;
    stripes(ctx, x + w - 9 * u, yOf(vs * 1.08), 8 * u, yOf(0) - yOf(vs * 1.08), AV.amber, '#000', 6 * u);
    ctx.fillStyle = AV.red;
    ctx.fillRect(x + w - 9 * u, yOf(vs), 8 * u, yOf(0) - yOf(vs));
    ctx.fillStyle = AV.amber;
    ctx.fillRect(x + w - 3 * u, yOf(vs * 1.23), 3 * u, yOf(vs * 1.08) - yOf(vs * 1.23));
    // VMAX barber pole.
    stripes(ctx, x + w - 9 * u, yOf(def.speeds.vne + 300), 8 * u, yOf(def.speeds.vne) - yOf(def.speeds.vne + 300), AV.red, '#000', 6 * u);
    // Ticks & labels.
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 2 * u;
    const start = Math.floor((ias - 50) / 10) * 10;
    for (let k = Math.max(0, start); k < ias + 50; k += 10) {
      const yy = yOf(k);
      ctx.beginPath();
      ctx.moveTo(x + w - 18 * u, yy);
      ctx.lineTo(x + w - 9 * u, yy);
      ctx.stroke();
      if (k % 20 === 0) this.text(String(k), x + w - 22 * u, yy + 7 * u, 20 * u, AV.white, 'right');
    }
    // Speed trend arrow.
    if (Math.abs(trend) > 2) {
      const ty = yOf(ias + trend);
      ctx.strokeStyle = AV.yellow;
      ctx.fillStyle = AV.yellow;
      ctx.lineWidth = 2.2 * u;
      ctx.beginPath();
      ctx.moveTo(x + w - 13 * u, cy);
      ctx.lineTo(x + w - 13 * u, ty);
      ctx.stroke();
      const d = trend > 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(x + w - 13 * u, ty - d * 2 * u);
      ctx.lineTo(x + w - 19 * u, ty + d * 8 * u);
      ctx.lineTo(x + w - 7 * u, ty + d * 8 * u);
      ctx.closePath();
      ctx.fill();
    }
    // Selected speed (cyan triangle).
    const spdOn = ap.engaged && ap.spdMode;
    if (spdOn) {
      const yy = yOf(ap.speed);
      if (yy > y && yy < y + h) {
        ctx.fillStyle = AV.cyan;
        ctx.beginPath();
        ctx.moveTo(x + w, yy);
        ctx.lineTo(x + w + 12 * u, yy - 8 * u);
        ctx.lineTo(x + w + 12 * u, yy + 8 * u);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
    if (spdOn) {
      const yy = yOf(ap.speed);
      if (yy <= y) this.text(String(Math.round(ap.speed)), x + w * 0.5, y - 6 * u, 20 * u, AV.cyan);
      else if (yy >= y + h) this.text(String(Math.round(ap.speed)), x + w * 0.5, y + h + 20 * u, 20 * u, AV.cyan);
    }
    // Reference line & index.
    ctx.fillStyle = AV.yellow;
    ctx.fillRect(x - 4 * u, cy - 2 * u, w - 6 * u, 4 * u);
    ctx.beginPath();
    ctx.moveTo(x + w - 10 * u, cy);
    ctx.lineTo(x + w + 6 * u, cy - 9 * u);
    ctx.lineTo(x + w + 6 * u, cy + 9 * u);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 1.5 * u;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.stroke();
    // Digital readout (box).
    const bh = 34 * u;
    ctx.fillStyle = AV.bg;
    ctx.strokeStyle = AV.yellow;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.rect(x + 2 * u, cy - bh / 2, w - 22 * u, bh);
    ctx.fill();
    ctx.stroke();
    const col = t.overspeed || t.stallWarning ? AV.red : AV.white;
    this.text(String(Math.max(0, Math.round(t.ias))), x + w - 26 * u, cy + 9 * u, 26 * u, col, 'right', 700);
  }

  private altTape(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number, cy: number, u: number): void {
    const ctx = this.ctx;
    const alt = t.altitude * FT_PER_M;
    const ppf = h / 1100;
    const yOf = (ft: number) => cy - (ft - alt) * ppf;
    ctx.save();
    ctx.fillStyle = AV.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    // Ground ribbon.
    const gnd = alt - t.agl * FT_PER_M;
    const gy = yOf(gnd);
    if (gy < y + h) {
      ctx.fillStyle = '#7a1d12';
      ctx.fillRect(x, gy, w, y + h - gy);
      stripes(ctx, x, gy, w, 7 * u, AV.red, '#000', 6 * u);
    }
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 2 * u;
    const start = Math.floor((alt - 600) / 100) * 100;
    for (let a = start; a < alt + 600; a += 100) {
      const yy = yOf(a);
      const major = a % 500 === 0;
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.lineTo(x + (major ? 14 : 8) * u, yy);
      ctx.stroke();
      if (major) this.text(String(Math.round(a / 100)).padStart(2, '0'), x + 18 * u, yy + 7 * u, 20 * u, AV.white, 'left');
    }
    // Selected altitude bracket.
    const altOn = ap.engaged && (ap.altMode || ap.vsMode);
    const sel = ap.altitude * FT_PER_M;
    if (altOn) {
      const yy = yOf(sel);
      ctx.strokeStyle = AV.cyan;
      ctx.lineWidth = 2.5 * u;
      ctx.strokeRect(x + 2 * u, yy - 14 * u, 16 * u, 28 * u);
    }
    ctx.restore();
    if (altOn) {
      const yy = yOf(sel);
      const label = String(Math.round(sel / 10) * 10);
      if (yy < y) this.text(label, x + w * 0.5, y - 6 * u, 19 * u, AV.cyan);
      else if (yy > y + h) this.text(label, x + w * 0.5, y + h + 20 * u, 19 * u, AV.cyan);
    }
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 1.5 * u;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.stroke();
    // Drum readout: hundreds in a box, last two digits rolling.
    const bw = w + 6 * u, bh = 34 * u, dw = 30 * u;
    const bx = x + 4 * u;
    ctx.fillStyle = AV.bg;
    ctx.fillRect(bx, cy - bh / 2, bw - dw, bh);
    ctx.fillRect(bx + bw - dw, cy - bh * 0.95, dw, bh * 1.9);
    ctx.strokeStyle = AV.yellow;
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.moveTo(bx + bw - dw, cy - bh * 0.95);
    ctx.lineTo(bx + bw, cy - bh * 0.95);
    ctx.lineTo(bx + bw, cy + bh * 0.95);
    ctx.lineTo(bx + bw - dw, cy + bh * 0.95);
    ctx.lineTo(bx + bw - dw, cy + bh / 2);
    ctx.lineTo(bx, cy + bh / 2);
    ctx.lineTo(bx, cy - bh / 2);
    ctx.lineTo(bx + bw - dw, cy - bh / 2);
    ctx.closePath();
    ctx.stroke();
    const a = Math.round(alt);
    const neg = a < 0;
    const hundreds = Math.floor(Math.abs(a) / 100);
    const col = AV.green;
    this.text((neg ? '-' : '') + String(hundreds), bx + bw - dw - 2 * u, cy + 10 * u, 27 * u, col, 'right', 700);
    // Rolling tens drum (20 ft steps).
    const rem = Math.abs(a) % 100;
    const base = Math.floor(rem / 20) * 20;
    const frac = (rem - base) / 20;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx + bw - dw, cy - bh * 0.95, dw, bh * 1.9);
    ctx.clip();
    for (let k = -2; k <= 2; k++) {
      const v = (((base + k * 20) % 100) + 100) % 100;
      const yy = cy + 7 * u + (frac - k) * 21 * u;
      this.text(String(v).padStart(2, '0'), bx + bw - dw / 2, yy, 19 * u, col, 'center', 700);
    }
    ctx.restore();
  }

  private vsi(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number, u: number): void {
    const ctx = this.ctx;
    const cy = y + h / 2;
    const fpm = t.vs * 196.85;
    const scale = (v: number) => {
      const a = Math.abs(v);
      const k = a <= 1000 ? (a / 1000) * 0.45 : a <= 2000 ? 0.45 + ((a - 1000) / 1000) * 0.3 : 0.75 + (Math.min(a, 6000) - 2000) / 4000 * 0.25;
      return Math.sign(v) * k;
    };
    ctx.fillStyle = AV.tapeDark;
    ctx.beginPath();
    ctx.moveTo(x, y + 14 * u);
    ctx.lineTo(x + w * 0.55, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + w * 0.55, y + h);
    ctx.lineTo(x, y + h - 14 * u);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 1.6 * u;
    for (const v of [-6000, -2000, -1500, -1000, -500, 500, 1000, 1500, 2000, 6000]) {
      const yy = cy - scale(v) * (h / 2 - 10 * u);
      const major = Math.abs(v) % 1000 === 0 || Math.abs(v) === 6000;
      ctx.beginPath();
      ctx.moveTo(x + 4 * u, yy);
      ctx.lineTo(x + (major ? 12 : 9) * u, yy);
      ctx.stroke();
      if (major) this.text(String(Math.abs(v) / 1000), x + 14 * u, yy + 5 * u, 14 * u, AV.white, 'left');
    }
    ctx.fillStyle = AV.yellow;
    ctx.fillRect(x + 2 * u, cy - 1.5 * u, 12 * u, 3 * u);
    // Needle from a virtual pivot to the right.
    const ny = cy - scale(fpm) * (h / 2 - 10 * u);
    const amber = Math.abs(fpm) > 6000 || (t.agl < 300 && fpm < -1500);
    ctx.strokeStyle = amber ? AV.amber : AV.green;
    ctx.lineWidth = 3.5 * u;
    ctx.beginPath();
    ctx.moveTo(x + w + 30 * u, cy);
    ctx.lineTo(x + 4 * u, ny);
    ctx.stroke();
    if (Math.abs(fpm) > 200) {
      const s = String(Math.round(Math.abs(fpm) / 100)).padStart(2, '0');
      const ty = Math.max(y + 18 * u, Math.min(y + h - 6 * u, ny + (fpm > 0 ? -6 : 18) * u));
      ctx.fillStyle = AV.bg;
      ctx.fillRect(x + w * 0.35, ty - 16 * u, 26 * u, 20 * u);
      this.text(s, x + w * 0.35 + 13 * u, ty, 17 * u, amber ? AV.amber : AV.green, 'center', 700);
    }
    if (ap.engaged && ap.vsMode) {
      ctx.fillStyle = AV.cyan;
      ctx.fillRect(x + 2 * u, cy - scale(ap.vs * 196.85) * (h / 2 - 10 * u) - 2 * u, 10 * u, 4 * u);
    }
  }

  private headingTape(t: Telemetry, ap: AutopilotState, x: number, y: number, w: number, h: number, u: number): void {
    const ctx = this.ctx;
    const cx = x + w / 2;
    const ppd = w / 50;
    ctx.save();
    ctx.fillStyle = AV.tape;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = AV.white;
    ctx.lineWidth = 2 * u;
    const start = Math.floor((t.heading - 30) / 5) * 5;
    for (let d = start; d < t.heading + 30; d += 5) {
      const xx = cx + (d - t.heading) * ppd;
      const hd = ((d % 360) + 360) % 360;
      ctx.beginPath();
      ctx.moveTo(xx, y);
      ctx.lineTo(xx, y + (hd % 10 === 0 ? 14 : 8) * u);
      ctx.stroke();
      if (hd % 10 === 0) this.text(String(hd / 10), xx, y + 36 * u, (hd % 30 === 0 ? 22 : 17) * u, AV.white);
    }
    // Track diamond (green).
    const tr = ((t.track - t.heading + 540) % 360) - 180;
    if (Math.abs(tr) < 25) {
      const tx = cx + tr * ppd;
      ctx.strokeStyle = AV.green;
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.moveTo(tx, y + 2 * u);
      ctx.lineTo(tx + 6 * u, y + 10 * u);
      ctx.lineTo(tx, y + 18 * u);
      ctx.lineTo(tx - 6 * u, y + 10 * u);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
    // Selected heading.
    if (ap.engaged && ap.hdgMode) {
      const d = ((ap.heading - t.heading + 540) % 360) - 180;
      if (Math.abs(d) < 25) {
        const hx = cx + d * ppd;
        ctx.fillStyle = AV.cyan;
        ctx.beginPath();
        ctx.moveTo(hx, y);
        ctx.lineTo(hx - 8 * u, y - 12 * u);
        ctx.lineTo(hx + 8 * u, y - 12 * u);
        ctx.closePath();
        ctx.fill();
      } else this.text(String(Math.round(ap.heading) % 360).padStart(3, '0'), d < 0 ? x + 24 * u : x + w - 24 * u, y - 4 * u, 18 * u, AV.cyan);
    }
    // Lubber line.
    ctx.fillStyle = AV.yellow;
    ctx.fillRect(cx - 1.5 * u, y - 14 * u, 3 * u, 26 * u);
  }
}

function fmtVs(fpm: number): string {
  const v = Math.round(fpm / 100) * 100;
  return `${v >= 0 ? '+' : ''}${v}`;
}

function baroLabel(t: Telemetry): string {
  return t.altitude * FT_PER_M > 18000 ? 'STD' : 'QNH 1013';
}

/** Diagonal barber-pole stripes in a rectangle. */
function stripes(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c1: string, c2: string, period: number): void {
  if (h <= 0 || w <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = c2;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = c1;
  for (let yy = y - w; yy < y + h + w; yy += period * 2) {
    ctx.beginPath();
    ctx.moveTo(x, yy);
    ctx.lineTo(x + w, yy - w * 0.8);
    ctx.lineTo(x + w, yy - w * 0.8 + period);
    ctx.lineTo(x, yy + period);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
