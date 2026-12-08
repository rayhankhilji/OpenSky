// Builds a FlightGear-equivalent scene graph from a model XML tree and installs animations
// the way SimGear does (an animation group is spliced in between each matched object and its
// parent, so later animations nest inside earlier ones).
//
// Everything is converted to glTF axes on load:
//   glTF +X = FG -y (left), glTF +Y = FG +z (up), glTF +Z = FG -x (forward).
//   AC3D files are Y-up (FG applies x,-z,y), so AC -> glTF is (z, y, -x).
import fs from 'node:fs';
import path from 'node:path';
import { loadPropertyList } from './xml.mjs';
import { parseAc } from './ac.mjs';

export const fgToGltf = (v) => [-v[1], v[2], -v[0]];
export const acToGltf = (x, y, z) => [z, y, -x];

export class SNode {
  constructor(name, kind) {
    this.name = name;
    this.kind = kind; // 'model' | 'offset' | 'cond' | 'acworld' | 'object' | 'anim'
    this.children = [];
    this.parent = null;
    this.matrix = null; // column-major 4x4 (glTF frame) or null
    this.ac = null; // {file, obj, materials, texDirs}
    this.instance = ''; // chain of named submodels, e.g. "PilotPedals"
    this.file = null;
    this.hidden = false;
  }
  add(c) {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  *walk() {
    yield this;
    for (const c of this.children) yield* c.walk();
  }
}

// ----------------------------------------------------------------------------------------------
// math helpers (column-major 4x4)
export function mat4RotTrans(R3, t) {
  // R3 row-major 3x3
  return [R3[0], R3[3], R3[6], 0, R3[1], R3[4], R3[7], 0, R3[2], R3[5], R3[8], 0, t[0], t[1], t[2], 1];
}
export function axisAngle(ax, deg) {
  const a = (deg * Math.PI) / 180;
  const [x, y, z] = ax;
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}
const mul3 = (a, b) => {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
};

/** FlightGear <offsets>: M = T(x,y,z) * Rheading(z) * Rroll(x) * Rpitch(y), converted to glTF. */
export function offsetsMatrix(o) {
  if (!o) return null;
  const x = o.num('x-m', 0), y = o.num('y-m', 0), z = o.num('z-m', 0);
  const p = o.num('pitch-deg', 0), r = o.num('roll-deg', 0), h = o.num('heading-deg', 0);
  if (!x && !y && !z && !p && !r && !h) return null;
  const Rp = axisAngle(fgToGltf([0, 1, 0]), p);
  const Rr = axisAngle(fgToGltf([1, 0, 0]), r);
  const Rh = axisAngle(fgToGltf([0, 0, 1]), h);
  return mat4RotTrans(mul3(Rh, mul3(Rr, Rp)), fgToGltf([x, y, z]));
}

// ----------------------------------------------------------------------------------------------

export class SceneBuilder {
  constructor(opts) {
    this.root = opts.aircraftRoot;
    this.resolve = opts.resolve;
    this.exclude = opts.exclude; // (modelPath, name) => reason|null
    this.propAlias = opts.propAlias; // normalise + alias-resolve property paths
    this.anims = [];
    this.skipped = {}; // type -> count
    this.notes = [];
    this.acCache = new Map();
    this.excludedModels = [];
    this.missing = [];
    this.unsupportedExpr = {};
  }

  rel(f) {
    return path.relative(this.root, f);
  }

  loadAc(file) {
    let ac = this.acCache.get(file);
    if (!ac) {
      ac = parseAc(file);
      this.acCache.set(file, ac);
    }
    return ac;
  }

  acNodes(file, texDirs, instance) {
    const ac = this.loadAc(file);
    const mk = (obj) => {
      const n = new SNode(obj.name, obj.type === 'world' ? 'acworld' : 'object');
      n.instance = instance;
      n.file = file;
      if (obj.type !== 'world') n.ac = { file, obj, materials: ac.materials, texDirs };
      for (const k of obj.kids) n.add(mk(k));
      return n;
    };
    return mk(ac.world);
  }

