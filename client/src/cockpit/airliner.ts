// OS-320 Airliner (A320-class) flight deck: six display units (2x PFD, 2x ND, E/WD, SD), FCU and
// EFIS panels on the glareshield, side sticks, pedestal with MCDUs, thrust levers (with reverse),
// speed brake and flap levers, pitch trim wheels, gear lever with indications, dense overhead panel,
// windshield/side windows with thick frames, seats and rudder pedals.

import { CanvasTexture, Color, DoubleSide, MeshStandardMaterial, PlaneGeometry, SpotLight, SRGBColorSpace } from 'three';
import type { AircraftDef } from '../sim/types';
import { NavDisplay } from '../ui/navDisplay';
import { PrimaryFlightDisplay } from '../ui/pfd';
import { drawEfisPanel, drawEWD, drawFCU, drawMCDU, drawOverhead, drawPedestal, drawSD, FCU_H, FCU_KNOBS, FCU_W } from './airlinerDisplays';
import { blackPlastic, brushed, chrome, CockpitBase, darkRubber, knob, seat } from './base';
import { AttitudeGauge, AltimeterGauge, AirspeedGauge, ClockGauge } from './gauges';
import { addHoles, canvasTexture, D2R, Kit, polyShape, roundRectShape, std, type Vec3 } from './kit';
import type { CockpitContext, CockpitModel } from './types';
import { offsetPoly, paintNoise, sideWallShape } from './util';

export function buildAirlinerCockpit(def: AircraftDef): CockpitModel {
  return new AirlinerCockpit(def);
}

type Tex = ReturnType<typeof canvasTexture>;

const DU = 0.205; // display unit bezel size
const SCR = 0.162; // active screen size
const PANEL_Z = -0.8;
/** Pedestal top extents (cabin frame) used by the artwork in drawPedestal. */
export const PED = { x0: -0.21, x1: 0.21, z0: -0.49, z1: 0.45 };

class AirlinerCockpit extends CockpitBase implements CockpitModel {
  readonly shadowCenter;
  readonly shadowRadius = 2.4;
  private pfd: PrimaryFlightDisplay;
  private nd: NavDisplay;
  private pfdTex: CanvasTexture;
  private ndTex: CanvasTexture;
  private ewd!: Tex;
  private sd!: Tex;
  private fcu!: Tex;
  private fcuGlow!: Tex;
  private efis: { tex: Tex; glow: Tex; side: 1 | 2 }[] = [];
  private mcdu: Tex[] = [];
  private sticks: Kit[] = [];
  private thrust: Kit[] = [];
  private speedbrake!: Kit;
  private flapLever!: Kit;
  private trimWheels: Kit[] = [];
  private gearLever!: Kit;
  private gearLights: MeshStandardMaterial[] = [];
  private pedals: { k: Kit; side: number; x: number }[] = [];
  private timers = { pfd: 1, nd: 1, ecam: 1, fcu: 1, mcdu: 1 };
  private lastWarn = '';

  constructor(private def: AircraftDef) {
    // Cabin origin on the centre line at the captain's eye station and height.
    super({ x: def.eye.x, y: 0, z: def.eye.z });
    this.shadowCenter = { x: def.eye.x - 0.1, y: 0, z: def.eye.z + 0.2 };
    this.pfd = new PrimaryFlightDisplay(null, { width: 500, height: 500, pixelScale: 1.024, extras: false, opaque: true });
    this.nd = new NavDisplay(null, { width: 500, height: 500, pixelScale: 1.024, opaque: true });
    this.nd.rangeIndex = 3;
    this.pfdTex = this.wrap(this.pfd.canvas);
    this.ndTex = this.wrap(this.nd.canvas);
    this.build();
  }

