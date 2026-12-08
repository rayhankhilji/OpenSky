// Minimal glTF 2.0 binary writer for the converted scene.
import fs from 'node:fs';
import path from 'node:path';

const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;

export async function writeGlb({ root, materials, textures, maxTex, jpegQuality, out, imageIndexByFile, generator }) {
  const chunks = [];
  let byteLength = 0;
  const gltf = {
    asset: { version: '2.0', generator },
    scene: 0,
    scenes: [{ name: 'c172p', nodes: [0] }],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const addView = (buf, target) => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) {
      chunks.push(Buffer.alloc(pad));
      byteLength += pad;
    }
    const view = { buffer: 0, byteOffset: byteLength, byteLength: buf.byteLength };
    if (target) view.target = target;
    chunks.push(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength));
    byteLength += buf.byteLength;
    gltf.bufferViews.push(view);
    return gltf.bufferViews.length - 1;
  };
  const addAccessor = (arr, type, componentType, target, minmax) => {
    const bv = addView(arr, target);
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    const acc = { bufferView: bv, componentType, count: arr.length / n, type };
    if (minmax) {
      const mn = new Array(n).fill(Infinity), mx = new Array(n).fill(-Infinity);
      for (let i = 0; i < arr.length; i += n)
        for (let k = 0; k < n; k++) {
          if (arr[i + k] < mn[k]) mn[k] = arr[i + k];
          if (arr[i + k] > mx[k]) mx[k] = arr[i + k];
        }
      acc.min = mn;
      acc.max = mx;
    }
    gltf.accessors.push(acc);
    return gltf.accessors.length - 1;
  };

  // textures (only those referenced by a material)
  const texIndex = new Map();
  let texBytes = 0;
  for (const m of materials) {
    if (!m.texFile || texIndex.has(m.texFile)) continue;
    const t = textures.get(m.texFile);
    const enc = await t.encode(maxTex, jpegQuality);
    texBytes += enc.data.length;
    const bv = addView(new Uint8Array(enc.data.buffer, enc.data.byteOffset, enc.data.length));
    gltf.images.push({ name: path.basename(m.texFile), bufferView: bv, mimeType: enc.mime });
    gltf.textures.push({ sampler: 0, source: gltf.images.length - 1 });
    texIndex.set(m.texFile, gltf.textures.length - 1);
    imageIndexByFile.set(m.texFile, gltf.images.length - 1);
  }

  // materials
  const usedNames = new Set();
  for (const m of materials) {
    const a = m.m;
    const spec = (a.spec[0] + a.spec[1] + a.spec[2]) / 3;
    const rShi = Math.sqrt(Math.sqrt(2 / (Math.max(a.shi, 0) + 2)));
    // Phong shininess -> GGX roughness, floored for opaque surfaces: FG's fixed-function specular
    // is a small highlight, whereas PBR image-based lighting would mirror the sky/ground.
    const glassy = a.trans > 0.001;
    const roughness = spec < 0.05 ? 0.9 : Math.min(0.95, Math.max(glassy ? 0.1 : 0.6, rShi));
    let name = a.name || 'material';
    for (let k = 2; usedNames.has(name); k++) name = `${a.name}~${k}`;
    usedNames.add(name);
    m.gltfName = name;
    const mat = {
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [...a.rgb.map((c) => Math.min(1, Math.max(0, c))), m.alpha === 'BLEND' && a.trans > 0.001 ? Math.max(0, 1 - a.trans) : 1],
        metallicFactor: 0,
        roughnessFactor: Math.round(roughness * 1000) / 1000,
      },
    };
    if (m.texFile) mat.pbrMetallicRoughness.baseColorTexture = { index: texIndex.get(m.texFile) };
    const em = a.emis.map((c) => Math.min(1, Math.max(0, c)));
    if (em.some((c) => c > 0.001)) {
      mat.emissiveFactor = em;
      if (m.texFile) mat.emissiveTexture = { index: texIndex.get(m.texFile) };
    }
    if (m.alpha !== 'OPAQUE') mat.alphaMode = m.alpha;
    if (m.alpha === 'MASK') mat.alphaCutoff = 0.5;
    if (m.twoSided) mat.doubleSided = true;
    gltf.materials.push(mat);
  }
  const matIdx = new Map(materials.map((m, i) => [m, i]));

  // meshes (shared between instances of the same AC object)
  const meshIndex = new Map();
  let geomBytes = 0;
  const meshFor = (rec) => {
    if (meshIndex.has(rec)) return meshIndex.get(rec);
    const prims = rec.prims.map((p) => {
      const nv = p.positions.length / 3;
      const attributes = {
        POSITION: addAccessor(p.positions, 'VEC3', 5126, ARRAY_BUFFER, true),
        NORMAL: addAccessor(p.normals, 'VEC3', 5126, ARRAY_BUFFER),
      };
      if (p.uvs) attributes.TEXCOORD_0 = addAccessor(p.uvs, 'VEC2', 5126, ARRAY_BUFFER);
      const idx = nv < 65536 ? Uint16Array.from(p.indices) : p.indices;
      const indices = addAccessor(idx, 'SCALAR', nv < 65536 ? 5123 : 5125, ELEMENT_ARRAY_BUFFER);
      geomBytes += p.positions.byteLength + p.normals.byteLength + (p.uvs?.byteLength ?? 0) + idx.byteLength;
      return { attributes, indices, material: matIdx.get(p.material) };
    });
    gltf.meshes.push({ name: rec.name, primitives: prims });
    meshIndex.set(rec, gltf.meshes.length - 1);
    return gltf.meshes.length - 1;
  };

  // nodes (depth first, root = 0)
  const emit = (n) => {
    const idx = gltf.nodes.length;
    const node = { name: n.outName };
    gltf.nodes.push(node);
    if (n.matrix) node.matrix = n.matrix.map((v) => Math.round(v * 1e7) / 1e7);
    if (n.mesh) node.mesh = meshFor(n.mesh);
    const kids = n.children.map(emit);
    if (kids.length) node.children = kids;
    return idx;
  };
  emit(root);

  // assemble GLB
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) {
    chunks.push(Buffer.alloc(pad));
    byteLength += pad;
  }
  gltf.buffers.push({ byteLength });
  for (const k of ['textures', 'images', 'samplers', 'materials']) if (!gltf[k].length) delete gltf[k];
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jpad = (4 - (json.length % 4)) % 4;
  json = Buffer.concat([json, Buffer.alloc(jpad, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + byteLength, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(json.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(byteLength, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([header, jh, json, bh, ...chunks]));
  return { bytes: 12 + 16 + json.length + byteLength, jsonBytes: json.length, textureBytes: texBytes, geometryBytes: geomBytes, nodes: gltf.nodes.length, meshes: gltf.meshes.length, primitives: gltf.meshes.reduce((s, m) => s + m.primitives.length, 0), images: gltf.images?.length ?? 0 };
}
