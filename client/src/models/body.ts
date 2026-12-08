// Fuselage chart helpers: a body defined by a station function, lofted with a cylindrical chart
// (u = metres aft of the nose, v = loop angle * vs, seam at the bottom), plus painting helpers that
// address the skin by side-view (x, z) or by angle from the top centre line.

import type { V3 } from '../sim/math';
import { loft, sectionPoint, sectionT, type ChartRef, type Station } from './gltf';
import type { Ctx, PaintContext } from './paint';

export type Pt = [number, number];

export class Body {
  constructor(
    readonly fn: (x: number) => Station,
    readonly xNose: number,
    readonly vs: number,
    readonly chart: string,
  ) {}

  build(xs: number[], seg: number, chart: ChartRef) {
    return loft(xs.map(this.fn), { seg, chart: chart.id, uOrigin: this.xNose, vScale: this.vs });
  }

  xt(x: number, t: number): Pt {
    let tt = t;
    while (tt < Math.PI / 2 - 1e-6) tt += Math.PI * 2;
    while (tt > Math.PI * 2.5 + 1e-6) tt -= Math.PI * 2;
    return [this.xNose - x, (tt - Math.PI / 2) * this.vs];
  }

  /** Point at height z on one side (+1 right, -1 left). */
  xz(x: number, z: number, side: number): Pt {
    let t = sectionT(this.fn(x), z, side);
    if (side > 0 && t <= Math.PI / 2 + 1e-6) t += Math.PI * 2;
    return this.xt(x, t);
  }

  /** Point at loop angle phi from the top centre line (+ = right). */
  xp(x: number, phi: number): Pt {
    return this.xt(x, Math.PI * 1.5 + phi);
  }

  p3(x: number, z: number, side: number): V3 {
    const s = this.fn(x);
    return sectionPoint(s, sectionT(s, z, side));
  }

  p3phi(x: number, phi: number): V3 {
    return sectionPoint(this.fn(x), Math.PI * 1.5 + phi);
  }

  /** Projection for parts lying on the body (fairings): radial projection onto the chart. */
  projector(chartId: number): (c: V3) => ChartRef {
    return (c: V3): ChartRef => {
      const tOf = (p: V3) => {
        const st = this.fn(p.x);
        return Math.atan2((p.z - st.z) / Math.max(0.01, p.z > st.z ? st.bot : st.top), (p.y - (st.y ?? 0)) / Math.max(0.01, st.w));
      };
      const tc0 = tOf(c);
      const tc = tc0 < Math.PI / 2 ? tc0 + Math.PI * 2 : tc0;
      return {
        id: chartId,
        variant: tc > Math.PI * 1.5 ? 'hi' : 'lo',
        map: (p) => {
          let t = tOf(p);
          while (t - tc > Math.PI) t -= Math.PI * 2;
          while (t - tc < -Math.PI) t += Math.PI * 2;
          return [this.xNose - p.x, (t - Math.PI / 2) * this.vs];
        },
      };
    };
  }

