// OS-1 Trainer (C172-class) interior: classic six-pack panel, radio stack, twin yokes, push-pull
// engine controls, flap lever, trim wheel, rudder pedals, wet compass, seats, doors and wing strut.

import { CylinderGeometry, DoubleSide, MeshStandardMaterial, PlaneGeometry, SpotLight, type Group, type Mesh } from 'three';
import type { AircraftDef } from '../sim/types';
import { blackPlastic, brushed, chrome, CockpitBase, darkRubber, knob, knobMat, redKnob, rocker, seat, whiteKnob } from './base';
import { AirspeedGauge, AltimeterGauge, AttitudeGauge, ClockGauge, Dyn, DualGauge, HeadingGauge, TachGauge, TurnCoordinator, VsiGauge, GAUGE_FONT } from './gauges';
import { addHoles, canvasTexture, D2R, Kit, polyShape, roundRectShape, std, type Hole, type Vec3 } from './kit';
import { NavGauge } from './navGauge';
import type { CockpitContext, CockpitModel } from './types';
import { offsetPoly, paintNoise, sideWallShape } from './util';

// Panel geometry (cabin frame): panel centre height/station and tilt.
const PY = -0.335;
const PZ = -0.66;
const PTILT = -10;
const PW = 1.02;
const PH = 0.45;

interface GaugeSpot {
  x: number;
  y: number;
  r: number;
}

export function buildTrainerCockpit(def: AircraftDef): CockpitModel {
  return new TrainerCockpit(def);
}

class TrainerCockpit extends CockpitBase implements CockpitModel {
  readonly shadowCenter;
  readonly shadowRadius = 2.2;
  private yokes: Group[] = [];
  private pedals: { g: Group; side: number }[] = [];
  private throttle!: Kit;
  private flapHandle!: Kit;
  private flapPointer!: Kit;
  private trimWheel!: Kit;
  private trimPointer!: Kit;
  private compassCard!: Mesh;
  private compass = new Dyn(2.4, 0.28);
  private radio!: ReturnType<typeof canvasTexture>;
  private radioGlow!: ReturnType<typeof canvasTexture>;
  private radioTimer = 1;

  constructor(private def: AircraftDef) {
    const origin = { x: def.eye.x, y: 0, z: def.eye.z };
    super(origin);
    this.shadowCenter = { x: def.eye.x - 0.2, y: 0, z: def.eye.z + 0.3 };
    this.build();
  }