  private wrap(c: HTMLCanvasElement): CanvasTexture {
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  private build(): void {
    const k = this.kit;
    const M = {
      panel: std(0x5a6771, 0.55, 0.05),
      panelDark: std(0x3f4850, 0.6, 0.05),
      glare: std(0x24282d, 0.9),
      wall: std(0x8f979e, 0.75, 0, { side: DoubleSide }),
      wallDark: std(0x5d656c, 0.7),
      ceiling: std(0xa6acb1, 0.85, 0, { side: DoubleSide }),
      frame: std(0x6e777f, 0.6),
      floor: std(0x2e3338, 0.95),
      seat: std(0x34404c, 0.9),
      seatLeather: std(0x23272c, 0.6),
      sheep: std(0xc9c0b2, 1),
      metal: std(0x8c9298, 0.4, 0.6),
      white: std(0xeeeeea, 0.4),
      du: std(0x15171a, 0.45, 0.2),
    };
    const glass = std(0xd3e6f0, 0.05, 0, { transparent: true, opacity: 0.07, depthWrite: false, side: DoubleSide, envMapIntensity: 1.2 });
    glass.userData.noShadow = true;

    // ------------------------------------------------------------------ main instrument panel
    const duHole = (x: number, y: number) => ({ kind: 'rect' as const, x, y, w: DU - 0.004, h: DU - 0.004, r: 0.01 });
    const sidePanel = (side: -1 | 1) => {
      // Panel in its own frame: centred on the pilot's displays, yawed towards the pilot.
      const cx = side * 0.6;
      k.push([cx, -0.46, PANEL_Z], [0, -side * 6, 0]);
      const outline = roundRectShape(0.6, 0.32, 0.01);
      const holes = [duHole(-0.118, 0.01), duHole(0.118, 0.01)];
      addHoles(outline, holes);
      k.extrude(M.panel, outline, 0.012, [0, 0, -0.012]);
      k.box(M.du, [0.6, 0.32, 0.02], [0, 0, -0.1]);
      // Display units: PFD outboard, ND inboard.
      const pfdX = side * 0.118, ndX = -side * 0.118;
      this.du(k, pfdX, 0.01, this.pfdTex, M);
      this.du(k, ndX, 0.01, this.ndTex, M);
      // Small switches/knobs below the DUs (brightness, loudspeaker, PFD/ND xfr).
      for (const dx of [-0.24, -0.16, 0.16, 0.24]) knob(k, [dx, -0.13, 0], 0.008, 0.012);
      k.pop();
    };
    sidePanel(-1);
    sidePanel(1);
    // Centre panel: E/WD above SD, standby instruments, gear lever, autobrake, clock.
    k.push([0, -0.56, PANEL_Z - 0.04]);
    const cOutline = roundRectShape(0.62, 0.52, 0.01);
    addHoles(cOutline, [duHole(0, 0.11), duHole(0, -0.12), { kind: 'circle', x: -0.2, y: 0.155, r: 0.034 }, { kind: 'circle', x: -0.2, y: 0.07, r: 0.03 }, { kind: 'circle', x: -0.2, y: -0.01, r: 0.03 }, { kind: 'circle', x: -0.2, y: -0.15, r: 0.032 }]);
    k.extrude(M.panel, cOutline, 0.012, [0, 0, -0.012]);
    k.box(M.du, [0.62, 0.52, 0.02], [0, 0, -0.1]);
    this.ewd = canvasTexture(512, 512);
    this.sd = canvasTexture(512, 512);
    this.du(k, 0, 0.11, this.ewd.tex, M);
    this.du(k, 0, -0.12, this.sd.tex, M);
    const tint = { tint: 0xffffff };
    this.addGauge(k, new AttitudeGauge(224), [-0.2, 0.155, -0.006], 0.034, undefined, tint);
    this.addGauge(k, new AirspeedGauge({ vs0: 100, vs1: 120, vfe: 200, vno: 320, vne: 350, max: 400, step: 50 }, 224), [-0.2, 0.07, -0.006], 0.03, undefined, tint);
    this.addGauge(k, new AltimeterGauge(224), [-0.2, -0.01, -0.006], 0.03, undefined, tint);
    this.addGauge(k, new ClockGauge(224), [-0.2, -0.15, -0.006], 0.032, undefined, tint);
    // Gear lever & indications (right of the SD).
    k.box(blackPlastic, [0.05, 0.13, 0.006], [0.215, -0.1, 0.002]);
    this.gearLever = k.sub([0.215, -0.06, 0.004]);
    this.gearLever.box(chrome, [0.008, 0.008, 0.06], [0, 0, 0.03]);
    this.gearLever.cyl(M.white, 0.022, 0.022, 0.018, [0, 0, 0.065], [90, 0, 0], 20);
    for (let i = 0; i < 3; i++) {
      const m = new MeshStandardMaterial({ color: 0x111111, roughness: 0.4, emissive: 0x000000 });
      this.gearLights.push(m);
      k.rbox(m, [0.026, 0.016, 0.006], 0.002, [0.215 + (i - 1) * 0.03, 0.06 + (i === 1 ? 0.02 : 0), 0.003]);
    }
    // Autobrake buttons.
    for (let i = 0; i < 3; i++) k.rbox(M.panelDark, [0.034, 0.02, 0.01], 0.002, [0.215, 0.17 - i * 0.026, 0.005]);
    k.pop();
    // Knee panels and lower panel.
    for (const s of [-1, 1]) {
      k.box(M.panelDark, [0.6, 0.16, 0.04], [s * 0.6, -0.7, PANEL_Z - 0.04], [-10, -s * 6, 0]);
      k.box(M.panelDark, [0.62, 0.25, 0.04], [s * 0.6, -0.95, PANEL_Z - 0.18], [-35, -s * 6, 0]);
    }
    k.box(M.panelDark, [0.06, 0.6, 0.05], [-0.315, -0.55, PANEL_Z - 0.03]);
    k.box(M.panelDark, [0.06, 0.6, 0.05], [0.315, -0.55, PANEL_Z - 0.03]);

    // ------------------------------------------------------------------ glareshield, FCU, EFIS
    const gs = polyShape([[0.79, -0.31], [0.775, -0.3], [0.77, -0.205], [0.78, -0.19], [0.8, -0.182], [1.12, -0.17], [1.12, -0.31]]);
    k.extrude(M.glare, gs, 2.0, [-1.0, 0, 0], [0, 90, 0], 0, 3);
    this.fcu = canvasTexture(1024, 192);
    this.fcuGlow = canvasTexture(512, 96);
    const fcuMat = new MeshStandardMaterial({ map: this.fcu.tex, roughness: 0.5, emissiveMap: this.fcuGlow.tex, emissive: 0xffffff });
    this.glows.push({ mat: fcuMat, day: 1.0, night: 0.9 });
    this.extraTextures.push(this.fcu.tex, this.fcuGlow.tex);
    const fcuW = 0.74, fcuH = fcuW * (FCU_H / FCU_W);
    k.mesh(new PlaneGeometry(fcuW, fcuH), fcuMat, [0, -0.252, -0.768]);
    k.rbox(M.panelDark, [fcuW + 0.02, fcuH + 0.016, 0.02], 0.004, [0, -0.252, -0.78]);
    for (const [fx, fy] of FCU_KNOBS) {
      const p: Vec3 = [(fx - 0.5) * fcuW, -0.252 + (0.5 - fy) * fcuH, -0.768];
      knob(k, p, 0.014, 0.018, blackPlastic);
      k.zcyl(M.panelDark, 0.018, 0.004, [p[0], p[1], p[2] + 0.002]);
    }
    for (const side of [1, 2] as const) {
      const tex = canvasTexture(512, 192), glow = canvasTexture(256, 96);
      const m = new MeshStandardMaterial({ map: tex.tex, roughness: 0.5, emissiveMap: glow.tex, emissive: 0xffffff });
      this.glows.push({ mat: m, day: 1.0, night: 0.9 });
      this.extraTextures.push(tex.tex, glow.tex);
      const x = side === 1 ? -0.6 : 0.6;
      const w = 0.32, h = w * (192 / 512);
      k.mesh(new PlaneGeometry(w, h), m, [x, -0.252, -0.766]);
      k.rbox(M.panelDark, [w + 0.02, h + 0.016, 0.02], 0.004, [x, -0.252, -0.777]);
      knob(k, [x - w * 0.25, -0.252 - h * 0.18, -0.766], 0.012, 0.014);
      knob(k, [x + w * 0.12, -0.252 + h * 0.05, -0.766], 0.011, 0.012);
      knob(k, [x + w * 0.3, -0.252 + h * 0.05, -0.766], 0.011, 0.012);
      this.efis.push({ tex, glow, side });
    }

    // ------------------------------------------------------------------ windshield & cabin shell
    // Front windshields with centre post.
    const wsBase = -0.175, wsBaseZ = -1.11, wsTop = 0.34, wsTopZ = -0.78;
    for (const s of [-1, 1]) {
      k.quad(glass, [s * 0.04, wsBase, wsBaseZ], [s * 0.93, wsBase, wsBaseZ + 0.08], [s * 0.82, wsTop, wsTopZ + 0.08], [s * 0.04, wsTop, wsTopZ], true);
      // Outer frame post between front and side window.
      k.tube(M.frame, [[s * 0.95, wsBase - 0.03, wsBaseZ + 0.1], [s * 0.9, 0.08, -0.93], [s * 0.82, wsTop + 0.02, wsTopZ + 0.12]], 0.05, 10, 10);
    }
    k.box(M.frame, [0.07, Math.hypot(wsTop - wsBase, wsTopZ - wsBaseZ), 0.05], [0, (wsBase + wsTop) / 2, (wsBaseZ + wsTopZ) / 2 - 0.01], [Math.atan2(wsTopZ - wsBaseZ, wsTop - wsBase) / D2R, 0, 0]);
    // Upper frame over the windshield.
    k.rbox(M.frame, [1.75, 0.1, 0.14], 0.03, [0, wsTop + 0.03, wsTopZ + 0.04], [33, 0, 0]);
    // Side walls with sliding window and rear window.
    for (const s of [-1, 1]) this.buildSide(k, s, M, glass);
    // Ceiling (curved).
    const ceil = (z: number): Vec3[] => [[-1.08, 0.24, z], [-0.85, 0.48, z], [-0.5, 0.6, z], [0.5, 0.6, z], [0.85, 0.48, z], [1.08, 0.24, z]];
    k.loft(M.ceiling, [ceil(-0.72), ceil(0.2), ceil(1.15)]);
    // Overhead panel.
    const oh = canvasTexture(1024, 1280), ohGlow = canvasTexture(512, 640);
    drawOverhead(oh.ctx, ohGlow.ctx);
    paintNoise(oh.ctx, 5);
    const ohMat = this.litPanelMat(oh.tex, ohGlow.tex, M.panel, 0.9);
    this.glows.push({ mat: ohMat, day: 0.6, night: 0.9 });
    k.push([0, 0.47, -0.2], [-90 + 18, 0, 0]);
    k.mesh(new PlaneGeometry(0.86, 1.08), ohMat, [0, 0, 0.015]);
    k.rbox(M.panelDark, [0.92, 1.14, 0.04], 0.01, [0, 0, -0.008]);
    // A few 3D knobs & guarded switches on the overhead.
    for (let i = 0; i < 16; i++) {
      const x = -0.36 + (i % 8) * 0.1, y = -0.42 + Math.floor(i / 8) * 0.55;
      knob(k, [x, y, 0.016], 0.01, 0.012);
    }
    for (let i = 0; i < 6; i++) k.rbox(std(0xb02020, 0.5), [0.03, 0.05, 0.012], 0.004, [-0.25 + i * 0.1, 0.08, 0.024]);
    k.pop();
    // Floor and rear bulkhead with door.
    k.box(M.floor, [2.2, 0.02, 2.6], [0, -1.2, 0.0]);
    const rear = roundRectShape(2.2, 1.9, 0.05, 0, -0.25);
    k.extrude(M.wall, rear, 0.02, [0, 0, 1.15]);
    k.rbox(M.wallDark, [0.7, 1.75, 0.03], 0.02, [0, -0.32, 1.13]);
    k.rbox(chrome, [0.03, 0.03, 0.12], 0.008, [0.25, -0.35, 1.07]);

    // ------------------------------------------------------------------ pedestal
    const ped = canvasTexture(560, 1280), pedGlow = canvasTexture(280, 640);
    drawPedestal(ped.ctx, pedGlow.ctx, PED);
    const pedMat = this.litPanelMat(ped.tex, pedGlow.tex, M.panel, 0.6);
    // MCDU section (inclined).
    k.push([0, -0.74, -0.56], [-55, 0, 0]);
    k.rbox(M.panel, [0.42, 0.3, 0.12], 0.01, [0, 0, -0.06]);
    for (const s of [-1, 1] as const) {
      const t = canvasTexture(256, 256);
      this.mcdu.push(t);
      const mat = new MeshStandardMaterial({ map: t.tex, emissiveMap: t.tex, emissive: 0xffffff, roughness: 0.4 });
      this.glows.push({ mat, day: 0.95, night: 0.75 });
      this.extraTextures.push(t.tex);
      k.rbox(M.du, [0.18, 0.26, 0.01], 0.006, [s * 0.1, 0, 0.003]);
      k.mesh(new PlaneGeometry(0.11, 0.09), mat, [s * 0.1, 0.06, 0.0085]);
      // Keypad.
      for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) k.rbox(M.panelDark, [0.019, 0.013, 0.006], 0.002, [s * 0.1 - 0.06 + c * 0.024, -0.025 - r * 0.02, 0.01]);
      for (let r = 0; r < 6; r++) for (const lx of [-0.072, 0.072]) k.box(M.panelDark, [0.012, 0.009, 0.006], [s * 0.1 + lx, 0.1 - r * 0.0165, 0.01]);
    }
    k.pop();
    // Main pedestal body and top (thrust quadrant etc.).
    k.box(M.panelDark, [0.42, 0.55, 1.0], [0, -0.96, -0.02]);
    k.mesh(new PlaneGeometry(PED.x1 - PED.x0, PED.z1 - PED.z0), pedMat, [(PED.x0 + PED.x1) / 2, -0.683, (PED.z0 + PED.z1) / 2], [-90, 0, 0]);
    // Quadrant slots & cover.
    k.box(blackPlastic, [0.12, 0.012, 0.3], [0, -0.68, -0.18]);
    for (const s of [-1, 1]) {
      const t = k.sub([s * 0.03, -0.68, -0.18]);
      t.box(brushed, [0.016, 0.17, 0.02], [0, 0.085, 0]);
      t.rbox(std(0x2d3238, 0.5), [0.05, 0.03, 0.05], 0.01, [s * 0.012, 0.175, 0]);
      t.box(blackPlastic, [0.01, 0.02, 0.03], [s * 0.012, 0.16, -0.035]);
      this.thrust.push(t);
    }
    this.speedbrake = k.sub([-0.17, -0.68, -0.25]);
    this.speedbrake.box(brushed, [0.01, 0.1, 0.01], [0, 0.05, 0]);
    this.speedbrake.rbox(std(0x777b80, 0.4, 0.4), [0.04, 0.025, 0.03], 0.008, [0, 0.1, 0]);
    this.flapLever = k.sub([0.17, -0.68, -0.25]);
    this.flapLever.box(brushed, [0.01, 0.08, 0.01], [0, 0.04, 0]);
    this.flapLever.rbox(M.white, [0.05, 0.022, 0.03], 0.004, [0, 0.085, 0]);
    // Pitch trim wheels on both sides.
    for (const s of [-1, 1]) {
      const tw = k.sub([s * 0.215, -0.76, -0.05]);
      tw.cyl(darkRubber, 0.1, 0.1, 0.03, [0, 0, 0], [0, 0, 90], 32);
      tw.box(M.white, [0.032, 0.02, 0.06], [0, 0.088, 0]);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        tw.box(darkRubber, [0.034, 0.012, 0.012], [0, Math.cos(a) * 0.1, Math.sin(a) * 0.1], [-(a / D2R), 0, 0]);
      }
      this.trimWheels.push(tw);
    }
    // Engine master switches & parking brake.
    for (const s of [-1, 1]) k.rbox(std(0x1d2024, 0.5), [0.02, 0.03, 0.05], 0.006, [s * 0.06, -0.67, 0.26]);
    k.zcyl(std(0x1d2024, 0.5), 0.02, 0.03, [0.0, -0.66, 0.42], [90, 0, 0]);
    k.rbox(std(0x1d2024, 0.5), [0.06, 0.03, 0.02], 0.008, [0.0, -0.63, 0.42]);

