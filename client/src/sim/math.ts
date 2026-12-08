// Small, allocation-light vector & quaternion helpers used by the flight model.
// Body frame convention (aerospace): x forward, y right, z down.

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const KT = 0.514444; // m/s per knot
export const FT = 0.3048; // m per foot
export const G0 = 9.80665;

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const vclone = (a: V3): V3 => ({ x: a.x, y: a.y, z: a.z });
export const vadd = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vsub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vscale = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
/** a + b * s */
export const vmadd = (a: V3, b: V3, s: number): V3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const vdot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vcross = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const vlen = (a: V3): number => Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
export const vnorm = (a: V3): V3 => {
  const l = vlen(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: 0, z: 0 };
};
export const vlerp = (a: V3, b: V3, t: number): V3 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
});
export const visFinite = (a: V3): boolean => Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z);

export const qident = (): Quat => ({ w: 1, x: 0, y: 0, z: 0 });
export const qmul = (a: Quat, b: Quat): Quat => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
});
export const qconj = (q: Quat): Quat => ({ w: q.w, x: -q.x, y: -q.y, z: -q.z });
export const qnorm = (q: Quat): Quat => {
  const l = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z) || 1;
  return { w: q.w / l, x: q.x / l, y: q.y / l, z: q.z / l };
};
export const qaxis = (axis: V3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  const n = vnorm(axis);
  return { w: Math.cos(angle / 2), x: n.x * s, y: n.y * s, z: n.z * s };
};
/** Quaternion for a rotation vector (axis * angle). */
export const qrotvec = (r: V3): Quat => {
  const a = vlen(r);
  if (a < 1e-12) return { w: 1, x: r.x / 2, y: r.y / 2, z: r.z / 2 };
  return qaxis(r, a);
};
/** Rotate vector v by q (body -> world when q is the body attitude). */
export const qrot = (q: Quat, v: V3): V3 => {
  // v' = v + 2w(u x v) + 2 u x (u x v)
  const ux = q.x, uy = q.y, uz = q.z, w = q.w;
  const tx = 2 * (uy * v.z - uz * v.y);
  const ty = 2 * (uz * v.x - ux * v.z);
  const tz = 2 * (ux * v.y - uy * v.x);
  return {
    x: v.x + w * tx + (uy * tz - uz * ty),
    y: v.y + w * ty + (uz * tx - ux * tz),
    z: v.z + w * tz + (ux * ty - uy * tx),
  };
};
/** Rotate vector v by the inverse of q (world -> body). */
export const qrotInv = (q: Quat, v: V3): V3 => qrot(qconj(q), v);

/** Quaternion from an orthonormal basis given as the world-space images of the body x, y, z axes. */
export const qfromBasis = (bx: V3, by: V3, bz: V3): Quat => {
  // Rotation matrix columns are bx, by, bz.
  const m00 = bx.x, m10 = bx.y, m20 = bx.z;
  const m01 = by.x, m11 = by.y, m21 = by.z;
  const m02 = bz.x, m12 = bz.y, m22 = bz.z;
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
  }
  return qnorm(q);
};

export const qslerp = (a: Quat, b: Quat, t: number): Quat => {
  let cos = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  let bb = b;
  if (cos < 0) {
    cos = -cos;
    bb = { w: -b.w, x: -b.x, y: -b.y, z: -b.z };
  }
  if (cos > 0.9995) {
    return qnorm({
      w: a.w + (bb.w - a.w) * t,
      x: a.x + (bb.x - a.x) * t,
      y: a.y + (bb.y - a.y) * t,
      z: a.z + (bb.z - a.z) * t,
    });
  }
  const th = Math.acos(cos);
  const s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s;
  const wb = Math.sin(t * th) / s;
  return { w: a.w * wa + bb.w * wb, x: a.x * wa + bb.x * wb, y: a.y * wa + bb.y * wb, z: a.z * wa + bb.z * wb };
};

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp1 = (v: number): number => (v < -1 ? -1 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Move `cur` toward `target` by at most `maxStep`. */
export const approach = (cur: number, target: number, maxStep: number): number =>
  cur < target ? Math.min(target, cur + maxStep) : Math.max(target, cur - maxStep);
/** Wrap an angle in radians into (-PI, PI]. */
export const wrapPi = (a: number): number => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
};
/** Wrap degrees into [0, 360). */
export const wrap360 = (d: number): number => ((d % 360) + 360) % 360;