  private build(): void {
    const k = this.kit;
    const def = this.def;
    const M = {
      panel: std(0x2c2f33, 0.55, 0.05),
      glare: std(0x161718, 0.95),
      trim: std(0xa29e95, 0.8),
      trimDark: std(0x55534f, 0.75),
      headliner: std(0xbdb8ad, 0.95, 0, { side: DoubleSide }),
      carpet: std(0x2b2d31, 1),
      leather: std(0x3a332d, 0.62),
      fabric: std(0x5c5850, 0.95),
      frame: std(0x2a2a2c, 0.5, 0.4),
      white: std(0xeeeeea, 0.38),
      shell: std(0x8e8a82, 0.85, 0, { side: DoubleSide }),
    };

    // ------------------------------------------------------------------ instrument panel
    const spots: Record<string, GaugeSpot> = {
      asi: { x: -0.37, y: 0.115, r: 0.04 },
      ai: { x: -0.27, y: 0.115, r: 0.04 },
      alt: { x: -0.17, y: 0.115, r: 0.04 },
      tc: { x: -0.37, y: 0.02, r: 0.04 },
      hi: { x: -0.27, y: 0.02, r: 0.04 },
      vsi: { x: -0.17, y: 0.02, r: 0.04 },
      tach: { x: -0.37, y: -0.078, r: 0.036 },
      egt: { x: -0.27, y: -0.083, r: 0.027 },
      vac: { x: -0.18, y: -0.083, r: 0.027 },
      clock: { x: -0.462, y: 0.13, r: 0.026 },
      fuel: { x: -0.462, y: 0.058, r: 0.027 },
      oil: { x: -0.462, y: -0.016, r: 0.027 },
      amp: { x: -0.462, y: -0.09, r: 0.027 },
      nav1: { x: -0.075, y: 0.115, r: 0.037 },
      nav2: { x: -0.075, y: 0.02, r: 0.037 },
      adf: { x: -0.075, y: -0.078, r: 0.033 },
    };
    const stack = { x: 0.112, y: 0.025, w: 0.205, h: 0.33 };
    const holes: Hole[] = Object.values(spots).map((s) => ({ kind: 'circle' as const, x: s.x, y: s.y, r: s.r + 0.002 }));
    holes.push({ kind: 'rect', x: stack.x, y: stack.y, w: stack.w, h: stack.h, r: 0.003 });
    const outline = roundRectShape(PW, PH, 0.02);
    addHoles(outline, holes);

    const panelTex = canvasTexture(2048, 904);
    const panelGlow = canvasTexture(1024, 452);
    paintTrainerPanel(panelTex.ctx, panelGlow.ctx, spots, stack);
    panelTex.tex.repeat.set(1 / PW, 1 / PH);
    panelTex.tex.offset.set(0.5, 0.5);
    panelGlow.tex.repeat.set(1 / PW, 1 / PH);
    panelGlow.tex.offset.set(0.5, 0.5);
    const panelFace = this.litPanelMat(panelTex.tex, panelGlow.tex, M.panel, 0.5, 0xffe7c4);

    k.push([0, PY, PZ], [PTILT, 0, 0]);
    k.extrude(panelFace, outline, 0.004, [0, 0, -0.004], undefined, 0, 24);
    // Back box behind the panel so nothing shows through the holes.
    k.box(M.frame, [PW, PH, 0.02], [0, 0, -0.08]);
    // Panel side trims.
    for (const s of [-1, 1]) k.rbox(M.trimDark, [0.03, PH + 0.02, 0.06], 0.01, [s * (PW / 2 + 0.005), 0, -0.02]);

    // Gauges.
    const asi = new AirspeedGauge({ vs0: def.speeds.stall * 0.88, vs1: def.speeds.stall, vfe: 85, vno: 129, vne: def.speeds.vne, max: 200, step: 20 });
    const at = (n: string, z = -0.006): Vec3 => [spots[n].x, spots[n].y, z];
    this.addGauge(k, asi, at('asi'), spots.asi.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new AttitudeGauge(), at('ai'), spots.ai.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new AltimeterGauge(), at('alt'), spots.alt.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new TurnCoordinator(), at('tc'), spots.tc.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new HeadingGauge(), at('hi'), spots.hi.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new VsiGauge(2000), at('vsi'), spots.vsi.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new TachGauge(def.engine.maxRpm ?? 2700), at('tach'), spots.tach.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new DualGauge('EGT', 'EGT', 'FF', (d) => [d.egt, d.fuelFlow / 14], { b: [[0.15, 0.75, '#1fb84a']] }), at('egt'), spots.egt.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new DualGauge('VAC', 'VAC', 'AMP', (d) => [d.suction / 7, 0.5 + d.amps * 0.5], { a: [[0.55, 0.8, '#1fb84a']] }), at('vac'), spots.vac.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new ClockGauge(), at('clock'), spots.clock.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new DualGauge('FUEL QTY', 'L', 'R', (d) => [d.fuelL, d.fuelR], { a: [[0, 0.08, '#e8262a']], b: [[0, 0.08, '#e8262a']] }), at('fuel'), spots.fuel.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new DualGauge('OIL', 'T', 'P', (d) => [d.oilTemp, d.oilPress], { a: [[0.3, 0.8, '#1fb84a']], b: [[0.4, 0.85, '#1fb84a']] }), at('oil'), spots.oil.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new DualGauge('AMPS', 'BUS', 'ALT', (d) => [0.72, 0.5 + d.amps], { a: [[0.6, 0.85, '#1fb84a']] }), at('amp'), spots.amp.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new NavGauge('VOR 1', true), at('nav1'), spots.nav1.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new NavGauge('VOR 2', false), at('nav2'), spots.nav2.r, undefined, { tint: 0xffe2b8 });
    this.addGauge(k, new NavGauge('ADF', false, true), at('adf'), spots.adf.r, undefined, { tint: 0xffe2b8 });
    // Knobs on gauges (baro set, heading bug, OBS).
    knob(k, [spots.alt.x + 0.036, spots.alt.y - 0.036, 0], 0.009, 0.014);
    knob(k, [spots.hi.x - 0.036, spots.hi.y - 0.036, 0], 0.009, 0.014);
    knob(k, [spots.hi.x + 0.036, spots.hi.y - 0.036, 0], 0.009, 0.014, redKnob);
    knob(k, [spots.ai.x, spots.ai.y - 0.044, 0], 0.007, 0.01);
    knob(k, [spots.nav1.x - 0.032, spots.nav1.y - 0.032, 0], 0.008, 0.013);
    knob(k, [spots.nav2.x - 0.032, spots.nav2.y - 0.032, 0], 0.008, 0.013);
    knob(k, [spots.adf.x - 0.03, spots.adf.y - 0.03, 0], 0.008, 0.013);
    knob(k, [spots.clock.x + 0.026, spots.clock.y - 0.024, 0], 0.005, 0.008);

    // Radio stack (one textured face, recessed, with 3D knobs and buttons).
    this.radio = canvasTexture(656, 1056);
    this.radioGlow = canvasTexture(328, 528);
    const radioMat = new MeshStandardMaterial({ map: this.radio.tex, roughness: 0.45, metalness: 0.1, emissiveMap: this.radioGlow.tex, emissive: 0xffffff });
    this.glows.push({ mat: radioMat, day: 1.0, night: 0.85 });
    this.extraTextures.push(this.radio.tex, this.radioGlow.tex);
    k.mesh(new PlaneGeometry(stack.w, stack.h), radioMat, [stack.x, stack.y, -0.012]);
    k.box(blackPlastic, [stack.w, stack.h, 0.002], [stack.x, stack.y, -0.03]);
    for (const s of [-1, 1]) k.box(M.frame, [0.004, stack.h, 0.02], [stack.x + s * (stack.w / 2 - 0.002), stack.y, -0.02]);
    for (const u of RADIO_UNITS) {
      const yc = stack.y + stack.h / 2 - (u.top + u.h / 2) * stack.h;
      for (const kn of u.knobs ?? []) {
        const x = stack.x - stack.w / 2 + kn[0] * stack.w;
        const y = yc + kn[1] * u.h * stack.h;
        knob(k, [x, y, -0.012], kn[2], 0.012);
        knob(k, [x, y, -0.0], kn[2] * 0.65, 0.012);
      }
    }

    // Switch row, ignition, engine controls, breakers.
    const sw = [-0.44, -0.405, -0.37, -0.205, -0.17, -0.135, -0.1, -0.065];
    sw.forEach((x, i) => rocker(k, [x, -0.19, 0], 0.016, 0.03, i < 2 ? redKnob : i === 2 ? M.white : blackPlastic, i !== 2));
    k.zcyl(chrome, 0.013, 0.008, [-0.465, -0.13, 0.002]);
    k.box(blackPlastic, [0.006, 0.02, 0.012], [-0.465, -0.13, 0.008], [0, 0, 35]);
    for (let i = 0; i < 9; i++) k.zcyl(blackPlastic, 0.0045, 0.008, [0.27 + i * 0.026, -0.205, 0.003], undefined, 12);
    // Primer, carb heat, mixture fixed; throttle animated.
    pushPull(k, [0.012, -0.19, 0], whiteKnob, 0.012, 'ribbed');
    pushPull(k, [0.155, -0.19, 0], redKnob, 0.012, 'ribbed');
    knob(k, [-0.02, -0.19, 0], 0.008, 0.03, chrome);
    this.throttle = k.sub([0.083, -0.19, 0]);
    pushPull(this.throttle, [0, 0, 0], knobMat, 0.016, 'smooth');
    // Collar at the panel.
    k.zcyl(chrome, 0.011, 0.006, [0.083, -0.19, 0.003]);

    // Flap lever slot and indicator.
    k.box(blackPlastic, [0.008, 0.13, 0.004], [0.245, -0.125, 0.001]);
    this.flapHandle = k.sub([0.245, -0.065, 0.004]);
    this.flapHandle.box(chrome, [0.006, 0.006, 0.03], [0, 0, 0.015]);
    this.flapHandle.rbox(M.white, [0.034, 0.016, 0.012], 0.004, [0, 0, 0.034]);
    this.flapPointer = k.sub([0.226, -0.065, 0.003]);
    this.flapPointer.box(M.white, [0.01, 0.003, 0.003], [0, 0, 0]);
    // Glove box latch.
    knob(k, [0.39, -0.155, 0], 0.006, 0.006, chrome);
    k.pop();

    // ------------------------------------------------------------------ glareshield & windshield frame
    const glare = polyShape([
      [0.715, -0.118], [0.69, -0.118], [0.664, -0.112], [0.652, -0.1], [0.656, -0.088], [0.672, -0.082], [0.95, -0.075], [0.96, -0.15], [0.715, -0.15],
    ]);
    k.extrude(M.glare, glare, 1.08, [-0.54, 0, 0], [0, 90, 0], 0, 4);
    // Compass on the glareshield.
    this.buildCompass(k, [0, -0.077, -0.86]);
    // A-pillars, windshield top bow and centre strip.
    for (const s of [-1, 1]) {
      k.tube(M.trim, [[s * 0.525, -0.11, -0.97], [s * 0.505, 0.1, -0.73], [s * 0.48, 0.33, -0.43]], 0.03, 12, 8);
      // Door front post down to the floor.
      k.tube(M.trim, [[s * 0.53, -0.1, -0.9], [s * 0.535, -0.45, -0.8], [s * 0.53, -1.0, -0.78]], 0.035, 10, 8);
    }
    k.rbox(M.trim, [1.0, 0.07, 0.1], 0.02, [0, 0.34, -0.43], [35, 0, 0]);
    k.box(M.trim, [0.025, 0.02, 0.62], [0, 0.33, -0.72], [-37, 0, 0]);
    // Thin glass in the windshield (slight tint & reflections).
    k.quad(glassFor(this), [-0.52, -0.075, -0.955], [0.52, -0.075, -0.955], [0.48, 0.325, -0.44], [-0.48, 0.325, -0.44]);

    // ------------------------------------------------------------------ cabin shell
    // Headliner (slightly domed) and overhead console.
    const hlRow = (z: number): Vec3[] => [[-0.52, 0.27, z], [-0.4, 0.33, z], [-0.15, 0.352, z], [0.15, 0.352, z], [0.4, 0.33, z], [0.52, 0.27, z]];
    k.loft(M.headliner, [hlRow(-0.42), hlRow(0.3), hlRow(1.0), hlRow(1.5)]);
    k.rbox(M.trim, [0.15, 0.035, 0.7], 0.012, [0, 0.335, -0.05]);
    for (const s of [-1, 1]) {
      k.zcyl(chrome, 0.018, 0.01, [s * 0.05, 0.317, 0.12], [90, 0, 0]);
      k.sphere(blackPlastic, 0.013, [s * 0.05, 0.31, 0.12]);
      // Sun visors folded up.
      k.rbox(M.trimDark, [0.3, 0.012, 0.14], 0.005, [s * 0.25, 0.318, -0.31], [-6, 0, 0]);
      k.rod(chrome, [s * 0.1, 0.33, -0.37], [s * 0.4, 0.33, -0.37], 0.004);
    }
    k.box(std(0xf2efe6, 0.3), [0.06, 0.006, 0.04], [0, 0.315, 0.25]);

    // Side walls with door and rear windows.
    for (const s of [-1, 1]) this.buildSide(k, s, M);

    // Floor, firewall and under-panel.
    k.box(M.carpet, [1.06, 0.02, 2.7], [0, -1.0, 0.2]);
    k.box(M.carpet, [1.06, 0.6, 0.02], [0, -0.72, -1.16]);
    k.box(M.frame, [1.06, 0.02, 0.5], [0, -0.555, -0.9]);
    k.box(M.trimDark, [1.06, 0.45, 0.02], [0, -0.33, -1.0]);
    // Centre pedestal with trim wheel & fuel selector.
    k.rbox(M.trimDark, [0.15, 0.44, 0.22], 0.02, [0, -0.78, -0.72], [-12, 0, 0]);
    k.rbox(M.trimDark, [0.15, 0.06, 0.25], 0.02, [0, -0.97, -0.52]);
    this.trimWheel = k.sub([0.0, -0.72, -0.585]);
    this.trimWheel.cyl(darkRubber, 0.075, 0.075, 0.022, [0, 0, 0], [0, 0, 90], 32);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.trimWheel.box(darkRubber, [0.026, 0.01, 0.012], [0, Math.cos(a) * 0.078, Math.sin(a) * 0.078], [-(a / D2R), 0, 0]);
    }
    this.trimWheel.box(M.white, [0.024, 0.004, 0.01], [0, 0.079, 0], [0, 0, 0]);
    k.box(blackPlastic, [0.03, 0.2, 0.02], [0, -0.72, -0.62]);
    this.trimPointer = k.sub([0.05, -0.72, -0.6]);
    this.trimPointer.box(M.white, [0.016, 0.004, 0.004], [0, 0, 0]);
    k.box(M.white, [0.004, 0.09, 0.003], [0.04, -0.72, -0.605]);
    // Fuel selector.
    k.zcyl(brushed, 0.06, 0.01, [0, -0.985, -0.28], [90, 0, 0]);
    k.rbox(redKnob, [0.025, 0.02, 0.1], 0.006, [0, -0.97, -0.28]);

