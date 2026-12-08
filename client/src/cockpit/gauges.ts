// Analogue ("steam") instrument faces drawn to 2D canvases and used as textures in the 3D cockpits.
//
// Every gauge pre-renders its static dial (markings, arcs, labels) once into `bg`, then `render()`
// composites the moving parts (needles, cards, balls) on top. Values come from a shared
// `GaugeData` record that the cockpit fills each frame with filtered telemetry; each gauge applies
// its own needle dynamics through `Dyn` so instruments lag, overshoot and settle like real ones.

import { CanvasTexture, SRGBColorSpace } from 'three';

export const GAUGE_FONT = '"Inter", "Helvetica Neue", "Arial", sans-serif';
export const NUM_FONT = '"Inter", "Helvetica Neue", "Arial", sans-serif';

/** Critically / under-damped second-order follower used for needles. */
export class Dyn {
  v = 0;
  private dv = 0;
  private init = false;
  constructor(public omega = 10, public zeta = 0.8, public lo = -Infinity, public hi = Infinity) {}
  update(target: number, dt: number): number {
    if (!this.init || !Number.isFinite(this.v)) {
      this.v = target;
      this.dv = 0;
      this.init = true;
      return this.v;
    }
    // Sub-step for stability with large dt.
    const n = Math.max(1, Math.ceil(dt / 0.01));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.omega * this.omega * (target - this.v) - 2 * this.zeta * this.omega * this.dv;
      this.dv += a * h;
      this.v += this.dv * h;
      if (this.v < this.lo) {
        this.v = this.lo;
        this.dv = Math.abs(this.dv) * 0.3;
      } else if (this.v > this.hi) {
        this.v = this.hi;
        this.dv = -Math.abs(this.dv) * 0.3;
      }
    }
    return this.v;
  }
  /** Angle-aware update (degrees, wraps at 360). */
  updateAngle(target: number, dt: number): number {
    if (!this.init) return this.update(target, dt);
    const d = ((target - this.v + 540) % 360) - 180;
    const r = this.update(this.v + d, dt);
    if (this.v > 720 || this.v < -720) this.v = ((this.v % 360) + 360) % 360;
    return r;
  }
}

/** Everything the analogue instruments can show; filled by the cockpit each frame. */
export interface GaugeData {
  ias: number; // kt
  altFt: number;
  vsFpm: number;
  pitch: number; // deg
  bank: number; // deg
  heading: number; // deg magnetic-ish (true)
  hdgBug: number;
  turnRate: number; // deg/s, + right
  ball: number; // -1..1 (+ = right)
  rpm: number;
  maxRpm: number;
  gLoad: number;
  gMax: number;
  gMin: number;
  fuelL: number; // 0..1
  fuelR: number;
  oilTemp: number; // 0..1 of scale
  oilPress: number; // 0..1 of scale
  manifold: number; // inHg
  fuelFlow: number; // gph
  egt: number; // 0..1
  amps: number; // -1..1
  suction: number; // inHg
  baro: number; // inHg
  powerOn: boolean;
  timeSec: number; // seconds of day (clock)
  flightSec: number;
  flapPos: number; // 0..1
  trim: number; // -1..1
}

export const newGaugeData = (): GaugeData => ({
  ias: 0, altFt: 0, vsFpm: 0, pitch: 0, bank: 0, heading: 0, hdgBug: 0, turnRate: 0, ball: 0,
  rpm: 0, maxRpm: 2700, gLoad: 1, gMax: 1, gMin: 1, fuelL: 0.7, fuelR: 0.68, oilTemp: 0.55, oilPress: 0.6,
  manifold: 20, fuelFlow: 8, egt: 0.6, amps: 0.1, suction: 5, baro: 29.92, powerOn: true, timeSec: 0, flightSec: 0,
  flapPos: 0, trim: 0,
});

const TAU = Math.PI * 2;
const rad = (d: number) => (d * Math.PI) / 180;
/** Canvas angle (radians) for a dial angle in degrees measured clockwise from 12 o'clock. */
const dialAng = (deg: number) => rad(deg - 90);

export abstract class Gauge {
  readonly canvas: HTMLCanvasElement;
  readonly tex: CanvasTexture;
  protected ctx: CanvasRenderingContext2D;
  protected bg: HTMLCanvasElement;
  protected S: number;
  protected H: number;
  /** Minimum seconds between redraws. */
  interval = 1 / 30;
  private acc = 1;

  constructor(size = 256, height = size) {
    this.S = size;
    this.H = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = size;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d')!;
    this.bg = document.createElement('canvas');
    this.bg.width = size;
    this.bg.height = height;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.anisotropy = 4;
  }

  /** Call once after construction (subclasses' fields are ready by then). */
  init(): this {
    const b = this.bg.getContext('2d')!;
    this.drawBg(b, this.S / 2, this.H / 2, this.S / 2);
    return this;
  }

  /** Advance dynamics every frame; redraw at `interval`. */
  tick(d: GaugeData, dt: number): void {
    this.step(d, dt);
    this.acc += dt;
    if (this.acc >= this.interval) {
      this.acc = 0;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.S, this.H);
      ctx.drawImage(this.bg, 0, 0);
      this.drawDyn(ctx, this.S / 2, this.H / 2, this.S / 2, d);
      this.tex.needsUpdate = true;
    }
  }

  protected abstract step(d: GaugeData, dt: number): void;
  protected abstract drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void;
  protected abstract drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: GaugeData): void;

  dispose(): void {
    this.tex.dispose();
  }
}

