// OS-F2 Fighter (F-16 class) cockpit: wide-angle HUD with conformal green symbology on a tilted
// combiner, up-front control panel with data-entry display, two colour MFDs (engine/attitude and
// horizontal situation), standby instruments, right side stick and left throttle that move, side
// consoles, ejection seat with headrest and firing handle, frameless bubble canopy with rear bow.

import { CanvasTexture, DoubleSide, MeshBasicMaterial, NormalBlending, PlaneGeometry, SpotLight, SRGBColorSpace } from 'three';
import type { AircraftDef } from '../sim/types';
import { NavDisplay } from '../ui/navDisplay';
import { blackPlastic, brushed, chrome, CockpitBase, darkRubber, knob, pushButton, redKnob, toggle } from './base';
import { decorateHsd, drawDED, drawHud, drawMfdEngine, type HudGeom } from './fighterDisplays';
import { AirspeedGauge, AltimeterGauge, AttitudeGauge, GAUGE_FONT } from './gauges';
import { canvasTexture, glassMat, Kit, polyShape, std, type Vec3 } from './kit';
import type { CockpitContext, CockpitModel } from './types';
import { paintNoise } from './util';

/** HUD symbol plane: distance from the eye and extents (cabin metres, x right / y up). */
const HUD: HudGeom = { d: 0.56, x0: -0.105, x1: 0.105, y0: -0.138, y1: 0.074 };
/** Main instrument panel centre and tilt. */
const MP = { y: -0.44, z: -0.63, tilt: -12, w: 0.66, h: 0.27 };
const ICP = { y: -0.245, z: -0.556, w: 0.27, h: 0.1 };

export function buildFighterCockpit(def: AircraftDef): CockpitModel {
  return new FighterCockpit(def);
}

class FighterCockpit extends CockpitBase implements CockpitModel {
  readonly shadowCenter;
  readonly shadowRadius = 1.5;
  private hud = canvasTexture(560, Math.round(560 * (HUD.y1 - HUD.y0) / (HUD.x1 - HUD.x0)));
  private mfdL = canvasTexture(512, 512);
  private nd: NavDisplay;
  private ndTex: CanvasTexture;
  private ded = canvasTexture(512, 160);
  private stick!: Kit;
  private throttle!: Kit;
  private gearHandle!: Kit;
  private gearLights: MeshBasicMaterial[] = [];
  private pedals: { k: Kit; side: number }[] = [];
  private timers = { hud: 1, mfd: 1, nd: 1, ded: 1 };
  private gMax = 1;

  constructor(private def: AircraftDef) {
    super({ x: def.eye.x, y: def.eye.y, z: def.eye.z });
    this.shadowCenter = { x: def.eye.x - 0.3, y: def.eye.y, z: def.eye.z + 0.35 };
    this.nd = new NavDisplay(null, { width: 500, height: 500, pixelScale: 1.024, opaque: true });
    this.nd.rangeIndex = 3;
    this.ndTex = new CanvasTexture(this.nd.canvas);
    this.ndTex.colorSpace = SRGBColorSpace;
    this.ndTex.anisotropy = 8;
    for (const t of [this.hud.tex, this.mfdL.tex, this.ded.tex]) t.anisotropy = 8;
    this.build();
  }