    // Yokes.
    for (const x of [-0.27, 0.27]) {
      k.zcyl(chrome, 0.022, 0.015, [x, -0.475, -0.655], [-PTILT, 0, 0]);
      const y = k.sub([x, -0.475, -0.66]);
      this.buildYoke(y, M);
      this.yokes.push(y.root);
    }

    // Rudder pedals.
    for (const x of [-0.27, 0.27]) {
      for (const s of [-1, 1]) {
        const p = k.sub([x + s * 0.09, -0.66, -0.96]);
        p.box(brushed, [0.014, 0.22, 0.014], [0, -0.11, 0], [14, 0, 0]);
        p.push([0, -0.2, 0.04], [-38, 0, 0]);
        p.rbox(brushed, [0.075, 0.13, 0.012], 0.004, [0, 0, 0]);
        p.box(darkRubber, [0.062, 0.025, 0.004], [0, -0.035, 0.008]);
        p.box(darkRubber, [0.062, 0.025, 0.004], [0, 0.005, 0.008]);
        p.box(darkRubber, [0.062, 0.025, 0.004], [0, 0.045, 0.008]);
        p.pop();
        this.pedals.push({ g: p.root, side: s });
      }
    }

    // Seats (front pair + rear bench).
    for (const x of [-0.27, 0.27]) seat(k, [x, -0.7, 0.18], { leather: M.leather, fabric: M.fabric, frame: M.frame, back: 16, backH: 0.62, width: 0.46 });
    k.rbox(M.leather, [0.98, 0.12, 0.45], 0.04, [0, -0.73, 1.05]);
    k.rbox(M.leather, [0.98, 0.65, 0.12], 0.05, [0, -0.36, 1.33], [-12, 0, 0]);
    for (const x of [-0.25, 0.25]) k.rbox(M.fabric, [0.36, 0.5, 0.03], 0.01, [x, -0.33, 1.26], [-12, 0, 0]);
    // Seat belts / shoulder harness hints on the B-posts.
    for (const s of [-1, 1]) k.tube(std(0x4a4a45, 0.9), [[s * 0.5, 0.25, 0.55], [s * 0.4, 0.05, 0.47], [s * 0.3, -0.3, 0.45], [s * 0.22, -0.66, 0.42]], 0.012, 16, 4);