// -------------------------------------------------------------------------------------------------
// Shared drawing helpers
// -------------------------------------------------------------------------------------------------

export function face(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color = '#121315'): void {
  const g = ctx.createRadialGradient(cx, cy - r * 0.2, r * 0.1, cx, cy, r);
  g.addColorStop(0, color);
  g.addColorStop(0.85, shade(color, -0.25));
  g.addColorStop(1, '#000');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
}

/** Darkened rim to suggest depth between face and glass. */
export function rimShadow(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const g = ctx.createRadialGradient(cx, cy + r * 0.06, r * 0.78, cx, cy, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.75, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0.85)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c + (k < 0 ? c * k : (255 - c) * k))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

export function ticks(ctx: CanvasRenderingContext2D, cx: number, cy: number, r0: number, r1: number, a0: number, a1: number, n: number, width: number, color = '#f2f0e6', skip?: (i: number) => boolean): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    if (skip?.(i)) continue;
    const a = dialAng(a0 + ((a1 - a0) * i) / n);
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
  }
  ctx.stroke();
}

export function tickAt(ctx: CanvasRenderingContext2D, cx: number, cy: number, r0: number, r1: number, deg: number, width: number, color = '#f2f0e6'): void {
  const a = dialAng(deg);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
  ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
  ctx.stroke();
}

