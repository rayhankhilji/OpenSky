// Minimal XML + FlightGear PropertyList reader (no external deps).
// Handles comments, CDATA, processing instructions, attributes, the usual entities,
// FlightGear `include="..."` merging and `alias="..."` resolution.
import fs from 'node:fs';
import path from 'node:path';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m,
  );

/** Parse XML text into {tag, attrs, children, text}. */
export function parseXml(src) {
  let i = 0;
  const root = { tag: '#doc', attrs: {}, children: [], text: '' };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      top().text += decode(src.slice(i));
      break;
    }
    if (lt > i) top().text += decode(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? src.length : e + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt);
      top().text += src.slice(lt + 9, e);
      i = e + 3;
    } else if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) {
      const e = src.indexOf('>', lt);
      i = e + 1;
    } else if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt);
      if (stack.length > 1) stack.pop();
      i = e + 1;
    } else {
      // start tag
      let j = lt + 1;
      while (j < src.length && !/[\s/>]/.test(src[j])) j++;
      const tag = src.slice(lt + 1, j);
      const attrs = {};
      for (;;) {
        while (/\s/.test(src[j])) j++;
        if (src[j] === '/' || src[j] === '>') break;
        let k = j;
        while (!/[\s=/>]/.test(src[k])) k++;
        const an = src.slice(j, k);
        j = k;
        while (/\s/.test(src[j])) j++;
        if (src[j] === '=') {
          j++;
          while (/\s/.test(src[j])) j++;
          const q = src[j];
          const e = src.indexOf(q, j + 1);
          attrs[an] = decode(src.slice(j + 1, e));
          j = e + 1;
        } else attrs[an] = '';
      }
      const el = { tag, attrs, children: [], text: '' };
      top().children.push(el);
      if (src[j] === '/') {
        i = src.indexOf('>', j) + 1;
      } else {
        stack.push(el);
        i = j + 1;
      }
    }
  }
  return root.children.find((c) => c.tag) ?? root;
}

// ---------------------------------------------------------------------------------------------
// PropertyList semantics.
// A PNode is {name, index, attrs, value, children}. `index` follows FlightGear: the `n` attribute,
// else the running count of same-named siblings in the file being read.

export class PNode {
  constructor(name, index = 0, attrs = {}) {
    this.name = name;
    this.index = index;
    this.attrs = attrs;
    this.value = '';
    this.children = [];
    this.parent = null;
  }
  child(name, index = 0) {
    return this.children.find((c) => c.name === name && c.index === index) ?? null;
  }
  all(name) {
    return this.children.filter((c) => c.name === name);
  }
  get(name, def = undefined) {
    const c = this.child(name);
    if (!c) return def;
    return c.value.trim();
  }
  num(name, def = undefined) {
    const v = this.get(name);
    if (v === undefined || v === '') return def;
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  }
  has(name) {
    return !!this.child(name);
  }
  /** Look up a path like "/params/glass" or "params/doors/left/property" relative to this node. */
  lookup(p) {
    let n = p.startsWith('/') ? this.root() : this;
    for (const seg of p.split('/').filter(Boolean)) {
      if (seg === '.') continue;
      if (seg === '..') {
        n = n.parent;
        if (!n) return null;
        continue;
      }
      const m = /^([^[\]]+)(?:\[(\d+)\])?$/.exec(seg);
      if (!m) return null;
      n = n.child(m[1], m[2] ? Number(m[2]) : 0);
      if (!n) return null;
    }
    return n;
  }
  root() {
    let n = this;
    while (n.parent) n = n.parent;
    return n;
  }
}

/**
 * Resolve an include path the FlightGear way. `Aircraft/c172p/...` maps to the aircraft root;
 * other `Aircraft/...` paths (FGData) are not available and return null.
 */
export function makeResolver(aircraftRoot) {
  return function resolve(fromFile, p) {
    p = p.trim();
    if (p.startsWith('Aircraft/c172p/')) return path.join(aircraftRoot, p.slice('Aircraft/c172p/'.length));
    if (p.startsWith('Aircraft/') || p.startsWith('Models/Generic') || p.startsWith('/')) {
      const alt = path.join(aircraftRoot, p.replace(/^\/+/, ''));
      return fs.existsSync(alt) ? alt : null;
    }
    const local = path.resolve(path.dirname(fromFile), p);
    if (fs.existsSync(local)) return local;
    const fromRoot = path.join(aircraftRoot, p);
    if (fs.existsSync(fromRoot)) return fromRoot;
    return local;
  };
}

function elToPNode(el, file, resolve, name = el.tag, index = 0) {
  const n = new PNode(name, index, el.attrs);
  n.file = file;
  if (el.attrs.include) {
    const inc = resolve(file, el.attrs.include);
    if (inc && fs.existsSync(inc)) {
      const sub = loadPropertyList(inc, resolve);
      for (const c of sub.children) {
        c.parent = n;
        n.children.push(c);
      }
      if (!n.value) n.value = sub.value;
    }
  }
  const counters = {};
  for (const c of el.children) {
    const idx = c.attrs.n !== undefined ? Number(c.attrs.n) : (counters[c.tag] = (counters[c.tag] ?? -1) + 1);
    if (c.attrs.n !== undefined) counters[c.tag] = Math.max(counters[c.tag] ?? -1, idx);
    const cn = elToPNode(c, file, resolve, c.tag, idx);
    const existing = n.child(c.tag, idx);
    if (existing) mergeInto(existing, cn);
    else {
      cn.parent = n;
      n.children.push(cn);
    }
  }
  const t = el.text.trim();
  if (t) n.value = el.text;
  return n;
}

function mergeInto(dst, src) {
  if (src.value.trim()) dst.value = src.value;
  Object.assign(dst.attrs, src.attrs);
  for (const c of src.children) {
    const e = dst.child(c.name, c.index);
    if (e) mergeInto(e, c);
    else {
      c.parent = dst;
      dst.children.push(c);
    }
  }
}

/** Load a PropertyList file with include merging; aliases are resolved against the file's root. */
export function loadPropertyList(file, resolve) {
  const raw = fs.readFileSync(file);
  const enc = /encoding=["']\s*(iso-8859-1|latin-?1)/i.test(raw.subarray(0, 200).toString('latin1')) ? 'latin1' : 'utf8';
  const el = parseXml(raw.toString(enc));
  const root = elToPNode(el, file, resolve, 'PropertyList', 0);
  for (let k = 0; k < 4; k++) resolveAliases(root, root);
  return root;
}

function resolveAliases(n, root, depth = 0) {
  if (n.attrs.alias !== undefined && depth < 50) {
    const target = n.lookup(n.attrs.alias);
    if (target) {
      n.value = target.value;
      n.aliasOf = n.attrs.alias;
    } else n.unresolvedAlias = n.attrs.alias;
  }
  for (const c of n.children) resolveAliases(c, root, depth + 1);
}