    // Rear bulkhead with baggage-area window.
    const back = roundRectShape(1.04, 1.36, 0.08, 0, -0.33);
    addHoles(back, [{ kind: 'rect', x: 0, y: 0.13, w: 0.66, h: 0.26, r: 0.06 }]);
    k.extrude(M.shell, back, 0.02, [0, 0, 1.5]);

    // Wing strut outside (airframe), and a shadow-only wing above the cabin.
    for (const s of [-1, 1]) {
      k.push([0, 0, 0]);
      const a: Vec3 = [s * 0.56, -1.0, 0.45], b: Vec3 = [s * 2.65, 0.37, 0.45];
      k.rod(M.white, a, b, 0.038, 12);
      k.pop();
    }
    const shadowOnly = std(0, 1, 0, { colorWrite: false, depthWrite: false });
    k.box(shadowOnly, [11, 0.15, 1.6], [0, 0.5, 0.88]);

    // Night lighting: glareshield flood light onto the panel and a dim dome light.
    const flood = new SpotLight(0xffd7a8, 1, 1.4, 1.0, 0.8, 1.5);
    flood.position.set(-0.1, -0.13, -0.6);
    flood.target.position.set(-0.1, -0.4, -0.66);
    this.addNightLight(flood, 0.25);
    const flood2 = new SpotLight(0xffd7a8, 1, 1.4, 1.0, 0.8, 1.5);
    flood2.position.set(0.25, -0.13, -0.6);
    flood2.target.position.set(0.25, -0.4, -0.66);
    this.addNightLight(flood2, 0.15);

