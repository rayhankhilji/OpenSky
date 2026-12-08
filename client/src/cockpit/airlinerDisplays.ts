// Airliner-specific screens and panel artwork: engine/warning display (E/WD), system display (SD,
// wheel page), flight control unit (FCU) windows & lamps, MCDU, EFIS control panels and overhead
// panel. All draw into 2D canvases used as textures.

import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';
import { AV, AVIONICS_FONT } from '../ui/pfd';

const FT = 3.28084;
const rad = (d: number) => (d * Math.PI) / 180;

function txt(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, color: string, align: CanvasTextAlign = 'center', weight = 600, font = AVIONICS_FONT): void {
  ctx.font = `${weight} ${px}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y);
}

// -------------------------------------------------------------------------------------------------
// Engine / warning display
// -------------------------------------------------------------------------------------------------

function engineDial(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, frac: number, value: string, redFrac: number, amberFrac = 2, cmd?: number): void {
  const a0 = -210, a1 = 0; // degrees (canvas): from lower-left round over the top to the right
  const ang = (f: number) => rad(a0 + (a1 - a0) * Math.max(0, Math.min(1.05, f)));
  ctx.lineWidth = 3;
  ctx.strokeStyle = AV.white;
  ctx.beginPath();
  ctx.arc(cx, cy, r, ang(0), ang(redFrac));
  ctx.stroke();
  ctx.strokeStyle = AV.red;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, ang(redFrac), ang(1));
  ctx.stroke();
  if (amberFrac < 1) {
    ctx.strokeStyle = AV.amber;
    ctx.beginPath();
    ctx.arc(cx, cy, r, ang(amberFrac), ang(redFrac));
    ctx.stroke();
  }
  ctx.strokeStyle = AV.white;
  ctx.lineWidth = 2;
  for (let i = 0; i <= 5; i++) {
    const a = ang(i / 5);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.lineTo(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7));
    ctx.stroke();
  }
  // Needle.
  const a = ang(frac);
  ctx.strokeStyle = AV.green;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(a) * r * 0.25, cy + Math.sin(a) * r * 0.25);
  ctx.lineTo(cx + Math.cos(a) * (r + 6), cy + Math.sin(a) * (r + 6));
  ctx.stroke();
  if (cmd !== undefined) {
    const c = ang(cmd);
    ctx.fillStyle = AV.cyan;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(c) * (r + 9), cy + Math.sin(c) * (r + 9), 4, 0, Math.PI * 2);
    ctx.fill();
  }
  // Digital box.
  ctx.strokeStyle = '#8b9199';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - 4, cy - 2, r * 1.0, r * 0.52);
  txt(ctx, value, cx + r * 0.92, cy + r * 0.42, r * 0.42, AV.green, 'right', 700);
}

export interface EwdState {
  t: Telemetry;
  def: AircraftDef;
  ap: AutopilotState;
  warnings: string[];
}

export function drawEWD(ctx: CanvasRenderingContext2D, s: EwdState): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const k = W / 512;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  const t = s.t;
  const n1 = 19 + t.n1 * 81 + t.afterburner * 4;
  const egt = 390 + t.n1 * 480 + (t.reverser > 0.1 ? 40 : 0);
  const n2 = 58 + t.n1 * 42;
  const ff = Math.round((280 + t.n1 * t.n1 * 2900) / 10) * 10;
  // N1 dials.
  for (const [i, x] of [[0, 112], [1, 268]] as const) {
    engineDial(ctx, x, 78, 52, n1 / 110, n1.toFixed(1), 101 / 110, 2, t.autothrottle ? t.throttle : undefined);
    engineDial(ctx, x, 182, 38, (egt - 200) / 900, String(Math.round(egt)), 0.92, 0.84);
    txt(ctx, n2.toFixed(1), x + 18, 262, 22, AV.green, 'right', 700);
    txt(ctx, String(ff), x + 18, 292, 22, AV.green, 'right', 700);
    if (t.reverser > 0.1) {
      ctx.strokeStyle = AV.green;
      ctx.strokeRect(x - 24, 16, 48, 22);
      txt(ctx, 'REV', x, 33, 18, AV.green);
    }
    void i;
  }
  txt(ctx, 'N1', 190, 72, 17, AV.white);
  txt(ctx, '%', 190, 92, 15, AV.cyan);
  txt(ctx, 'EGT', 190, 178, 17, AV.white);
  txt(ctx, '°C', 190, 198, 15, AV.cyan);
  txt(ctx, 'N2', 190, 256, 17, AV.white);
  txt(ctx, '%', 190, 274, 14, AV.cyan);
  txt(ctx, 'FF', 190, 292, 17, AV.white);
  txt(ctx, 'KG/H', 190, 308, 13, AV.cyan);
  // Thrust mode / limit at the top right.
  const mode = t.reverser > 0.1 ? 'REV' : t.throttle > 0.95 ? 'TOGA' : t.throttle > 0.82 ? 'MCT' : 'CL';
  txt(ctx, mode, 420, 36, 22, AV.cyan, 'left', 700);
  txt(ctx, (85 + t.throttle * 15).toFixed(1), 492, 64, 22, AV.green, 'right', 700);
  txt(ctx, '%', 500, 64, 15, AV.cyan, 'left');
  // FOB.
  txt(ctx, 'FOB :', 340, 132, 18, AV.white, 'left');
  txt(ctx, '12450', 470, 132, 22, AV.green, 'right', 700);
  txt(ctx, 'KG', 476, 132, 15, AV.cyan, 'left');
  // Slats / flaps indicator.
  drawSlatFlap(ctx, 420, 196, t, s.def);
  // Separator and memo / warnings.
  ctx.strokeStyle = AV.white;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(14, 330);
  ctx.lineTo(498, 330);
  ctx.moveTo(330, 340);
  ctx.lineTo(330, 500);
  ctx.stroke();
  let y = 362;
  const left: { s: string; c: string }[] = [];
  for (const w of s.warnings) left.push({ s: w, c: w.startsWith('!') ? AV.red : AV.amber });
  if (!left.length) {
    if (t.onGround) left.push({ s: 'T.O MEMO', c: AV.white }, { s: 'AUTO BRK.....MAX', c: AV.cyan }, { s: 'SIGNS ON', c: AV.green }, { s: 'SPLRS.........ARM', c: AV.cyan }, { s: 'FLAPS.........T.O', c: AV.cyan });
    else left.push({ s: 'SEAT BELTS', c: AV.green }, { s: 'NO SMOKING', c: AV.green });
  }
  for (const l of left.slice(0, 6)) {
    txt(ctx, l.s.replace(/^!/, ''), 22, y, 20, l.c, 'left', 600);
    y += 26;
  }
  y = 362;
  const right: { s: string; c: string }[] = [];
  if (s.ap.engaged) right.push({ s: 'AP1', c: AV.green });
  if (t.spoilers > 0.05 && !t.onGround) right.push({ s: 'SPEED BRK', c: t.throttle > 0.3 ? AV.amber : AV.green });
  if (t.parkingBrake) right.push({ s: 'PARK BRK', c: AV.green });
  right.push({ s: 'LDG LT', c: AV.green });
  if (t.flapIndex > 0 && t.onGround) right.push({ s: 'T.O CONFIG', c: AV.green });
  for (const r of right.slice(0, 6)) {
    txt(ctx, r.s, 344, y, 20, r.c, 'left', 600);
    y += 26;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  void H;
}

function drawSlatFlap(ctx: CanvasRenderingContext2D, cx: number, cy: number, t: Telemetry, def: AircraftDef): void {
  const f = t.flapPos;
  const n = def.flaps.labels.length - 1;
  txt(ctx, 'S', cx - 52, cy - 14, 16, AV.white);
  txt(ctx, 'F', cx + 56, cy - 14, 16, AV.white);
  // Wing symbol.
  ctx.fillStyle = AV.white;
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy - 8);
  ctx.lineTo(cx + 14, cy - 8);
  ctx.lineTo(cx + 18, cy);
  ctx.lineTo(cx - 18, cy);
  ctx.closePath();
  ctx.fill();
  // Slats (left) and flaps (right) as lines with a moving triangle.
  ctx.strokeStyle = AV.white;
  ctx.lineWidth = 1.5;
  for (let i = 1; i <= n; i++) {
    ctx.fillStyle = '#ccc';
    ctx.fillRect(cx + 18 + i * 14, cy + i * 7, 3, 3);
    ctx.fillRect(cx - 21 - i * 12, cy + i * 6, 3, 3);
  }
  const fx = cx + 18 + f * n * 14, fy = cy + f * n * 7;
  const sx = cx - 21 - Math.min(1, f * 2) * Math.min(n, 3) * 12, sy = cy + Math.min(1, f * 2) * Math.min(n, 3) * 6;
  ctx.fillStyle = f > 0.01 ? AV.green : '#000';
  ctx.strokeStyle = AV.green;
  ctx.lineWidth = 2;
  for (const [x, y, d] of [[fx, fy, 1], [sx, sy, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + d * 14, y + 4);
    ctx.lineTo(x, y + 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  const moving = Math.abs(f - def.flaps.positions[t.flapIndex]) > 0.01;
  const conf = def.flaps.labels[t.flapIndex] ?? '';
  if (t.flapIndex > 0 || f > 0.01) txt(ctx, conf === 'FULL' ? 'FULL' : conf, cx, cy + 50, 22, moving ? AV.cyan : AV.green, 'center', 700);
  txt(ctx, 'FLAP', cx, cy - 26, 14, AV.white);
}

// -------------------------------------------------------------------------------------------------
// System display: wheel page + permanent data line
// -------------------------------------------------------------------------------------------------

export function drawSD(ctx: CanvasRenderingContext2D, t: Telemetry, def: AircraftDef, gearDown: boolean, utcSec: number): void {
  const W = ctx.canvas.width;
  const k = W / 512;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 512, 512);
  txt(ctx, 'WHEEL', 256, 30, 22, AV.white, 'center', 700);
  ctx.strokeStyle = AV.white;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(210, 36);
  ctx.lineTo(302, 36);
  ctx.stroke();
  // Spoilers row.
  for (let i = 0; i < 10; i++) {
    const x = 70 + i * 40 + (i >= 5 ? 12 : 0);
    const up = t.spoilers > 0.05;
    ctx.strokeStyle = AV.green;
    ctx.fillStyle = AV.green;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 10, 78);
    ctx.lineTo(x + 10, 78);
    ctx.stroke();
    if (up) {
      ctx.beginPath();
      ctx.moveTo(x, 54);
      ctx.lineTo(x - 7, 66);
      ctx.lineTo(x + 7, 66);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(x - 1.5, 64, 3, 14);
    }
  }
  txt(ctx, 'SPLRS', 256, 104, 16, AV.white);
  // Gear: three sets of triangles (nose, left, right).
  const g = t.gearPos;
  const locked = g > 0.99 || g < 0.01;
  const gearCol = g > 0.99 ? AV.green : g < 0.01 ? '#333' : AV.red;
  for (const [x, y, lbl] of [[256, 150, 'NOSE'], [140, 250, 'LH'], [372, 250, 'RH']] as const) {
    for (const dx of [-16, 16]) {
      ctx.fillStyle = gearCol;
      ctx.strokeStyle = gearCol;
      ctx.beginPath();
      ctx.moveTo(x + dx - 12, y - 14);
      ctx.lineTo(x + dx + 12, y - 14);
      ctx.lineTo(x + dx, y + 8);
      ctx.closePath();
      if (g > 0.01) ctx.fill();
      else ctx.stroke();
    }
    if (!locked) txt(ctx, 'UNLK', x, y + 30, 16, AV.red);
    txt(ctx, lbl, x, y - 24, 14, '#aaa');
  }
  // Brake temperatures.
  for (const [x, side] of [[96, 'L'], [416, 'R']] as const) {
    for (let i = 0; i < 2; i++) {
      const bx = x + (i - 0.5) * 70;
      ctx.strokeStyle = '#8b9199';
      ctx.strokeRect(bx - 28, 320, 56, 64);
      const temp = Math.round(60 + t.brakes * 140 + (t.onGround ? 15 : 0));
      txt(ctx, String(temp), bx, 350, 20, AV.green, 'center', 700);
      txt(ctx, String(side === 'L' ? i + 1 : i + 3), bx, 374, 16, AV.white);
    }
  }
  txt(ctx, '°C', 256, 350, 15, AV.cyan);
  txt(ctx, 'REL', 256, 374, 15, AV.white);
  txt(ctx, t.parkingBrake ? 'PARK BRK ON' : t.brakes > 0.05 ? 'BRAKES' : 'AUTO BRK', 256, 300, 17, t.parkingBrake ? AV.amber : AV.green);
  void gearDown;
  // Permanent data line.
  ctx.strokeStyle = AV.white;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 432);
  ctx.lineTo(512, 432);
  for (const x of [170, 340]) {
    ctx.moveTo(x, 432);
    ctx.lineTo(x, 512);
  }
  ctx.stroke();
  const sat = Math.round(15 - t.altitude * 0.0065);
  const tat = Math.round(sat + (t.tas * t.tas) / 2010);
  txt(ctx, 'TAT', 14, 462, 17, AV.white, 'left');
  txt(ctx, `${tat >= 0 ? '+' : ''}${tat}`, 120, 462, 19, AV.green, 'right', 700);
  txt(ctx, '°C', 126, 462, 15, AV.cyan, 'left');
  txt(ctx, 'SAT', 14, 494, 17, AV.white, 'left');
  txt(ctx, `${sat >= 0 ? '+' : ''}${sat}`, 120, 494, 19, AV.green, 'right', 700);
  txt(ctx, '°C', 126, 494, 15, AV.cyan, 'left');
  const hh = Math.floor(utcSec / 3600) % 24, mm = Math.floor(utcSec / 60) % 60;
  txt(ctx, `${String(hh).padStart(2, '0')} H ${String(mm).padStart(2, '0')}`, 255, 480, 21, AV.green, 'center', 700);
  txt(ctx, 'GW', 352, 470, 17, AV.white, 'left');
  txt(ctx, String(Math.round(def.mass / 100) * 100), 470, 470, 19, AV.green, 'right', 700);
  txt(ctx, 'KG', 476, 470, 14, AV.cyan, 'left');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// -------------------------------------------------------------------------------------------------
// FCU (glareshield): panel artwork with LCD windows; `glow` receives only the lit parts.
// -------------------------------------------------------------------------------------------------

export const FCU_W = 1024;
export const FCU_H = 192;
/** Knob centres as fractions of the FCU face (x, y). */
export const FCU_KNOBS: [number, number][] = [[0.135, 0.68], [0.345, 0.68], [0.6, 0.68], [0.84, 0.68]];
/** Push-button centres as fractions (x, y, w, h) and labels. */
export const FCU_BUTTONS: { x: number; y: number; w: number; h: number; label: string; lamp: 'ap' | 'athr' | 'loc' | 'appr' | 'exped' | null }[] = [
  { x: 0.045, y: 0.33, w: 0.05, h: 0.16, label: 'SPD MACH', lamp: null },
  { x: 0.25, y: 0.33, w: 0.05, h: 0.16, label: 'HDG V/S', lamp: null },
  { x: 0.25, y: 0.62, w: 0.05, h: 0.16, label: 'LOC', lamp: 'loc' },
  { x: 0.435, y: 0.33, w: 0.055, h: 0.18, label: 'AP1', lamp: 'ap' },
  { x: 0.5, y: 0.33, w: 0.055, h: 0.18, label: 'AP2', lamp: null },
  { x: 0.467, y: 0.64, w: 0.06, h: 0.18, label: 'A/THR', lamp: 'athr' },
  { x: 0.725, y: 0.62, w: 0.05, h: 0.16, label: 'EXPED', lamp: 'exped' },
  { x: 0.95, y: 0.62, w: 0.05, h: 0.16, label: 'APPR', lamp: 'appr' },
];

export function drawFCU(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, t: Telemetry, ap: AutopilotState): void {
  const W = FCU_W, H = FCU_H;
  const gk = glow.canvas.width / W;
  ctx.setTransform(ctx.canvas.width / W, 0, 0, ctx.canvas.width / W, 0, 0);
  glow.setTransform(gk, 0, 0, gk, 0, 0);
  ctx.fillStyle = '#5a6670';
  ctx.fillRect(0, 0, W, H);
  // Subtle panel shading & screws.
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, W, H);
  const seg = (px: number) => `600 ${px}px "DSEG7 Classic", "JetBrains Mono", "DejaVu Sans Mono", monospace`;
  const lcd = (x: number, w: number, label: string, value: string, sub: string, dot: boolean) => {
    for (const c of [ctx, glow]) {
      c.fillStyle = '#0c0d0c';
      c.fillRect(x, 18, w, 62);
    }
    for (const c of [ctx, glow]) {
      c.font = `600 15px ${AVIONICS_FONT}`;
      c.fillStyle = '#e8a33a';
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.fillText(label, x + 6, 36);
      c.textAlign = 'right';
      c.fillText(sub, x + w - 6, 36);
      c.font = seg(34);
      c.fillStyle = '#ffb347';
      c.fillText(value, x + w - (dot ? 26 : 8), 74);
      if (dot) {
        c.beginPath();
        c.arc(x + w - 13, 62, 6, 0, Math.PI * 2);
        c.fill();
      }
    }
  };
  const on = ap.engaged;
  lcd(40, 180, 'SPD', on && ap.spdMode ? String(Math.round(ap.speed)).padStart(3, '0') : '---', '', !(on && ap.spdMode));
  lcd(260, 190, 'HDG', on && ap.hdgMode ? String(Math.round(ap.heading) % 360).padStart(3, '0') : '---', 'LAT', !(on && ap.hdgMode));
  lcd(520, 200, 'ALT', String(Math.round((ap.altitude * FT) / 100) * 100).padStart(5, '0'), 'LVL/CH', !(on && ap.altMode));
  lcd(760, 200, 'V/S', on && ap.vsMode ? `${ap.vs >= 0 ? '+' : '-'}${String(Math.round(Math.abs(ap.vs * 196.85) / 100)).padStart(2, '0')}oo` : '-----', '', false);
  // Labels under the knobs.
  const label = (s: string, x: number, y: number, px = 14) => txt(ctx, s, x, y, px, '#f2f2f2', 'center', 600);
  label('SPD', FCU_KNOBS[0][0] * W, 178);
  label('HDG', FCU_KNOBS[1][0] * W, 178);
  label('ALT', FCU_KNOBS[2][0] * W, 178);
  label('100', FCU_KNOBS[2][0] * W - 64, 150, 12);
  label('1000', FCU_KNOBS[2][0] * W + 64, 150, 12);
  label('V/S', FCU_KNOBS[3][0] * W, 178);
  // Buttons and lamps (lamp bars are emissive).
  const lampOn = { ap: on, athr: t.autothrottle || (on && ap.spdMode), loc: false, appr: false, exped: false };
  for (const b of FCU_BUTTONS) {
    const x = b.x * W, y = b.y * H, w = b.w * W, h = b.h * H;
    ctx.fillStyle = '#2b3036';
    ctx.fillRect(x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6);
    ctx.fillStyle = '#3c434b';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    label(b.label, x, y + h / 2 + 15, 12);
    if (b.lamp) {
      const lit = lampOn[b.lamp];
      for (const c of [ctx, glow]) {
        c.fillStyle = lit ? '#3dff6a' : '#1a221c';
        c.fillRect(x - w * 0.3, y - h * 0.18, w * 0.6, h * 0.16);
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  glow.setTransform(1, 0, 0, 1, 0, 0);
}

// -------------------------------------------------------------------------------------------------
// Static-ish panel artwork
// -------------------------------------------------------------------------------------------------

export function drawMCDU(ctx: CanvasRenderingContext2D, t: Telemetry, side: 1 | 2): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const k = W / 256;
  const f = (s: string, x: number, y: number, c: string, sz = 14, align: CanvasTextAlign = 'left') => txt(ctx, s, x * k, y * k, sz * k, c, align, 600, '"JetBrains Mono", "DejaVu Sans Mono", monospace');
  f(side === 1 ? ' PERF CRZ' : '  F-PLN', 128, 18, AV.white, 15, 'center');
  f('ACT MODE', 6, 40, AV.white, 11);
  f('ECON', 6, 56, AV.green);
  f('CI', 6, 78, AV.white, 11);
  f('35', 6, 94, AV.cyan);
  f('MANAGED', 250, 40, AV.white, 11, 'right');
  f(`.${Math.round(Math.max(0.3, t.mach) * 100)}`, 250, 56, AV.magenta, 14, 'right');
  f('PRESEL', 250, 78, AV.white, 11, 'right');
  f('[ ]', 250, 94, AV.cyan, 14, 'right');
  f('DEST', 6, 118, AV.white, 11);
  f('UTC  DIST  EFOB', 128, 118, AV.white, 11, 'center');
  f('KSFO  1432  212  5.8', 6, 134, AV.green, 13);
  f('<PHASE  NEXT PHASE>', 128, 182, AV.white, 13, 'center');
  f(`ALT ${Math.round(t.altitude * FT / 100) * 100}`, 6, 206, AV.cyan, 12);
}

export function drawOverhead(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const gk = glow.canvas.width / W;
  ctx.fillStyle = '#5b6771';
  ctx.fillRect(0, 0, W, H);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Panel sections in a grid; each with a title, outline and rows of push buttons.
  const cols = 4, rows = 5;
  const titles = ['ADIRS', 'FLT CTL', 'EVAC', 'EMER ELEC', 'GPWS', 'RCDR', 'OXYGEN', 'CALLS', 'FIRE', 'HYD', 'FUEL', 'ELEC', 'AIR COND', 'ANTI ICE', 'CABIN PRESS', 'APU', 'EXT LT', 'INT LT', 'SIGNS', 'WIPER'];
  const sw = W / cols, sh = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * sw, y0 = r * sh;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 3;
      ctx.strokeRect(x0 + 4, y0 + 4, sw - 8, sh - 8);
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + 6, y0 + 6, sw - 12, sh - 12);
      const title = titles[(r * cols + c) % titles.length];
      ctx.fillStyle = '#5b6771';
      ctx.font = `700 ${sh * 0.075}px ${AVIONICS_FONT}`;
      const tw = ctx.measureText(title).width;
      ctx.fillRect(x0 + sw / 2 - tw / 2 - 6, y0, tw + 12, sh * 0.1);
      txt(ctx, title, x0 + sw / 2, y0 + sh * 0.08, sh * 0.075, '#f4f4f4', 'center', 700);
      // White lines connecting groups.
      ctx.strokeStyle = 'rgba(240,240,240,0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0 + sw * 0.15, y0 + sh * 0.53);
      ctx.lineTo(x0 + sw * 0.85, y0 + sh * 0.53);
      ctx.stroke();
      const nb = 3 + Math.floor(rnd() * 3);
      for (let i = 0; i < nb; i++) {
        for (let j = 0; j < 2; j++) {
          const bx = x0 + sw * (0.12 + (i + 0.5) * (0.76 / nb));
          const by = y0 + sh * (0.33 + j * 0.38);
          const bw = sw * 0.12, bh = sh * 0.18;
          const kind = rnd();
          if (kind < 0.18) {
            // Rotary selector.
            ctx.fillStyle = '#1b1d20';
            ctx.beginPath();
            ctx.arc(bx, by, bw * 0.38, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#e6e6e6';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + bw * 0.3, by - bw * 0.2);
            ctx.stroke();
            continue;
          }
          ctx.fillStyle = '#1a1c1f';
          ctx.fillRect(bx - bw / 2 - 2, by - bh / 2 - 2, bw + 4, bh + 4);
          const bg = ctx.createLinearGradient(bx, by - bh / 2, bx, by + bh / 2);
          bg.addColorStop(0, '#3b3f44');
          bg.addColorStop(1, '#25282c');
          ctx.fillStyle = bg;
          ctx.fillRect(bx - bw / 2, by - bh / 2, bw, bh);
          // Legends: most dark ("lights out"), a few lit.
          const lit = rnd();
          const legend = lit < 0.12 ? ['ON', '#7fd8ff'] : lit < 0.2 ? ['OFF', '#f4f4f4'] : lit < 0.24 ? ['FAULT', '#ffae00'] : null;
          for (const [cc, kk] of [[ctx, 1], [glow, gk]] as const) {
            cc.save();
            cc.scale(kk, kk);
            cc.fillStyle = legend ? legend[1] : '#2e3236';
            cc.font = `700 ${bh * 0.32}px ${AVIONICS_FONT}`;
            cc.textAlign = 'center';
            cc.textBaseline = 'middle';
            if (legend) cc.fillText(legend[0], bx, by + bh * 0.22);
            else {
              cc.fillStyle = cc === glow ? '#000' : '#30353a';
              cc.fillRect(bx - bw * 0.3, by + bh * 0.12, bw * 0.6, bh * 0.16);
            }
            cc.restore();
          }
          txt(ctx, ['PUMP', 'BAT', 'GEN', 'PACK', 'ENG', 'BLEED', 'X FEED', 'ADR', 'IR', 'WING', 'PROBE', 'SEAT'][Math.floor(rnd() * 12)], bx, by - bh / 2 - 6, sh * 0.055, '#e8e8e8', 'center', 600);
        }
      }
    }
  }
}

export function drawEfisPanel(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, side: 1 | 2, warn: boolean, caut: boolean): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const gk = glow.canvas.width / W;
  ctx.fillStyle = '#5a6670';
  ctx.fillRect(0, 0, W, H);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  // Baro window.
  for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
    c.save();
    c.scale(k, k);
    c.fillStyle = '#0c0d0c';
    c.fillRect(W * 0.08, H * 0.1, W * 0.34, H * 0.28);
    c.font = `600 ${H * 0.2}px "JetBrains Mono", monospace`;
    c.fillStyle = '#ffb347';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('1013', W * 0.25, H * 0.25);
    c.restore();
  }
  txt(ctx, 'QNH', W * 0.25, H * 0.5, H * 0.09, '#f2f2f2');
  ['CSTR', 'WPT', 'VOR.D', 'NDB', 'ARPT'].forEach((s, i) => {
    const x = W * (0.08 + i * 0.085) + W * 0.03;
    ctx.fillStyle = '#3c434b';
    ctx.fillRect(x - W * 0.03, H * 0.68, W * 0.06, H * 0.16);
    txt(ctx, s, x, H * 0.64, H * 0.07, '#f2f2f2');
  });
  txt(ctx, 'MODE', W * 0.62, H * 0.92, H * 0.08, '#f2f2f2');
  txt(ctx, 'RANGE', W * 0.8, H * 0.92, H * 0.08, '#f2f2f2');
  // Master warning / caution (outboard).
  const mx = side === 1 ? W * 0.93 : W * 0.07;
  for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
    c.save();
    c.scale(k, k);
    c.fillStyle = warn ? '#ff2b2b' : '#3a1212';
    c.fillRect(mx - W * 0.05, H * 0.08, W * 0.1, H * 0.36);
    c.fillStyle = caut ? '#ffae00' : '#3a2a08';
    c.fillRect(mx - W * 0.05, H * 0.52, W * 0.1, H * 0.36);
    c.fillStyle = warn ? '#fff' : '#5a2222';
    c.font = `800 ${H * 0.09}px ${AVIONICS_FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('MASTER', mx, H * 0.2);
    c.fillText('WARN', mx, H * 0.32);
    c.fillStyle = caut ? '#fff' : '#5a4a22';
    c.fillText('MASTER', mx, H * 0.64);
    c.fillText('CAUT', mx, H * 0.76);
    c.restore();
  }
}