    // ------------------------------------------------------------------ side consoles & sticks
    for (const s of [-1, 1]) {
      k.rbox(M.panelDark, [0.22, 0.6, 0.95], 0.03, [s * 0.98, -0.78, -0.12]);
      k.rbox(M.panel, [0.2, 0.02, 0.9], 0.008, [s * 0.98, -0.475, -0.12]);
      // Tiller wheel.
      k.zcyl(darkRubber, 0.06, 0.016, [s * 0.95, -0.45, -0.48], [90, 0, 0], 24);
      k.box(M.metal, [0.02, 0.012, 0.03], [s * 0.95, -0.44, -0.48]);
      // Stick base & boot.
      k.cyl(darkRubber, 0.045, 0.055, 0.03, [s * 0.94, -0.455, -0.24], undefined, 20);
      const st = k.sub([s * 0.94, -0.44, -0.24]);
      st.cyl(darkRubber, 0.02, 0.035, 0.05, [0, 0.025, 0], undefined, 14);
      st.push([0, 0.04, 0], [-14, 0, s * 10]);
      st.lathe(std(0x1b1d20, 0.5), [[0, 0], [0.018, 0], [0.022, 0.03], [0.024, 0.08], [0.028, 0.12], [0.02, 0.15], [0, 0.155]], [0, 0, 0], undefined, 18);
      st.box(std(0xc02020, 0.5), [0.016, 0.012, 0.012], [0, 0.14, -0.025]);
      st.box(blackPlastic, [0.012, 0.03, 0.012], [-s * 0.02, 0.09, -0.02]);
      st.pop();
      this.sticks.push(st);
      // Armrest.
      k.rbox(M.seatLeather, [0.1, 0.06, 0.4], 0.02, [s * 0.86, -0.42, 0.12]);
    }