    k.finish();
  }

  private buildSide(k: Kit, s: number, M: Record<string, MeshStandardMaterial>): void {
    const win: [number, number][] = [[-0.8, -0.1], [-0.47, 0.27], [0.5, 0.285], [0.5, -0.26], [-0.6, -0.26]];
    const rear: [number, number][] = [[0.66, -0.22], [0.66, 0.26], [1.28, 0.22], [1.3, -0.18]];
    // Wall outline in (forward, up) coordinates.
    const outline: [number, number][] = [[1.2, -1.0], [-1.18, -1.0], [-1.18, -0.3], [-0.96, -0.09], [-0.42, 0.33], [1.52, 0.33], [1.52, -1.0]];
    const wall = sideWallShape(outline, [win, rear], s);
    const x = s * 0.545;
    // Left wall: shape (fwd,up) -> (-z, y), extruded towards +x (inwards). Right wall mirrored.
    k.extrude(M.shell, wall, 0.015, [x, 0, 0], [0, s < 0 ? 90 : -90, 0], 0, 2);
    // Window trims.
    for (const w of [win, rear]) {
      const outer = offsetPoly(w, 0.03);
      const sh = sideWallShape(outer, [w], s);
      k.extrude(M.trim, sh, 0.04, [x - s * 0.02, 0, 0], [0, s < 0 ? 90 : -90, 0], 0.006, 2);
    }
    // Door panel: armrest, pocket and handle.
    k.rbox(M.trim, [0.05, 0.05, 0.6], 0.018, [s * 0.505, -0.36, 0.05]);
    k.rbox(M.trimDark, [0.03, 0.12, 0.42], 0.01, [s * 0.52, -0.55, 0.0]);
    k.rbox(M.leather, [0.012, 0.3, 0.9], 0.005, [s * 0.528, -0.6, 0.0]);
    k.rbox(chrome, [0.02, 0.018, 0.09], 0.006, [s * 0.5, -0.3, -0.28]);
    // Window latch.
    k.rbox(blackPlastic, [0.02, 0.025, 0.05], 0.005, [s * 0.515, -0.24, 0.3]);
    // B-post trim.
    k.rbox(M.trim, [0.05, 1.3, 0.08], 0.02, [s * 0.52, -0.35, 0.58]);
    // Door seam.
    k.box(M.trimDark, [0.004, 0.75, 0.006], [s * 0.537, -0.63, -0.76]);
    // Glass panes (very light tint so the world shows through).
    const g = glassFor(this);
    const zf = (p: [number, number]): Vec3 => [x - s * 0.008, p[1], -p[0]];
    k.loft(g, [[zf(win[0]), zf(win[1])], [zf(win[4]), zf(win[2])]]);
    k.loft(g, [[zf(win[4]), zf(win[2])], [zf(win[3]), zf(win[3])]]);
  }

  private buildYoke(y: Kit, M: Record<string, MeshStandardMaterial>): void {
    // Shaft along +z from the panel; yoke wheel at the end.
    y.cyl(chrome, 0.011, 0.011, 0.3, [0, 0, 0.12], [90, 0, 0], 16);
    y.push([0, 0, 0.27]);
    y.rbox(blackPlastic, [0.07, 0.06, 0.045], 0.012, [0, -0.012, 0]);
    y.rbox(M.trimDark, [0.05, 0.035, 0.006], 0.008, [0, -0.008, 0.024]);
    y.tube(blackPlastic, [[-0.13, 0.07, 0], [-0.145, 0.02, 0], [-0.125, -0.028, 0], [-0.06, -0.045, 0], [0, -0.045, 0], [0.06, -0.045, 0], [0.125, -0.028, 0], [0.145, 0.02, 0], [0.13, 0.07, 0]], 0.012, 40, 10);
    for (const s of [-1, 1]) {
      y.tube(darkRubber, [[s * 0.14, -0.005, 0], [s * 0.143, 0.03, 0], [s * 0.132, 0.072, 0]], 0.016, 10, 10);
      y.sphere(blackPlastic, 0.017, [s * 0.131, 0.075, 0]);
    }
    // Push-to-talk and trim switches on the left grip.
    y.box(redKnob, [0.008, 0.012, 0.01], [-0.124, 0.06, 0.016]);
    y.pop();
  }

  private buildCompass(k: Kit, pos: Vec3): void {
    k.push(pos);
    // Housing: the card cylinder protrudes through the open aft face behind a glass bubble.
    k.rbox(blackPlastic, [0.075, 0.068, 0.06], 0.012, [0, 0.036, -0.012]);
    k.box(blackPlastic, [0.022, 0.03, 0.04], [0, 0.006, -0.03]);
    k.rbox(blackPlastic, [0.075, 0.016, 0.03], 0.006, [0, 0.062, 0.016]);
    k.rbox(blackPlastic, [0.075, 0.016, 0.03], 0.006, [0, 0.01, 0.016]);
    for (const s of [-1, 1]) k.rbox(blackPlastic, [0.012, 0.068, 0.03], 0.004, [s * 0.032, 0.036, 0.016]);
    const card = canvasTexture(1024, 96, (ctx, w, h) => {
      ctx.fillStyle = '#121212';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f2f0e6';
      ctx.strokeStyle = '#f2f0e6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let d = 0; d < 360; d += 5) {
        const x = ((1 - d / 360) % 1) * w;
        ctx.lineWidth = d % 10 === 0 ? 3 : 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, d % 30 === 0 ? 26 : d % 10 === 0 ? 20 : 12);
        ctx.stroke();
        if (d % 30 === 0) {
          const t = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : d === 270 ? 'W' : String(d / 10);
          ctx.font = `700 44px ${GAUGE_FONT}`;
          ctx.fillText(t, x, 62);
          if (x === 0) ctx.fillText(t, w, 62);
        }
      }
      void h;
    });
    this.extraTextures.push(card.tex);
    const mat = new MeshStandardMaterial({ map: card.tex, roughness: 0.6, emissiveMap: card.tex, emissive: 0xffe2b8 });
    this.glows.push({ mat, day: 0.1, night: 0.7 });
    this.compassCard = k.mesh(new CylinderGeometry(0.026, 0.026, 0.022, 48, 1, false), [mat, blackPlastic, blackPlastic], [0, 0.036, 0.004]);
    // Lubber line & glass.
    k.box(std(0xe03020, 0.5), [0.0015, 0.03, 0.002], [0, 0.036, 0.031]);
    k.mesh(new PlaneGeometry(0.052, 0.036), this.gaugeGlass, [0, 0.036, 0.032]).renderOrder = 6;
    k.pop();
  }

  update(c: CockpitContext): void {
    this.baseUpdate(c);
    const inp = c.frame.inputs;
    const tel = c.frame.tel;
    for (const y of this.yokes) {
      y.position.z = -0.66 + inp.pitch * 0.075 + 0.0;
      y.rotation.z = -inp.roll * 65 * D2R;
    }
    for (const p of this.pedals) {
      p.g.position.z = -0.96 - inp.yaw * p.side * 0.045;
      p.g.rotation.x = -(inp.brakes || (inp.parkingBrake ? 1 : 0)) * 0.18;
    }
    this.throttle.root.position.z = (1 - tel.throttle) * 0.055;
    const n = Math.max(1, this.def.flaps.labels.length - 1);
    this.flapHandle.root.position.y = -0.065 - (inp.flapIndex / n) * 0.115;
    this.flapPointer.root.position.y = -0.065 - tel.flapPos * 0.115;
    this.trimWheel.root.rotation.x = -tel.trim * 4;
    this.trimPointer.root.position.y = -0.72 + tel.trim * 0.04;
    const hdg = this.compass.updateAngle(tel.heading + Math.sin(c.now * 0.7) * 0.4 * Math.min(1, Math.abs(tel.gLoad - 1) * 3), c.dt);
    this.compassCard.rotation.y = hdg * D2R;
    this.compassCard.rotation.z = Math.max(-0.3, Math.min(0.3, tel.bank * D2R * 0.3));
    this.radioTimer += c.dt;
    if (this.radioTimer > 0.5) {
      this.radioTimer = 0;
      drawRadioStack(this.radio.ctx, this.radioGlow.ctx, c);
      this.radio.tex.needsUpdate = true;
      this.radioGlow.tex.needsUpdate = true;
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------

const glassCache = new WeakMap<object, MeshStandardMaterial>();
function glassFor(owner: object): MeshStandardMaterial {
  let g = glassCache.get(owner);
  if (!g) {
    g = std(0xcfe2ee, 0.05, 0, { transparent: true, opacity: 0.06, depthWrite: false, side: DoubleSide, envMapIntensity: 1.2 });
    g.userData.noShadow = true;
    glassCache.set(owner, g);
  }
  return g;
}

/** Push-pull engine control knob on a shaft, protruding towards +z. */
function pushPull(k: Kit, pos: Vec3, mat: MeshStandardMaterial, r: number, style: 'smooth' | 'ribbed'): void {
  k.push(pos);
  k.cyl(chrome, 0.004, 0.004, 0.1, [0, 0, -0.03], [90, 0, 0], 10);
  k.lathe(mat, [[0, 0], [r * 0.6, 0], [r, 0.006], [r, 0.022], [r * 0.85, 0.028], [0, 0.029]], [0, 0, 0.018], [90, 0, 0], 20);
  if (style === 'ribbed') for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    k.box(mat, [0.003, 0.003, 0.016], [Math.cos(a) * r, Math.sin(a) * r, 0.032]);
  }
  k.pop();
}

interface RadioUnit {
  name: string;
  top: number; // fraction of stack height from top
  h: number;
  knobs?: [number, number, number][]; // x fraction of width, y fraction of unit height (-0.5..0.5), radius
}
const RADIO_UNITS: RadioUnit[] = [
  { name: 'audio', top: 0.0, h: 0.08 },
  { name: 'gps', top: 0.085, h: 0.235, knobs: [[0.09, -0.3, 0.008], [0.91, -0.3, 0.008]] },
  { name: 'navcom', top: 0.325, h: 0.14, knobs: [[0.08, -0.15, 0.008], [0.92, -0.15, 0.008]] },
  { name: 'adf', top: 0.47, h: 0.095, knobs: [[0.92, 0, 0.007]] },
  { name: 'xpdr', top: 0.57, h: 0.09, knobs: [[0.07, 0, 0.006]] },
  { name: 'ap', top: 0.665, h: 0.085 },
  { name: 'edm', top: 0.755, h: 0.12 },
  { name: 'blank', top: 0.88, h: 0.12 },
];

function drawRadioStack(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, c: CockpitContext): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const gk = glow.canvas.width / W;
  ctx.fillStyle = '#0a0a0b';
  ctx.fillRect(0, 0, W, H);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  const t = c.frame.tel;
  const ap = c.frame.ap;
  const font = (px: number, w = 600) => `${w} ${px}px ${GAUGE_FONT}`;
  const seg = (px: number) => `600 ${px}px "DSEG7 Classic", "JetBrains Mono", "DejaVu Sans Mono", monospace`;
  const both = (fn: (g: CanvasRenderingContext2D, k: number) => void) => {
    fn(ctx, 1);
    glow.save();
    glow.scale(gk, gk);
    fn(glow, 1);
    glow.restore();
  };
  for (const u of RADIO_UNITS) {
    const y0 = u.top * H, h = u.h * H;
    // Unit bezel.
    const g = ctx.createLinearGradient(0, y0, 0, y0 + h);
    g.addColorStop(0, '#2b2c2f');
    g.addColorStop(1, '#17181a');
    ctx.fillStyle = g;
    ctx.fillRect(4, y0 + 3, W - 8, h - 6);
    ctx.strokeStyle = '#3d3e42';
    ctx.lineWidth = 2;
    ctx.strokeRect(5, y0 + 4, W - 10, h - 8);
    for (const sx of [14, W - 14]) {
      ctx.fillStyle = '#55575c';
      ctx.beginPath();
      ctx.arc(sx, y0 + 12, 4, 0, Math.PI * 2);
      ctx.arc(sx, y0 + h - 12, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    const lbl = (s: string, x: number, y: number, px = 13, col = '#d9d9d4', align: CanvasTextAlign = 'center') => {
      ctx.font = font(px);
      ctx.fillStyle = col;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(s, x, y);
    };
    switch (u.name) {
      case 'audio': {
        lbl('AUDIO', 40, y0 + h / 2, 12, '#9a9a96');
        const keys = ['COM1', 'COM2', 'BOTH', 'NAV1', 'NAV2', 'ADF', 'MKR', 'SPKR'];
        keys.forEach((kname, i) => {
          const x = 84 + i * 68;
          ctx.fillStyle = '#26272a';
          ctx.fillRect(x - 28, y0 + 14, 56, h - 28);
          ctx.strokeStyle = '#4a4b4f';
          ctx.strokeRect(x - 28, y0 + 14, 56, h - 28);
          lbl(kname, x, y0 + h / 2 + 6, 11);
          if (i === 0 || i === 3 || i === 7) both((cx) => {
            cx.fillStyle = '#7dff9a';
            cx.fillRect(x - 10, y0 + 18, 20, 5);
          });
        });
        break;
      }
      case 'gps': {
        const sx = 100, sy = y0 + 16, sw = W - 200, sh = h - 32;
        both((cx) => {
          cx.fillStyle = '#050a10';
          cx.fillRect(sx, sy, sw, sh);
          // Moving-map-ish page.
          cx.strokeStyle = '#1e3b56';
          cx.lineWidth = 1;
          for (let i = 1; i < 4; i++) {
            cx.beginPath();
            cx.arc(sx + sw * 0.62, sy + sh * 0.85, (sh * 0.85 * i) / 3, Math.PI, 0);
            cx.stroke();
          }
          cx.fillStyle = '#e8e8e8';
          cx.beginPath();
          const ax = sx + sw * 0.62, ay = sy + sh * 0.82;
          cx.moveTo(ax, ay - 9);
          cx.lineTo(ax + 7, ay + 7);
          cx.lineTo(ax, ay + 3);
          cx.lineTo(ax - 7, ay + 7);
          cx.fill();
          cx.strokeStyle = '#ff40ff';
          cx.lineWidth = 3;
          cx.beginPath();
          cx.moveTo(ax, ay);
          cx.lineTo(ax + 40, sy + 6);
          cx.stroke();
          cx.font = font(15, 700);
          cx.textAlign = 'left';
          cx.textBaseline = 'top';
          cx.fillStyle = '#41e0ff';
          cx.fillText('COM 122.800', sx + 6, sy + 6);
          cx.fillText('NAV 110.50', sx + 6, sy + 26);
          cx.fillStyle = '#40ff70';
          cx.fillText(`GS ${Math.round(t.groundSpeed / 0.514444)}KT`, sx + 6, sy + 52);
          cx.fillText(`TRK ${String(Math.round(t.track) % 360).padStart(3, '0')}°`, sx + 6, sy + 72);
          cx.fillStyle = '#e8e8e8';
          cx.fillText(`ALT ${Math.round((t.altitude * 3.28084) / 10) * 10}`, sx + 6, sy + 98);
        });
        lbl('GPS • NAV • COM', W / 2, y0 + h - 10, 11, '#8d8d89');
        ['CLR', 'ENT', 'MENU', 'PROC', 'D→'].forEach((s, i) => {
          ctx.fillStyle = '#26272a';
          ctx.fillRect(W - 92, y0 + 22 + i * 32, 80, 24);
          lbl(s, W - 52, y0 + 34 + i * 32, 12);
        });
        ['COM', 'VLOC', 'CDI', 'OBS'].forEach((s, i) => {
          ctx.fillStyle = '#26272a';
          ctx.fillRect(12, y0 + 22 + i * 32, 80, 24);
          lbl(s, 52, y0 + 34 + i * 32, 12);
        });
        break;
      }
      case 'navcom': {
        both((cx) => {
          cx.fillStyle = '#060303';
          cx.fillRect(70, y0 + 18, 236, 52);
          cx.fillRect(W - 306, y0 + 18, 236, 52);
          cx.font = seg(34);
          cx.textAlign = 'right';
          cx.textBaseline = 'middle';
          cx.fillStyle = '#ff6a28';
          cx.fillText('121.900', 230, y0 + 44);
          cx.fillText('113.90', W - 150, y0 + 44);
          cx.font = seg(22);
          cx.fillStyle = '#d0581f';
          cx.fillText('120.65', 300, y0 + 50);
          cx.fillText('110.5', W - 76, y0 + 50);
        });
        lbl('COM', 188, y0 + h - 14, 11, '#9a9a96');
        lbl('NAV', W - 188, y0 + h - 14, 11, '#9a9a96');
        break;
      }
      case 'adf': {
        both((cx) => {
          cx.fillStyle = '#060303';
          cx.fillRect(150, y0 + 14, 330, h - 28);
          cx.font = seg(30);
          cx.textAlign = 'center';
          cx.textBaseline = 'middle';
          cx.fillStyle = '#ffb02e';
          cx.fillText('ANT  362   FRQ 1250', 315, y0 + h / 2);
        });
        lbl('ADF', 70, y0 + h / 2, 13, '#9a9a96');
        break;
      }
      case 'xpdr': {
        both((cx) => {
          cx.fillStyle = '#060303';
          cx.fillRect(130, y0 + 14, 300, h - 28);
          cx.font = seg(30);
          cx.textAlign = 'center';
          cx.textBaseline = 'middle';
          cx.fillStyle = '#ffb02e';
          cx.fillText(`ALT ${String(Math.round((t.altitude * 3.28084) / 100)).padStart(3, '0')}  1200`, 280, y0 + h / 2);
        });
        lbl('XPDR', 470, y0 + h / 2, 12, '#9a9a96');
        ['IDT', 'VFR'].forEach((s, i) => {
          ctx.fillStyle = '#26272a';
          ctx.fillRect(520 + i * 60, y0 + 18, 52, h - 36);
          lbl(s, 546 + i * 60, y0 + h / 2, 12);
        });
        break;
      }
      case 'ap': {
        both((cx) => {
          cx.fillStyle = '#050906';
          cx.fillRect(90, y0 + 14, 230, h - 28);
          cx.font = `700 22px ${GAUGE_FONT}`;
          cx.textAlign = 'left';
          cx.textBaseline = 'middle';
          cx.fillStyle = ap.engaged ? '#7dff9a' : '#2a4a30';
          cx.fillText(ap.engaged ? `AP ${ap.hdgMode ? 'HDG' : 'ROL'} ${ap.altMode ? 'ALT' : ap.vsMode ? 'VS' : ''}` : 'AP OFF', 100, y0 + h / 2);
        });
        ['AP', 'HDG', 'NAV', 'APR', 'REV', 'ALT'].forEach((s, i) => {
          ctx.fillStyle = '#26272a';
          ctx.fillRect(334 + i * 50, y0 + 16, 44, h - 32);
          lbl(s, 356 + i * 50, y0 + h / 2, 11);
        });
        break;
      }
      case 'edm': {
        both((cx) => {
          cx.fillStyle = '#04070a';
          cx.fillRect(40, y0 + 12, W - 80, h - 24);
          const bars = [0.72, 0.76, 0.7, 0.74].map((v) => v * c.gauges.egt / 0.7);
          bars.forEach((v, i) => {
            const bh = Math.min(1, v) * (h - 60);
            cx.fillStyle = '#39d2ff';
            cx.fillRect(70 + i * 40, y0 + h - 22 - bh, 26, bh);
          });
          cx.font = `700 20px ${GAUGE_FONT}`;
          cx.fillStyle = '#e9e9e9';
          cx.textAlign = 'left';
          cx.textBaseline = 'middle';
          cx.fillText(`RPM ${Math.round(t.rpm)}`, 260, y0 + 34);
          cx.fillText(`FF ${c.gauges.fuelFlow.toFixed(1)} GPH`, 260, y0 + 62);
          cx.fillText(`OIL ${Math.round(150 + c.gauges.oilTemp * 80)}°F`, 260, y0 + 90);
        });
        break;
      }
      default:
        lbl('HOBBS', W / 2 - 120, y0 + h / 2, 12, '#9a9a96');
        ctx.fillStyle = '#060606';
        ctx.fillRect(W / 2 - 70, y0 + h / 2 - 16, 140, 32);
        ctx.font = `600 22px "JetBrains Mono", monospace`;
        ctx.fillStyle = '#e8e6de';
        ctx.textAlign = 'center';
        ctx.fillText((1234.5 + c.gauges.flightSec / 3600).toFixed(1).padStart(7, '0'), W / 2, y0 + h / 2 + 1);
        lbl('ELT', W / 2 + 150, y0 + h / 2, 12, '#9a9a96');
    }
  }
}

function paintTrainerPanel(ctx: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, spots: Record<string, GaugeSpot>, stack: { x: number; y: number; w: number; h: number }): void {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const px = (x: number) => ((x + PW / 2) / PW) * W;
  const py = (y: number) => ((PH / 2 - y) / PH) * H;
  const m = W / PW; // px per metre
  ctx.fillStyle = '#34373c';
  ctx.fillRect(0, 0, W, H);
  paintNoise(ctx, 10);
  // Slight darker shadow at the top under the glareshield lip.
  const sh = ctx.createLinearGradient(0, 0, 0, H * 0.25);
  sh.addColorStop(0, 'rgba(0,0,0,0.55)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(0, 0, W, H * 0.25);
  glow.fillStyle = '#000';
  glow.fillRect(0, 0, glow.canvas.width, glow.canvas.height);
  const gk = glow.canvas.width / W;
  const text = (s: string, x: number, y: number, size: number, color = '#e9e7df', weight = 600) => {
    for (const [c, k] of [[ctx, 1], [glow, gk]] as const) {
      c.font = `${weight} ${size * m * k}px ${GAUGE_FONT}`;
      c.fillStyle = c === glow ? '#ffffff' : color;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(s, px(x) * k, py(y) * k);
    }
  };
  // Screws around round instruments and a recessed ring.
  for (const s of Object.values(spots)) {
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 0.003 * m;
    ctx.beginPath();
    ctx.arc(px(s.x), py(s.y), (s.r + 0.004) * m, 0, Math.PI * 2);
    ctx.stroke();
    for (const a of [45, 135, 225, 315]) {
      const sx = px(s.x + Math.cos(a * D2R) * (s.r + 0.009));
      const sy = py(s.y + Math.sin(a * D2R) * (s.r + 0.009));
      ctx.fillStyle = '#1c1d1f';
      ctx.beginPath();
      ctx.arc(sx, sy, 0.0033 * m, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#4b4e53';
      ctx.lineWidth = 0.0009 * m;
      ctx.beginPath();
      ctx.moveTo(sx - 0.0022 * m, sy);
      ctx.lineTo(sx + 0.0022 * m, sy);
      ctx.stroke();
    }
  }
  // Radio stack surround.
  ctx.fillStyle = '#202225';
  ctx.fillRect(px(stack.x - stack.w / 2 - 0.006), py(stack.y + stack.h / 2 + 0.006), (stack.w + 0.012) * m, (stack.h + 0.012) * m);
  // Labels.
  text('MASTER', -0.4225, -0.165, 0.0065);
  text('ALT   BAT', -0.4225, -0.214, 0.0055);
  text('AVIONICS', -0.37, -0.165, 0.0058);
  ['BCN', 'LAND', 'TAXI', 'NAV', 'STROBE'].forEach((s, i) => text(s, -0.205 + i * 0.035, -0.165, 0.0055));
  text('PITOT HT', -0.065, -0.165, 0.0052);
  text('OFF  R  L  BOTH  START', -0.465, -0.1, 0.0045);
  text('MAGNETOS', -0.465, -0.153, 0.0055);
  text('CARB HEAT', 0.012, -0.214, 0.0055);
  text('THROTTLE', 0.083, -0.214, 0.0055);
  text('MIXTURE', 0.155, -0.214, 0.0055);
  text('PRIMER', -0.02, -0.165, 0.0052);
  text('FLAPS', 0.245, -0.045, 0.0062);
  ['0°', '10°', '20°', 'FULL'].forEach((s, i) => text(s, 0.272, -0.065 - i * 0.0383, 0.0055));
  text('CIRCUIT BREAKERS', 0.375, -0.185, 0.0052);
  // Glove box.
  ctx.strokeStyle = 'rgba(0,0,0,0.75)';
  ctx.lineWidth = 0.002 * m;
  ctx.beginPath();
  ctx.roundRect(px(0.3), py(-0.06), 0.19 * m, 0.105 * m, 0.008 * m);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.roundRect(px(0.3) + 2, py(-0.06) + 2, 0.19 * m, 0.105 * m, 0.008 * m);
  ctx.stroke();
  // Placards.
  ctx.fillStyle = '#d9d6cc';
  ctx.fillRect(px(0.29), py(0.19), 0.2 * m, 0.05 * m);
  ctx.fillStyle = '#202020';
  ctx.font = `700 ${0.0068 * m}px ${GAUGE_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MANEUVERING SPEED 105 KIAS', px(0.39), py(0.175));
  ctx.font = `600 ${0.0045 * m}px ${GAUGE_FONT}`;
  ctx.fillText('THIS AIRPLANE MUST BE OPERATED IN THE NORMAL OR', px(0.39), py(0.161));
  ctx.fillText('UTILITY CATEGORY IN COMPLIANCE WITH THE FLIGHT MANUAL', px(0.39), py(0.152));
  ctx.fillStyle = '#c33';
  ctx.fillRect(px(0.33), py(0.115), 0.12 * m, 0.02 * m);
  ctx.fillStyle = '#fff';
  ctx.font = `800 ${0.008 * m}px ${GAUGE_FONT}`;
  ctx.fillText('NO SMOKING', px(0.39), py(0.105));
  ctx.fillStyle = '#e9e7df';
  ctx.font = `700 ${0.012 * m}px ${GAUGE_FONT}`;
  ctx.fillText('OS-1', px(0.39), py(0.06));
  ctx.font = `600 ${0.006 * m}px ${GAUGE_FONT}`;
  ctx.fillText('N172OS', px(0.39), py(0.043));
}
