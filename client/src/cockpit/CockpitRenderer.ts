// 3D cockpit interiors rendered with Three.js on a transparent canvas layered over Cesium's.
//
// Public API (wired by the game loop):
//
//   const cockpit = new CockpitRenderer(viewer.scene);
//   cockpit.setAircraft(def);                 // build the interior for an AircraftDef (by def.id)
//   cockpit.setActive(camera.mode === 'cockpit');
//   cockpit.update({ pos, q, tel, inputs, ap, night?, sunDirBody?, lat?, lon?, traffic? }, nowSec);
//   cockpit.destroy();
//
// `update()` animates controls and instruments; the actual drawing happens in Cesium's
// `scene.postRender`, so the Three.js frame is produced in the same animation frame as the globe and
// both canvases are composited together (no lag or swimming between the world and the interior).
//
// The interior lives in the aircraft body frame (x forward, y right, z down). Each frame the Cesium
// camera pose is transformed into that frame and copied to the Three camera together with Cesium's
// vertical field of view and aspect ratio. Window openings are left empty so the globe and the
// exterior aircraft model (wings, nose) show through. Lighting uses the real sun direction (with
// shadow mapping, so the roof shades the panel), sky/ground hemisphere light, a PMREM environment
// map for reflections, and instrument back-lighting / flood lights that fade in at dusk.

import * as Cesium from 'cesium';
import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { atmosphere } from '../sim/atmosphere';
import { clamp, G0, qrotInv, RAD, smoothstep, vnorm, vsub, type V3 } from '../sim/math';
import type { AircraftDef } from '../sim/types';
import { newGaugeData, type GaugeData } from './gauges';
import type { CockpitContext, CockpitFrame, CockpitModel } from './types';
import { buildTrainerCockpit } from './trainer';
import { buildAerobatCockpit } from './aerobat';
import { buildAirlinerCockpit } from './airliner';
import { buildFighterCockpit } from './fighter';

export type { CockpitFrame } from './types';

const builders: Record<string, (def: AircraftDef) => CockpitModel> = {
  trainer: buildTrainerCockpit,
  aerobatic: buildAerobatCockpit,
  airliner: buildAirlinerCockpit,
  fighter: buildFighterCockpit,
};

export class CockpitRenderer {
  readonly canvas: HTMLCanvasElement;
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(60, 1, 0.03, 300);
  private sun = new DirectionalLight(0xffffff, 3);
  private hemi = new HemisphereLight(0xbcd4ff, 0x6b5a48, 0.6);
  private envTex: Texture;
  private model: CockpitModel | null = null;
  private def: AircraftDef | null = null;
  private active = false;
  private frame: CockpitFrame | null = null;
  private gd: GaugeData = newGaugeData();
  private lastNow = 0;
  private lastHeading: number | null = null;
  private turnRate = 0;
  private gMax = 1;
  private gMin = 1;
  private flightSec = 0;
  private sunWorld: V3 = { x: 1, y: 0, z: 0 };
  private sunTime = -1e9;
  private nightK = 0;
  private cleared = true;
  private removePost: () => void;
  /** Debug: override the camera with a body-frame eye/target (and vertical fov, deg). */
  debugCamera: { eye: V3; target: V3; fovy?: number } | null = null;

  constructor(private cesiumScene: Cesium.Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cockpit-3d';
    Object.assign(this.canvas.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      display: 'none',
    } as Partial<CSSStyleDeclaration>);
    const host = cesiumScene.canvas.parentElement ?? document.body;
    host.appendChild(this.canvas);