    // ------------------------------------------------------------------ seats & pedals
    for (const x of [-0.55, 0.55]) {
      seat(k, [x, -0.76, 0.32], { leather: M.seat, fabric: M.sheep, frame: M.metal, width: 0.52, depth: 0.5, backH: 0.75, back: 12 });
      k.rbox(M.seatLeather, [0.07, 0.05, 0.34], 0.02, [x + (x < 0 ? 0.3 : -0.3), -0.52, 0.35]);
      for (const s of [-1, 1]) {
        const p = k.sub([x + s * 0.1, -0.78, -1.02]);
        p.box(brushed, [0.016, 0.3, 0.02], [0, -0.15, 0], [12, 0, 0]);
        p.rbox(M.metal, [0.085, 0.16, 0.014], 0.004, [0, -0.29, 0.05], [-30, 0, 0]);
        this.pedals.push({ k: p, side: s, x: x + s * 0.1 });
      }
    }

    // Night: dome/flood lights on panels.
    for (const x of [-0.6, 0, 0.6]) {
      const flood = new SpotLight(0xfff1dc, 1, 1.6, 0.9, 0.8, 1.5);
      flood.position.set(x, 0.25, -0.3);
      flood.target.position.set(x, -0.5, -0.8);
      this.addNightLight(flood, 0.2);
    }
    k.finish();
  }

  /** Display unit: bezel + screen texture, at (x, y) in the current panel frame. */
  private du(k: Kit, x: number, y: number, tex: CanvasTexture, M: Record<string, MeshStandardMaterial>): void {
    k.rbox(M.du, [DU, DU, 0.03], 0.008, [x, y, -0.02]);
    this.addDisplay(k, tex, SCR, SCR, [x, y, -0.0045]);
    for (let i = 0; i < 4; i++) k.box(blackPlastic, [0.012, 0.006, 0.004], [x - DU / 2 + 0.012, y + 0.06 - i * 0.04, -0.004]);
  }

  private buildSide(k: Kit, s: number, M: Record<string, MeshStandardMaterial>, glass: MeshStandardMaterial): void {
    const w2: [number, number][] = [[-0.74, -0.16], [-0.62, 0.27], [-0.06, 0.27], [-0.06, -0.16]];
    const w3: [number, number][] = [[0.04, -0.12], [0.04, 0.22], [0.46, 0.18], [0.46, -0.1]];
    const outline: [number, number][] = [[1.2, -1.2], [-1.15, -1.2], [-1.15, -0.2], [-0.82, 0.32], [-0.72, 0.36], [1.2, 0.36]];
    const shape = sideWallShape(outline, [w2, w3], s);
    // Walls tilt inwards slightly towards the top and taper towards the nose.
    const x = s * 1.08;
    k.push([x, 0, 0], [0, s * 3, s * 4]);
    k.extrude(M.wall, shape, 0.02, [0, 0, 0], [0, s < 0 ? 90 : -90, 0], 0, 2);
    for (const w of [w2, w3]) {
      const sh = sideWallShape(offsetPoly(w, 0.045), [w], s);
      k.extrude(M.frame, sh, 0.07, [-s * 0.05, 0, 0], [0, s < 0 ? 90 : -90, 0], 0.012, 2);
      const zf = (p: [number, number]): Vec3 => [-s * 0.01, p[1], -p[0]];
      k.quad(glass, zf(w[0]), zf(w[3]), zf(w[2]), zf(w[1]), true);
    }
    // Sliding window handle and sun-visor rail.
    k.rbox(chrome, [0.03, 0.12, 0.03], 0.01, [-s * 0.05, 0.05, 0.02]);
    k.rbox(M.frame, [0.03, 0.03, 1.1], 0.01, [-s * 0.06, 0.34, -0.15]);
    k.rbox(std(0x2a3036, 0.4, 0, { transparent: true, opacity: 0.75 }), [0.01, 0.16, 0.32], 0.004, [-s * 0.08, 0.24, -0.55]);
    k.pop();
  }

  update(c: CockpitContext): void {
    this.baseUpdate(c);
    const f = c.frame;
    const t = f.tel, inp = f.inputs, ap = f.ap;
    const dt = c.dt;
    const tm = this.timers;
    tm.pfd += dt;
    tm.nd += dt;
    tm.ecam += dt;
    tm.fcu += dt;
    tm.mcdu += dt;
    if (tm.pfd > 1 / 25) {
      tm.pfd = 0;
      this.pfd.draw(t, this.def, ap, c.now * 1000);
      this.pfdTex.needsUpdate = true;
    }
    if (tm.nd > 0.25) {
      tm.nd = 0;
      this.nd.draw(t, c.lat, c.lon, f.traffic ?? [], ap.engaged && ap.hdgMode ? ap.heading : undefined);
      this.ndTex.needsUpdate = true;
    }
    const warnings: string[] = [];
    if (t.stallWarning) warnings.push('!STALL');
    if (t.overspeed) warnings.push('!OVERSPEED');
    if (!inp.gearDown && t.agl < 230 && !t.onGround && t.vs < 0) warnings.push('!L/G GEAR NOT DOWN');
    if (t.spoilers > 0.05 && t.throttle > 0.5 && !t.onGround) warnings.push('SPD BRK DISAGREE');
    if (tm.ecam > 0.2) {
      tm.ecam = 0;
      drawEWD(this.ewd.ctx, { t, def: this.def, ap, warnings });
      this.ewd.tex.needsUpdate = true;
      drawSD(this.sd.ctx, t, this.def, inp.gearDown, (Date.now() / 1000) % 86400);
      this.sd.tex.needsUpdate = true;
    }
    const warnKey = warnings.join();
    if (tm.fcu > 0.2 || warnKey !== this.lastWarn) {
      tm.fcu = 0;
      this.lastWarn = warnKey;
      drawFCU(this.fcu.ctx, this.fcuGlow.ctx, t, ap);
      this.fcu.tex.needsUpdate = true;
      this.fcuGlow.tex.needsUpdate = true;
      const warn = warnings.some((w) => w.startsWith('!'));
      const caut = warnings.some((w) => !w.startsWith('!'));
      const blink = Math.floor(c.now * 2) % 2 === 0;
      for (const e of this.efis) {
        drawEfisPanel(e.tex.ctx, e.glow.ctx, e.side, warn && blink, caut);
        e.tex.tex.needsUpdate = true;
        e.glow.tex.needsUpdate = true;
      }
    }
    if (tm.mcdu > 1) {
      tm.mcdu = 0;
      this.mcdu.forEach((m, i) => {
        drawMCDU(m.ctx, t, (i + 1) as 1 | 2);
        m.tex.needsUpdate = true;
      });
    }

    // Controls.
    for (const st of this.sticks) st.root.rotation.set(inp.pitch * 0.3, 0, -inp.roll * 0.3, 'ZXY');
    const lever = t.reverser > 0.05 || inp.reverse ? 0.35 + t.throttle * 0.25 : -t.throttle * 0.78;
    for (const th of this.thrust) th.root.rotation.x = lever;
    this.speedbrake.root.rotation.x = t.spoilers * 0.7;
    const n = Math.max(1, this.def.flaps.labels.length - 1);
    this.flapLever.root.position.z = -0.25 + (inp.flapIndex / n) * 0.17;
    for (const tw of this.trimWheels) tw.root.rotation.x = -t.trim * 6;
    this.gearLever.root.position.y = inp.gearDown ? -0.085 : -0.035;
    for (const p of this.pedals) p.k.root.position.z = -1.02 - inp.yaw * p.side * 0.05;
    // Gear indication lights.
    const g = t.gearPos;
    const col = g > 0.99 ? new Color(0x2cff5a) : g > 0.01 ? new Color(0xff3020) : new Color(0x000000);
    for (const m of this.gearLights) {
      m.emissive.copy(col);
      m.emissiveIntensity = 1.2;
    }
  }
}
