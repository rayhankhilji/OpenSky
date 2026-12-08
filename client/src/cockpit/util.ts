import { Shape, Path } from 'three';

/** Offset a convex polygon outwards by d (works for either winding). */
export function offsetPoly(pts: [number, number][], d: number): [number, number][] {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  const n = pts.length;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
    const e1 = norm([p1[0] - p0[0], p1[1] - p0[1]]);
    const e2 = norm([p2[0] - p1[0], p2[1] - p1[1]]);
    // Outward normals (for CCW: (dy, -dx)).
    const n1: [number, number] = [e1[1] * sgn, -e1[0] * sgn];
    const n2: [number, number] = [e2[1] * sgn, -e2[0] * sgn];
    const bis = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const cos = bis[0] * n1[0] + bis[1] * n1[1];
    const k = d / Math.max(0.2, cos);
    out.push([p1[0] + bis[0] * k, p1[1] + bis[1] * k]);
  }
  return out;
}

function norm(v: [number, number]): [number, number] {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

/**
 * Shape for a side wall given in (forward, up) coordinates. `side` < 0 for the left wall (shape x =
 * forward, used with a +90 deg yaw), > 0 for the right wall (mirrored, used with -90 deg yaw).
 */
export function sideWallShape(outline: [number, number][], holes: [number, number][][], side: number): Shape {
  const m = (p: [number, number]): [number, number] => (side < 0 ? [p[0], p[1]] : [-p[0], p[1]]);
  const s = new Shape();
  outline.map(m).forEach((p, i) => (i === 0 ? s.moveTo(p[0], p[1]) : s.lineTo(p[0], p[1])));
  s.closePath();
  for (const h of holes) {
    const p = new Path();
    h.map(m).forEach((q, i) => (i === 0 ? p.moveTo(q[0], q[1]) : p.lineTo(q[0], q[1])));
    p.closePath();
    s.holes.push(p);
  }
  return s;
}

/** Add fine monochrome grain to a canvas (paint texture). */
export function paintNoise(ctx: CanvasRenderingContext2D, amp: number, seed = 7): void {
  const { width: w, height: h } = ctx.canvas;
  const img = ctx.getImageData(0, 0, w, h);
  let s = seed * 9301 + 49297;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const n = ((s / 2147483647) - 0.5) * amp;
    d[i] += n;
    d[i + 1] += n;
    d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}