  private build(): void {
    const k = this.kit;
    const def = this.def;
    const M = {
      grey: std(0x3b4046, 0.62, 0.05),
      greyDark: std(0x2a2e33, 0.7, 0.05),
      glare: std(0x111214, 0.95),
      wall: std(0x464b51, 0.75, 0, { side: DoubleSide }),
      floor: std(0x1e2023, 0.95),
      frame: std(0x2b2f33, 0.45, 0.3),
      seat: std(0x30352b, 0.9),
      seatFrame: std(0x3a3f45, 0.5, 0.4),
      cushion: std(0x232628, 0.8),
      yellow: std(0xe0b21c, 0.5),
      olive: std(0x4c5238, 0.85),
      belt: std(0x5d6146, 0.9),
      paint: std(0x6c737a, 0.5, 0.1),
      deck: std(0x5f666d, 0.55, 0.1, { side: DoubleSide }),
      hudFrame: std(0x464b51, 0.45, 0.3),
    };

    // ------------------------------------------------------------------ glareshield + HUD
    // Profile in (forward distance, up); extruded across the cockpit.
    const glare = polyShape([[0.6, -0.3], [0.6, -0.19], [0.61, -0.175], [0.635, -0.166], [0.7, -0.17], [0.92, -0.26], [0.92, -0.34]]);
    k.extrude(M.glare, glare, 0.64, [-0.32, 0, 0], [0, 90, 0], 0, 4);
    // Coaming fill between glareshield and canopy sills.
    for (const s of [-1, 1]) {
      k.box(M.glare, [0.12, 0.08, 0.75], [s * 0.37, -0.26, -0.88], [0, 0, s * 10]);
    }
    // HUD housing on top of the glareshield and the combiner frame.
    k.rbox(M.greyDark, [0.24, 0.04, 0.2], 0.01, [0, -0.18, -0.72]);
    k.rbox(blackPlastic, [0.19, 0.01, 0.12], 0.003, [0, -0.162, -0.7]);
    k.push([0, -0.03, -0.645], [22, 0, 0]);
    for (const s of [-1, 1]) {
      k.rbox(M.hudFrame, [0.011, 0.24, 0.014], 0.004, [s * 0.122, -0.002, 0]);
      k.rbox(M.hudFrame, [0.024, 0.03, 0.04], 0.006, [s * 0.122, -0.125, 0.01]);
    }
    k.rbox(M.hudFrame, [0.255, 0.01, 0.012], 0.003, [0, 0.118, 0]);
    const comb = glassMat(0x9fe8b8, 0.1);
    comb.side = DoubleSide;
    k.quad(comb, [-0.115, -0.115, 0.002], [0.115, -0.115, 0.002], [0.115, 0.112, 0.002], [-0.115, 0.112, 0.002]);
    k.quad(comb, [-0.115, -0.115, -0.012], [0.115, -0.115, -0.012], [0.115, 0.112, -0.012], [-0.115, 0.112, -0.012]);
    k.pop();
    // Symbology plane (perpendicular to the boresight; see fighterDisplays for why that is conformal).
    this.hud.tex.colorSpace = SRGBColorSpace;
    const hudMat = new MeshBasicMaterial({ map: this.hud.tex, transparent: true, depthWrite: false, toneMapped: false, blending: NormalBlending });
    hudMat.userData.noShadow = true;
    this.extraTextures.push(this.hud.tex);
    const hw = HUD.x1 - HUD.x0, hh = HUD.y1 - HUD.y0;
    k.mesh(new PlaneGeometry(hw, hh), hudMat, [(HUD.x0 + HUD.x1) / 2, (HUD.y0 + HUD.y1) / 2, -HUD.d]).renderOrder = 10;

    // ------------------------------------------------------------------ up-front controls (ICP + DED)
    const icp = canvasTexture(1080, 400);
    const icpGlow = canvasTexture(540, 200);
    paintIcp(icp.ctx, icpGlow.ctx);
    const icpMat = this.litPanelMat(icp.tex, icpGlow.tex, M.grey, 0.8, 0xfff0d8);
    k.push([0, ICP.y, ICP.z], [-8, 0, 0]);
    k.rbox(M.greyDark, [ICP.w + 0.01, ICP.h + 0.01, 0.03], 0.006, [0, 0, -0.016]);
    k.mesh(new PlaneGeometry(ICP.w, ICP.h), icpMat, [0, 0, 0]);
    // Keypad (3x4) on the left, rocker and wheels on the right.
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) pushButton(k, [-0.105 + c * 0.024, 0.03 - r * 0.02, 0], 0.019, 0.015, blackPlastic, null);
    }
    for (let i = 0; i < 4; i++) pushButton(k, [-0.105 + i * 0.024 + 0.084, 0.03, 0], 0.019, 0.015, blackPlastic, null);
    k.rbox(blackPlastic, [0.018, 0.03, 0.012], 0.004, [0.112, 0.012, 0.006]);
    for (const x of [0.112, -0.012]) k.cyl(darkRubber, 0.008, 0.008, 0.02, [x, -0.035, 0.004], [0, 0, 90], 14);
    k.pop();
    this.addDisplay(k, this.ded.tex, 0.115, 0.036, [0.045, ICP.y - 0.018, ICP.z + 0.004], [-8, 0, 0], { day: 0.95, night: 0.6 });

    // ------------------------------------------------------------------ main instrument panel
    const panel = canvasTexture(1320, 540);
    const panelGlow = canvasTexture(660, 270);
    paintMainPanel(panel.ctx, panelGlow.ctx);
    const panelMat = this.litPanelMat(panel.tex, panelGlow.tex, M.grey, 0.7, 0xfff0d8);
    k.push([0, MP.y, MP.z], [MP.tilt, 0, 0]);
    const outline = polyShape([[-MP.w / 2, -MP.h / 2], [MP.w / 2, -MP.h / 2], [MP.w / 2, MP.h / 2 - 0.05], [MP.w / 2 - 0.05, MP.h / 2], [-MP.w / 2 + 0.05, MP.h / 2], [-MP.w / 2, MP.h / 2 - 0.05]]);
    k.extrude(M.grey, outline, 0.03, [0, 0, -0.032], undefined, 0, 4);
    k.mesh(new PlaneGeometry(MP.w, MP.h), panelMat, [0, 0, -0.0015]);
    // MFDs with OSB rows.
    for (const s of [-1, 1]) {
      const x = s * 0.19;
      k.rbox(M.greyDark, [0.175, 0.175, 0.03], 0.008, [x, 0, -0.012]);
      for (let i = 0; i < 5; i++) {
        const o = -0.056 + i * 0.028;
        pushButton(k, [x + o, 0.0785, 0.003], 0.014, 0.011, blackPlastic, null);
        pushButton(k, [x + o, -0.0785, 0.003], 0.014, 0.011, blackPlastic, null);
        pushButton(k, [x - 0.0785, o, 0.003], 0.011, 0.014, blackPlastic, null);
        pushButton(k, [x + 0.0785, o, 0.003], 0.011, 0.014, blackPlastic, null);
      }
      for (const c of [-1, 1]) k.rbox(blackPlastic, [0.016, 0.01, 0.01], 0.003, [x + c * 0.07, 0.0785, 0.004]);
    }
    this.mfdL.tex.colorSpace = SRGBColorSpace;
    this.addDisplay(k, this.mfdL.tex, 0.13, 0.13, [-0.19, 0, 0.004]);
    this.addDisplay(k, this.ndTex, 0.13, 0.13, [0.19, 0, 0.004]);
    // Standby instruments in the centre column.
    const tint = { tint: 0xfff2dc };
    this.addGauge(k, new AttitudeGauge(224), [0, 0.035, 0.002], 0.036, undefined, tint);
    this.addGauge(k, new AirspeedGauge({ vs0: 100, vs1: 125, vfe: 250, vno: 600, vne: def.speeds.vne, max: 800, step: 100 }, 192), [-0.045, -0.06, 0.002], 0.028, undefined, tint);
    this.addGauge(k, new AltimeterGauge(192), [0.045, -0.06, 0.002], 0.028, undefined, tint);
    // Master caution / warning lights near the top.
    const warn = this.glowMat(0xff3326, 0.08, 0.15, 0x3a0d0b);
    const caut = this.glowMat(0xffb020, 0.08, 0.15, 0x3a2a0b);
    k.rbox(warn, [0.034, 0.018, 0.008], 0.003, [-0.04, 0.115, 0.002]);
    k.rbox(caut, [0.034, 0.018, 0.008], 0.003, [0.04, 0.115, 0.002]);
    // Toggles along the bottom edge.
    [-0.29, -0.265, 0.265, 0.29].forEach((x) => toggle(k, [x, -0.1, 0], true, 0.9));
    knob(k, [0.07, -0.105, 0], 0.008, 0.012);
    knob(k, [-0.07, -0.105, 0], 0.008, 0.012);
    k.pop();

    // Left auxiliary panel with the landing gear handle; right auxiliary panel with fuel/engine.
    for (const s of [-1, 1]) {
      k.push([s * 0.39, -0.47, -0.55], [-14, s * -38, 0]);
      k.rbox(M.grey, [0.13, 0.2, 0.03], 0.008, [0, 0, -0.016]);
      if (s < 0) {
        this.gearHandle = k.sub([-0.025, 0, 0.0]);
        const gh = this.gearHandle;
        gh.box(brushed, [0.008, 0.008, 0.07], [0, 0, 0.035]);
        gh.torus(std(0xe9e7e0, 0.4), 0.016, 0.006, [0, 0, 0.07], [0, 90, 0], Math.PI * 2, 24);
        k.box(blackPlastic, [0.016, 0.12, 0.004], [-0.025, 0, 0.001]);
        for (let i = 0; i < 3; i++) {
          const m = new MeshBasicMaterial({ color: 0x0a2a10, toneMapped: false });
          this.gearLights.push(m);
          k.mesh(new PlaneGeometry(0.014, 0.014), m, [0.03, 0.04 - i * 0.026, 0.002]);
        }
      } else {
        for (let i = 0; i < 3; i++) knob(k, [-0.03 + i * 0.03, 0.04, 0], 0.009, 0.014);
        for (let i = 0; i < 4; i++) toggle(k, [-0.045 + i * 0.03, -0.04, 0], i % 2 === 0, 0.9);
      }
      k.pop();
    }

    // ------------------------------------------------------------------ cockpit tub, consoles
    for (const s of [-1, 1]) {
      const x = s * 0.43;
      k.quad(M.wall, [x, -1.1, 0.6], [x, -1.1, -1.3], [x, -0.3, -1.3], [x, -0.3, 0.6], true);
      // Canopy sill rail.
      k.rbox(M.frame, [0.06, 0.05, 1.95], 0.014, [s * 0.42, -0.285, -0.35]);
      // Side console: body + textured top surface.
      k.box(M.greyDark, [0.18, 0.5, 0.95], [s * 0.33, -0.77, -0.1]);
      const con = canvasTexture(380, 1980);
      const conGlow = canvasTexture(190, 990);
      paintConsole(con.ctx, conGlow.ctx, s);
      const conMat = this.litPanelMat(con.tex, conGlow.tex, M.grey, 0.75, 0xfff0d8);
      k.mesh(new PlaneGeometry(0.18, 0.94), conMat, [s * 0.33, -0.518, -0.1], [-90, 0, 0]);
      // A few 3D knobs and switches on the consoles.
      for (let i = 0; i < 4; i++) knob(k, [s * 0.36, -0.518, 0.08 + i * 0.07], 0.01, 0.016, undefined, [-90, 0, 0]);
      for (let i = 0; i < 3; i++) toggle(k, [s * 0.29, -0.518, 0.12 + i * 0.07], true, 0.9, [-90, 0, 0]);
    }
    k.box(M.floor, [0.86, 0.02, 1.9], [0, -1.1, -0.35]);
    // Forward tub under the panel (leg wells).
    k.box(M.greyDark, [0.66, 0.4, 0.04], [0, -0.75, -0.75], [-10, 0, 0]);
    k.box(M.frame, [0.86, 0.6, 0.02], [0, -0.8, 0.5]);

    // ------------------------------------------------------------------ canopy (frameless front, rear bow)
    // Canopy base: the sill rails, or the nose deck ahead of the glareshield.
    const deckY = (z: number) => (z < -0.9 ? -0.255 - (-z - 0.9) * 0.29 : -0.3);
    const prof = (z: number, top: number, half: number, base = deckY(z)): Vec3[] => {
      const pts: Vec3[] = [];
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI * (i / 16);
        pts.push([-Math.cos(a) * half, base + Math.sin(a) * (top - base), z]);
      }
      return pts;
    };
    const st: [number, number, number][] = [[-1.95, -0.52, 0.2], [-1.5, -0.2, 0.33], [-1.1, 0.02, 0.4], [-0.7, 0.16, 0.44], [-0.3, 0.235, 0.45], [0.1, 0.26, 0.45], [0.55, 0.22, 0.43], [0.95, 0.1, 0.38], [1.3, -0.1, 0.3]];
    const rows = st.map(([z, t, h]) => prof(z, t, h));
    // Nose deck (top of the forward fuselage) between the glareshield and the canopy front.
    const deckRows: Vec3[][] = [[-0.9, 0.43], [-1.1, 0.4], [-1.5, 0.33], [-1.95, 0.2], [-2.3, 0.14]].map(([z, h]) => {
      const b = deckY(z);
      return [-1, -0.6, 0, 0.6, 1].map((f) => [f * h, b + (1 - f * f) * 0.03, z] as Vec3);
    });
    k.loft(M.deck, deckRows);
    const canopy = glassMat(0xe6dcc0, 0.06);
    canopy.side = DoubleSide;
    k.loft(canopy, rows);
    // Rear canopy bow (behind the seat) and aft frame.
    const bow = prof(0.62, 0.205, 0.425, -0.3).map((p) => [p[0] * 0.985, p[1] - 0.006, p[2]] as Vec3);
    k.tube(M.frame, bow, 0.03, 32, 8);
    const bow2 = prof(1.2, -0.06, 0.31, -0.3).map((p) => [p[0] * 0.98, p[1] - 0.006, p[2]] as Vec3);
    k.tube(M.frame, bow2, 0.026, 32, 8);
    // Canopy rails on the sills, with the jettison handles.
    for (const s of [-1, 1]) k.rbox(M.frame, [0.03, 0.03, 1.4], 0.01, [s * 0.44, -0.255, 0.2]);
    k.rbox(std(0xd8c41a, 0.5), [0.03, 0.02, 0.06], 0.006, [-0.4, -0.24, 0.15]);
    // Mirrors on the canopy bow.
    for (const s of [-1, 1]) {
      k.push([s * 0.2, 0.17, 0.6], [10, s * 15, 0]);
      k.rbox(M.frame, [0.12, 0.05, 0.012], 0.006, [0, 0, 0]);
      k.mesh(new PlaneGeometry(0.11, 0.04), std(0xe8edf2, 0.02, 1), [0, 0, -0.007], [0, 180, 0]);
      k.pop();
    }

    // ------------------------------------------------------------------ ejection seat
    // Reclined back; headrest just behind the pilot's head.
    k.push([0, -0.38, 0.06], [-22, 0, 0]);
    k.rbox(M.seatFrame, [0.42, 0.82, 0.12], 0.02, [0, 0, 0.12]);
    k.rbox(M.cushion, [0.34, 0.6, 0.06], 0.025, [0, -0.08, 0.04]);
    for (const s of [-1, 1]) k.rbox(M.seatFrame, [0.04, 0.9, 0.1], 0.01, [s * 0.2, 0.06, 0.08]);
    k.pop();
    // Headrest / parachute container, with the drogue-gun lettering box.
    k.rbox(M.olive, [0.3, 0.24, 0.12], 0.04, [0, 0.12, 0.26]);
    k.rbox(M.cushion, [0.22, 0.14, 0.05], 0.02, [0, 0.07, 0.19]);
    k.rbox(M.yellow, [0.07, 0.025, 0.01], 0.004, [0.09, 0.2, 0.198]);
    for (const s of [-1, 1]) k.rbox(M.seatFrame, [0.03, 0.08, 0.1], 0.01, [s * 0.165, 0.06, 0.27]);
    // Seat bucket.
    k.rbox(M.seatFrame, [0.44, 0.12, 0.45], 0.02, [0, -0.82, -0.36]);
    k.rbox(M.cushion, [0.36, 0.05, 0.38], 0.02, [0, -0.74, -0.37]);
    for (const s of [-1, 1]) k.rbox(M.seatFrame, [0.035, 0.2, 0.45], 0.01, [s * 0.215, -0.72, -0.36]);
    // Firing handle between the knees (yellow/black loop).
    k.tube(M.yellow, [[-0.06, -0.73, -0.56], [-0.07, -0.69, -0.61], [0, -0.67, -0.63], [0.07, -0.69, -0.61], [0.06, -0.73, -0.56]], 0.011, 20, 8);
    k.rbox(darkRubber, [0.06, 0.03, 0.03], 0.008, [0, -0.67, -0.63]);
    // Harness straps over the shoulders and lap belt.
    for (const s of [-1, 1]) {
      k.tube(M.belt, [[s * 0.09, -0.13, 0.22], [s * 0.12, -0.21, 0.12], [s * 0.1, -0.38, -0.05], [s * 0.05, -0.6, -0.27]], 0.022, 16, 4);
      k.tube(M.belt, [[s * 0.2, -0.7, -0.2], [s * 0.13, -0.64, -0.29], [s * 0.04, -0.61, -0.3]], 0.022, 12, 4);
      k.rbox(chrome, [0.04, 0.014, 0.05], 0.004, [s * 0.11, -0.3, -0.05], [30, 0, 0]);
    }
    k.zcyl(chrome, 0.04, 0.016, [0, -0.61, -0.3], [-60, 0, 0]);

    // ------------------------------------------------------------------ side stick (right) and throttle (left)
    k.rbox(M.greyDark, [0.1, 0.06, 0.22], 0.012, [0.33, -0.49, -0.27]);
    k.rbox(M.cushion, [0.1, 0.03, 0.26], 0.012, [0.36, -0.495, 0.0]);
    this.stick = k.sub([0.33, -0.46, -0.3]);
    const sk = this.stick;
    sk.cyl(darkRubber, 0.028, 0.034, 0.03, [0, 0.0, 0], undefined, 16);
    sk.push([0, 0.02, 0], [-12, 0, 0]);
    sk.lathe(blackPlastic, [[0, 0], [0.02, 0], [0.024, 0.02], [0.022, 0.06], [0.026, 0.1], [0.022, 0.13], [0.012, 0.145], [0, 0.148]], [0, 0, 0], undefined, 18);
    sk.rbox(blackPlastic, [0.03, 0.03, 0.05], 0.01, [0.012, 0.055, -0.02]);
    sk.box(redKnob, [0.012, 0.012, 0.008], [0, 0.135, -0.018]);
    sk.cyl(knobMat2(), 0.006, 0.006, 0.01, [-0.012, 0.13, -0.008], [0, 0, 0], 10);
    sk.box(darkRubber, [0.012, 0.03, 0.01], [0, 0.07, -0.03]);
    sk.pop();
    // Throttle quadrant: slotted track on the left console with the throttle grip.
    k.rbox(M.greyDark, [0.08, 0.04, 0.28], 0.01, [-0.33, -0.5, -0.2]);
    k.box(blackPlastic, [0.012, 0.005, 0.24], [-0.3, -0.478, -0.2]);
    this.throttle = k.sub([-0.3, -0.48, -0.12]);
    const th = this.throttle;
    th.box(brushed, [0.008, 0.06, 0.012], [0, 0.03, 0]);
    th.rbox(blackPlastic, [0.05, 0.05, 0.1], 0.018, [-0.012, 0.07, 0], [0, 0, -12]);
    th.rbox(blackPlastic, [0.035, 0.04, 0.05], 0.012, [-0.02, 0.1, -0.02], [0, 0, -12]);
    th.box(redKnob, [0.008, 0.01, 0.01], [0.004, 0.11, -0.04]);
    th.box(chrome, [0.01, 0.006, 0.014], [-0.03, 0.08, -0.03]);

    // Rudder pedals.
    for (const s of [-1, 1]) {
      const p = k.sub([s * 0.13, -0.9, -1.08]);
      p.box(brushed, [0.012, 0.18, 0.012], [0, -0.06, 0], [14, 0, 0]);
      p.rbox(M.paint, [0.08, 0.12, 0.014], 0.004, [0, -0.1, 0.04], [-42, 0, 0]);
      this.pedals.push({ k: p, side: s });
    }

    // Night: console floods and a white flood over the main panel.
    const flood = new SpotLight(0xfff1e0, 1, 1.3, 1.0, 0.8, 1.5);
    flood.position.set(0, -0.18, -0.5);
    flood.target.position.set(0, -0.45, -0.64);
    this.addNightLight(flood, 0.18);
    for (const s of [-1, 1]) {
      const cf = new SpotLight(0xfff1e0, 1, 1.0, 1.1, 0.9, 1.5);
      cf.position.set(s * 0.38, -0.3, -0.05);
      cf.target.position.set(s * 0.33, -0.52, -0.05);
      this.addNightLight(cf, 0.08);
    }
    k.finish();
  }

  update(c: CockpitContext): void {
    this.baseUpdate(c);
    const f = c.frame;
    const t = f.tel, inp = f.inputs, ap = f.ap;
    const dt = c.dt;
    const tm = this.timers;
    tm.hud += dt;
    tm.mfd += dt;
    tm.nd += dt;
    tm.ded += dt;
    this.gMax = t.onGround ? Math.max(1, t.gLoad) : Math.max(this.gMax, t.gLoad);
    if (tm.hud > 1 / 30) {
      tm.hud = 0;
      drawHud(this.hud.ctx, HUD, { t, def: this.def, ap, gMax: this.gMax, brightness: 1 - c.night * 0.35 });
      this.hud.tex.needsUpdate = true;
    }
    if (tm.mfd > 1 / 15) {
      tm.mfd = 0;
      drawMfdEngine(this.mfdL.ctx, t, this.def);
      this.mfdL.tex.needsUpdate = true;
    }
    if (tm.nd > 0.25) {
      tm.nd = 0;
      this.nd.draw(t, c.lat, c.lon, f.traffic ?? [], ap.engaged && ap.hdgMode ? ap.heading : undefined);
      decorateHsd(this.nd.canvas.getContext('2d')!);
      this.ndTex.needsUpdate = true;
    }
    if (tm.ded > 0.5) {
      tm.ded = 0;
      drawDED(this.ded.ctx, t, ap);
      this.ded.tex.needsUpdate = true;
    }
    // Side stick: force-sensing in the real aircraft, here given a few degrees of visible travel.
    this.stick.root.rotation.set(inp.pitch * 0.14, 0, -inp.roll * 0.14, 'ZXY');
    // Throttle slides forward along its track; the last 10 % is the afterburner range.
    this.throttle.root.position.z = -0.12 - t.throttle * 0.15;
    for (const p of this.pedals) p.k.root.position.z = -1.08 - inp.yaw * p.side * 0.04;
    this.gearHandle.root.rotation.x = inp.gearDown ? 0.5 : -0.3;
    const g = t.gearPos;
    for (const m of this.gearLights) m.color.set(g > 0.99 ? 0x22ff55 : g > 0.01 ? 0xff3a28 : 0x0a2a10);
  }
}