  /** Load a model file (.xml or .ac) and return its root group node. */
  loadModel(file, instance = '', depth = 0) {
    if (file.endsWith('.ac')) {
      const g = new SNode(path.basename(file), 'model');
      g.add(this.acNodes(file, [path.dirname(file)], instance));
      return g;
    }
    const props = loadPropertyList(file, this.resolve);
    const g = new SNode(path.basename(file), 'model');
    g.file = file;
    g.instance = instance;
    g.matrix = offsetsMatrix(props.child('offsets'));
    const texDirs = [path.dirname(file)];
    for (const tp of props.all('texture-path')) texDirs.push(path.resolve(path.dirname(file), tp.value.trim()));
    const acPath = props.get('path');
    if (acPath) {
      const acFile = this.resolve(file, acPath);
      if (acFile && fs.existsSync(acFile)) {
        const ac = acFile.endsWith('.ac') ? this.acNodes(acFile, [path.dirname(acFile), ...texDirs], instance) : this.loadModel(acFile, instance, depth + 1);
        g.add(ac);
      } else this.missing.push(`${this.rel(file)}: ${acPath}`);
    }
    // sub-models
    for (const m of props.all('model')) {
      const p = m.get('path');
      const name = m.get('name') ?? '';
      if (!p) continue;
      const why = this.exclude(p, name);
      if (why) {
        this.excludedModels.push(`${this.rel(file)} -> ${p}${name ? ` [${name}]` : ''}: ${why}`);
        continue;
      }
      const sub = this.resolve(file, p);
      if (!sub || !fs.existsSync(sub)) {
        this.missing.push(`${this.rel(file)}: ${p}`);
        continue;
      }
      const inst = name ? (instance ? `${instance}/${name}` : name) : instance;
      let node = this.loadModel(sub, inst, depth + 1);
      const om = offsetsMatrix(m.child('offsets'));
      if (om) {
        const w = new SNode(name, 'offset');
        w.matrix = om;
        w.add(node);
        node = w;
      }
      node.name = name;
      node.instance = inst;
      const cond = m.child('condition');
      if (cond) {
        const w = new SNode(`cond:${name || path.basename(p)}`, 'cond');
        w.add(node);
        g.add(w);
        this.anims.push({ type: 'select', file: this.rel(file), objects: [name], groups: [w], condition: this.readCond(cond), fromModelCondition: true });
      } else g.add(node);
    }
    // animations, in file order
    for (const a of props.all('animation')) this.installAnimation(g, a, file);
    return g;
  }

  // ---------------------------------------------------------------------------------------------
  installAnimation(g, a, file) {
    const type = (a.get('type') ?? '').trim();
    const names = a.all('object-name').map((o) => o.value.trim());
    const gname = a.get('name');
    const groupTypes = new Set(['', 'rotate', 'translate', 'spin', 'knob', 'slider', 'select', 'range', 'scale', 'textranslate']);
    if (type === 'blend') {
      // FG sets the material alpha to 1 - clamp(value); baked statically at the max value
      // (e.g. the prop disc is 50% opaque at speed).
      const blend = Math.min(a.num('max', 1), Math.max(a.num('min', 0), a.num('max', 1)));
      for (const n of g.walk()) if (names.includes(n.name)) for (const m of n.walk()) if (m.ac) m.blendAlpha = 1 - blend;
      this.skipped['blend (baked)'] = (this.skipped['blend (baked)'] ?? 0) + 1;
      return;
    }
    if (!groupTypes.has(type)) {
      this.skipped[type || 'none'] = (this.skipped[type || 'none'] ?? 0) + 1;
      return;
    }
    let def;
    try {
      def = this.readAnim(type, a, g, names);
    } catch (e) {
      this.notes.push(`${this.rel(file)}: ${type} ${names[0]}: ${e.message}`);
      this.skipped[type] = (this.skipped[type] ?? 0) + 1;
      return;
    }
    const label = gname || `${type || 'group'}:${names[0] ?? 'all'}`;
    const groups = [];
    const factory = () => {
      const n = new SNode(label, 'anim');
      n.named = !!gname;
      groups.push(n);
      return n;
    };
    if (names.length === 0) {
      const ag = factory();
      for (const c of [...g.children]) ag.add(c);
      g.children = [];
      g.add(ag);
    } else installByName(g, names, factory);
    if (!groups.length) {
      this.notes.push(`${this.rel(file)}: ${type || 'group'} [${names.join(', ')}] matched no object`);
      return;
    }
    if (type === '' || !def) return; // pure named group
    def.file = this.rel(file);
    def.objects = names;
    def.groups = groups;
    if (type === 'textranslate') {
      // texture transforms act on the geometry below the group
      def.meshNodes = [];
      for (const gr of groups) for (const n of gr.walk()) if (n.ac) def.meshNodes.push(n);
    }
    this.anims.push(def);
  }