export function arcBand(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, w: number, d0: number, d1: number, color: string): void {
  if (d1 <= d0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.arc(cx, cy, r, dialAng(d0), dialAng(d1));
  ctx.stroke();
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, color = '#f2f0e6', weight = 600, align: CanvasTextAlign = 'center', font = GAUGE_FONT): void {
  ctx.font = `${weight} ${px}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

export function radialLabel(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, r: number, deg: number, px: number, color = '#f2f0e6', weight = 600): void {
  const a = dialAng(deg);
  label(ctx, text, cx + Math.cos(a) * r, cy + Math.sin(a) * r + px * 0.04, px, color, weight);
}

/** Classic tapered pointer, pivot at (cx, cy), pointing at dial angle `deg`. */
export function needle(ctx: CanvasRenderingContext2D, cx: number, cy: number, len: number, deg: number, width: number, opts: { tail?: number; color?: string; tip?: 'point' | 'arrow' | 'blunt'; hub?: number } = {}): void {
  const tail = opts.tail ?? len * 0.22;
  const col = opts.color ?? '#f4f3ee';
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rad(deg));
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = width * 1.6;
  ctx.shadowOffsetX = width * 0.5;
  ctx.shadowOffsetY = width * 0.9;
  // Counterweight tail (black).
  ctx.fillStyle = '#1b1b1d';
  ctx.beginPath();
  ctx.moveTo(-width * 0.9, 0);
  ctx.lineTo(-width * 0.7, tail);
  ctx.lineTo(width * 0.7, tail);
  ctx.lineTo(width * 0.9, 0);
  ctx.fill();
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(-width * 0.75, 0);
  if (opts.tip === 'arrow') {
    ctx.lineTo(-width * 0.45, -len + width * 3.2);
    ctx.lineTo(-width * 1.4, -len + width * 3.2);
    ctx.lineTo(0, -len);
    ctx.lineTo(width * 1.4, -len + width * 3.2);
    ctx.lineTo(width * 0.45, -len + width * 3.2);
  } else if (opts.tip === 'blunt') {
    ctx.lineTo(-width * 0.6, -len);
    ctx.lineTo(width * 0.6, -len);
  } else {
    ctx.lineTo(-width * 0.35, -len * 0.82);
    ctx.lineTo(0, -len);
    ctx.lineTo(width * 0.35, -len * 0.82);
  }
  ctx.lineTo(width * 0.75, 0);
  ctx.fill();
  ctx.restore();
  hub(ctx, cx, cy, opts.hub ?? width * 1.8);
}

export function hub(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#4a4a4e');
  g.addColorStop(1, '#0b0b0c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
}

const clampN = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// -------------------------------------------------------------------------------------------------
// Airspeed indicator
// -------------------------------------------------------------------------------------------------

export interface AsiSpec {
  vs0: number;
  vs1: number;
  vfe: number;
  vno: number;
  vne: number;
  max: number;
  step: number; // label step
}

export class AirspeedGauge extends Gauge {
  private n = new Dyn(9, 0.75, 0);
  private v0: number;
  constructor(private spec: AsiSpec, size = 256) {
    super(size);
    this.v0 = Math.max(spec.step, Math.floor((spec.vs0 * 0.8) / spec.step) * spec.step);
  }
  private ang(v: number): number {
    const { max } = this.spec;
    if (v <= this.v0) return 22 * clampN(v / this.v0, 0, 1);
    return 22 + ((Math.min(v, max * 1.04) - this.v0) / (max - this.v0)) * 318;
  }
  protected step(d: GaugeData, dt: number): void {
    this.n.update(Math.max(0, d.ias), dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const s = this.spec;
    face(ctx, cx, cy, r);
    const R = r * 0.9;
    // Coloured arcs.
    arcBand(ctx, cx, cy, R * 0.83, R * 0.06, this.ang(s.vs0), this.ang(s.vfe), '#f4f4f0');
    arcBand(ctx, cx, cy, R * 0.9, R * 0.08, this.ang(s.vs1), this.ang(s.vno), '#1fb84a');
    arcBand(ctx, cx, cy, R * 0.9, R * 0.08, this.ang(s.vno), this.ang(s.vne), '#f3c623');
    tickAt(ctx, cx, cy, R * 0.78, R * 1.0, this.ang(s.vne), R * 0.035, '#e8262a');
    // Ticks.
    const minor = s.step / 4;
    for (let v = this.v0; v <= s.max + 0.1; v += minor) {
      const major = Math.abs(v / s.step - Math.round(v / s.step)) < 1e-6;
      const mid = !major && Math.abs(v / (s.step / 2) - Math.round(v / (s.step / 2))) < 1e-6;
      tickAt(ctx, cx, cy, major ? R * 0.8 : mid ? R * 0.86 : R * 0.9, R, this.ang(v), major ? R * 0.028 : R * 0.016);
      if (major) radialLabel(ctx, String(Math.round(v)), cx, cy, R * 0.6, this.ang(v), R * 0.17, '#f2f0e6', 600);
    }
    label(ctx, 'AIRSPEED', cx, cy - R * 0.3, R * 0.085, '#d8d6cf', 600);
    label(ctx, 'KNOTS', cx, cy + R * 0.32, R * 0.1, '#d8d6cf', 700);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    needle(ctx, cx, cy, r * 0.84, this.ang(this.n.v), r * 0.045, { tip: 'point' });
  }
}

// -------------------------------------------------------------------------------------------------
// Attitude indicator
// -------------------------------------------------------------------------------------------------

export class AttitudeGauge extends Gauge {
  private p = new Dyn(14, 0.9);
  private b = new Dyn(14, 0.9);
  constructor(size = 256) {
    super(size);
    this.interval = 1 / 40;
  }
  protected step(d: GaugeData, dt: number): void {
    // A real gyro tumbles beyond ~ +-70 deg pitch; we just limit the display.
    this.p.update(clampN(d.pitch, -85, 85), dt);
    this.b.updateAngle(d.bank, dt);
  }
  protected drawBg(): void {}
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const R = r * 0.92;
    const pitch = this.p.v, bank = this.b.v;
    const ppd = R * 0.026;
    // Rotating gyro ball.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.98, 0, TAU);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(rad(-bank));
    // Outer ring (bank card): sky / earth halves that roll but don't pitch.
    const sky = '#1f6fc0', skyHi = '#5aa4e6', earth = '#6b3f1e', earthLo = '#3d2310';
    ctx.fillStyle = sky;
    ctx.fillRect(-R * 2, -R * 2, R * 4, R * 2);
    ctx.fillStyle = earth;
    ctx.fillRect(-R * 2, 0, R * 4, R * 2);
    // Inner ball (pitches).
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.72, 0, TAU);
    ctx.clip();
    const off = pitch * ppd;
    const gs = ctx.createLinearGradient(0, off - R * 1.2, 0, off);
    gs.addColorStop(0, '#0d3f7a');
    gs.addColorStop(1, skyHi);
    ctx.fillStyle = gs;
    ctx.fillRect(-R, off - R * 3, R * 2, R * 3);
    const ge = ctx.createLinearGradient(0, off, 0, off + R * 1.2);
    ge.addColorStop(0, '#8a5428');
    ge.addColorStop(1, earthLo);
    ctx.fillStyle = ge;
    ctx.fillRect(-R, off, R * 2, R * 3);
    ctx.strokeStyle = '#f5f5f0';
    ctx.lineWidth = R * 0.03;
    ctx.beginPath();
    ctx.moveTo(-R, off);
    ctx.lineTo(R, off);
    ctx.stroke();
    ctx.lineWidth = R * 0.018;
    ctx.fillStyle = '#f5f5f0';
    for (const p of [-20, -15, -10, -5, 5, 10, 15, 20]) {
      const y = off - p * ppd;
      const w = Math.abs(p) % 10 === 0 ? R * 0.22 : R * 0.1;
      ctx.beginPath();
      ctx.moveTo(-w, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      if (Math.abs(p) % 10 === 0) {
        label(ctx, String(Math.abs(p)), -w - R * 0.08, y, R * 0.09, '#f5f5f0', 700);
        label(ctx, String(Math.abs(p)), w + R * 0.08, y, R * 0.09, '#f5f5f0', 700);
      }
    }
    // Earth perspective lines.
    ctx.strokeStyle = 'rgba(245,245,240,0.55)';
    ctx.lineWidth = R * 0.012;
    for (const k of [-0.6, -0.25, 0.25, 0.6]) {
      ctx.beginPath();
      ctx.moveTo(k * R * 0.15, off);
      ctx.lineTo(k * R * 1.4, off + R * 0.7);
      ctx.stroke();
    }
    ctx.restore();
    // Ring edge shadow.
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = R * 0.03;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.73, 0, TAU);
    ctx.stroke();
    // Sky pointer on the bank card.
    ctx.fillStyle = '#ff8a1c';
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.74);
    ctx.lineTo(-R * 0.07, -R * 0.6);
    ctx.lineTo(R * 0.07, -R * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Fixed bank scale on the bezel.
    ctx.save();
    ctx.translate(cx, cy);
    const scale: [number, number][] = [[0, 0], [10, 1], [20, 1], [30, 2], [45, 3], [60, 2], [90, 2]];
    for (const [deg, kind] of scale) {
      for (const s of deg === 0 ? [1] : [1, -1]) {
        const a = dialAng(deg * s);
        const x0 = Math.cos(a), y0 = Math.sin(a);
        if (kind === 0 || kind === 3) {
          ctx.save();
          ctx.rotate(a + Math.PI / 2);
          ctx.fillStyle = '#f5f5f0';
          ctx.beginPath();
          ctx.moveTo(0, -R * 0.76);
          ctx.lineTo(-R * 0.06, -R * 0.93);
          ctx.lineTo(R * 0.06, -R * 0.93);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          ctx.strokeStyle = '#f5f5f0';
          ctx.lineWidth = kind === 2 ? R * 0.035 : R * 0.02;
          ctx.beginPath();
          ctx.moveTo(x0 * R * 0.76, y0 * R * 0.76);
          ctx.lineTo(x0 * R * (kind === 2 ? 0.96 : 0.88), y0 * R * (kind === 2 ? 0.96 : 0.88));
          ctx.stroke();
        }
      }
    }
    // Miniature aircraft (fixed).
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = R * 0.04;
    ctx.shadowOffsetY = R * 0.02;
    ctx.fillStyle = '#ff8a1c';
    const wy = 0;
    ctx.fillRect(-R * 0.5, wy - R * 0.022, R * 0.3, R * 0.044);
    ctx.fillRect(R * 0.2, wy - R * 0.022, R * 0.3, R * 0.044);
    ctx.beginPath();
    ctx.moveTo(-R * 0.2, wy - R * 0.022);
    ctx.lineTo(0, wy + R * 0.09);
    ctx.lineTo(R * 0.2, wy - R * 0.022);
    ctx.lineTo(R * 0.2, wy + R * 0.022);
    ctx.lineTo(0, wy + R * 0.13);
    ctx.lineTo(-R * 0.2, wy + R * 0.022);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, wy, R * 0.035, 0, TAU);
    ctx.fill();
    // Pedestal.
    ctx.fillStyle = '#1a1a1c';
    ctx.beginPath();
    ctx.moveTo(-R * 0.08, R * 0.13);
    ctx.lineTo(R * 0.08, R * 0.13);
    ctx.lineTo(R * 0.36, R * 0.98);
    ctx.lineTo(-R * 0.36, R * 0.98);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    rimShadow(ctx, cx, cy, r);
  }
}

// -------------------------------------------------------------------------------------------------
// Altimeter
// -------------------------------------------------------------------------------------------------

export class AltimeterGauge extends Gauge {
  private a = new Dyn(7, 0.95);
  protected step(d: GaugeData, dt: number): void {
    this.a.update(d.altFt, dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    ticks(ctx, cx, cy, R * 0.9, R, 0, 360, 50, R * 0.014);
    ticks(ctx, cx, cy, R * 0.8, R, 0, 360, 10, R * 0.03);
    for (let i = 0; i < 10; i++) radialLabel(ctx, String(i), cx, cy, R * 0.64, i * 36, R * 0.22, '#f2f0e6', 600);
    label(ctx, 'ALT', cx, cy - R * 0.36, R * 0.1, '#d8d6cf', 700);
    label(ctx, '100 FEET', cx, cy + R * 0.42, R * 0.075, '#d8d6cf', 600);
    // Kollsman window.
    ctx.fillStyle = '#050505';
    ctx.strokeStyle = '#555';
    ctx.lineWidth = R * 0.012;
    ctx.beginPath();
    ctx.roundRect(cx + R * 0.24, cy - R * 0.09, R * 0.42, R * 0.18, R * 0.02);
    ctx.fill();
    ctx.stroke();
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: GaugeData): void {
    const R = r * 0.92;
    const alt = this.a.v;
    // Baro setting drum.
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx + R * 0.25, cy - R * 0.08, R * 0.4, R * 0.16);
    ctx.clip();
    label(ctx, d.baro.toFixed(2), cx + R * 0.45, cy + R * 0.005, R * 0.12, '#f2f0e6', 600);
    ctx.restore();
    // Low-altitude crosshatch flag.
    if (alt < 10000) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx - R * 0.12, cy - R * 0.27, R * 0.24, R * 0.1);
      ctx.clip();
      ctx.fillStyle = '#f2f0e6';
      ctx.fillRect(cx - R * 0.12, cy - R * 0.27, R * 0.24, R * 0.1);
      ctx.strokeStyle = '#111';
      ctx.lineWidth = R * 0.03;
      for (let i = -4; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - R * 0.12 + i * R * 0.06, cy - R * 0.17);
        ctx.lineTo(cx - R * 0.12 + i * R * 0.06 + R * 0.1, cy - R * 0.27);
        ctx.stroke();
      }
      ctx.restore();
    }
    const a = Math.max(-1000, alt);
    // 10,000 ft pointer: thin with a triangle at the rim.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad((a / 100000) * 360));
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = R * 0.03;
    ctx.shadowOffsetY = R * 0.02;
    ctx.fillStyle = '#f4f3ee';
    ctx.fillRect(-R * 0.012, -R * 0.86, R * 0.024, R * 0.86);
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.99);
    ctx.lineTo(-R * 0.06, -R * 0.86);
    ctx.lineTo(R * 0.06, -R * 0.86);
    ctx.fill();
    ctx.restore();
    // 1,000 ft pointer: short and wide.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad((a / 10000) * 360));
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = R * 0.04;
    ctx.shadowOffsetY = R * 0.03;
    ctx.fillStyle = '#f4f3ee';
    ctx.beginPath();
    ctx.moveTo(-R * 0.05, 0);
    ctx.lineTo(-R * 0.075, -R * 0.38);
    ctx.lineTo(0, -R * 0.5);
    ctx.lineTo(R * 0.075, -R * 0.38);
    ctx.lineTo(R * 0.05, 0);
    ctx.fill();
    ctx.restore();
    needle(ctx, cx, cy, R * 0.86, (a / 1000) * 360, R * 0.045, { tip: 'point', tail: R * 0.2 });
  }
}

// -------------------------------------------------------------------------------------------------
// Vertical speed indicator
// -------------------------------------------------------------------------------------------------

export class VsiGauge extends Gauge {
  private lag = 0;
  private n = new Dyn(6, 0.7);
  constructor(private maxFpm = 2000, size = 256, private tau = 1.2) {
    super(size);
  }
  private ang(fpm: number): number {
    const k = clampN(fpm / this.maxFpm, -1.06, 1.06);
    return -90 + k * 170;
  }
  protected step(d: GaugeData, dt: number): void {
    this.lag += (d.vsFpm - this.lag) * (1 - Math.exp(-dt / this.tau));
    this.n.update(this.lag, dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    const M = this.maxFpm;
    const step = M >= 4000 ? 500 : 100;
    for (let v = -M; v <= M + 1; v += step) {
      const major = v % (step * 5) === 0;
      tickAt(ctx, cx, cy, major ? R * 0.8 : R * 0.89, R, this.ang(v), major ? R * 0.03 : R * 0.014);
    }
    const lblStep = M >= 4000 ? 1000 : 500;
    for (let v = lblStep; v <= M; v += lblStep) {
      const t = String(v / (M >= 4000 ? 1000 : 100));
      radialLabel(ctx, t, cx, cy, R * 0.62, this.ang(v), R * 0.17);
      radialLabel(ctx, t, cx, cy, R * 0.62, this.ang(-v), R * 0.17);
    }
    radialLabel(ctx, '0', cx, cy, R * 0.62, -90, R * 0.19);
    label(ctx, 'UP', cx - R * 0.42, cy - R * 0.24, R * 0.09, '#d8d6cf', 700);
    label(ctx, 'DOWN', cx - R * 0.4, cy + R * 0.24, R * 0.09, '#d8d6cf', 700);
    label(ctx, 'VERTICAL SPEED', cx + R * 0.12, cy - R * 0.14, R * 0.07, '#d8d6cf', 600);
    label(ctx, M >= 4000 ? '1000 FT PER MIN' : '100 FEET PER MIN', cx + R * 0.12, cy + R * 0.14, R * 0.07, '#d8d6cf', 600);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    needle(ctx, cx, cy, r * 0.82, this.ang(this.n.v), r * 0.045, { tip: 'point' });
  }
}

// -------------------------------------------------------------------------------------------------
// Turn coordinator
// -------------------------------------------------------------------------------------------------

export class TurnCoordinator extends Gauge {
  private t = new Dyn(5, 0.75);
  private ball = new Dyn(5, 0.35, -1, 1);
  protected step(d: GaugeData, dt: number): void {
    this.t.update(clampN(d.turnRate, -9, 9), dt);
    this.ball.update(clampN(d.ball, -1.2, 1.2), dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    // Standard-rate and wings-level marks.
    ctx.fillStyle = '#f2f0e6';
    for (const deg of [-90, 90, -90 - 20, 90 + 20]) {
      const a = dialAng(deg);
      ctx.save();
      ctx.translate(cx + Math.cos(a) * R * 0.82, cy + Math.sin(a) * R * 0.82);
      ctx.rotate(a);
      ctx.fillRect(-R * 0.1, -R * 0.022, R * 0.2, R * 0.044);
      ctx.restore();
    }
    label(ctx, 'L', cx - R * 0.6, cy + R * 0.38, R * 0.13, '#f2f0e6', 700);
    label(ctx, 'R', cx + R * 0.6, cy + R * 0.38, R * 0.13, '#f2f0e6', 700);
    label(ctx, 'TURN COORDINATOR', cx, cy - R * 0.5, R * 0.075, '#d8d6cf', 600);
    label(ctx, '2 MIN', cx, cy + R * 0.28, R * 0.085, '#d8d6cf', 700);
    label(ctx, 'NO PITCH', cx, cy + R * 0.78, R * 0.065, '#bdbbb4', 600);
    label(ctx, 'INFORMATION', cx, cy + R * 0.86, R * 0.065, '#bdbbb4', 600);
    label(ctx, 'D.C. ELEC.', cx, cy - R * 0.36, R * 0.065, '#bdbbb4', 600);
    // Inclinometer glass tube.
    const tubeY = cy + R * 0.25;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#d9e2d0';
    ctx.lineWidth = R * 0.17;
    ctx.beginPath();
    ctx.arc(cx, tubeY - R * 1.15, R * 1.55, rad(90 + 13), rad(90 - 13), true);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = R * 0.03;
    ctx.beginPath();
    ctx.arc(cx, tubeY - R * 1.15 - R * 0.04, R * 1.55, rad(90 + 12), rad(90 - 12), true);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = R * 0.02;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + s * R * 0.09, tubeY + R * 0.31);
      ctx.lineTo(cx + s * R * 0.09, tubeY + R * 0.49);
      ctx.stroke();
    }
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const R = r * 0.92;
    const tubeY = cy + R * 0.25;
    // Ball.
    const ang = rad(90 - this.ball.v * 11);
    const bx = cx + Math.cos(ang) * R * 1.55;
    const by = tubeY - R * 1.15 + Math.sin(ang) * R * 1.55;
    const g = ctx.createRadialGradient(bx - R * 0.025, by - R * 0.03, R * 0.01, bx, by, R * 0.075);
    g.addColorStop(0, '#666');
    g.addColorStop(1, '#050505');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, R * 0.07, 0, TAU);
    ctx.fill();
    // Rate-of-turn aircraft (rear view), 3 deg/s puts the wing on the standard-rate mark (20 deg).
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad((this.t.v / 3) * 20));
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = R * 0.05;
    ctx.shadowOffsetY = R * 0.03;
    ctx.fillStyle = '#f4f3ee';
    ctx.beginPath();
    ctx.roundRect(-R * 0.74, -R * 0.03, R * 1.48, R * 0.06, R * 0.03);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.1, 0, TAU);
    ctx.fill();
    ctx.fillRect(-R * 0.015, -R * 0.24, R * 0.03, R * 0.16);
    ctx.fillRect(-R * 0.16, -R * 0.06, R * 0.32, R * 0.035);
    ctx.restore();
  }
}

// -------------------------------------------------------------------------------------------------
// Heading indicator (directional gyro)
// -------------------------------------------------------------------------------------------------

export class HeadingGauge extends Gauge {
  private h = new Dyn(10, 0.9);
  private bug = 0;
  private card: HTMLCanvasElement;
  constructor(size = 256) {
    super(size);
    this.card = document.createElement('canvas');
    this.card.width = this.card.height = size;
    const c = this.card.getContext('2d')!;
    const cx = size / 2, R = (size / 2) * 0.92;
    ticks(c, cx, cx, R * 0.66, R * 0.74, 0, 360, 72, R * 0.014);
    ticks(c, cx, cx, R * 0.62, R * 0.74, 0, 360, 36, R * 0.022);
    for (let d = 0; d < 360; d += 30) {
      const t = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d / 10);
      c.save();
      c.translate(cx, cx);
      c.rotate(rad(d));
      label(c, t, 0, -R * 0.49, R * (t.length > 1 ? 0.16 : 0.19), '#f2f0e6', 600);
      c.restore();
    }
  }
  protected step(d: GaugeData, dt: number): void {
    this.h.updateAngle(d.heading, dt);
    this.bug = d.hdgBug;
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r, '#151618');
    const R = r * 0.92;
    for (let d = 0; d < 360; d += 45) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rad(d));
      ctx.fillStyle = d === 0 ? '#ff8a1c' : '#f2f0e6';
      if (d % 90 === 0) {
        ctx.beginPath();
        ctx.moveTo(0, -R * 0.78);
        ctx.lineTo(-R * 0.045, -R * 0.93);
        ctx.lineTo(R * 0.045, -R * 0.93);
        ctx.fill();
      } else ctx.fillRect(-R * 0.012, -R * 0.93, R * 0.024, R * 0.12);
      ctx.restore();
    }
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const R = r * 0.92;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad(-this.h.v));
    ctx.drawImage(this.card, -this.S / 2, -this.S / 2);
    // Heading bug.
    ctx.rotate(rad(this.bug));
    ctx.fillStyle = '#ff8a1c';
    ctx.beginPath();
    ctx.moveTo(-R * 0.08, -R * 0.75);
    ctx.lineTo(-R * 0.08, -R * 0.66);
    ctx.lineTo(-R * 0.03, -R * 0.66);
    ctx.lineTo(0, -R * 0.71);
    ctx.lineTo(R * 0.03, -R * 0.66);
    ctx.lineTo(R * 0.08, -R * 0.66);
    ctx.lineTo(R * 0.08, -R * 0.75);
    ctx.fill();
    ctx.restore();
    // Fixed aircraft symbol.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = R * 0.04;
    ctx.shadowOffsetY = R * 0.02;
    ctx.fillStyle = '#ff8a1c';
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.36);
    ctx.lineTo(R * 0.035, -R * 0.24);
    ctx.lineTo(R * 0.035, -R * 0.06);
    ctx.lineTo(R * 0.3, R * 0.04);
    ctx.lineTo(R * 0.3, R * 0.1);
    ctx.lineTo(R * 0.035, R * 0.06);
    ctx.lineTo(R * 0.03, R * 0.22);
    ctx.lineTo(R * 0.12, R * 0.28);
    ctx.lineTo(R * 0.12, R * 0.32);
    ctx.lineTo(-R * 0.12, R * 0.32);
    ctx.lineTo(-R * 0.12, R * 0.28);
    ctx.lineTo(-R * 0.03, R * 0.22);
    ctx.lineTo(-R * 0.035, R * 0.06);
    ctx.lineTo(-R * 0.3, R * 0.1);
    ctx.lineTo(-R * 0.3, R * 0.04);
    ctx.lineTo(-R * 0.035, -R * 0.06);
    ctx.lineTo(-R * 0.035, -R * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

// -------------------------------------------------------------------------------------------------
// Tachometer
// -------------------------------------------------------------------------------------------------

export class TachGauge extends Gauge {
  private n = new Dyn(10, 0.8, 0);
  private scaleMax: number;
  constructor(private maxRpm: number, size = 256) {
    super(size);
    this.scaleMax = Math.ceil((maxRpm * 1.25) / 500) * 500;
  }
  private ang(rpm: number): number {
    return -135 + (clampN(rpm, 0, this.scaleMax * 1.02) / this.scaleMax) * 270;
  }
  protected step(d: GaugeData, dt: number): void {
    this.n.update(d.rpm, dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    const m = this.maxRpm;
    arcBand(ctx, cx, cy, R * 0.9, R * 0.09, this.ang(m * 0.78), this.ang(m), '#1fb84a');
    tickAt(ctx, cx, cy, R * 0.78, R, this.ang(m), R * 0.035, '#e8262a');
    for (let v = 0; v <= this.scaleMax + 1; v += 100) {
      const major = v % 500 === 0;
      tickAt(ctx, cx, cy, major ? R * 0.8 : R * 0.9, R, this.ang(v), major ? R * 0.028 : R * 0.014);
      if (v % 500 === 0) radialLabel(ctx, String(v / 100), cx, cy, R * 0.62, this.ang(v), R * 0.16);
    }
    label(ctx, 'RPM', cx, cy - R * 0.32, R * 0.11, '#d8d6cf', 700);
    label(ctx, 'X 100', cx, cy - R * 0.2, R * 0.075, '#d8d6cf', 600);
    // Hour meter window.
    ctx.fillStyle = '#050505';
    ctx.fillRect(cx - R * 0.22, cy + R * 0.34, R * 0.44, R * 0.15);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: GaugeData): void {
    const R = r * 0.92;
    const hrs = (1234.5 + d.flightSec / 3600).toFixed(1).padStart(6, '0');
    ctx.font = `600 ${R * 0.12}px ${NUM_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < hrs.length; i++) {
      ctx.fillStyle = i === hrs.length - 1 ? '#ddd' : '#f2f0e6';
      ctx.fillText(hrs[i], cx - R * 0.18 + i * R * 0.072, cy + R * 0.42);
    }
    needle(ctx, cx, cy, r * 0.82, this.ang(this.n.v), r * 0.045);
  }
}

