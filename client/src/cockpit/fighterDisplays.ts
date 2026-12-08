// Fighter avionics: head-up display symbology, MFD engine/attitude page with OSB labels, and the
// up-front control data-entry display.
//
// The HUD canvas is mapped onto a plane perpendicular to the boresight at a fixed distance from the
// pilot's eye. Because the cockpit camera only rotates about the eye point, drawing symbols at
// d * tan(angle) on that plane is optically identical to a collimated (infinity-focused) HUD: the
// horizon line and flight path marker sit exactly on the real horizon / velocity vector.

import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';
import { AV, AVIONICS_FONT } from '../ui/pfd';

const D2R = Math.PI / 180;
const HUD_GREEN = '#5dff8a';
const MONO = '"B612 Mono", "Roboto Mono", "JetBrains Mono", "DejaVu Sans Mono", monospace';

export interface HudGeom {
  /** Plane distance from the eye (m), and extents of the canvas on that plane (m, x right / y up). */
  d: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface HudState {
  t: Telemetry;
  def: AircraftDef;
  ap: AutopilotState;
  gMax: number;
  brightness: number;
}

/** Draw HUD symbology on a transparent canvas covering the HUD plane described by `g`. */
export function drawHud(ctx: CanvasRenderingContext2D, g: HudGeom, s: HudState): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.clearRect(0, 0, W, H);
  const t = s.t;
  const sx = W / (g.x1 - g.x0), sy = H / (g.y1 - g.y0);
  // Angle (deg, az right / el up) -> canvas pixels.
  const P = (az: number, el: number): [number, number] => [(g.d * Math.tan(az * D2R) - g.x0) * sx, (g.y1 - g.d * Math.tan(el * D2R)) * sy];
  const [bx, by] = P(0, 0); // boresight
  const ppd = g.d * Math.tan(D2R) * sx; // px per degree near the centre
  const u = W / 512;
  ctx.save();
  ctx.strokeStyle = HUD_GREEN;
  ctx.fillStyle = HUD_GREEN;
  ctx.lineWidth = 2.2 * u;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(93,255,138,0.75)';
  ctx.shadowBlur = 6 * u;
  ctx.globalAlpha = Math.max(0.2, Math.min(1, s.brightness));
  const text = (str: string, x: number, y: number, px: number, align: CanvasTextAlign = 'center') => {
    ctx.font = `600 ${px * u}px ${MONO}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
  };

  // Flight path marker from body-frame velocity direction (alpha / beta).
  const azLim = Math.atan(g.x1 / g.d) / D2R - 2;
  const elHi = Math.atan(g.y1 / g.d) / D2R - 3, elLo = Math.atan(g.y0 / g.d) / D2R + 3;
  const fpmAz = Math.max(-azLim, Math.min(azLim, t.beta));
  const fpmEl = Math.max(elLo, Math.min(elHi, -t.alpha));
  const [fx, fy] = t.tas > 20 ? P(fpmAz, fpmEl) : [bx, by];

  // Pitch ladder, rotated with bank about the flight path marker, centred laterally on it.
  ctx.save();
  ctx.beginPath();
  ctx.rect(W * 0.08, H * 0.12, W * 0.84, H * 0.7);
  ctx.clip();
  ctx.translate(fx, fy);
  ctx.rotate(-t.bank * D2R);
  // Pitch is measured from the boresight; the ladder is drawn in the FPM-centred, bank-rotated
  // frame, so shift by the boresight offset expressed in that frame.
  const cb = Math.cos(t.bank * D2R), sb = Math.sin(t.bank * D2R);
  const oy = (bx - fx) * sb + (by - fy) * cb;
  for (let p = -90; p <= 90; p += 5) {
    const rel = oy - (p - t.pitch) * ppd;
    if (rel < -H * 0.6 || rel > H * 0.6) continue;
    if (p === 0) {
      ctx.beginPath();
      ctx.moveTo(-W * 0.42, rel);
      ctx.lineTo(-ppd * 2.2, rel);
      ctx.moveTo(ppd * 2.2, rel);
      ctx.lineTo(W * 0.42, rel);
      ctx.stroke();
      continue;
    }
    const half = ppd * 4.2, gap = ppd * 1.6;
    const tick = (p > 0 ? 1 : -1) * ppd * 0.7;
    ctx.setLineDash(p < 0 ? [ppd * 0.7, ppd * 0.45] : []);
    ctx.beginPath();
    for (const sd of [-1, 1]) {
      // Dive lines bend towards the horizon.
      const bend = p < 0 ? -(Math.abs(p) / 90) * ppd * 1.2 : 0;
      ctx.moveTo(sd * gap, rel);
      ctx.lineTo(sd * half, rel + bend);
      ctx.lineTo(sd * half, rel + bend + tick);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    text(String(Math.abs(p)), -half - ppd * 1.0, rel + (p < 0 ? -ppd * 0.2 : ppd * 0.2), 15, 'right');
    text(String(Math.abs(p)), half + ppd * 1.0, rel + (p < 0 ? -ppd * 0.2 : ppd * 0.2), 15, 'left');
  }
  ctx.restore();

  // Flight path marker.
  ctx.beginPath();
  ctx.arc(fx, fy, ppd * 0.55, 0, Math.PI * 2);
  ctx.moveTo(fx - ppd * 1.6, fy);
  ctx.lineTo(fx - ppd * 0.55, fy);
  ctx.moveTo(fx + ppd * 0.55, fy);
  ctx.lineTo(fx + ppd * 1.6, fy);
  ctx.moveTo(fx, fy - ppd * 0.55);
  ctx.lineTo(fx, fy - ppd * 1.2);
  ctx.stroke();
  // Boresight / gun cross.
  const [gx, gy] = P(0, 0);
  ctx.beginPath();
  ctx.moveTo(gx - ppd * 0.6, gy);
  ctx.lineTo(gx - ppd * 0.2, gy);
  ctx.moveTo(gx + ppd * 0.2, gy);
  ctx.lineTo(gx + ppd * 0.6, gy);
  ctx.moveTo(gx, gy - ppd * 0.6);
  ctx.lineTo(gx, gy - ppd * 0.2);
  ctx.stroke();

  // Heading tape (top).
  const hy = H * 0.06;
  ctx.save();
  ctx.beginPath();
  ctx.rect(W * 0.25, 0, W * 0.5, H * 0.15);
  ctx.clip();
  for (let d = Math.floor((t.heading - 15) / 5) * 5; d <= t.heading + 15; d += 5) {
    const x = W / 2 + (d - t.heading) * ppd * 0.9;
    const hd = ((d % 360) + 360) % 360;
    ctx.beginPath();
    ctx.moveTo(x, hy + 14 * u);
    ctx.lineTo(x, hy + (hd % 10 === 0 ? 4 : 9) * u);
    ctx.stroke();
    if (hd % 10 === 0) text(String(hd / 10).padStart(2, '0'), x, hy - 6 * u, 15);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(W / 2, hy + 16 * u);
  ctx.lineTo(W / 2 - 5 * u, hy + 24 * u);
  ctx.lineTo(W / 2 + 5 * u, hy + 24 * u);
  ctx.closePath();
  ctx.stroke();
  if (s.ap.engaged && s.ap.hdgMode) {
    const d = ((s.ap.heading - t.heading + 540) % 360) - 180;
    const x = W / 2 + Math.max(-15, Math.min(15, d)) * ppd * 0.9;
    ctx.beginPath();
    ctx.moveTo(x - 4 * u, hy + 16 * u);
    ctx.lineTo(x, hy + 10 * u);
    ctx.lineTo(x + 4 * u, hy + 16 * u);
    ctx.stroke();
  }

  // Airspeed (left) and altitude (right) boxes.
  const boxY = H * 0.42;
  const box = (x: number, w: number, str: string, align: CanvasTextAlign) => {
    ctx.strokeRect(x, boxY - 13 * u, w, 26 * u);
    text(str, align === 'right' ? x + w - 6 * u : x + 6 * u, boxY + 1 * u, 20, align);
  };
  box(W * 0.06, 74 * u, String(Math.round(t.ias)), 'right');
  const altFt = t.altitude * 3.28084;
  const altStr = altFt >= 1000 ? `${Math.floor(altFt / 1000)},${String(Math.round(altFt % 1000 / 10) * 10 % 1000).padStart(3, '0')}` : String(Math.round(altFt / 10) * 10);
  box(W * 0.94 - 92 * u, 92 * u, altStr, 'right');
  // Speed & altitude scales (ticks either side of the boxes).
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, H * 0.2, W, H * 0.48);
  ctx.clip();
  for (let k = Math.floor((t.ias - 60) / 10) * 10; k < t.ias + 60; k += 10) {
    const y = boxY + (t.ias - k) * 1.6 * u;
    if (Math.abs(y - boxY) < 16 * u) continue;
    ctx.beginPath();
    ctx.moveTo(W * 0.06 + 74 * u, y);
    ctx.lineTo(W * 0.06 + (k % 50 === 0 ? 62 : 68) * u, y);
    ctx.stroke();
    if (k % 50 === 0) text(String(k), W * 0.06 + 56 * u, y, 13, 'right');
  }
  for (let a = Math.floor((altFt - 500) / 100) * 100; a < altFt + 500; a += 100) {
    const y = boxY + (altFt - a) * 0.17 * u;
    if (Math.abs(y - boxY) < 16 * u) continue;
    const x = W * 0.94 - 92 * u;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - (a % 500 === 0 ? 12 : 6) * u, y);
    ctx.stroke();
    if (a % 500 === 0) text((a / 1000).toFixed(1), x - 14 * u, y, 13, 'right');
  }
  ctx.restore();
  // Left column data: Mach, G, max G, AoA.
  const lx = W * 0.06;
  text(`M ${t.mach.toFixed(2)}`, lx, boxY + 36 * u, 16, 'left');
  text(`G ${t.gLoad.toFixed(1)}`, lx, boxY + 58 * u, 16, 'left');
  text(`${s.gMax.toFixed(1)}`, lx, boxY + 78 * u, 14, 'left');
  text(`α ${t.alpha.toFixed(1)}`, lx, boxY - 36 * u, 16, 'left');
  // Right column: radar altitude, VVI, mode.
  const rx = W * 0.94;
  if (t.agl < 1500) text(`R ${Math.round(t.agl * 3.28084 / 10) * 10}`, rx, boxY + 36 * u, 16, 'right');
  text(`${t.vs >= 0 ? ' ' : '-'}${Math.round(Math.abs(t.vs * 196.85) / 10) * 10}`, rx, boxY - 36 * u, 15, 'right');
  text(s.ap.engaged ? 'AP NAV' : 'NAV', lx, H * 0.9, 16, 'left');
  if (t.afterburner > 0.05) text('AB', rx, H * 0.9, 16, 'right');
  if (!t.onGround && t.gearPos > 0.5) text('GEAR', W / 2, H * 0.8, 15);

  // Bank scale (bottom).
  const cx = W / 2, cy = H * 0.68, R = H * 0.2;
  for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = (90 + b) * D2R;
    const l = (Math.abs(b) % 30 === 0 ? 10 : 6) * u;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.lineTo(cx + Math.cos(a) * (R + l), cy + Math.sin(a) * (R + l));
    ctx.stroke();
  }
  const ba = (90 + Math.max(-60, Math.min(60, -t.bank))) * D2R;
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(ba) * (R - 2 * u), cy + Math.sin(ba) * (R - 2 * u));
  ctx.lineTo(cx + Math.cos(ba + 0.05) * (R - 12 * u), cy + Math.sin(ba + 0.05) * (R - 12 * u));
  ctx.lineTo(cx + Math.cos(ba - 0.05) * (R - 12 * u), cy + Math.sin(ba - 0.05) * (R - 12 * u));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// -------------------------------------------------------------------------------------------------
// MFD pages
// -------------------------------------------------------------------------------------------------

/** OSB labels around the edge of an MFD page (5 per side). */
function osb(ctx: CanvasRenderingContext2D, W: number, H: number, labels: string[][], sel: [number, number] | null): void {
  ctx.font = `600 ${W * 0.034}px ${MONO}`;
  ctx.textBaseline = 'middle';
  const pos = (side: number, i: number): [number, number, CanvasTextAlign] => {
    const f = 0.18 + i * 0.16;
    if (side === 0) return [W * f, H * 0.04, 'center'];
    if (side === 1) return [W * 0.97, H * f, 'right'];
    if (side === 2) return [W * f, H * 0.96, 'center'];
    return [W * 0.03, H * f, 'left'];
  };
  labels.forEach((row, side) => row.forEach((s, i) => {
    if (!s) return;
    const [x, y, a] = pos(side, i);
    ctx.textAlign = a;
    const isSel = sel && sel[0] === side && sel[1] === i;
    if (isSel) {
      const w = ctx.measureText(s).width;
      ctx.fillStyle = '#e8f0ff';
      ctx.fillRect(a === 'center' ? x - w / 2 - 3 : a === 'right' ? x - w - 3 : x - 3, y - W * 0.022, w + 6, W * 0.044);
      ctx.fillStyle = '#000';
    } else ctx.fillStyle = '#e8f0ff';
    ctx.fillText(s, x, y);
  }));
}

export function drawMfdEngine(ctx: CanvasRenderingContext2D, t: Telemetry, def: AircraftDef): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  osb(ctx, W, H, [['ENG', 'FUEL', 'HYD', 'ELEC', 'BIT'], ['', '', '', '', ''], ['SWAP', 'HSD', 'SMS', 'ADI', 'DCLT'], ['', '', '', '', '']], [0, 0]);
  const txt = (s: string, x: number, y: number, px: number, c: string, a: CanvasTextAlign = 'center') => {
    ctx.font = `600 ${px}px ${AVIONICS_FONT}`;
    ctx.fillStyle = c;
    ctx.textAlign = a;
    ctx.textBaseline = 'middle';
    ctx.fillText(s, x, y);
  };
  // Small attitude ball (top half).
  const cx = W * 0.5, cy = H * 0.33, r = W * 0.2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-t.bank * D2R);
  const off = t.pitch * r / 40;
  ctx.fillStyle = '#2a7fd0';
  ctx.fillRect(-r * 2, off - r * 3, r * 4, r * 3);
  ctx.fillStyle = '#8a5527';
  ctx.fillRect(-r * 2, off, r * 4, r * 3);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 2, off);
  ctx.lineTo(r * 2, off);
  for (const p of [-20, -10, 10, 20]) {
    const y = off - p * r / 40;
    ctx.moveTo(-r * 0.25, y);
    ctx.lineTo(r * 0.25, y);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#ccc';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = AV.yellow;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.6, cy);
  ctx.lineTo(cx - r * 0.2, cy);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.1);
  ctx.moveTo(cx + r * 0.6, cy);
  ctx.lineTo(cx + r * 0.2, cy);
  ctx.lineTo(cx + r * 0.1, cy + r * 0.1);
  ctx.stroke();
  txt(`${Math.round(t.ias)}`, W * 0.2, cy, W * 0.05, '#fff');
  txt('KCAS', W * 0.2, cy + W * 0.05, W * 0.03, '#9ab');
  txt(`${Math.round(t.altitude * 3.28084)}`, W * 0.8, cy, W * 0.05, '#fff');
  txt('FT', W * 0.8, cy + W * 0.05, W * 0.03, '#9ab');
  // Engine gauges (bottom half): RPM, FTIT, NOZ, FF bars.
  const rpm = 70 + t.n1 * 30;
  const ftit = 520 + t.n1 * 420 + t.afterburner * 60;
  const noz = t.afterburner > 0.05 ? 40 + t.afterburner * 60 : Math.max(0, 80 - t.n1 * 80);
  const ff = 900 + t.n1 * t.n1 * 9000 + t.afterburner * 30000;
  const dial = (x: number, y: number, rr: number, f: number, label: string, val: string, red = 0.95) => {
    ctx.strokeStyle = '#ddd';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, rr, Math.PI * 0.75, Math.PI * 0.75 + Math.PI * 1.5 * red);
    ctx.stroke();
    ctx.strokeStyle = '#ff3b3b';
    ctx.beginPath();
    ctx.arc(x, y, rr, Math.PI * 0.75 + Math.PI * 1.5 * red, Math.PI * 2.25);
    ctx.stroke();
    const a = Math.PI * 0.75 + Math.PI * 1.5 * Math.max(0, Math.min(1, f));
    ctx.strokeStyle = AV.green;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * rr * 0.95, y + Math.sin(a) * rr * 0.95);
    ctx.stroke();
    txt(label, x, y + rr * 0.55, W * 0.03, '#9ab');
    txt(val, x, y + rr * 1.05, W * 0.042, AV.green);
  };
  const y2 = H * 0.72;
  dial(W * 0.2, y2, W * 0.09, rpm / 110, 'RPM %', rpm.toFixed(0), 0.93);
  dial(W * 0.4, y2, W * 0.09, (ftit - 200) / 900, 'FTIT', ftit.toFixed(0), 0.9);
  dial(W * 0.6, y2, W * 0.09, noz / 100, 'NOZ %', noz.toFixed(0), 1.0);
  dial(W * 0.8, y2, W * 0.09, ff / 50000, 'FF PPH', String(Math.round(ff / 100) * 100), 1.0);
  txt(`FUEL ${Math.round(5200 - t.n1 * 10)} LB`, W * 0.5, H * 0.88, W * 0.04, '#fff');
  void def;
}

/** Frame the ND page with OSB labels (drawn over the NavDisplay canvas). */
export function decorateHsd(ctx: CanvasRenderingContext2D): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  osb(ctx, W, H, [['DEP', 'DCPL', 'NORM', 'CNTL', 'FRZ'], ['', '', '', '', ''], ['SWAP', 'HSD', 'SMS', 'ENG', 'DCLT'], ['', '', '', '', '']], [2, 1]);
  ctx.restore();
}

export function drawDED(ctx: CanvasRenderingContext2D, t: Telemetry, ap: AutopilotState): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  ctx.fillStyle = '#071006';
  ctx.fillRect(0, 0, W, H);
  ctx.font = `600 ${H * 0.2}px ${MONO}`;
  ctx.fillStyle = '#b8ff6a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const lines = [
    `UHF  292.30  STPT ${'▲'}  8`,
    `VHF  127.25   ${String(Math.round(t.heading)).padStart(3, '0')}°  ${Math.round(t.groundSpeed / 0.514444)}KT`,
    `${ap.engaged ? 'A/P ATT HOLD' : '            '}   M${t.mach.toFixed(2)}`,
    `ALT ${Math.round(t.altitude * 3.28084)}FT   G ${t.gLoad.toFixed(1)}`,
  ];
  lines.forEach((l, i) => ctx.fillText(l, W * 0.03, H * (0.14 + i * 0.24)));
}