  readAnim(type, a, g, names) {
    const cond = a.child('condition') ? this.readCond(a.child('condition')) : undefined;
    switch (type) {
      case '':
        return null;
      case 'select':
        return { type, condition: cond ?? ['const', 1] };
      case 'range':
        return { type, min: a.num('min-m', 0), max: a.num('max-m', 1e9), condition: cond };
      case 'rotate':
      case 'knob':
      case 'spin': {
        const { center, axis } = this.readCenterAxis(a, g, names);
        const unit = type === 'spin' ? '-rpm' : '-deg';
        const value = this.readValue(a, unit);
        const d = { type: type === 'knob' ? 'rotate' : type, ...(type === 'knob' ? { fgType: 'knob' } : {}), value, axis, center, condition: cond };
        if (type === 'spin') d.startDeg = a.num('starting-position-deg', 0);
        return d;
      }
      case 'translate':
      case 'slider': {
        const { axis } = this.readCenterAxis(a, g, names);
        return { type: 'translate', ...(type === 'slider' ? { fgType: 'slider' } : {}), value: this.readValue(a, '-m'), axis, condition: cond };
      }
      case 'textranslate': {
        const ax = a.child('axis');
        const axis = [ax?.num('x', 0) ?? 0, ax?.num('y', 0) ?? 0];
        const value = this.readValue(a, '');
        return { type, value, axis, step: a.num('step', 0), scroll: a.num('scroll', 0), bias: a.num('bias', 0), condition: cond };
      }
      case 'scale':
        throw new Error('scale animation not supported');
    }
    return null;
  }

  readCenterAxis(a, g, names) {
    let center = [0, 0, 0];
    let axis = null;
    const ax = a.child('axis');
    let objName = ax?.get('object-name');
    if (!objName && !ax && names[0]) objName = `${names[0]}-axis`;
    if (objName) {
      const seg = findAxisObject(g, objName.trim());
      if (seg) {
        axis = sub(seg[1], seg[0]);
        center = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2, (seg[0][2] + seg[1][2]) / 2];
      } else if (ax) throw new Error(`axis object ${objName} not found`);
    }
    if (!axis) {
      if (ax && ax.has('x1-m')) {
        const p1 = fgToGltf([ax.num('x1-m', 0), ax.num('y1-m', 0), ax.num('z1-m', 0)]);
        const p2 = fgToGltf([ax.num('x2-m', 0), ax.num('y2-m', 0), ax.num('z2-m', 0)]);
        center = p1.map((v, i) => (v + p2[i]) / 2);
        axis = sub(p2, p1);
      } else {
        axis = fgToGltf([ax?.num('x', 0) ?? 0, ax?.num('y', 0) ?? 0, ax?.num('z', 0) ?? 0]);
      }
    }
    const c = a.child('center');
    if (c) {
      // defaults to the axis-derived centre per component (FG readVec3 with default)
      const fgC = [-center[2], -center[0], center[1]];
      center = fgToGltf([c.num('x-m', fgC[0]), c.num('y-m', fgC[1]), c.num('z-m', fgC[2])]);
    }
    const L = Math.hypot(...axis);
    if (L > 1e-12) axis = axis.map((v) => v / L);
    return { center: center.map(r6), axis: axis.map(r6) };
  }

  readValue(a, unit) {
    const ex = a.child('expression');
    if (ex) {
      const first = ex.children[0];
      return { expr: first ? this.readExpr(first) : ['const', 0] };
    }
    const v = {};
    const p = a.get('property');
    if (p) v.property = this.propAlias(p);
    else v.const = a.num(`starting-position${unit}`, 0);
    const interp = a.child('interpolation');
    if (interp) {
      v.table = interp.all('entry').map((e) => [e.num('ind', 0), e.num('dep', 0)]);
      return v;
    }
    v.factor = a.num('factor', 1);
    v.offset = a.num(`offset${unit}`, 0);
    const mn = a.num(`min${unit}`);
    const mx = a.num(`max${unit}`);
    if (mn !== undefined) v.min = mn;
    if (mx !== undefined) v.max = mx;
    return v;
  }

