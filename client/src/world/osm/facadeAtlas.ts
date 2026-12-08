// Procedural facade/roof texture atlas, painted once on a canvas.
// Each 4x4 atlas cell holds a seamlessly tiling block of 4 bays x 4 floors (see STYLES in
// shared.ts). RGB is a neutral albedo modulation (the per-building tint multiplies it); alpha is
// the glass mask (1 = window), whose RGB then encodes interior variation (curtains, blinds).
import { ATLAS, STYLE } from './shared';

const N = ATLAS.inner; // content size of one cell
const B = N / 4; // pixels per bay / floor

type Ctx = CanvasRenderingContext2D;
type Painter = (c: Ctx, r: () => number) => void;

function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const grey = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** Fills an opaque wall rect (clears the glass mask underneath). */
function rect(c: Ctx, x: number, y: number, w: number, h: number, v: number): void {
  c.fillStyle = grey(v);
  c.fillRect(x, y, w, h);
  maskCtx.clearRect(x, y, w, h);
}

function noise(c: Ctx, r: () => number, amt: number, size = 2): void {
  for (let y = 0; y < N; y += size) {
    for (let x = 0; x < N; x += size) {
      const d = (r() - 0.5) * amt;
      c.fillStyle = d > 0 ? `rgba(255,255,255,${d / 255})` : `rgba(0,0,0,${-d / 255})`;
      c.fillRect(x, y, size, size);
    }
  }
}

/** Glass pane with interior variation: curtains/blinds/light interiors. */
function glass(c: Ctx, x: number, y: number, w: number, h: number, r: () => number, style: 'home' | 'office' = 'home'): void {
  const k = r();
  if (style === 'office') {
    rect(c, x, y, w, h, 200 + r() * 55);
    if (k < 0.35) rect(c, x, y, w, h * (0.2 + r() * 0.5), 150 + r() * 40); // blinds
    return;
  }
  rect(c, x, y, w, h, 230 + r() * 25);
  if (k < 0.45) {
    // Curtains either side.
    const cw = w * (0.2 + r() * 0.2);
    const v = 150 + r() * 80;
    rect(c, x, y, cw, h, v);
    rect(c, x + w - cw, y, cw, h, v);
  } else if (k < 0.65) rect(c, x, y, w, h * (0.3 + r() * 0.5), 170 + r() * 60);
}

// Paint glass into the mask canvas as well (alpha). The colour canvas and mask canvas are
// composed at the end: mask alpha replaces the colour canvas alpha.
let maskCtx: Ctx;
function windowAt(c: Ctx, x: number, y: number, w: number, h: number, r: () => number, style: 'home' | 'office' = 'home', alpha = 1): void {
  glass(c, x, y, w, h, r, style);
  maskCtx.fillStyle = `rgba(255,255,255,${alpha})`;
  maskCtx.fillRect(x, y, w, h);
}

/** Iterate bays (bx) and floors (fy, 0 = bottom) with pixel origin of the bay (top-left). */
function eachBay(fn: (x: number, y: number, bx: number, fy: number) => void): void {
  for (let fy = 0; fy < 4; fy++) for (let bx = 0; bx < 4; bx++) fn(bx * B, N - (fy + 1) * B, bx, fy);
}

