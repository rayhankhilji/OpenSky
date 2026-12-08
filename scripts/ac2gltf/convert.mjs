#!/usr/bin/env node
// FlightGear model (.xml + .ac) -> glTF 2.0 binary + animation JSON for CesiumJS.
//
// Usage: node scripts/ac2gltf/convert.mjs [--src <aircraft dir>] [--out <dir>]
//   defaults: --src /home/user/c172p-team/c172p  --out client/public/aircraft/c172p
//
// Axis convention of the output (glTF spec convention, same as the rest of OpenSky):
//   glTF +X = left (FG -y), +Y = up (FG +z), +Z = forward (FG -x). Units metres.
//   Origin = FlightGear model origin (= JSBSim VRP for this aircraft).
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadPropertyList, makeResolver } from './xml.mjs';
import { SceneBuilder, fgToGltf } from './scene.mjs';
import { buildPrimitives } from './mesh.mjs';
import { TextureInfo, loadRgba, classifyAlpha } from './textures.mjs';
import { writeGlb } from './glb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : d;
};
const SRC = path.resolve(arg('--src', '/home/user/c172p-team/c172p'));
const OUT = path.resolve(arg('--out', path.join(repo, 'client/public/aircraft/c172p')));
const MAX_TEX = Number(arg('--max-texture', 2048));
const JPEG_Q = Number(arg('--jpeg-quality', 87));
const LIVERIES = (arg('--liveries', 'N35799_HD_livery,D-EEQA,OH-CTL_HD_livery') || '').split(',').filter(Boolean);
const MODELS = path.join(SRC, 'Models');
const resolve = makeResolver(SRC);
const t0 = Date.now();

// ---------------------------------------------------------------------------------------------
// Property paths: normalise ("/a/b[0]/c" -> "/a/b/c") and follow <... alias="..."> links that
// the aircraft's -set.xml declares (e.g. sim/multiplay/generic/float[1] -> the door position).
const normProp = (p) => '/' + p.trim().replace(/^\/+/, '').replace(/\[0\]/g, '').replace(/\/+$/, '');
const setTree = loadPropertyList(path.join(SRC, 'c172p-set.xml'), resolve);
const aliasMap = new Map();
const defaults = new Map();
(function walk(n, p) {
  for (const c of n.children) {
    const cp = `${p}/${c.name}${c.index ? `[${c.index}]` : ''}`;
    if (c.attrs.alias !== undefined) aliasMap.set(normProp(cp), normProp(c.attrs.alias));
    else if (!c.children.length && c.value.trim() !== '') defaults.set(normProp(cp), c.value.trim());
    walk(c, cp);
  }
})(setTree, '');
const aliasOrigin = new Map();
function propAlias(p) {
  let q = normProp(p);
  const orig = q;
  for (let k = 0; k < 10 && aliasMap.has(q); k++) q = aliasMap.get(q);
  if (q !== orig) aliasOrigin.set(q, orig);
  return q;
}

