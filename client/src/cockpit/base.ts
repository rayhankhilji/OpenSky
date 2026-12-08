// Shared plumbing for the individual cockpits: instrument mounting, night lighting, disposal and a
// few reusable parts (seats, knobs, switches, buttons).

import {
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  SpotLight,
  type CanvasTexture,
  type Object3D,
  type Texture,
} from 'three';
import type { V3 } from '../sim/math';
import type { Gauge } from './gauges';
import { cabinToBody, glassMat, Kit, std, type Vec3 } from './kit';
import type { CockpitContext } from './types';

export interface Glow {
  mat: MeshStandardMaterial | MeshBasicMaterial;
  day: number;
  night: number;
  /** For basic materials: base colour multiplied by the brightness. */
  base?: Color;
}

export class CockpitBase {
  readonly root = new Group();
  /** Group in the cabin frame (x right, y up, z aft; origin at `origin`). */
  readonly cabin = new Group();
  readonly kit: Kit;
  protected gauges: Gauge[] = [];
  protected glows: Glow[] = [];
  protected nightLights: { light: PointLight | SpotLight; intensity: number }[] = [];
  protected extraTextures: Texture[] = [];
  private lastNight = -1;
  /** Shared glass for instrument covers. */
  protected gaugeGlass = glassMat(0xffffff, 0.06);

  constructor(origin: V3) {
    this.root.name = 'cockpit';
    this.cabin.matrixAutoUpdate = false;
    this.cabin.matrix.copy(cabinToBody(origin));
    this.root.add(this.cabin);
    this.kit = new Kit(this.cabin);
  }

  /**
   * Mount a round gauge: face disc at the current transform + pos, facing +z (aft), radius r.
   * Adds a glass cover and a thin bezel ring.
   */
  addGauge(k: Kit, g: Gauge, pos: Vec3, r: number, rot?: Vec3, opts: { bezel?: Material | null; glass?: boolean; tint?: number } = {}): Mesh {
    g.init();
    const mat = new MeshStandardMaterial({ map: g.tex, roughness: 0.55, metalness: 0, emissiveMap: g.tex, emissive: new Color(opts.tint ?? 0xffffff) });
    this.glows.push({ mat, day: 0.12, night: 0.9 });
    const m = k.mesh(new CircleGeometry(r, 48), mat, pos, rot);
    if (opts.glass !== false) k.mesh(new CircleGeometry(r * 1.02, 32), this.gaugeGlass, [pos[0], pos[1], pos[2] + 0.004], rot).renderOrder = 6;
    if (opts.bezel !== null) {
      k.push(pos, rot);
      k.torus(opts.bezel ?? bezelMat, r * 1.03, r * 0.06, [0, 0, 0.002], undefined, Math.PI * 2, 40);
      k.pop();
    }
    this.gauges.push(g);
    return m;
  }

  /** Rectangular gauge (e.g. slip indicator). */
  addRectGauge(k: Kit, g: Gauge, pos: Vec3, w: number, h: number, rot?: Vec3): Mesh {
    g.init();
    const mat = new MeshStandardMaterial({ map: g.tex, roughness: 0.5, emissiveMap: g.tex, emissive: 0xffffff });
    this.glows.push({ mat, day: 0.12, night: 0.9 });
    const m = k.mesh(new PlaneGeometry(w, h), mat, pos, rot);
    this.gauges.push(g);
    return m;
  }

  /** Self-luminous display (glass cockpit screen). Brightness dims a little at night. */
  addDisplay(k: Kit, tex: CanvasTexture, w: number, h: number, pos: Vec3, rot?: Vec3, opts: { day?: number; night?: number } = {}): Mesh {
    const mat = new MeshBasicMaterial({ map: tex, toneMapped: false, color: 0xffffff });
    this.glows.push({ mat, day: opts.day ?? 1, night: opts.night ?? 0.8, base: new Color(0xffffff) });
    const m = k.mesh(new PlaneGeometry(w, h), mat, pos, rot);
    // Screen glass: very faint reflection.
    k.mesh(new PlaneGeometry(w, h), screenGlass, [pos[0], pos[1], pos[2] + 0.002], rot).renderOrder = 6;
    this.extraTextures.push(tex);
    return m;
  }

