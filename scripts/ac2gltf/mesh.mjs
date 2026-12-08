// AC3D object -> triangle primitives with crease-angle normals, in glTF axes.
import { acToGltf } from './scene.mjs';

const SURF_TYPE = 0x0f;
const SURF_SMOOTH = 0x10;
const SURF_TWOSIDED = 0x20;

/**
 * @returns {{key:string, matIndex:number, twoSided:boolean, positions:Float32Array, normals:Float32Array,
 *            uvs:Float32Array|null, indices:Uint32Array, tris:number}[]}
 */
export function buildPrimitives(obj, materials, { skipMaterial } = {}) {
  const nv = obj.verts.length / 3;
  if (!nv || !obj.surfs.length) return [];
  const P = new Float64Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const g = acToGltf(obj.verts[i * 3], obj.verts[i * 3 + 1], obj.verts[i * 3 + 2]);
    P[i * 3] = g[0];
    P[i * 3 + 1] = g[1];
    P[i * 3 + 2] = g[2];
  }
  const textured = !!obj.texture;
  const [rx, ry] = obj.texrep;
  const [ox, oy] = obj.texoff;

  // faces
  const faces = [];
  for (const s of obj.surfs) {
    if ((s.flags & SURF_TYPE) !== 0) continue; // lines
    if (s.refs.length < 3) continue;
    if (skipMaterial && skipMaterial(s.mat)) continue;
    // Newell normal
    let nx = 0, ny = 0, nz = 0;
    const r = s.refs;
    for (let i = 0; i < r.length; i++) {
      const a = r[i].v * 3, b = r[(i + 1) % r.length].v * 3;
      nx += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
      ny += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
      nz += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
    }
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-14) continue;
    faces.push({ s, n: [nx / L, ny / L, nz / L], area: L / 2, smooth: (s.flags & SURF_SMOOTH) !== 0 });
  }
  if (!faces.length) return [];

  // vertex -> smooth faces
  const vf = new Array(nv);
  for (let f = 0; f < faces.length; f++) {
    if (!faces[f].smooth) continue;
    for (const r of faces[f].s.refs) (vf[r.v] ??= []).push(f);
  }
  const cosCrease = Math.cos((Math.min(Math.max(obj.crease, 0), 180) * Math.PI) / 180) - 1e-6;

  const groups = new Map();
  for (const face of faces) {
    const twoSided = (face.s.flags & SURF_TWOSIDED) !== 0;
    const key = `${face.s.mat}|${twoSided ? 2 : 1}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, matIndex: face.s.mat, twoSided, pos: [], nrm: [], uv: [], idx: [], map: new Map() };
      groups.set(key, g);
    }
    const corner = (r) => {
      let n = face.n;
      if (face.smooth && vf[r.v]) {
        let sx = 0, sy = 0, sz = 0;
        for (const f2 of vf[r.v]) {
          const o = faces[f2];
          if (o.n[0] * face.n[0] + o.n[1] * face.n[1] + o.n[2] * face.n[2] >= cosCrease) {
            sx += o.n[0] * o.area;
            sy += o.n[1] * o.area;
            sz += o.n[2] * o.area;
          }
        }
        const L = Math.hypot(sx, sy, sz);
        if (L > 1e-12) n = [sx / L, sy / L, sz / L];
      }
      const u = textured ? ox + r.u * rx : 0;
      const t = textured ? 1 - (oy + r.t * ry) : 0;
      const k = `${r.v}|${u.toFixed(6)}|${t.toFixed(6)}|${n[0].toFixed(4)}|${n[1].toFixed(4)}|${n[2].toFixed(4)}`;
      let id = g.map.get(k);
      if (id === undefined) {
        id = g.pos.length / 3;
        g.map.set(k, id);
        g.pos.push(P[r.v * 3], P[r.v * 3 + 1], P[r.v * 3 + 2]);
        g.nrm.push(n[0], n[1], n[2]);
        if (textured) g.uv.push(u, t);
      }
      return id;
    };
    const ids = face.s.refs.map(corner);
    for (const [a, b, c] of triangulate(face.s.refs.map((r) => r.v), P, face.n)) g.idx.push(ids[a], ids[b], ids[c]);
  }

  const out = [];
  for (const g of groups.values()) {
    if (!g.idx.length) continue;
    out.push({
      key: g.key,
      matIndex: g.matIndex,
      twoSided: g.twoSided,
      positions: new Float32Array(g.pos),
      normals: new Float32Array(g.nrm),
      uvs: textured ? new Float32Array(g.uv) : null,
      indices: new Uint32Array(g.idx),
      tris: g.idx.length / 3,
    });
  }
  return out;
}

/** Triangulate a planar polygon (vertex ids into P), returning local corner index triples. */
function triangulate(vids, P, n) {
  const m = vids.length;
  if (m === 3) return [[0, 1, 2]];
  // project to 2D
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  let i0 = 0, i1 = 1, sign = 1;
  if (ax >= ay && ax >= az) { i0 = 1; i1 = 2; sign = Math.sign(n[0]); }
  else if (ay >= az) { i0 = 2; i1 = 0; sign = Math.sign(n[1]); }
  else { i0 = 0; i1 = 1; sign = Math.sign(n[2]); }
  const pts = vids.map((v) => [P[v * 3 + i0], P[v * 3 + i1] * (sign || 1)]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const idx = [...Array(m).keys()];
  const tris = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const a = idx[(k + idx.length - 1) % idx.length], b = idx[k], c = idx[(k + 1) % idx.length];
      if (cross(pts[a], pts[b], pts[c]) <= 1e-18) continue; // reflex or degenerate
      let inside = false;
      for (const j of idx) {
        if (j === a || j === b || j === c) continue;
        const p = pts[j];
        if (cross(pts[a], pts[b], p) > 0 && cross(pts[b], pts[c], p) > 0 && cross(pts[c], pts[a], p) > 0) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      tris.push([a, b, c]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  else if (idx.length > 3) for (let k = 1; k + 1 < idx.length; k++) tris.push([idx[0], idx[k], idx[k + 1]]); // fallback fan
  return tris;
}