  /** Outline given in side view (x, z), mapped on one side, subdividing edges. */
  sidePath(c: Ctx, pts: Pt[], side: number, close = true, step = 0.05): void {
    const out: Pt[] = [];
    const n = close ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
    }
    if (!close) out.push(pts[pts.length - 1]);
    out.forEach((p, i) => {
      const q = this.xz(p[0], p[1], side);
      if (i === 0) c.moveTo(q[0], q[1]);
      else c.lineTo(q[0], q[1]);
    });
    if (close) c.closePath();
  }

  /** Outline given in (x, phi), straight in chart space. */
  phiPath(c: Ctx, pts: Pt[]): void {
    pts.forEach((p, i) => {
      const q = this.xp(p[0], p[1]);
      if (i === 0) c.moveTo(q[0], q[1]);
      else c.lineTo(q[0], q[1]);
    });
    c.closePath();
  }

  /** Band between two height curves over an x range on one side. */
  bandPath(c: Ctx, x0: number, x1: number, zTop: (x: number) => number, zBot: (x: number) => number, side: number, step = 0.05): void {
    const n = Math.max(2, Math.ceil(Math.abs(x1 - x0) / step));
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      pts.push(this.xz(x, zTop(x), side));
    }
    for (let i = n; i >= 0; i--) {
      const x = x0 + ((x1 - x0) * i) / n;
      pts.push(this.xz(x, zBot(x), side));
    }
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])));
    c.closePath();
  }

  /** Text on the side, reading towards the nose on the right and towards the tail on the left. */
  text(P: PaintContext, str: string, x: number, z: number, side: number, h: number, color: string, o: Parameters<PaintContext['text']>[6] = {}): void {
    const a = this.xz(x, z, side);
    const p0 = this.p3(x, z, side);
    const d = 0.02;
    const b = this.xz(x + side * d, z, side);
    const pb = this.p3(x + side * d, z, side);
    const cz = this.xz(x, z + d, side);
    const pc = this.p3(x, z + d, side);
    const la = Math.hypot(pb.x - p0.x, pb.y - p0.y, pb.z - p0.z) || d;
    const lc = Math.hypot(pc.x - p0.x, pc.y - p0.y, pc.z - p0.z) || d;
    P.text(str, a, [(b[0] - a[0]) / la, (b[1] - a[1]) / la], [(cz[0] - a[0]) / lc, (cz[1] - a[1]) / lc], h, color, o);
  }

  /** Panel line around the body at station x (full loop). */
  frame(P: PaintContext, x: number, strength = 0.7): void {
    const pts: Pt[] = [];
    for (let k = 0; k <= 32; k++) pts.push(this.xt(x, Math.PI / 2 + (k / 32) * Math.PI * 2 * 0.999));
    P.panelLine(pts, strength);
  }

  /** Panel line along the body at angle phi. */
  stringer(P: PaintContext, x0: number, x1: number, phi: number, strength = 0.5): void {
    const pts: Pt[] = [];
    const n = Math.max(2, Math.ceil(Math.abs(x1 - x0) / 0.1));
    for (let i = 0; i <= n; i++) pts.push(this.xp(x0 + ((x1 - x0) * i) / n, phi));
    P.panelLine(pts, strength);
  }
}

export function roundRectPts(cx: number, cz: number, w: number, h: number, r: number, n = 4): Pt[] {
  const pts: Pt[] = [];
  const corners: [number, number, number][] = [
    [cx + w / 2 - r, cz - h / 2 + r, -Math.PI / 2],
    [cx + w / 2 - r, cz + h / 2 - r, 0],
    [cx - w / 2 + r, cz + h / 2 - r, Math.PI / 2],
    [cx - w / 2 + r, cz - h / 2 + r, Math.PI],
  ];
  for (const [ox, oz, a0] of corners) {
    for (let i = 0; i <= n; i++) {
      const a = a0 + (i / n) * (Math.PI / 2);
      pts.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
    }
  }
  return pts;
}

/** Rounded polygon: corners cut with quadratic curves of radius r (in the same units). */
export function roundPoly(pts: Pt[], r: number, n = 4): Pt[] {
  const out: Pt[] = [];
  const L = pts.length;
  for (let i = 0; i < L; i++) {
    const p = pts[i], a = pts[(i - 1 + L) % L], b = pts[(i + 1) % L];
    const da = Math.hypot(a[0] - p[0], a[1] - p[1]), db = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const ra = Math.min(r, da * 0.45), rb = Math.min(r, db * 0.45);
    const s: Pt = [p[0] + ((a[0] - p[0]) * ra) / da, p[1] + ((a[1] - p[1]) * ra) / da];
    const e: Pt = [p[0] + ((b[0] - p[0]) * rb) / db, p[1] + ((b[1] - p[1]) * rb) / db];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      out.push([u * u * s[0] + 2 * u * t * p[0] + t * t * e[0], u * u * s[1] + 2 * u * t * p[1] + t * t * e[1]]);
    }
  }
  return out;
}