// -------------------------------------------------------------------------------------------------
// Dual gauge (two half-scale needles: fuel L/R, oil temp/press)
// -------------------------------------------------------------------------------------------------

export class DualGauge extends Gauge {
  private a = new Dyn(4, 0.9, 0, 1);
  private b = new Dyn(4, 0.9, 0, 1);
  constructor(private title: string, private la: string, private lb: string, private get: (d: GaugeData) => [number, number], private bands: { a?: [number, number, string][]; b?: [number, number, string][] } = {}, size = 192) {
    super(size);
    this.interval = 1 / 10;
  }
  protected step(d: GaugeData, dt: number): void {
    const [va, vb] = this.get(d);
    this.a.update(va, dt);
    this.b.update(vb, dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    // Left scale from 210 to 330 deg (bottom-left to top-left), right scale mirrored.
    const angA = (t: number) => 225 + t * 90;
    const angB = (t: number) => 135 - t * 90;
    for (const [t0, t1, c] of this.bands.a ?? []) arcBand(ctx, cx, cy, R * 0.86, R * 0.1, angA(t0), angA(t1), c);
    for (const [t0, t1, c] of this.bands.b ?? []) arcBand(ctx, cx, cy, R * 0.86, R * 0.1, angB(t1), angB(t0), c);
    for (let i = 0; i <= 4; i++) {
      tickAt(ctx, cx, cy, R * 0.74, R * 0.96, angA(i / 4), R * (i % 2 ? 0.02 : 0.035));
      tickAt(ctx, cx, cy, R * 0.74, R * 0.96, angB(i / 4), R * (i % 2 ? 0.02 : 0.035));
    }
    label(ctx, this.la, cx - R * 0.42, cy, R * 0.15, '#f2f0e6', 700);
    label(ctx, this.lb, cx + R * 0.42, cy, R * 0.15, '#f2f0e6', 700);
    label(ctx, this.title, cx, cy - R * 0.5, R * 0.14, '#d8d6cf', 700);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const R = r * 0.92;
    needle(ctx, cx, cy + R * 0.0, R * 0.8, 225 + this.a.v * 90, R * 0.06, { tail: R * 0.1, hub: R * 0.08 });
    needle(ctx, cx, cy + R * 0.0, R * 0.8, 135 - this.b.v * 90, R * 0.06, { tail: R * 0.1, hub: R * 0.08 });
  }
}

// -------------------------------------------------------------------------------------------------
// Generic single-needle gauge (manifold pressure, suction, oil, EGT, g-meter, ...)
// -------------------------------------------------------------------------------------------------

export interface SimpleSpec {
  title: string;
  sub?: string;
  min: number;
  max: number;
  /** Dial angles (deg from 12 o'clock) for min and max. */
  a0?: number;
  a1?: number;
  major: number;
  minor: number;
  labelEvery?: number;
  labelScale?: number;
  bands?: [number, number, string][];
  redline?: number;
  value: (d: GaugeData) => number;
  omega?: number;
  zeta?: number;
  /** Extra max/min memory needles (g-meter). */
  memory?: (d: GaugeData) => [number, number];
}

export class SimpleGauge extends Gauge {
  private n: Dyn;
  private mem: [number, number] = [0, 0];
  constructor(private spec: SimpleSpec, size = 192) {
    super(size);
    this.n = new Dyn(spec.omega ?? 8, spec.zeta ?? 0.8);
  }
  private ang(v: number): number {
    const { min, max } = this.spec;
    const a0 = this.spec.a0 ?? -135, a1 = this.spec.a1 ?? 135;
    return a0 + ((clampN(v, min - (max - min) * 0.03, max + (max - min) * 0.03) - min) / (max - min)) * (a1 - a0);
  }
  protected step(d: GaugeData, dt: number): void {
    this.n.update(this.spec.value(d), dt);
    if (this.spec.memory) this.mem = this.spec.memory(d);
  }
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const s = this.spec;
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    for (const [v0, v1, c] of s.bands ?? []) arcBand(ctx, cx, cy, R * 0.9, R * 0.09, this.ang(v0), this.ang(v1), c);
    if (s.redline !== undefined) tickAt(ctx, cx, cy, R * 0.76, R, this.ang(s.redline), R * 0.04, '#e8262a');
    const eps = 1e-6;
    for (let v = s.min; v <= s.max + eps; v += s.minor) {
      const major = Math.abs(v / s.major - Math.round(v / s.major)) < 1e-4;
      tickAt(ctx, cx, cy, major ? R * 0.8 : R * 0.9, R, this.ang(v), major ? R * 0.03 : R * 0.016);
    }
    const le = s.labelEvery ?? s.major;
    for (let v = s.min; v <= s.max + eps; v += le) {
      const t = String(Math.round(v * (s.labelScale ?? 1) * 10) / 10);
      radialLabel(ctx, t, cx, cy, R * 0.6, this.ang(v), R * (t.length > 2 ? 0.15 : 0.18));
    }
    label(ctx, s.title, cx, cy + R * 0.36, R * 0.11, '#d8d6cf', 700);
    if (s.sub) label(ctx, s.sub, cx, cy + R * 0.5, R * 0.08, '#bdbbb4', 600);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    const R = r * 0.92;
    if (this.spec.memory) {
      for (const m of this.mem) needle(ctx, cx, cy, R * 0.78, this.ang(m), R * 0.03, { color: '#f0c419', tail: R * 0.05, hub: R * 0.05 });
    }
    needle(ctx, cx, cy, R * 0.84, this.ang(this.n.v), R * 0.05, { tip: 'point' });
  }
}