let knobMat2Cache: ReturnType<typeof std> | null = null;
function knobMat2() {
  return (knobMat2Cache ??= std(0x8d9196, 0.4, 0.8));
}

// -------------------------------------------------------------------------------------------------
// Panel artwork
// -------------------------------------------------------------------------------------------------

function textPair(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, m: number, px: (x: number) => number, py: (y: number) => number) {
  const gk = glow.canvas.width / ctx.canvas.width;
  return (s: string, x: number, y: number, size: number, align: CanvasTextAlign = 'center') => {
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.font = `600 ${size * m * k}px ${GAUGE_FONT}`;
      c.fillStyle = c === glow ? '#fff' : '#e9e6dc';
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.fillText(s, px(x) * k, py(y) * k);
    }
  };
}

function baseFill(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  paintNoise(ctx, 7);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
}

function paintIcp(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D): void {
  const W = ctx.canvas.width;
  const m = W / ICP.w;
  const px = (x: number) => (x + ICP.w / 2) * m;
  const py = (y: number) => (ICP.h / 2 - y) * m;
  baseFill(ctx, glow, '#3a3f45');
  const text = textPair(ctx, glow, m, px, py);
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'RCL', '0', 'ENTR'];
  keys.forEach((s, i) => text(s, -0.105 + (i % 3) * 0.024, 0.03 - Math.floor(i / 3) * 0.02 + 0.0105, 0.0045));
  ['COM1', 'COM2', 'IFF', 'LIST'].forEach((s, i) => text(s, -0.021 + i * 0.024, 0.0405, 0.004));
  text('DED', 0.045, 0.004, 0.004);
  text('DRIFT C/O', 0.112, 0.036, 0.0036);
  text('SYM', -0.012, -0.046, 0.0036);
  text('BRT', 0.112, -0.046, 0.0036);
  // Bezel outline for the display window.
  ctx.strokeStyle = '#1c1e21';
  ctx.lineWidth = 0.003 * m;
  ctx.strokeRect(px(0.045 - 0.062), py(-0.018 + 0.022), 0.124 * m, 0.044 * m);
}