  readExpr(n) {
    const kids = n.children;
    const E = (c) => this.readExpr(c);
    switch (n.name) {
      case 'property':
        return ['prop', this.propAlias(n.value)];
      case 'value':
        return ['const', Number(n.value)];
      case 'sum': case 'product': case 'prod': case 'min': case 'max':
        return [n.name === 'prod' ? 'product' : n.name, ...kids.map(E)];
      case 'dif': case 'difference':
        return ['dif', ...kids.map(E)];
      case 'div': case 'mod': case 'atan2': case 'pow':
        return [n.name, ...kids.map(E)];
      case 'abs': case 'sqr': case 'sqrt': case 'sin': case 'cos': case 'tan': case 'asin': case 'acos': case 'atan':
      case 'floor': case 'ceil': case 'deg2rad': case 'rad2deg': case 'exp': case 'log': case 'log10': case 'neg':
        return [n.name, E(kids[0])];
      case 'clip': {
        const inner = kids.find((k) => k.name !== 'clipMin' && k.name !== 'clipMax');
        return ['clip', inner ? E(inner) : ['const', 0], n.num('clipMin', -1e300), n.num('clipMax', 1e300)];
      }
      case 'table': {
        const inner = kids.find((k) => k.name !== 'entry');
        return ['table', inner ? E(inner) : ['const', 0], n.all('entry').map((e) => [e.num('ind', 0), e.num('dep', 0)])];
      }
      default:
        this.unsupportedExpr[n.name] = (this.unsupportedExpr[n.name] ?? 0) + 1;
        return ['const', 0];
    }
  }

  readCond(c) {
    const parts = c.children.map((k) => this.readCondNode(k)).filter(Boolean);
    return parts.length === 1 ? parts[0] : ['and', ...parts];
  }

  readCondNode(k) {
    const op = { equals: 'eq', equal: 'eq', 'not-equals': 'ne', 'less-than': 'lt', 'greater-than': 'gt', 'less-than-equals': 'le', 'greater-than-equals': 'ge' }[k.name];
    if (k.name === 'and' || k.name === 'or') return [k.name, ...k.children.map((x) => this.readCondNode(x)).filter(Boolean)];
    if (k.name === 'not') {
      const inner = k.children.map((x) => this.readCondNode(x)).filter(Boolean);
      return ['not', inner.length === 1 ? inner[0] : ['and', ...inner]];
    }
    if (k.name === 'property') return ['prop', this.propAlias(k.value)];
    if (op) {
      const operands = k.children
        .filter((x) => x.name === 'property' || x.name === 'value' || x.name === 'expression')
        .map((x) => {
          if (x.name === 'property') return ['prop', this.propAlias(x.value)];
          if (x.name === 'expression') return x.children[0] ? this.readExpr(x.children[0]) : ['const', 0];
          const t = x.value.trim();
          const num = Number(t);
          return ['const', t === '' ? 0 : Number.isFinite(num) ? num : t === 'true' ? 1 : t === 'false' ? 0 : t];
        });
      return [op, operands[0] ?? ['const', 0], operands[1] ?? ['const', 0]];
    }
    this.unsupportedExpr[`cond:${k.name}`] = (this.unsupportedExpr[`cond:${k.name}`] ?? 0) + 1;
    return null;
  }
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const r6 = (v) => Math.round(v * 1e6) / 1e6;

/** SimGear SGAnimation::apply(osg::Group&) equivalent. */
function installByName(root, names, factory) {
  const installed = new Set();
  const visit = (g) => {
    for (const c of [...g.children]) visit(c);
    let ag = null;
    for (const nm of names) {
      for (let i = g.children.length - 1; i >= 0; i--) {
        const ch = g.children[i];
        if (installed.has(ch)) continue;
        if (ch.name === nm) {
          if (!ag) ag = factory();
          g.children.splice(i, 1);
          ag.add(ch);
          installed.add(ch);
        }
      }
    }
    if (ag) {
      installed.add(ag);
      g.add(ag);
    }
  };
  visit(root);
}

/** First line segment of an axis object (2-vertex line), in glTF coordinates; hides the object. */
function findAxisObject(root, name) {
  for (const n of root.walk()) {
    if (n.name === name && n.ac) {
      const o = n.ac.obj;
      const v = (i) => acToGltf(o.verts[i * 3], o.verts[i * 3 + 1], o.verts[i * 3 + 2]);
      n.hidden = true;
      const s = o.surfs.find((s) => s.refs.length >= 2);
      if (s) return [v(s.refs[0].v), v(s.refs[1].v)];
      if (o.verts.length >= 6) return [v(0), v(1)];
    }
  }
  return null;
}
