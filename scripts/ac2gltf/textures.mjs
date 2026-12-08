// Texture loading (PNG/JPEG via sharp, SGI .rgb/.rgba/.bw/.sgi decoded here), alpha analysis and
// re-encoding (JPEG for opaque, PNG when alpha matters; downscaled above maxSize).
import fs from 'node:fs';
import sharp from 'sharp';

/** Decode an SGI image (verbatim or RLE, 1-4 channels, 8 bit) to RGBA. */
export function decodeSgi(buf) {
  const magic = buf.readUInt16BE(0);
  if (magic !== 474) throw new Error('not an SGI image');
  const rle = buf[2] === 1;
  const bpc = buf[3];
  if (bpc !== 1) throw new Error('16-bit SGI not supported');
  const xs = buf.readUInt16BE(6), ys = buf.readUInt16BE(8), zs = buf.readUInt16BE(10);
  const out = Buffer.alloc(xs * ys * 4, 255);
  const put = (c, y, row) => {
    const yy = ys - 1 - y; // SGI rows are bottom-up
    for (let x = 0; x < xs; x++) {
      const o = (yy * xs + x) * 4;
      if (zs <= 2 && c === 0) { out[o] = out[o + 1] = out[o + 2] = row[x]; }
      else if (zs === 2 && c === 1) out[o + 3] = row[x];
      else out[o + c] = row[x];
    }
  };
  const row = new Uint8Array(xs);
  if (!rle) {
    let p = 512;
    for (let c = 0; c < zs; c++) for (let y = 0; y < ys; y++) { for (let x = 0; x < xs; x++) row[x] = buf[p++]; put(c, y, row); }
  } else {
    const n = ys * zs;
    const starts = [], lens = [];
    for (let i = 0; i < n; i++) { starts.push(buf.readUInt32BE(512 + i * 4)); lens.push(buf.readUInt32BE(512 + n * 4 + i * 4)); }
    for (let c = 0; c < zs; c++)
      for (let y = 0; y < ys; y++) {
        let p = starts[c * ys + y], x = 0;
        for (;;) {
          const px = buf[p++];
          const cnt = px & 0x7f;
          if (!cnt) break;
          if (px & 0x80) { for (let k = 0; k < cnt && x < xs; k++) row[x++] = buf[p++]; }
          else { const v = buf[p++]; for (let k = 0; k < cnt && x < xs; k++) row[x++] = v; }
        }
        put(c, y, row);
      }
  }
  return { data: out, width: xs, height: ys };
}

const SGI_EXT = /\.(rgb|rgba|sgi|bw|int|inta)$/i;

/** Load any supported texture as raw RGBA. */
export async function loadRgba(file) {
  if (SGI_EXT.test(file)) return decodeSgi(fs.readFileSync(file));
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export class TextureInfo {
  constructor(file, img) {
    this.file = file;
    this.width = img.width;
    this.height = img.height;
    this.rgba = img.data;
    let minA = 255;
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < minA) minA = img.data[i];
    this.hasAlpha = minA < 250;
    this.usedWithAlpha = false;
  }
  /** Alpha at a UV (glTF convention, wrapping). */
  alphaAt(u, v) {
    const fx = u - Math.floor(u), fy = v - Math.floor(v);
    const x = Math.min(this.width - 1, Math.floor(fx * this.width));
    const y = Math.min(this.height - 1, Math.floor(fy * this.height));
    return this.rgba[(y * this.width + x) * 4 + 3];
  }
  async encode(maxSize, jpegQuality) {
    let img = sharp(this.rgba, { raw: { width: this.width, height: this.height, channels: 4 } });
    const big = Math.max(this.width, this.height);
    if (big > maxSize) img = img.resize({ width: Math.round((this.width * maxSize) / big), height: Math.round((this.height * maxSize) / big), kernel: 'lanczos3' });
    if (this.hasAlpha && this.usedWithAlpha) return { mime: 'image/png', data: await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer() };
    if (this.hasAlpha) img = img.removeAlpha();
    if (this.width * this.height <= 64 * 64) return { mime: 'image/png', data: await img.png({ compressionLevel: 9 }).toBuffer() };
    return { mime: 'image/jpeg', data: await img.jpeg({ quality: jpegQuality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer() };
  }
}

/** Classify the alpha a primitive actually samples: 'OPAQUE' | 'MASK' | 'BLEND'. */
export function classifyAlpha(tex, uvs, indices) {
  if (!tex || !tex.hasAlpha) return 'OPAQUE';
  let n = 0, partial = 0, transparent = 0;
  const sample = (u, v) => {
    const a = tex.alphaAt(u, v);
    n++;
    if (a < 250) {
      if (a <= 8) transparent++;
      else partial++;
    }
  };
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    sample(uvs[a], uvs[a + 1]);
    sample((uvs[a] + uvs[b] + uvs[c]) / 3, (uvs[a + 1] + uvs[b + 1] + uvs[c + 1]) / 3);
    // a few interior points so large quads spanning a cut-out are noticed
    sample((2 * uvs[a] + uvs[b]) / 3, (2 * uvs[a + 1] + uvs[b + 1]) / 3);
    sample((uvs[b] + 2 * uvs[c]) / 3, (uvs[b + 1] + 2 * uvs[c + 1]) / 3);
  }
  if (!partial && !transparent) return 'OPAQUE';
  if (partial <= 0.15 * (partial + transparent) + 2) return 'MASK';
  return 'BLEND';
}