function paintMainPanel(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D): void {
  const W = ctx.canvas.width;
  const m = W / MP.w;
  const px = (x: number) => (x + MP.w / 2) * m;
  const py = (y: number) => (MP.h / 2 - y) * m;
  baseFill(ctx, glow, '#3b4046');
  const text = textPair(ctx, glow, m, px, py);
  // Panel seams and screw heads.
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 0.0015 * m;
  for (const x of [-0.1, 0.1]) {
    ctx.beginPath();
    ctx.moveTo(px(x), py(MP.h / 2));
    ctx.lineTo(px(x), py(-MP.h / 2));
    ctx.stroke();
  }
  ctx.fillStyle = '#9ca1a6';
  for (const [x, y] of [[-0.31, 0.1], [0.31, 0.1], [-0.31, -0.12], [0.31, -0.12], [-0.11, 0.12], [0.11, 0.12], [-0.11, -0.12], [0.11, -0.12]]) {
    ctx.beginPath();
    ctx.arc(px(x), py(y), 0.0025 * m, 0, Math.PI * 2);
    ctx.fill();
  }
  text('MASTER', -0.04, 0.132, 0.0034);
  text('CAUTION', 0.04, 0.132, 0.0034);
  text('WARN', -0.04, 0.115, 0.0042);
  text('CAUTION', 0.04, 0.115, 0.0036);
  text('STBY ADI', 0, 0.079, 0.0036);
  text('ASI', -0.045, -0.095, 0.0034);
  text('ALT', 0.045, -0.095, 0.0034);
  text('LEFT MFD', -0.19, -0.096, 0.0036);
  text('RIGHT MFD', 0.19, -0.096, 0.0036);
  ['MAIN PWR', 'JFS', 'HOOK', 'LDG LT'].forEach((s, i) => text(s, [-0.29, -0.265, 0.265, 0.29][i], -0.122, 0.0028));
  text('HUD', -0.07, -0.125, 0.0032);
  text('INSTR', 0.07, -0.125, 0.0032);
}