/** Pedestal top artwork. Coordinates in metres on the pedestal top (x right, z aft), extents in `ped`. */
export function drawPedestal(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, ped: { x0: number; x1: number; z0: number; z1: number }): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const m = W / (ped.x1 - ped.x0);
  const X = (x: number) => (x - ped.x0) * m;
  const Z = (z: number) => (z - ped.z0) * m;
  ctx.fillStyle = '#56626c';
  ctx.fillRect(0, 0, W, H);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  const gk = glow.canvas.width / W;
  const lbl = (s: string, x: number, z: number, size: number, align: CanvasTextAlign = 'center', col = '#f4f4f4') => {
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.font = `700 ${size * m * k}px ${AVIONICS_FONT}`;
      c.fillStyle = c === glow ? '#ffffff' : col;
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.fillText(s, X(x) * k, Z(z) * k);
    }
  };
  const box = (x0: number, z0: number, x1: number, z1: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(X(x0), Z(z0), (x1 - x0) * m, (z1 - z0) * m);
  };
  // Section outlines.
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 0.003 * m;
  for (const z of [-0.36, -0.01, 0.17, 0.35]) {
    ctx.beginPath();
    ctx.moveTo(0, Z(z));
    ctx.lineTo(W, Z(z));
    ctx.stroke();
  }
  // Thrust quadrant (levers pivot at z = -0.18; detents follow the lever arc).
  box(-0.075, -0.34, 0.075, -0.03, '#2f353b');
  const det: [string, number][] = [['TOGA', -0.305], ['FLX MCT', -0.285], ['CL', -0.235], ['IDLE', -0.18], ['REV', -0.1]];
  for (const [s, z] of det) {
    lbl(s, -0.082, z, 0.0085, 'right');
    lbl(s, 0.082, z, 0.0085, 'left');
    ctx.fillStyle = '#e8e8e8';
    ctx.fillRect(X(-0.075), Z(z) - 1, 0.015 * m, 2);
    ctx.fillRect(X(0.06), Z(z) - 1, 0.015 * m, 2);
  }
  lbl('A/THR', 0, -0.345, 0.008);
  // Speed brake & flaps.
  box(-0.18, -0.26, -0.16, -0.17, '#2f353b');
  lbl('SPEED BRAKE', -0.17, -0.12, 0.0075);
  lbl('RET', -0.145, -0.255, 0.007, 'left');
  lbl('FULL', -0.145, -0.185, 0.007, 'left');
  box(0.16, -0.26, 0.18, -0.07, '#2f353b');
  lbl('FLAPS', 0.17, -0.045, 0.0075);
  ['0', '1', '2', '3', 'FULL'].forEach((s, i) => lbl(s, 0.19, -0.25 + i * 0.0425, 0.0068, 'left'));
  // Engine masters and mode selector.
  lbl('ENG', 0, 0.2, 0.009);
  lbl('MASTER 1', -0.06, 0.225, 0.0062);
  lbl('MASTER 2', 0.06, 0.225, 0.0062);
  lbl('ON', -0.1, 0.25, 0.006);
  lbl('OFF', -0.1, 0.28, 0.006);
  lbl('CRANK  NORM  IGN START', 0, 0.32, 0.0062);
  for (const x of [-0.06, 0.06]) {
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.fillStyle = '#3a1c1c';
      c.fillRect((X(x) - 0.018 * m) * k, Z(0.29) * k, 0.036 * m * k, 0.014 * m * k);
    }
    lbl('FIRE', x, 0.297, 0.0055, 'center', '#ff8a8a');
  }
  // Radio management / audio panels (aft).
  for (const x of [-0.105, 0.105]) {
    box(x - 0.09, 0.0, x + 0.09, 0.15, '#2f353b');
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.fillStyle = '#0c0d0c';
      c.fillRect((X(x - 0.075)) * k, Z(0.015) * k, 0.065 * m * k, 0.022 * m * k);
      c.fillRect((X(x + 0.01)) * k, Z(0.015) * k, 0.065 * m * k, 0.022 * m * k);
      c.font = `600 ${0.014 * m * k}px "JetBrains Mono", monospace`;
      c.fillStyle = '#ffb347';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('118.700', X(x - 0.042) * k, Z(0.026) * k);
      c.fillText('121.500', X(x + 0.042) * k, Z(0.026) * k);
    }
    for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) box(x - 0.08 + i * 0.028, 0.06 + r * 0.04, x - 0.08 + i * 0.028 + 0.02, 0.06 + r * 0.04 + 0.022, '#3c434b');
    lbl('RMP', x, 0.142, 0.0065);
  }
  lbl('PARK BRK', 0, 0.395, 0.008);
  lbl('OFF', -0.03, 0.43, 0.0065);
  lbl('ON', 0.03, 0.43, 0.0065);
}