  /** Emissive legend material for buttons/annunciators; brightness follows night factor. */
  glowMat(color: number, day = 0.6, night = 1.2, base = 0x111111): MeshStandardMaterial {
    const mat = new MeshStandardMaterial({ color: base, roughness: 0.4, emissive: color });
    this.glows.push({ mat, day, night });
    return mat;
  }

  /** Texture-mapped panel face (labels) lit by the scene, with optional backlit emissive lettering. */
  litPanelMat(tex: CanvasTexture, emissiveTex: CanvasTexture | null, base: MeshStandardMaterial, nightGlow = 0.7, color = 0xffffff): MeshStandardMaterial {
    const mat = base.clone();
    mat.map = tex;
    mat.color.set(0xffffff);
    if (emissiveTex) {
      mat.emissiveMap = emissiveTex;
      mat.emissive.set(color);
      this.glows.push({ mat, day: 0.0, night: nightGlow });
    }
    this.extraTextures.push(tex);
    if (emissiveTex) this.extraTextures.push(emissiveTex);
    return mat;
  }

  /** Night-only light (e.g. panel flood, dome light). */
  addNightLight(light: PointLight | SpotLight, intensity: number, parent: Object3D = this.cabin): void {
    light.intensity = 0;
    light.castShadow = false;
    parent.add(light);
    if (light instanceof SpotLight) parent.add(light.target);
    this.nightLights.push({ light, intensity });
  }

  protected tickGauges(c: CockpitContext): void {
    for (const g of this.gauges) g.tick(c.gauges, c.dt);
  }

  protected applyNight(n: number): void {
    if (Math.abs(n - this.lastNight) < 0.01) return;
    this.lastNight = n;
    for (const g of this.glows) {
      const v = g.day + (g.night - g.day) * n;
      if (g.mat instanceof MeshBasicMaterial) g.mat.color.copy(g.base ?? new Color(1, 1, 1)).multiplyScalar(v);
      else g.mat.emissiveIntensity = v;
    }
    for (const l of this.nightLights) l.light.intensity = l.intensity * n;
  }

  /** Default per-frame work; cockpits call this from their own update. */
  protected baseUpdate(c: CockpitContext): void {
    this.applyNight(c.night);
    this.tickGauges(c);
  }

  dispose(): void {
    const mats = new Set<Material>();
    this.root.traverse((o) => {
      const m = o as Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) for (const mm of Array.isArray(m.material) ? m.material : [m.material]) mats.add(mm);
    });
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && (v as Texture).isTexture) (v as Texture).dispose();
      m.dispose();
    }
    for (const g of this.gauges) g.dispose();
    for (const t of this.extraTextures) t.dispose();
    this.root.removeFromParent();
  }
}

// -------------------------------------------------------------------------------------------------
// Shared materials & parts
// -------------------------------------------------------------------------------------------------

export const bezelMat = std(0x0c0c0d, 0.45, 0.2);
export const blackPlastic = std(0x151517, 0.55);
export const darkRubber = std(0x0e0e0f, 0.85);
export const chrome = std(0xd0d2d6, 0.22, 1);
export const brushed = std(0x9a9da2, 0.38, 0.9);
export const knobMat = std(0x1a1a1c, 0.42, 0.1);
export const redKnob = std(0xa3140f, 0.4);
export const whiteKnob = std(0xe6e4dc, 0.45);
export const screenGlass = (() => {
  const m = glassMat(0x0a0d12, 0.12);
  m.side = DoubleSide;
  m.envMapIntensity = 0.35;
  return m;
})();

/** Small round knob with knurled skirt, facing +z. */
export function knob(k: Kit, pos: Vec3, r: number, depth: number, mat: Material = knobMat, rot?: Vec3): void {
  k.push(pos, rot);
  k.lathe(mat, [[0, 0], [r * 0.95, 0], [r, depth * 0.2], [r, depth * 0.75], [r * 0.85, depth], [0, depth]], [0, 0, 0], [90, 0, 0], 18);
  k.pop();
}