    this.renderer = new WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    const pmrem = new PMREMGenerator(this.renderer);
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.45;

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target, this.hemi);

    this.removePost = cesiumScene.postRender.addEventListener((_s: Cesium.Scene, time: Cesium.JulianDate) => this.render(time));
  }

  /** Build (or rebuild) the interior for an aircraft. */
  setAircraft(def: AircraftDef): void {
    if (this.def?.id === def.id && this.model) return;
    this.model?.dispose();
    this.model = null;
    this.def = def;
    const b = builders[def.id];
    if (!b) return;
    this.model = b(def);
    this.scene.add(this.model.root);
    this.gMax = this.gMin = 1;
  }

  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    this.canvas.style.display = on ? 'block' : 'none';
    if (!on) this.cleared = true;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Feed the latest aircraft state; animates controls & instruments when the cockpit is visible. */
  update(f: CockpitFrame, nowSec: number): void {
    this.frame = f;
    const dt = clamp(nowSec - this.lastNow, 0, 0.1);
    this.lastNow = nowSec;
    const def = this.def;
    if (!def) return;
    // Turn rate from heading change (kept running so it is valid when the view is switched).
    const h = f.tel.heading;
    if (this.lastHeading !== null && dt > 0) {
      const d = ((h - this.lastHeading + 540) % 360) - 180;
      const k = 1 - Math.exp(-dt / 0.25);
      this.turnRate += (d / dt - this.turnRate) * k;
    }
    this.lastHeading = h;
    if (!f.tel.onGround) this.flightSec += dt;
    this.gMax = Math.max(this.gMax, f.tel.gLoad);
    this.gMin = Math.min(this.gMin, f.tel.gLoad);
    if (!this.active || !this.model) return;

    const t = f.tel;
    const gd = this.gd;
    gd.ias = t.ias;
    gd.altFt = t.altitude * 3.28084;
    gd.vsFpm = t.vs * 196.85;
    gd.pitch = t.pitch;
    gd.bank = t.bank;
    gd.heading = t.heading;
    gd.hdgBug = f.ap.heading;
    gd.turnRate = this.turnRate;
    // Slip ball: lateral specific force from sideslip (side-force derivative), full scale ~0.15 g.
    const rho = atmosphere(t.altitude).density;
    const qbar = 0.5 * rho * t.tas * t.tas;
    const ay = (qbar * def.aero.S * -def.aero.CYb * (t.beta / RAD)) / (def.mass * G0);
    gd.ball = clamp(t.onGround ? t.beta / 30 : ay / 0.15, -1.3, 1.3);
    gd.rpm = t.rpm;
    gd.maxRpm = def.engine.maxRpm ?? 2700;
    gd.gLoad = t.gLoad;
    gd.gMax = this.gMax;
    gd.gMin = this.gMin;
    const pwr = def.engine.type === 'prop' ? clamp((t.rpm - (def.engine.idleRpm ?? 700)) / ((def.engine.maxRpm ?? 2700) - (def.engine.idleRpm ?? 700)), 0, 1) : t.n1;
    gd.oilTemp = clamp(0.45 + pwr * 0.25 + Math.min(this.flightSec / 600, 1) * 0.05, 0, 1);
    gd.oilPress = t.rpm > 200 || t.n1 > 0.05 ? clamp(0.55 + pwr * 0.2, 0, 1) : 0;
    gd.manifold = clamp(10 + t.throttle * 19 - t.altitude * 0.0033, 8, 30);
    gd.fuelFlow = 2 + pwr * 9;
    gd.egt = clamp(0.35 + pwr * 0.5, 0, 1);
    gd.amps = t.rpm > 1000 ? 0.15 : -0.3;
    gd.suction = t.rpm > 600 ? 5 : 0;
    gd.timeSec = (Date.now() / 1000) % 86400;
    gd.flightSec = this.flightSec;
    gd.flapPos = t.flapPos;
    gd.trim = t.trim;

    // Night factor from the sun (or forced by the caller).
    const up = vnorm(f.pos);
    const sunEl = Math.asin(clamp(this.sunWorld.x * up.x + this.sunWorld.y * up.y + this.sunWorld.z * up.z, -1, 1)) * RAD;
    const fromSun = 1 - smoothstep(-5, 5, sunEl);
    this.nightK = f.night ? Math.max(0.85, fromSun) : fromSun;

    let lat = f.lat, lon = f.lon;
    if (lat === undefined || lon === undefined) {
      const c = Cesium.Cartographic.fromCartesian(new Cesium.Cartesian3(f.pos.x, f.pos.y, f.pos.z));
      lat = c.latitude * RAD;
      lon = c.longitude * RAD;
    }
    const ctx: CockpitContext = { def, frame: f, gauges: gd, dt, now: nowSec, night: this.nightK, lat, lon };
    this.model.update(ctx);
  }

  private updateSun(time: Cesium.JulianDate | undefined): void {
    const t = time ?? Cesium.JulianDate.now();
    const secs = Cesium.JulianDate.toDate(t).getTime() / 1000;
    if (Math.abs(secs - this.sunTime) < 2) return;
    this.sunTime = secs;
    const sun = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(t);
    const m = Cesium.Transforms.computeTemeToPseudoFixedMatrix(t);
    const fixed = Cesium.Matrix3.multiplyByVector(m, sun, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(fixed, fixed);
    this.sunWorld = { x: fixed.x, y: fixed.y, z: fixed.z };
  }

  private render(time: Cesium.JulianDate | undefined): void {
    if (!this.active) return;
    const f = this.frame;
    const model = this.model;
    const cs = this.cesiumScene;
    this.updateSun(time);
    // Match Cesium's drawing buffer.
    const w = cs.canvas.width, h = cs.canvas.height;
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false);
    if (!f || !model) {
      if (!this.cleared) {
        this.renderer.clear();
        this.cleared = true;
      }
      return;
    }
    this.cleared = false;

    // Camera pose in the body frame.
    const cam = cs.camera;
    const p = cam.positionWC, d = cam.directionWC, u = cam.upWC;
    const pb = qrotInv(f.q, vsub({ x: p.x, y: p.y, z: p.z }, f.pos));
    const db = qrotInv(f.q, { x: d.x, y: d.y, z: d.z });
    const ub = qrotInv(f.q, { x: u.x, y: u.y, z: u.z });
    const c3 = this.camera;
    const dbg = this.debugCamera;
    if (dbg) {
      c3.position.set(dbg.eye.x, dbg.eye.y, dbg.eye.z);
      c3.up.set(0, 0, -1);
      c3.lookAt(dbg.target.x, dbg.target.y, dbg.target.z);
    } else {
      c3.position.set(pb.x, pb.y, pb.z);
      c3.up.set(ub.x, ub.y, ub.z);
      c3.lookAt(pb.x + db.x, pb.y + db.y, pb.z + db.z);
    }
    const fr = cam.frustum as Cesium.PerspectiveFrustum;
    const fovy = dbg?.fovy ? (dbg.fovy * Math.PI) / 180 : fr.fovy ?? (60 * Math.PI) / 180;
    const aspect = w / Math.max(1, h);
    if (Math.abs(c3.fov - fovy * RAD) > 1e-4 || Math.abs(c3.aspect - aspect) > 1e-6) {
      c3.fov = fovy * RAD;
      c3.aspect = aspect;
      c3.updateProjectionMatrix();
    }

    // Lighting from the real sun and sky.
    const up = vnorm(f.pos);
    const upB = qrotInv(f.q, up);
    const sunB = f.sunDirBody ?? qrotInv(f.q, this.sunWorld);
    const sunEl = Math.asin(clamp(this.sunWorld.x * up.x + this.sunWorld.y * up.y + this.sunWorld.z * up.z, -1, 1)) * RAD;
    const day = smoothstep(-4, 6, sunEl);
    const warm = 1 - smoothstep(2, 25, sunEl);
    this.sun.intensity = 3.2 * day;
    this.sun.color.setRGB(1, 0.96 - warm * 0.25, 0.9 - warm * 0.45);
    this.sun.visible = day > 0.01;
    const sc = model.shadowCenter;
    const r = model.shadowRadius;
    this.sun.target.position.set(sc.x, sc.y, sc.z);
    this.sun.position.set(sc.x + sunB.x * r * 3, sc.y + sunB.y * r * 3, sc.z + sunB.z * r * 3);
    const sh = this.sun.shadow.camera;
    if (sh.right !== r) {
      sh.left = -r;
      sh.right = r;
      sh.top = r;
      sh.bottom = -r;
      sh.near = 0.1;
      sh.far = r * 6;
      sh.updateProjectionMatrix();
    }
    this.hemi.position.set(upB.x, upB.y, upB.z);
    const amb = 0.06 + 0.9 * day;
    this.hemi.intensity = amb;
    this.hemi.color.setRGB(0.72 + 0.1 * warm, 0.8, 0.95 - 0.15 * warm);
    this.hemi.groundColor.set(new Color(0x5c5142));
    this.scene.environmentIntensity = 0.05 + 0.4 * day;

    this.renderer.render(this.scene, this.camera);
  }

  destroy(): void {
    this.removePost();
    this.model?.dispose();
    this.model = null;
    this.envTex.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}

/** Unit vector helper used by cockpit builders. */
export const vec = (x: number, y: number, z: number): Vector3 => new Vector3(x, y, z);