function paintConsole(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, side: number): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const m = W / 0.18;
  // Console local coords: x across (-0.09..0.09), z along (-0.47 front .. 0.47 aft) -> canvas y.
  const px = (x: number) => (x + 0.09) * m;
  const py = (z: number) => (z + 0.47) * m;
  baseFill(ctx, glow, '#383d43');
  // Modules separated by dark seams.
  const modules = side < 0
    ? [[-0.47, -0.08, 'THROTTLE'], [-0.08, 0.05, 'TEST'], [0.05, 0.19, 'FUEL'], [0.19, 0.33, 'AUX COMM'], [0.33, 0.47, 'EXT LIGHTING']]
    : [[-0.47, -0.08, 'FLCS'], [-0.08, 0.05, 'SNSR PWR'], [0.05, 0.19, 'HUD'], [0.19, 0.33, 'AVIONICS'], [0.33, 0.47, 'OXYGEN']];
  const text = textPair(ctx, glow, m, px, py);
  for (const [z0, z1, name] of modules as [number, number, string][]) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, py(z0), W, 0.003 * m);
    ctx.fillStyle = '#9ca1a6';
    for (const [x, z] of [[-0.08, z0 + 0.008], [0.08, z0 + 0.008], [-0.08, z1 - 0.008], [0.08, z1 - 0.008]]) {
      ctx.beginPath();
      ctx.arc(px(x), py(z), 0.002 * m, 0, Math.PI * 2);
      ctx.fill();
    }
    text(name, 0, z0 + 0.016, 0.0058);
    // Generic switch legends.
    for (let i = 0; i < 2; i++) {
      const z = z0 + 0.04 + i * 0.035;
      if (z > z1 - 0.015) break;
      text(['ON', 'NORM', 'AUTO', 'OFF'][(i + Math.round(z * 100)) & 3], -0.05, z, 0.0045);
      text(['BRT', 'DIM', 'MAN', 'ENABLE'][(i + Math.round(z * 37)) & 3], 0.05, z, 0.0045);
    }
  }
  void H;
}
