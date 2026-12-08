// OS-3 Aerobat (Extra-class) interior: compact aerobatic panel with a big g-meter, centre stick,
// throttle/prop/mixture quadrant on the left wall, steel-tube fuselage frame, bubble canopy with
// bows and sill rails, five-point harness, rudder pedals.

import { DoubleSide, MeshStandardMaterial, PlaneGeometry, SpotLight } from 'three';
import type { AircraftDef } from '../sim/types';
import { blackPlastic, brushed, chrome, CockpitBase, darkRubber, knob, redKnob, rocker } from './base';
import { AirspeedGauge, AltimeterGauge, DualGauge, SimpleGauge, SlipBallGauge, TachGauge, VsiGauge, GAUGE_FONT } from './gauges';
import { addHoles, canvasTexture, glassMat, Kit, polyShape, std, type Hole, type Vec3 } from './kit';
import type { CockpitContext, CockpitModel } from './types';
import { paintNoise } from './util';

const PY = -0.36;
const PZ = -0.72;
const PW = 0.6;
const PH = 0.27;

export function buildAerobatCockpit(def: AircraftDef): CockpitModel {
  return new AerobatCockpit(def);
}

class AerobatCockpit extends CockpitBase implements CockpitModel {
  readonly shadowCenter;
  readonly shadowRadius = 1.6;
  private stick!: Kit;
  private levers: Kit[] = [];
  private pedals: { k: Kit; side: number }[] = [];

  constructor(private def: AircraftDef) {
    super({ x: def.eye.x, y: 0, z: def.eye.z });
    this.shadowCenter = { x: def.eye.x - 0.1, y: 0, z: def.eye.z + 0.3 };
    this.build();
  }