// -------------------------------------------------------------------------------------------------
// Clock
// -------------------------------------------------------------------------------------------------

export class ClockGauge extends Gauge {
  constructor(size = 192) {
    super(size);
    this.interval = 0.25;
  }
  protected step(): void {}
  protected drawBg(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    face(ctx, cx, cy, r);
    const R = r * 0.92;
    ticks(ctx, cx, cy, R * 0.9, R, 0, 360, 60, R * 0.014);
    ticks(ctx, cx, cy, R * 0.78, R, 0, 360, 12, R * 0.035);
    for (let h = 1; h <= 12; h++) radialLabel(ctx, String(h), cx, cy, R * 0.62, h * 30, R * 0.17);
    label(ctx, 'CLOCK', cx, cy + R * 0.32, R * 0.08, '#bdbbb4', 600);
    rimShadow(ctx, cx, cy, r);
  }
  protected drawDyn(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, d: GaugeData): void {
    const R = r * 0.92;
    const t = d.timeSec;
    needle(ctx, cx, cy, R * 0.5, ((t / 3600) % 12) * 30, R * 0.06, { tip: 'blunt', tail: R * 0.08 });
    needle(ctx, cx, cy, R * 0.78, ((t / 60) % 60) * 6, R * 0.045, { tip: 'blunt', tail: R * 0.1 });
    needle(ctx, cx, cy, R * 0.85, Math.floor(t % 60) * 6, R * 0.015, { color: '#e8262a', tail: R * 0.2, hub: R * 0.04 });
  }
}

