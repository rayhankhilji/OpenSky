// AC3D (.ac) reader. Object transforms (loc/rot) are baked into the vertices, as OpenSceneGraph's
// ac3d loader (used by FlightGear) does, so every object's vertices are in the file's frame.
import fs from 'node:fs';

/**
 * @typedef {{name:string, rgb:number[], amb:number[], emis:number[], spec:number[], shi:number, trans:number}} AcMaterial
 * @typedef {{flags:number, mat:number, refs:{v:number,u:number,t:number}[]}} AcSurf
 * @typedef {{type:string, name:string, texture:string|null, texrep:number[], texoff:number[], crease:number,
 *            verts:Float64Array, surfs:AcSurf[], kids:AcObject[], hasLoc:boolean}} AcObject
 */

export function parseAc(file) {
  const text = fs.readFileSync(file, 'latin1');
  const lines = text.split(/\r?\n/);
  let li = 0;
  const materials = [];
  const header = lines[li++];
  if (!header.startsWith('AC3D')) throw new Error(`${file}: not an AC3D file`);

  const tok = (s) => {
    const out = [];
    const re = /"([^"]*)"|(\S+)/g;
    let m;
    while ((m = re.exec(s))) out.push(m[1] !== undefined ? m[1] : m[2]);
    return out;
  };

  function readObject(parentM) {
    // expects lines[li] to be OBJECT
    const head = tok(lines[li++]);
    const obj = { type: head[1], name: '', texture: null, texrep: [1, 1], texoff: [0, 0], crease: 61, verts: null, surfs: [], kids: [], hasLoc: false };
    let loc = [0, 0, 0];
    let rot = null;
    let rawVerts = null;
    for (;;) {
      if (li >= lines.length) break;
      const line = lines[li++].trim();
      if (!line) continue;
      const t = tok(line);
      switch (t[0]) {
        case 'name': obj.name = t[1] ?? ''; break;
        case 'data': {
          // data <len> then <len> characters (may span lines)
          let need = Number(t[1]);
          while (need > 0 && li < lines.length) need -= lines[li++].length + 1;
          break;
        }
        case 'texture': obj.texture = t[1]; break;
        case 'texrep': obj.texrep = [Number(t[1]), Number(t[2])]; break;
        case 'texoff': obj.texoff = [Number(t[1]), Number(t[2])]; break;
        case 'rot': rot = t.slice(1, 10).map(Number); break;
        case 'loc': loc = t.slice(1, 4).map(Number); obj.hasLoc = true; break;
        case 'crease': obj.crease = Number(t[1]); break;
        case 'url': case 'subdiv': case 'hidden': case 'locked': case 'folded': break;
        case 'numvert': {
          const n = Number(t[1]);
          rawVerts = new Float64Array(n * 3);
          for (let k = 0; k < n; k++) {
            const v = lines[li++].trim().split(/\s+/);
            rawVerts[k * 3] = Number(v[0]);
            rawVerts[k * 3 + 1] = Number(v[1]);
            rawVerts[k * 3 + 2] = Number(v[2]);
          }
          break;
        }
        case 'numsurf': {
          const n = Number(t[1]);
          for (let k = 0; k < n; k++) {
            let surf = { flags: 0, mat: 0, refs: [] };
            for (;;) {
              const l2 = tok(lines[li++].trim());
              if (l2[0] === 'SURF') surf.flags = parseInt(l2[1], 16);
              else if (l2[0] === 'mat') surf.mat = Number(l2[1]);
              else if (l2[0] === 'refs') {
                const nr = Number(l2[1]);
                for (let r = 0; r < nr; r++) {
                  const rv = lines[li++].trim().split(/\s+/);
                  surf.refs.push({ v: Number(rv[0]), u: Number(rv[1] ?? 0), t: Number(rv[2] ?? 0) });
                }
                break;
              }
            }
            obj.surfs.push(surf);
          }
          break;
        }
        case 'kids': {
          // local transform (column-vector form): M = parent * T(loc) * R
          const M = mulM(parentM, localMatrix(loc, rot));
          if (rawVerts) obj.verts = transformVerts(rawVerts, M);
          else obj.verts = new Float64Array(0);
          const nk = Number(t[1]);
          for (let k = 0; k < nk; k++) {
            while (li < lines.length && !lines[li].startsWith('OBJECT')) li++;
            obj.kids.push(readObject(M));
          }
          return obj;
        }
        default:
          break;
      }
    }
    obj.verts = rawVerts ?? new Float64Array(0);
    return obj;
  }

  while (li < lines.length) {
    const l = lines[li];
    if (l.startsWith('MATERIAL')) {
      const t = tok(l);
      const g = (k, n = 3) => {
        const i = t.indexOf(k);
        return i < 0 ? null : t.slice(i + 1, i + 1 + n).map(Number);
      };
      materials.push({
        name: t[1],
        rgb: g('rgb') ?? [1, 1, 1],
        amb: g('amb') ?? [0.2, 0.2, 0.2],
        emis: g('emis') ?? [0, 0, 0],
        spec: g('spec') ?? [0, 0, 0],
        shi: (g('shi', 1) ?? [0])[0],
        trans: (g('trans', 1) ?? [0])[0],
      });
      li++;
    } else if (l.startsWith('OBJECT')) {
      const world = readObject(IDENT);
      return { materials, world };
    } else li++;
  }
  throw new Error(`${file}: no OBJECT`);
}

const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]; // 3x3 row-major + translation

function localMatrix(loc, rot) {
  // OSG ac3d: rotation.set(r0..r8) in row-vector convention => column form is the transpose.
  const r = rot ? [rot[0], rot[3], rot[6], rot[1], rot[4], rot[7], rot[2], rot[5], rot[8]] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [...r, loc[0], loc[1], loc[2]];
}

function mulM(a, b) {
  // (a * b) for affine [R|t], column-vector convention
  const r = new Array(12);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  for (let i = 0; i < 3; i++) r[9 + i] = a[i * 3] * b[9] + a[i * 3 + 1] * b[10] + a[i * 3 + 2] * b[11] + a[9 + i];
  return r;
}

function transformVerts(v, M) {
  const out = new Float64Array(v.length);
  for (let k = 0; k < v.length; k += 3) {
    const x = v[k], y = v[k + 1], z = v[k + 2];
    out[k] = M[0] * x + M[1] * y + M[2] * z + M[9];
    out[k + 1] = M[3] * x + M[4] * y + M[5] * z + M[10];
    out[k + 2] = M[6] * x + M[7] * y + M[8] * z + M[11];
  }
  return out;
}