  private build(): void {
    const k = this.kit;
    const def = this.def;
    const M = {
      panel: std(0x1d1f22, 0.5, 0.1),
      glare: std(0x121314, 0.95),
      tube: std(0x2f3a46, 0.45, 0.3),
      side: std(0x3a3d42, 0.8, 0, { side: DoubleSide }),
      floor: std(0x26282b, 0.95),
      leather: std(0x1f2023, 0.55),
      fabric: std(0x2d2f33, 0.95),
      belt: std(0x1e4fa3, 0.85),
      beltRed: std(0xb3261e, 0.85),
      frame: std(0x1a1b1d, 0.45, 0.2),
      paint: std(0xe9e7e1, 0.35),
    };

    // ------------------------------------------------------------------ panel
    const spots: Record<string, { x: number; y: number; r: number }> = {
      asi: { x: -0.17, y: 0.05, r: 0.042 },
      g: { x: 0.0, y: 0.045, r: 0.05 },
      alt: { x: 0.17, y: 0.05, r: 0.042 },
      vsi: { x: -0.17, y: -0.055, r: 0.034 },
      tach: { x: 0.17, y: -0.055, r: 0.034 },
      map: { x: 0.255, y: 0.06, r: 0.026 },
      oil: { x: 0.255, y: -0.012, r: 0.024 },
      fuel: { x: -0.255, y: 0.06, r: 0.026 },
      ff: { x: -0.255, y: -0.012, r: 0.024 },
    };
    const holes: Hole[] = Object.values(spots).map((s) => ({ kind: 'circle' as const, x: s.x, y: s.y, r: s.r + 0.002 }));
    holes.push({ kind: 'rect', x: 0, y: -0.045, w: 0.11, h: 0.03, r: 0.004 });
    holes.push({ kind: 'rect', x: 0, y: -0.098, w: 0.2, h: 0.04, r: 0.003 });
    const outline = polyShape([[-PW / 2, -PH / 2], [PW / 2, -PH / 2], [PW / 2, PH / 2 - 0.04], [PW / 2 - 0.06, PH / 2], [-PW / 2 + 0.06, PH / 2], [-PW / 2, PH / 2 - 0.04]]);
    addHoles(outline, holes);
    const tex = canvasTexture(1536, 692);
    const glow = canvasTexture(768, 346);
    paintPanel(tex.ctx, glow.ctx);
    for (const t of [tex.tex, glow.tex]) {
      t.repeat.set(1 / PW, 1 / PH);
      t.offset.set(0.5, 0.5);
    }
    const face = this.litPanelMat(tex.tex, glow.tex, M.panel, 0.45, 0xffe7c4);
    k.push([0, PY, PZ], [-8, 0, 0]);
    k.extrude(face, outline, 0.004, [0, 0, -0.004], undefined, 0, 24);
    k.box(M.frame, [PW, PH, 0.02], [0, 0, -0.07]);
    const at = (n: string): Vec3 => [spots[n].x, spots[n].y, -0.006];
    const tint = { tint: 0xffe8c8 };
    this.addGauge(k, new AirspeedGauge({ vs0: def.speeds.stall * 0.9, vs1: def.speeds.stall, vfe: def.speeds.stall * 1.5, vno: 158, vne: def.speeds.vne, max: 240, step: 40 }), at('asi'), spots.asi.r, undefined, tint);
    this.addGauge(k, new SimpleGauge({
      title: 'G', sub: 'ACCEL', min: -10, max: 10, a0: -150, a1: 150, major: 2, minor: 1, labelEvery: 2,
      bands: [[-10, -8, '#e8262a'], [-8, -6, '#f3c623'], [6, 8, '#f3c623'], [8, 10, '#e8262a']],
      value: (d) => d.gLoad, memory: (d) => [d.gMax, d.gMin], omega: 18, zeta: 0.55,
    }, 256), at('g'), spots.g.r, undefined, tint);
    this.addGauge(k, new AltimeterGauge(), at('alt'), spots.alt.r, undefined, tint);
    this.addGauge(k, new VsiGauge(4000, 224, 0.8), at('vsi'), spots.vsi.r, undefined, tint);
    this.addGauge(k, new TachGauge(def.engine.maxRpm ?? 2700, 224), at('tach'), spots.tach.r, undefined, tint);
    this.addGauge(k, new SimpleGauge({ title: 'MAP', sub: 'IN HG', min: 10, max: 35, major: 5, minor: 1, bands: [[15, 29, '#1fb84a']], redline: 30, value: (d) => d.manifold }), at('map'), spots.map.r, undefined, tint);
    this.addGauge(k, new DualGauge('OIL', 'T', 'P', (d) => [d.oilTemp, d.oilPress], { a: [[0.3, 0.8, '#1fb84a']], b: [[0.4, 0.85, '#1fb84a']] }), at('oil'), spots.oil.r, undefined, tint);
    this.addGauge(k, new SimpleGauge({ title: 'FUEL', sub: 'US GAL', min: 0, max: 40, major: 10, minor: 5, bands: [[0, 5, '#e8262a']], value: () => 28, omega: 2 }), at('fuel'), spots.fuel.r, undefined, tint);
    this.addGauge(k, new SimpleGauge({ title: 'FF', sub: 'GPH', min: 0, max: 30, major: 10, minor: 2, bands: [[4, 22, '#1fb84a']], value: (d) => d.fuelFlow * 2 }), at('ff'), spots.ff.r, undefined, tint);
    this.addRectGauge(k, new SlipBallGauge(256, 64), [0, -0.045, -0.004], 0.104, 0.026);
    // COM / transponder strip.
    const com = canvasTexture(512, 104, (c, w, h) => {
      c.fillStyle = '#0b0b0c';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#050303';
      c.fillRect(70, 20, 220, 64);
      c.fillRect(330, 20, 150, 64);
      c.font = `600 40px "JetBrains Mono", monospace`;
      c.fillStyle = '#ff7a2e';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('122.750', 180, 54);
      c.fillText('7000', 405, 54);
      c.font = `600 15px ${GAUGE_FONT}`;
      c.fillStyle = '#aaa';
      c.fillText('COM', 36, 52);
    });
    const comMat = new MeshStandardMaterial({ map: com.tex, emissiveMap: com.tex, emissive: 0xffffff, roughness: 0.4 });
    this.glows.push({ mat: comMat, day: 0.9, night: 0.7 });
    this.extraTextures.push(com.tex);
    k.mesh(new PlaneGeometry(0.2, 0.04), comMat, [0, -0.098, -0.01]);
    knob(k, [-0.085, -0.098, -0.008], 0.007, 0.012);
    knob(k, [0.087, -0.098, -0.008], 0.007, 0.012);
    // Switches along the bottom.
    [-0.25, -0.22, -0.19, 0.19, 0.22, 0.25].forEach((x, i) => rocker(k, [x, -0.105, 0], 0.014, 0.026, i === 0 ? redKnob : blackPlastic, true));
    knob(k, [spots.alt.x + 0.036, spots.alt.y - 0.036, 0], 0.008, 0.012);
    k.pop();

    // Glareshield (narrow, wraps the top of the panel).
    const glare = polyShape([[0.76, -0.235], [0.715, -0.228], [0.7, -0.215], [0.71, -0.2], [0.74, -0.195], [1.0, -0.2], [1.0, -0.26], [0.76, -0.26]]);
    k.extrude(M.glare, glare, 0.62, [-0.31, 0, 0], [0, 90, 0], 0, 4);
    // Cockpit sides (fuselage interior below the canopy sills).
    for (const s of [-1, 1]) {
      const x = s * 0.36;
      k.quad(M.side, [x, -1.0, 0.7], [x, -1.0, -1.2], [x, -0.29, -1.2], [x, -0.29, 0.7], true);
      // Sill rail (canopy frame).
      k.rbox(M.frame, [0.05, 0.04, 1.95], 0.012, [s * 0.35, -0.28, -0.25]);
      // Steel tube truss on the sides.
      const tubeY = [-0.32, -0.85];
      for (const ty of tubeY) k.rod(M.tube, [s * 0.345, ty, -1.1], [s * 0.345, ty, 0.6], 0.014);
      for (const [za, zb] of [[-1.1, -0.6], [-0.6, -0.05], [-0.05, 0.55]]) {
        k.rod(M.tube, [s * 0.345, -0.32, za], [s * 0.345, -0.85, zb], 0.013);
        k.rod(M.tube, [s * 0.345, -0.32, zb], [s * 0.345, -0.85, zb], 0.013);
      }
      // Knee panels next to the instrument panel.
      k.rbox(M.panel, [0.06, 0.3, 0.12], 0.02, [s * 0.32, -0.42, -0.72]);
    }
    k.box(M.floor, [0.72, 0.02, 2.0], [0, -1.0, -0.3]);
    k.box(M.frame, [0.72, 0.5, 0.02], [0, -0.75, -1.15]);
    k.box(M.frame, [0.64, 0.02, 0.45], [0, -0.49, -0.95]);

    // ------------------------------------------------------------------ canopy (frame + glass)
    const prof = (z: number, top: number, half: number): Vec3[] => {
      const pts: Vec3[] = [];
      for (let i = 0; i <= 14; i++) {
        const a = Math.PI * (i / 14);
        pts.push([-Math.cos(a) * half, -0.28 + Math.sin(a) * (top + 0.28), z]);
      }
      return pts;
    };
    // Canopy stations: windscreen front to aft fairing.
    const st: [number, number, number][] = [[-1.05, -0.12, 0.3], [-0.85, 0.06, 0.35], [-0.5, 0.2, 0.37], [-0.1, 0.25, 0.37], [0.3, 0.22, 0.35], [0.65, 0.1, 0.3], [0.9, -0.08, 0.22]];
    const rows = st.map(([z, t, h]) => prof(z, t, h));
    const canopyGlass = glassMat(0xd8ecf5, 0.05);
    canopyGlass.side = DoubleSide;
    k.loft(canopyGlass, rows);
    // Bows: windscreen base frame and a rear bow behind the head.
    for (const idx of [0, 5]) {
      const r = rows[idx].map((p) => [p[0] * 0.99, p[1] - 0.005, p[2]] as Vec3);
      k.tube(M.frame, r, idx === 0 ? 0.018 : 0.022, 28, 8);
    }
    // Canopy handle and latch.
    k.rbox(redKnob, [0.02, 0.025, 0.08], 0.006, [-0.31, -0.25, -0.2]);

    // ------------------------------------------------------------------ seat, harness, turtle deck
    k.push([0, -0.68, 0.12]);
    k.rbox(M.leather, [0.42, 0.08, 0.42], 0.03, [0, -0.04, -0.05]);
    k.push([0, 0, 0.18], [-28, 0, 0]);
    k.rbox(M.leather, [0.42, 0.75, 0.08], 0.03, [0, 0.38, 0.02]);
    k.rbox(M.fabric, [0.3, 0.6, 0.02], 0.008, [0, 0.38, -0.025]);
    k.pop();
    k.pop();
    k.rbox(M.paint, [0.62, 0.4, 0.4], 0.08, [0, -0.15, 0.62]);
    k.rbox(M.leather, [0.22, 0.18, 0.08], 0.04, [0, 0.02, 0.33]);
    // Five-point harness: shoulder straps from behind over the shoulders to the buckle.
    for (const s of [-1, 1]) {
      k.tube(M.belt, [[s * 0.1, -0.1, 0.4], [s * 0.11, -0.2, 0.12], [s * 0.1, -0.35, -0.02], [s * 0.05, -0.58, -0.07]], 0.02, 16, 4, false);
      k.tube(M.belt, [[s * 0.22, -0.7, 0.15], [s * 0.15, -0.63, -0.02], [s * 0.04, -0.6, -0.07]], 0.02, 12, 4, false);
      k.rbox(chrome, [0.035, 0.012, 0.05], 0.004, [s * 0.09, -0.45, -0.01], [30, 0, 0]);
    }
    k.tube(M.beltRed, [[0, -0.72, -0.12], [0, -0.63, -0.09], [0, -0.6, -0.075]], 0.02, 8, 4);
    k.zcyl(chrome, 0.035, 0.015, [0, -0.6, -0.075], [-60, 0, 0]);

    // ------------------------------------------------------------------ stick, pedals, quadrant
    this.stick = k.sub([0, -0.98, -0.3]);
    const st2 = this.stick;
    st2.cyl(darkRubber, 0.04, 0.05, 0.06, [0, 0.03, 0], undefined, 16);
    st2.cyl(chrome, 0.012, 0.014, 0.5, [0, 0.3, 0], undefined, 14);
    st2.push([0, 0.55, 0.02], [-12, 0, 0]);
    st2.lathe(blackPlastic, [[0, 0], [0.02, 0.0], [0.022, 0.03], [0.02, 0.08], [0.024, 0.11], [0.018, 0.13], [0, 0.135]], [0, 0, 0], undefined, 16);
    st2.box(redKnob, [0.012, 0.012, 0.012], [0, 0.12, -0.018]);
    st2.pop();
    for (const s of [-1, 1]) {
      const p = k.sub([s * 0.13, -0.86, -1.08]);
      p.box(brushed, [0.012, 0.16, 0.012], [0, -0.06, 0], [12, 0, 0]);
      p.rbox(brushed, [0.07, 0.11, 0.012], 0.004, [0, -0.11, 0.04], [-40, 0, 0]);
      p.box(blackPlastic, [0.025, 0.04, 0.06], [s * 0.05, -0.12, 0.02]);
      this.pedals.push({ k: p, side: s });
    }
    // Throttle quadrant on the left wall.
    k.rbox(M.frame, [0.06, 0.06, 0.28], 0.012, [-0.32, -0.46, -0.32]);
    [[0, blackPlastic], [0.018, std(0x2457c5, 0.4)], [0.036, redKnob]].forEach(([dx, mat], i) => {
      const l = k.sub([-0.31 + (dx as number), -0.43, -0.32]);
      l.box(brushed, [0.006, 0.12, 0.012], [0, 0.06, 0]);
      l.sphere(mat as MeshStandardMaterial, i === 0 ? 0.017 : 0.012, [0, 0.125, 0], i === 0 ? [1, 0.8, 1.3] : undefined);
      this.levers.push(l);
    });

    // Night: a small red-ish flood under the glareshield.
    const flood = new SpotLight(0xffc89a, 1, 1.2, 1.1, 0.8, 1.5);
    flood.position.set(0, -0.2, -0.64);
    flood.target.position.set(0, -0.4, -0.72);
    this.addNightLight(flood, 0.2);
    k.finish();
  }