// -------------------------------------------------------------------------------------------------
// Rectangular slip indicator (aerobatic panel)
// -------------------------------------------------------------------------------------------------

export class SlipBallGauge extends Gauge {
  private ball = new Dyn(5, 0.3, -1, 1);
  constructor(w = 256, h = 64) {
    super(w, h);
  }
  protected step(d: GaugeData, dt: number): void {
    this.ball.update(clampN(d.ball, -1.2, 1.2), dt);
  }
  protected drawBg(ctx: CanvasRenderingContext2D): void {
    const W = this.S, H = this.H;
    ctx.fillStyle = '#111214';
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#c9d2c0');
    g.addColorStop(0.5, '#eef3e8');
    g.addColorStop(1, '#a9b39f');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(W * 0.06, H * 0.2, W * 0.88, H * 0.6, H * 0.3);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = W * 0.012;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + s * H * 0.32, H * 0.2);
      ctx.lineTo(W / 2 + s * H * 0.32, H * 0.8);
      ctx.stroke();
    }
  }
  protected drawDyn(ctx: CanvasRenderingContext2D): void {
    const W = this.S, H = this.H;
    const x = W / 2 + this.ball.v * W * 0.34;
    const gr = ctx.createRadialGradient(x - H * 0.06, H * 0.42, H * 0.02, x, H / 2, H * 0.26);
    gr.addColorStop(0, '#666');
    gr.addColorStop(1, '#050505');
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(x, H / 2, H * 0.25, 0, TAU);
    ctx.fill();
  }
}