// ---------------------------------------------------------------------------------------------
const EXCLUDE = [
  [/(^|\/)Effects\//, 'effects: particles, procedural light cones, damage/pontoon/ski/bush-kit variants'],
  [/fg1000|c172sp/i, 'FG1000 glass-panel variant'],
  [/(^|\/)Exterior\//, 'ground equipment (chocks, tie-downs, covers, heater, tow bar)'],
  [/Human\//, 'crew/passenger models (need FGData Generic/Human)'],
  [/garmin196\.xml$/, 'Garmin 196 GPS (hidden by default; needs FGData Instruments-3d)'],
  [/(^|\/)Immat\//, 'registration text (Canvas)'],
  [/Aircraft\/Generic\//, 'FGData generic model'],
  [/Tutorial/i, 'tutorial'],
];
function exclude(p, name) {
  if (/amphib|float|pontoon|ski|bush|damage|heater/i.test(name) && !/MagCompass/.test(name)) return `variant (${name})`;
  for (const [re, why] of EXCLUDE) if (re.test(p)) return why;
  return null;
}

const builder = new SceneBuilder({ aircraftRoot: SRC, resolve, exclude, propAlias });
const sceneRoot = builder.loadModel(path.join(MODELS, 'c172p.xml'));
sceneRoot.name = 'fg-root';

// ---------------------------------------------------------------------------------------------
// Unique node names (object names are kept; duplicates inside named sub-models get the
// sub-model instance as prefix, remaining clashes a ~n suffix).
const allNodes = [...sceneRoot.walk()];
const baseName = (n) => n.name || (n.kind === 'model' ? n.file ? path.basename(n.file, '.xml') : 'model' : n.kind);
const counts = new Map();
for (const n of allNodes) counts.set(baseName(n), (counts.get(baseName(n)) ?? 0) + 1);
const used = new Set();
for (const n of allNodes) {
  let nm = baseName(n);
  if (counts.get(nm) > 1 && n.instance && n.kind !== 'anim' && !n.instance.endsWith(nm)) nm = `${n.instance}/${nm}`;
  let out = nm;
  for (let k = 2; used.has(out); k++) out = `${nm}~${k}`;
  used.add(out);
  n.outName = out;
}

// ---------------------------------------------------------------------------------------------
// Geometry, materials, textures
const texCache = new Map(); // abs path -> TextureInfo
const missingTex = new Set();
function findTexture(name, dirs) {
  const cands = [];
  for (const d of dirs) cands.push(path.resolve(d, name));
  cands.push(path.join(MODELS, name), path.join(MODELS, path.basename(name)));
  for (const c of cands) if (fs.existsSync(c)) return c;
  for (const c of cands) for (const ext of ['.png', '.rgb', '.rgba', '.jpg']) {
    const alt = c.replace(/\.[^.\/]+$/, ext);
    if (fs.existsSync(alt)) return alt;
  }
  missingTex.add(name);
  return null;
}
async function getTexture(file) {
  let t = texCache.get(file);
  if (!t) {
    t = new TextureInfo(file, await loadRgba(file));
    texCache.set(file, t);
  }
  return t;
}

const meshCache = new Map(); // obj -> mesh record
const materialMap = new Map(); // key -> material record
let totalTris = 0;
async function meshFor(n) {
  const { obj, materials, texDirs, file } = n.ac;
  const key = n.blendAlpha !== undefined ? `${n.ac.file}#${obj.name}#blend${n.blendAlpha}` : obj;
  if (meshCache.has(key)) return meshCache.get(key);
  const isHidden = (mi) => (materials[mi]?.trans ?? 0) >= 0.999;
  const prims = buildPrimitives(obj, materials, { skipMaterial: isHidden });
  let texFile = null;
  if (obj.texture) texFile = findTexture(obj.texture, texDirs);
  const tex = texFile ? await getTexture(texFile) : null;
  const out = [];
  for (const p of prims) {
    const m = materials[p.matIndex] ?? { name: 'default', rgb: [0.8, 0.8, 0.8], emis: [0, 0, 0], spec: [0, 0, 0], shi: 0, trans: 0 };
    const trans = n.blendAlpha !== undefined ? 1 - n.blendAlpha : m.trans;
    let alpha = trans > 0.001 ? 'BLEND' : 'OPAQUE';
    if (tex && p.uvs) {
      const ta = classifyAlpha(tex, p.uvs, p.indices);
      if (ta !== 'OPAQUE') tex.usedWithAlpha = true;
      if (alpha === 'OPAQUE') alpha = ta;
    }
    const mk = JSON.stringify([m.name, m.rgb, m.emis, m.spec, m.shi, trans, texFile, p.twoSided, alpha]);
    let mat = materialMap.get(mk);
    if (!mat) {
      mat = { index: materialMap.size, acName: m.name, m: { ...m, trans }, texFile: p.uvs ? texFile : null, twoSided: p.twoSided, alpha };
      materialMap.set(mk, mat);
    }
    totalTris += p.tris;
    out.push({ ...p, material: mat, uvs: texFile ? p.uvs : null });
  }
  const rec = out.length ? { prims: out, name: obj.name, src: path.relative(SRC, file) } : null;
  meshCache.set(key, rec);
  return rec;
}

for (const n of allNodes) if (n.ac && !n.hidden) n.mesh = await meshFor(n);

// ---------------------------------------------------------------------------------------------
// Interior / exterior split: maximal subtrees whose meshes all belong to one class.
const commonAc = path.join(MODELS, 'c172-common.ac');
const INTERIOR_COMMON = /^(interior|carpethole|gloveboxdoor|gloveboxlock|panel_blocker|panel_up|Panel_\d|SeatMounts\.\d|sun_and_view_blocker)$|_interior/;
function classOf(n) {
  if (n.ac.file !== commonAc) return 'interior';
  for (let p = n; p; p = p.parent) if (p.ac && INTERIOR_COMMON.test(p.name)) return 'interior';
  return INTERIOR_COMMON.test(n.name) ? 'interior' : 'exterior';
}
const selectTargets = new Set();
for (const a of builder.anims) if (a.type === 'select' || a.type === 'range') for (const g of a.groups) selectTargets.add(g);
function classes(n, acc = new Set()) {
  if (n.mesh) acc.add(classOf(n));
  for (const c of n.children) classes(c, acc);
  return acc;
}
const split = { interior: [], exterior: [] };
(function pick(n) {
  const cl = classes(n);
  if (cl.size === 0) return;
  if (cl.size === 1 && !selectTargets.has(n) && n !== sceneRoot) {
    split[[...cl][0]].push(n.outName);
    return;
  }
  for (const c of n.children) pick(c);
})(sceneRoot);

// ---------------------------------------------------------------------------------------------
// Animation JSON
const animOut = [];
const propUse = new Map();
const useProp = (p) => propUse.set(p, (propUse.get(p) ?? 0) + 1);
function collectProps(x, acc) {
  if (!x) return acc;
  if (Array.isArray(x)) {
    if (x[0] === 'prop') acc.add(x[1]);
    else for (const y of x) collectProps(y, acc);
  } else if (typeof x === 'object') {
    if (x.property) acc.add(x.property);
    for (const v of Object.values(x)) if (typeof v === 'object') collectProps(v, acc);
  }
  return acc;
}
const typeCounts = {};
for (const a of builder.anims) {
  const e = { type: a.type };
  if (a.fgType) e.fgType = a.fgType;
  e.nodes = a.groups.map((g) => g.outName);
  if (a.type === 'textranslate') e.meshNodes = [...new Set(a.meshNodes.map((m) => m.outName))];
  e.objects = a.objects;
  for (const k of ['value', 'axis', 'center', 'startDeg', 'min', 'max', 'step', 'scroll', 'bias', 'condition']) if (a[k] !== undefined) e[k] = a[k];
  e.src = a.file;
  const ps = collectProps({ value: a.value, condition: a.condition }, new Set());
  for (const p of ps) useProp(p);
  typeCounts[a.type] = (typeCounts[a.type] ?? 0) + 1;
  animOut.push(e);
}

// default property values from the -set.xml tree, for properties the animations read
const defOut = {};
for (const p of [...propUse.keys()].sort()) {
  if (defaults.has(p)) {
    const v = defaults.get(p);
    const num = Number(v);
    defOut[p] = v === 'true' ? 1 : v === 'false' ? 0 : Number.isFinite(num) ? num : v;
  }
}

// eye points from the views (FG view offsets: x right, y up, z aft)
const viewEye = (v) => {
  const c = v?.child('config');
  if (!c) return null;
  const fg = [c.num('z-offset-m', 0), c.num('x-offset-m', 0), c.num('y-offset-m', 0)];
  return { fg, gltf: fgToGltf(fg).map((x) => Math.round(x * 1e4) / 1e4), pitchDeg: c.num('pitch-offset-deg', 0), fovDeg: c.num('default-field-of-view-deg', 55), name: v.get('name') ?? 'Cockpit View' };
};
const simNode = setTree.child('sim');
const views = simNode ? simNode.all('view') : [];
const eyePoints = {};
for (const v of views) {
  const e = viewEye(v);
  if (!e) continue;
  if (v.index === 0) eyePoints.pilot = e;
  if (/Right Seat/i.test(e.name)) eyePoints.copilot = e;
}

// ---------------------------------------------------------------------------------------------
// Liveries (texture swaps). Slot -> base texture from the material animations' property-base.
const mainProps = loadPropertyList(path.join(MODELS, 'c172p.xml'), resolve);
const slotBase = {};
for (const a of mainProps.all('animation')) if (a.get('type') === 'material' && a.get('property-base') && a.get('texture')) {
  const slot = a.get('property-base').replace(/^\/?sim\/model\//, '').replace(/\/$/, '');
  slotBase[slot] = a.get('texture').trim();
}
slotBase.liveryinstrumentsai = 'Interior/Panel/Instruments/AI/AI.png';

fs.mkdirSync(OUT, { recursive: true });
const imageIndexByFile = new Map();
const liveryJson = { note: 'Texture swaps. images: base texture file -> glTF image index in c172p.glb. Each livery maps base texture files to replacement files (relative to this JSON) plus property values the livery sets.', images: {}, materials: {}, default: { id: '4X-CHV', name: '4X-CHV (HD livery, default)' }, liveries: [] };

// ---------------------------------------------------------------------------------------------
const glbInfo = await writeGlb({
  root: sceneRoot,
  materials: [...materialMap.values()],
  textures: texCache,
  maxTex: MAX_TEX,
  jpegQuality: JPEG_Q,
  out: path.join(OUT, 'c172p.glb'),
  imageIndexByFile,
  generator: 'OpenSky scripts/ac2gltf (FlightGear c172p)',
});

for (const [f, idx] of imageIndexByFile) {
  const rel = path.relative(MODELS, f);
  liveryJson.images[rel] = idx;
  liveryJson.materials[rel] = [...materialMap.values()].filter((m) => m.texFile === f).map((m) => m.gltfName);
}

fs.mkdirSync(path.join(OUT, 'liveries'), { recursive: true });
for (const id of LIVERIES) {
  const lf = path.join(MODELS, 'Liveries', `${id}.xml`);
  if (!fs.existsSync(lf)) continue;
  const lp = loadPropertyList(lf, resolve);
  const model = lp.lookup('sim/model');
  const name = model.lookup('livery/name')?.value.trim() ?? id;
  const shortId = name.replace(/\s*\(.*\)/, '').trim();
  const entry = { id: shortId, name, textures: {}, properties: {} };
  for (const [slot, base] of Object.entries(slotBase)) {
    const t = model.lookup(`${slot}/texture`)?.value.trim();
    if (!t) continue;
    const src = path.join(MODELS, t);
    const baseFile = path.join(MODELS, base);
    if (!fs.existsSync(src) || path.resolve(src) === path.resolve(baseFile)) continue;
    if (!imageIndexByFile.has(baseFile)) continue;
    const info = new TextureInfo(src, await loadRgba(src));
    info.usedWithAlpha = !!texCache.get(baseFile)?.usedWithAlpha;
    const enc = await info.encode(MAX_TEX, JPEG_Q);
    const outRel = `liveries/${shortId}/${path.basename(t).replace(/\.\w+$/, enc.mime === 'image/png' ? '.png' : '.jpg')}`;
    fs.mkdirSync(path.dirname(path.join(OUT, outRel)), { recursive: true });
    fs.writeFileSync(path.join(OUT, outRel), enc.data);
    entry.textures[base] = path.relative(path.join(OUT, 'liveries'), path.join(OUT, outRel));
  }
  const c = model.child('c172p');
  if (c) for (const k of c.children) if (!k.children.length) entry.properties[`/sim/model/c172p/${k.name}`] = k.value.trim() === 'true' ? 1 : k.value.trim() === 'false' ? 0 : Number(k.value);
  liveryJson.liveries.push(entry);
}
fs.writeFileSync(path.join(OUT, 'liveries', 'liveries.json'), JSON.stringify(liveryJson, null, 1));

// ---------------------------------------------------------------------------------------------
const animJson = {
  format: 'opensky-fg-anim/1',
  source: 'FlightGear c172p (GPL-2.0-or-later), converted by scripts/ac2gltf',
  axes: 'glTF frame: +X left (FG -y), +Y up (FG +z), +Z forward (FG -x); metres; origin = FG model origin = JSBSim VRP. Rotations are right-handed about `axis` through `center`, angle in degrees. Animated nodes have identity rest transforms, so node.matrix = the animation transform in the parent frame.',
  valueSpec: 'value = {expr} | {property|const, table:[[in,out]...]} | {property|const, factor, offset, min?, max?}; result = table(input) or clamp(input*factor+offset, min, max). Units: rotate deg, translate m, spin rpm, textranslate texture units.',
  exprSpec: '["prop",path] ["const",v] ["sum"|"product"|"min"|"max",...] ["dif",a,b,...] ["div"|"mod"|"pow"|"atan2",a,b] [unaryFn,a] ["clip",a,min,max] ["table",a,[[in,out]...]]',
  conditionSpec: '["and",...] ["or",...] ["not",c] ["eq"|"ne"|"lt"|"le"|"gt"|"ge",a,b] ["prop",path] (truthy); operands are expressions; a missing property reads as defaults[path] ?? 0.',
  semantics: 'rotate/translate with a condition keep their last value while the condition is false (FG behaviour). spin integrates rpm*6 deg/s. select shows its nodes when the condition is true. range shows nodes when the camera distance is within [min,max] m.',
  eyePoints,
  visibility: split,
  defaults: defOut,
  counts: { animations: typeCounts, skippedFlightGearAnimations: builder.skipped },
  animations: animOut,
};
fs.writeFileSync(path.join(OUT, 'c172p.anim.json'), JSON.stringify(animJson));

const propLines = [...propUse.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
fs.writeFileSync(
  path.join(OUT, 'properties.txt'),
  `# FlightGear property paths read by c172p.anim.json, with the number of animations using each.\n# "default" = value from c172p-set.xml when the sim does not supply it; "via" = the multiplayer alias it replaces.\n` +
    propLines.map(([p, n]) => `${String(n).padStart(4)}  ${p}${defOut[p] !== undefined ? `  default=${defOut[p]}` : ''}${aliasOrigin.has(p) ? `  via ${aliasOrigin.get(p)}` : ''}`).join('\n') +
    '\n',
);

// ---------------------------------------------------------------------------------------------
// LICENSE + SOURCE.md
const commit = execSync(`git -C ${JSON.stringify(SRC)} rev-parse HEAD`).toString().trim();
const lic = fs.readFileSync(path.join(SRC, 'LICENSE'), 'utf8');
const thanks = fs.existsSync(path.join(SRC, 'Thanks')) ? fs.readFileSync(path.join(SRC, 'Thanks'), 'utf8') : '';
const setAuthors = setTree.lookup('sim/author')?.value.trim() ?? '';
const readmeAuthors = (() => {
  const r = fs.readFileSync(path.join(SRC, 'README.md'), 'utf8');
  const m = /#+\s*(Authors?|Credits|Contributors)[\s\S]*?(?=\n#+\s|$)/i.exec(r);
  return m ? m[0].trim() : '';
})();
fs.writeFileSync(
  path.join(OUT, 'LICENSE'),
  `The files in this directory (c172p.glb, c172p.anim.json, properties.txt, liveries/) are derived from the\nFlightGear Cessna 172P model by the c172p-team (https://github.com/c172p-team/c172p, commit ${commit}).\nThey are licensed under the GNU General Public License version 2 (or later), reproduced below.\n\n== Authors (from c172p-set.xml <author>) ==\n\n${setAuthors}\n\n== Further credits (from the upstream Thanks file${readmeAuthors ? ' and README' : ''}) ==\n\n${thanks.trim()}\n${readmeAuthors ? `\n${readmeAuthors}\n` : ''}\n== GNU General Public License ==\n\n${lic}`,
);
fs.writeFileSync(
  path.join(OUT, 'SOURCE.md'),
  `# Source of the c172p model\n\n- Upstream: https://github.com/c172p-team/c172p\n- Commit: \`${commit}\`\n- License: GPL-2.0 (see LICENSE in this directory)\n\nThe editable sources are the upstream AC3D models (\`Models/**/*.ac\`), their textures and the model\nXML files (\`Models/c172p.xml\` and the files it includes), together with our converter\n\`scripts/ac2gltf/\` in this repository. Regenerate with:\n\n\`\`\`\nnode scripts/ac2gltf/convert.mjs --src <path to c172p checkout>\n\`\`\`\n\nThe generated files (\`c172p.glb\`, \`c172p.anim.json\`, \`properties.txt\`, \`liveries/\`) should not be\nedited by hand.\n`,
);

// ---------------------------------------------------------------------------------------------
const report = {
  seconds: (Date.now() - t0) / 1000,
  triangles: totalTris,
  nodes: allNodes.length,
  meshes: [...meshCache.values()].filter(Boolean).length,
  materials: materialMap.size,
  textures: texCache.size,
  glb: glbInfo,
  animations: typeCounts,
  skipped: builder.skipped,
  unsupportedExpr: builder.unsupportedExpr,
  missing: builder.missing,
  missingTextures: [...missingTex],
  excludedModels: builder.excludedModels.length,
  notes: builder.notes.length,
};
const reportFile = arg('--report'); if (reportFile) fs.writeFileSync(reportFile, JSON.stringify({ ...report, excludedModelList: builder.excludedModels, noteList: builder.notes }, null, 1));
console.log(JSON.stringify(report, null, 1));