  update(c: CockpitContext): void {
    this.baseUpdate(c);
    const inp = c.frame.inputs;
    const tel = c.frame.tel;
    const st = this.stick.root;
    st.rotation.set(inp.pitch * 0.32, 0, -inp.roll * 0.3, 'ZXY');
    for (const p of this.pedals) p.k.root.position.z = -1.08 - inp.yaw * p.side * 0.05;
    this.levers[0].root.rotation.x = -(tel.throttle - 0.45) * 1.1;
    this.levers[1].root.rotation.x = -0.45;
    this.levers[2].root.rotation.x = -0.5;
  }
}

function paintPanel(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const m = W / PW;
  const px = (x: number) => (x + PW / 2) * m;
  const py = (y: number) => (PH / 2 - y) * m;
  // Carbon-fibre weave.
  ctx.fillStyle = '#18191b';
  ctx.fillRect(0, 0, W, H);
  const cell = 0.006 * m;
  for (let y = 0; y < H; y += cell) {
    for (let x = 0; x < W; x += cell) {
      const odd = (Math.floor(x / cell) + Math.floor(y / cell)) % 2;
      const g = ctx.createLinearGradient(x, y, odd ? x + cell : x, odd ? y : y + cell);
      g.addColorStop(0, '#141517');
      g.addColorStop(0.5, '#2a2c30');
      g.addColorStop(1, '#141517');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, cell, cell);
    }
  }
  paintNoise(ctx, 8);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  const gk = glow.canvas.width / W;
  const text = (s: string, x: number, y: number, size: number) => {
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.font = `600 ${size * m * k}px ${GAUGE_FONT}`;
      c.fillStyle = c === glow ? '#fff' : '#e6e4dc';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(s, px(x) * k, py(y) * k);
    }
  };
  ['MASTER', 'ALT', 'FUEL P', 'NAV', 'STROBE', 'AVION'].forEach((s, i) => text(s, [-0.25, -0.22, -0.19, 0.19, 0.22, 0.25][i], -0.08, 0.0042));
  text('SLIP', 0, -0.022, 0.005);
  text('OS-3', 0, 0.115, 0.009);
  text('ACRO   +10 / -10 G', 0, -0.125, 0.0045);
}