const painters: Record<number, Painter> = {
  [STYLE.RES_BRICK]: (c, r) => {
    rect(c, 0, 0, N, N, 196);
    // Brick courses.
    for (let y = 0; y < N; y += 4) {
      for (let x = (y / 4) % 2 ? -4 : 0; x < N; x += 9) {
        rect(c, x, y, 8, 3, 180 + r() * 34);
      }
      c.fillStyle = 'rgba(255,255,255,0.12)';
      c.fillRect(0, y + 3, N, 1);
    }
    eachBay((x, y) => {
      rect(c, x + 14, y + 10, 28, 4, 232); // lintel
      rect(c, x + 13, y + 46, 30, 3, 226); // sill
      rect(c, x + 16, y + 14, 24, 32, 238); // frame
      windowAt(c, x + 18, y + 16, 20, 29, r);
      rect(c, x + 27, y + 16, 2, 29, 236);
    });
  },
  [STYLE.RES_PLASTER]: (c, r) => {
    rect(c, 0, 0, N, N, 214);
    noise(c, r, 16);
    eachBay((x, y, bx) => {
      rect(c, x + 15, y + 12, 26, 34, 120);
      windowAt(c, x + 17, y + 14, 22, 30, r);
      rect(c, x + 27, y + 14, 2, 30, 200);
      rect(c, x + 12, y + 46, 32, 3, 236);
      if (bx % 2 === 0 && r() < 0.6) {
        // Shutters.
        rect(c, x + 7, y + 13, 7, 32, 150);
        rect(c, x + 42, y + 13, 7, 32, 150);
      }
    });
    c.fillStyle = 'rgba(0,0,0,0.06)';
    for (let fy = 0; fy < 4; fy++) c.fillRect(0, N - fy * B - 3, N, 3);
  },
  [STYLE.RES_MODERN]: (c, r) => {
    rect(c, 0, 0, N, N, 222);
    noise(c, r, 8);
    eachBay((x, y) => {
      windowAt(c, x + 4, y + 10, 48, 36, r);
      rect(c, x + 27, y + 10, 2, 36, 210);
      // Balcony slab and railing.
      rect(c, x, y + 46, B, 7, 244);
      rect(c, x, y + 53, B, 3, 150);
      c.fillStyle = 'rgba(60,60,60,0.35)';
      c.fillRect(x + 2, y + 36, B - 4, 2);
      for (let k = x + 4; k < x + B - 2; k += 5) c.fillRect(k, y + 36, 1, 10);
    });
  },
  [STYLE.RES_TOWER]: (c, r) => {
    rect(c, 0, 0, N, N, 206);
    noise(c, r, 12);
    eachBay((x, y) => {
      rect(c, x + 8, y + 12, 40, 32, 170);
      windowAt(c, x + 10, y + 14, 36, 28, r);
      rect(c, x + 27, y + 14, 2, 28, 200);
      rect(c, x, y + 50, B, 6, 222);
    });
    for (let bx = 0; bx < 4; bx++) rect(c, bx * B, 0, 3, N, 186);
  },
  [STYLE.OFFICE_GLASS]: (c, r) => {
    rect(c, 0, 0, N, N, 210);
    eachBay((x, y) => {
      windowAt(c, x + 2, y + 2, B - 4, B - 12, r, 'office');
      rect(c, x + B / 2 - 1, y, 2, B, 196);
      // Spandrel: semi-glassy band.
      rect(c, x + 2, y + B - 10, B - 4, 8, 120);
      maskCtx.fillStyle = 'rgba(255,255,255,0.45)';
      maskCtx.fillRect(x + 2, y + B - 10, B - 4, 8);
    });
  },
  [STYLE.OFFICE_DARK]: (c, r) => {
    rect(c, 0, 0, N, N, 150);
    eachBay((x, y) => {
      windowAt(c, x + 1, y + 1, B - 2, B - 5, r, 'office');
      rect(c, x + B / 3, y, 1, B, 130);
      rect(c, x + (2 * B) / 3, y, 1, B, 130);
    });
    // Darken whole glass slightly.
    c.fillStyle = 'rgba(0,0,0,0.25)';
    c.fillRect(0, 0, N, N);
  },
  [STYLE.OFFICE_RIBBON]: (c, r) => {
    rect(c, 0, 0, N, N, 216);
    noise(c, r, 10);
    for (let fy = 0; fy < 4; fy++) {
      const y = N - (fy + 1) * B;
      windowAt(c, 0, y + 12, N, 28, r, 'office');
      for (let x = 0; x < N; x += B / 2) rect(c, x, y + 12, 2, 28, 120);
      rect(c, 0, y + 40, N, 2, 240);
    }
  },
  [STYLE.OFFICE_GRID]: (c, r) => {
    rect(c, 0, 0, N, N, 214);
    noise(c, r, 10);
    eachBay((x, y) => {
      rect(c, x + 7, y + 7, B - 14, B - 16, 110); // reveal shadow
      windowAt(c, x + 9, y + 9, B - 18, B - 20, r, 'office');
      rect(c, x + B / 2 - 1, y + 9, 2, B - 20, 180);
    });
  },
  [STYLE.CLASSIC]: (c, r) => {
    rect(c, 0, 0, N, N, 210);
    noise(c, r, 12);
    for (let fy = 0; fy < 4; fy++) {
      const y = N - (fy + 1) * B;
      rect(c, 0, y + B - 6, N, 3, 236); // string course
      rect(c, 0, y + B - 3, N, 1, 160);
    }
    eachBay((x, y) => {
      rect(c, x + 16, y + 6, 24, 42, 232); // surround
      // Arched head.
      c.fillStyle = grey(232);
      c.beginPath();
      c.arc(x + 28, y + 9, 12, Math.PI, 0);
      c.fill();
      windowAt(c, x + 19, y + 9, 18, 37, r);
      rect(c, x + 27, y + 9, 2, 37, 220);
      rect(c, x + 19, y + 26, 18, 2, 220);
    });
  },
  [STYLE.MIXED]: (c, r) => {
    rect(c, 0, 0, N, N, 190);
    noise(c, r, 18);
    eachBay((x, y) => {
      rect(c, x + 9, y + 8, 38, 5, 228); // lintel
      windowAt(c, x + 11, y + 13, 15, 32, r);
      windowAt(c, x + 30, y + 13, 15, 32, r);
      rect(c, x + 9, y + 45, 38, 3, 224);
    });
    // Cornice line at the top of the block.
    rect(c, 0, 0, N, 3, 230);
  },
  [STYLE.INDUSTRIAL]: (c, r) => {
    // Ribbed metal cladding; a clerestory strip and roller doors.
    for (let x = 0; x < N; x += 4) rect(c, x, 0, 4, N, x % 8 ? 196 : 178);
    noise(c, r, 6, 4);
    for (let bx = 0; bx < 4; bx++) {
      const x = bx * B;
      if (bx % 2 === 0) {
        windowAt(c, x + 4, N - B + 6, B - 8, 7, r, 'office', 0.85);
        windowAt(c, x + 4, N - 3 * B + 6, B - 8, 7, r, 'office', 0.85);
      }
      if (bx === 1) {
        rect(c, x + 8, N - B + 18, B - 16, B - 18, 150);
        for (let y = N - B + 20; y < N; y += 3) rect(c, x + 8, y, B - 16, 1, 130);
      }
    }
    rect(c, 0, N - 2 * B - 2, N, 2, 150);
  },
  [STYLE.WAREHOUSE]: (c, r) => {
    rect(c, 0, 0, N, N, 188);
    for (let y = 0; y < N; y += 4) {
      for (let x = (y / 4) % 2 ? -4 : 0; x < N; x += 9) rect(c, x, y, 8, 3, 176 + r() * 30);
    }
    eachBay((x, y) => {
      rect(c, x + 6, y + 8, 44, 40, 120);
      windowAt(c, x + 8, y + 10, 40, 36, r, 'office');
      for (let k = 1; k < 4; k++) rect(c, x + 8 + k * 10, y + 10, 1, 36, 110);
      for (let k = 1; k < 3; k++) rect(c, x + 8, y + 10 + k * 12, 40, 1, 110);
      rect(c, x + 5, y + 48, 46, 3, 210);
    });
  },
  [STYLE.TERMINAL]: (c, r) => {
    rect(c, 0, 0, N, N, 220);
    eachBay((x, y) => {
      windowAt(c, x + 1, y + 1, B - 2, B - 2, r, 'office');
      for (let k = 1; k < 4; k++) rect(c, x, y + (k * B) / 4, B, 1, 200);
      rect(c, x, y, 2, B, 230);
    });
  },
  [STYLE.HOUSE]: (c, r) => {
    rect(c, 0, 0, N, N, 214);
    for (let y = 0; y < N; y += 5) rect(c, 0, y + 4, N, 1, 186);
    noise(c, r, 8);
    eachBay((x, y, bx, fy) => {
      if (fy % 2 === 0 && bx === 2) {
        rect(c, x + 18, y + 14, 20, 42, 120); // door
        rect(c, x + 16, y + 12, 24, 2, 244);
        return;
      }
      rect(c, x + 15, y + 13, 26, 28, 246);
      windowAt(c, x + 18, y + 16, 20, 22, r);
      rect(c, x + 27, y + 16, 2, 22, 244);
      rect(c, x + 18, y + 26, 20, 2, 244);
    });
  },
  [STYLE.ROOF_FLAT]: (c, r) => {
    rect(c, 0, 0, N, N, 200);
    noise(c, r, 30, 2);
    noise(c, r, 14, 8);
    c.fillStyle = 'rgba(0,0,0,0.08)';
    for (let k = 0; k < N; k += N / 4) {
      c.fillRect(k, 0, 1, N);
      c.fillRect(0, k, N, 1);
    }
    // A couple of rooftop units.
    const units: [number, number, number, number][] = [
      [30, 40, 22, 14],
      [140, 150, 16, 16],
    ];
    for (const [x, y, w, h] of units) {
      rect(c, x + 3, y + 3, w, h, 150);
      rect(c, x, y, w, h, 236);
      rect(c, x + 2, y + 2, w - 4, 3, 210);
    }
  },
  [STYLE.ROOF_TILES]: (c, r) => {
    rect(c, 0, 0, N, N, 200);
    const row = 14;
    for (let y = 0; y < N; y += row) {
      const off = (y / row) % 2 ? 9 : 0;
      for (let x = -off; x < N; x += 18) {
        rect(c, x, y, 17, row - 2, 196 + r() * 40);
        rect(c, x, y + row - 4, 17, 2, 150);
      }
      rect(c, 0, y + row - 2, N, 2, 120);
    }
  },
};