/** Toggle switch: bat handle on a hex nut; `up` selects the throw. */
export function toggle(k: Kit, pos: Vec3, up = true, scale = 1, rot?: Vec3): void {
  k.push(pos, rot, [scale, scale, scale]);
  k.cyl(chrome, 0.006, 0.006, 0.004, [0, 0, 0.002], [90, 0, 0], 6);
  k.push([0, 0, 0.004], [up ? -30 : 30, 0, 0]);
  k.cyl(chrome, 0.0022, 0.0035, 0.02, [0, 0, 0.01], [90, 0, 0], 8);
  k.sphere(chrome, 0.003, [0, 0, 0.02]);
  k.pop();
  k.pop();
}

/** Rocker switch (two-tone), facing +z. */
export function rocker(k: Kit, pos: Vec3, w: number, h: number, mat: Material, on = true, rot?: Vec3): void {
  k.push(pos, rot);
  k.box(blackPlastic, [w + 0.004, h + 0.004, 0.004], [0, 0, 0.002]);
  k.rbox(mat, [w, h, 0.01], 0.002, [0, 0, 0.006], [on ? 8 : -8, 0, 0]);
  k.pop();
}

/** Push button (square cap) with an emissive legend strip. */
export function pushButton(k: Kit, pos: Vec3, w: number, h: number, cap: Material, legend: Material | null, rot?: Vec3): void {
  k.push(pos, rot);
  k.rbox(cap, [w, h, 0.01], 0.0015, [0, 0, 0.005]);
  if (legend) k.box(legend, [w * 0.7, h * 0.22, 0.001], [0, -h * 0.18, 0.0102]);
  k.pop();
}

/**
 * Pilot seat in the cabin frame: cushion centre at `pos` (top surface height), facing -z.
 * `back` tilts the backrest (deg). Returns nothing; all batched.
 */
export function seat(k: Kit, pos: Vec3, opts: { width?: number; depth?: number; backH?: number; back?: number; leather: Material; fabric: Material; frame: Material; headrest?: boolean; sideBolsters?: boolean }): void {
  const w = opts.width ?? 0.48;
  const d = opts.depth ?? 0.48;
  const bh = opts.backH ?? 0.62;
  const back = opts.back ?? 14;
  k.push(pos);
  // Cushion.
  k.rbox(opts.leather, [w, 0.1, d], 0.035, [0, -0.05, 0]);
  k.rbox(opts.fabric, [w * 0.62, 0.03, d * 0.8], 0.012, [0, 0.0, 0.0]);
  if (opts.sideBolsters !== false) for (const s of [-1, 1]) k.rbox(opts.leather, [0.07, 0.06, d * 0.95], 0.025, [s * (w / 2 - 0.035), 0.02, 0]);
  // Frame & rails.
  k.box(opts.frame, [w * 0.9, 0.08, d * 0.8], [0, -0.14, 0.02]);
  for (const s of [-1, 1]) k.box(opts.frame, [0.03, 0.03, d * 1.2], [s * w * 0.3, -0.2, 0]);
  // Backrest.
  k.push([0, 0.0, d / 2 - 0.03], [-back, 0, 0]);
  k.rbox(opts.leather, [w, bh, 0.11], 0.04, [0, bh / 2, 0.02]);
  k.rbox(opts.fabric, [w * 0.6, bh * 0.75, 0.03], 0.012, [0, bh * 0.45, -0.035]);
  if (opts.sideBolsters !== false) for (const s of [-1, 1]) k.rbox(opts.leather, [0.07, bh * 0.8, 0.1], 0.03, [s * (w / 2 - 0.035), bh * 0.42, -0.02]);
  if (opts.headrest !== false) {
    k.rbox(opts.leather, [w * 0.55, 0.17, 0.1], 0.04, [0, bh + 0.12, 0.02]);
    for (const s of [-1, 1]) k.rod(chrome, [s * 0.07, bh - 0.02, 0.02], [s * 0.07, bh + 0.05, 0.02], 0.006);
  }
  k.pop();
  k.pop();
}