/** Paints the atlas as raw RGBA (alpha = glass mask; kept unpremultiplied, hence no canvas). */
export function createFacadeAtlas(): { width: number; height: number; data: Uint8Array } {
  const size = ATLAS.size;
  const out = new Uint8Array(size * size * 4);
  const color = document.createElement('canvas');
  const mask = document.createElement('canvas');
  color.width = color.height = mask.width = mask.height = N;
  const cctx = color.getContext('2d', { willReadFrequently: true })!;
  maskCtx = mask.getContext('2d', { willReadFrequently: true })!;

  for (let s = 0; s < 16; s++) {
    cctx.fillStyle = '#d0d0d0';
    cctx.fillRect(0, 0, N, N);
    maskCtx.clearRect(0, 0, N, N);
    painters[s]?.(cctx, rand(1234 + s * 77));
    const rgb = cctx.getImageData(0, 0, N, N).data;
    const m = maskCtx.getImageData(0, 0, N, N).data;
    // Copy into the cell with wrap-around gutters (so mipmaps/filtering tile seamlessly).
    const ox = (s % 4) * ATLAS.cell;
    const oy = Math.floor(s / 4) * ATLAS.cell;
    for (let y = 0; y < ATLAS.cell; y++) {
      const sy = (((y - ATLAS.gutter) % N) + N) % N;
      for (let x = 0; x < ATLAS.cell; x++) {
        const sx = (((x - ATLAS.gutter) % N) + N) % N;
        const si = (sy * N + sx) * 4;
        const di = ((oy + y) * size + ox + x) * 4;
        out[di] = rgb[si];
        out[di + 1] = rgb[si + 1];
        out[di + 2] = rgb[si + 2];
        out[di + 3] = m[si + 3];
      }
    }
  }
  return { width: size, height: size, data: out };
}
