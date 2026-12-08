import * as Cesium from 'cesium';
import { clamp, DEG, qrot, smoothstep, vadd, vcross, vdot, vlen, vnorm, vscale, vsub, wrapPi, type Quat, type V3 } from '../sim/math';
import type { AircraftDef, PhysEnv } from '../sim/types';
import { toCart } from '../world/world';

export type CameraMode = 'chase' | 'locked' | 'cockpit' | 'orbit' | 'wing' | 'tail' | 'belly' | 'tower' | 'flyby' | 'cinematic';
export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'locked', 'orbit', 'wing', 'tail', 'belly', 'tower', 'flyby', 'cinematic'];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  locked: 'Locked chase',
  cockpit: 'Cockpit',
  orbit: 'Free orbit',
  wing: 'Wingtip',
  tail: 'Tail',
  belly: 'Gear',
  tower: 'Tower',
  flyby: 'Fly-by',
  cinematic: 'Cinematic',
};
export const CAMERA_KEYS: Partial<Record<CameraMode, string>> = { chase: '1', cockpit: '2', locked: '3', orbit: '4', wing: '5', tail: '6', belly: '7', tower: '8', flyby: '9', cinematic: '0' };

export interface CameraTarget {
  pos: V3;
  q: Quat;
  vel: V3;
  def: AircraftDef;
  groundHeight: number;
  /** 0..1 buffeting / rough ground (drives camera shake). */
  shake: number;
}

export interface CameraOptions {
  fov: number;
  cockpitFov: number;
  shake: boolean;
  smoothing: number; // 0..1, chase camera lag
  transitions: boolean;
}

interface Pose {
  pos: V3;
  dir: V3;
  up: V3;
  fov: number;
}

type Shot = Exclude<CameraMode, 'cinematic'>;
const CINEMATIC_SHOTS: Shot[] = ['chase', 'flyby', 'wing', 'orbit', 'tail', 'tower', 'belly', 'flyby'];

/** Camera anchor points derived from the airframe geometry (body frame: x fwd, y right, z down). */
function anchors(def: AircraftDef) {
  const c = (n: string) => def.contacts.find((k) => k.name === n)?.pos;
  const span = def.aero.b;
  const xs = def.contacts.map((k) => k.pos.x);
  const tailX = Math.min(...xs);
  const noseX = Math.max(...xs, ...def.gear.map((g) => g.pos.x));
  const wing = c('right wing') ?? { x: 0, y: span / 2, z: -0.5 };
  const fin = c('fin') ?? { x: tailX + 0.4, y: 0, z: -Math.max(1.2, def.chase.height * 0.45) };
  const belly = c('belly') ?? { x: 0, y: 0, z: 0.8 };
  const mainGear = def.gear.filter((g) => Math.abs(g.pos.y) > 0.3);
  const gearX = mainGear.length ? mainGear[0].pos.x : 0;
  return { span, tailX, noseX, wing, fin, belly, gearX, length: noseX - tailX };
}

export class CameraController {
  mode: CameraMode = 'chase';
  /** User look offsets (radians) & zoom. */
  yaw = 0;
  pitch = 0;
  zoom = 1;
  fovScale = 1;
  options: CameraOptions = { fov: 60, cockpitFov: 72, shake: true, smoothing: 0.5, transitions: true };
  private smoothHeading: number | null = null;
  private smoothPitch = 0;
  private fixedPoint: V3 | null = null;
  private lastTarget: CameraTarget | null = null;
  private lastPose: Pose | null = null;
  private blendFrom: Pose | null = null;
  private blendT = 1;
  private shot: Shot = 'chase';
  private shotTime = 0;
  private shotIndex = 0;
  private t = 0;

  constructor(private camera: Cesium.Camera) {}

  /** The camera mode actually being rendered (cinematic resolves to its current shot). */
  get activeShot(): Shot {
    return this.mode === 'cinematic' ? this.shot : this.mode;
  }

  private isCockpit(): boolean {
    return this.activeShot === 'cockpit';
  }

  setMode(m: CameraMode): void {
    const wasCockpit = this.isCockpit();
    this.mode = m;
    this.resetLook();
    this.zoom = 1;
    this.fovScale = 1;
    this.fixedPoint = null;
    this.smoothHeading = null;
    if (m === 'cinematic') {
      this.shotIndex = 0;
      this.shot = CINEMATIC_SHOTS[0];
      this.shotTime = 0;
    }
    this.startBlend(wasCockpit || this.isCockpit());
  }

  private startBlend(cut: boolean): void {
    if (cut || !this.options.transitions || !this.lastPose) {
      this.blendFrom = null;
      this.blendT = 1;
      return;
    }
    this.blendFrom = this.lastPose;
    this.blendT = 0;
  }

  cycle(dir = 1): CameraMode {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + dir + CAMERA_MODES.length) % CAMERA_MODES.length]);
    return this.mode;
  }

  drag(dx: number, dy: number): void {
    const s = this.activeShot;
    const k = s === 'cockpit' ? 0.0035 * ((this.options.cockpitFov * this.fovScale) / 60) : 0.006;
    this.yaw = wrapPi(this.yaw - dx * k);
    const lim = s === 'cockpit' ? 85 * DEG : 85 * DEG;
    this.pitch = clamp(this.pitch - dy * k, -lim, lim);
  }

  wheel(delta: number): void {
    const s = this.activeShot;
    if (s === 'cockpit' || s === 'tower' || s === 'wing' || s === 'tail' || s === 'belly') {
      this.fovScale = clamp(this.fovScale * Math.exp(delta * 0.001), 0.15, 1.6);
    } else {
      this.zoom = clamp(this.zoom * Math.exp(delta * 0.001), 0.2, 15);
    }
  }

  resetLook(): void {
    this.yaw = 0;
    this.pitch = this.mode === 'orbit' ? -12 * DEG : this.mode === 'cockpit' ? -9 * DEG : 0;
  }

  update(dt: number, t: CameraTarget, env: PhysEnv): void {
    this.lastTarget = t;
    this.t += dt;
    if (this.mode === 'cinematic') {
      this.shotTime += dt;
      const len = this.shot === 'flyby' ? 9 : 8;
      if (this.shotTime > len) {
        this.shotIndex = (this.shotIndex + 1) % CINEMATIC_SHOTS.length;
        this.shot = CINEMATIC_SHOTS[this.shotIndex];
        this.shotTime = 0;
        this.fixedPoint = null;
        this.smoothHeading = null;
            this.yaw = this.shot === 'orbit' ? Math.random() * Math.PI * 2 : 0;
        this.pitch = this.shot === 'orbit' ? -8 * DEG : 0;
        this.startBlend(true);
      }
    }
    let pose = this.compute(dt, t, env, this.activeShot);

    // Camera shake (turbulence, ground roll, buffet).
    if (this.options.shake && t.shake > 0.01 && (this.activeShot === 'cockpit' || this.activeShot === 'chase' || this.activeShot === 'locked')) {
      const a = t.shake * (this.activeShot === 'cockpit' ? 0.006 : 0.004);
      const n = (f: number, p: number) => Math.sin(this.t * f + p) * 0.6 + Math.sin(this.t * f * 2.3 + p * 1.7) * 0.4;
      const right = vnorm(vcross(pose.dir, pose.up));
      pose = { ...pose, dir: vnorm(vadd(pose.dir, vadd(vscale(right, a * n(17, 0.3)), vscale(pose.up, a * n(23, 1.1))))) };
    }

    if (this.blendFrom && this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / 0.9);
      const k = smoothstep(0, 1, this.blendT);
      const f = this.blendFrom;
      pose = {
        pos: vadd(vscale(f.pos, 1 - k), vscale(pose.pos, k)),
        dir: vnorm(vadd(vscale(f.dir, 1 - k), vscale(pose.dir, k))),
        up: vnorm(vadd(vscale(f.up, 1 - k), vscale(pose.up, k))),
        fov: f.fov * (1 - k) + pose.fov * k,
      };
    }
    this.apply(pose);
  }

  private apply(p: Pose): void {
    const up = vnorm(vsub(p.up, vscale(p.dir, vdot(p.up, p.dir))));
    this.camera.setView({
      destination: toCart(p.pos),
      orientation: { direction: toCart(vnorm(p.dir)), up: toCart(up) },
    });
    (this.camera.frustum as Cesium.PerspectiveFrustum).fov = clamp(p.fov, 1, 120) * DEG;
    this.lastPose = { pos: p.pos, dir: vnorm(p.dir), up, fov: p.fov };
  }

  private compute(dt: number, t: CameraTarget, env: PhysEnv, shot: Shot): Pose {
    const { east, north, up } = env;
    const fwd = qrot(t.q, { x: 1, y: 0, z: 0 });
    const down = qrot(t.q, { x: 0, y: 0, z: 1 });
    const bodyUp = vscale(down, -1);
    const a = anchors(t.def);
    const baseFov = this.options.fov * this.fovScale;
    const body = (p: V3) => vadd(t.pos, qrot(t.q, p));
    /** Look direction from body-frame yaw/pitch offsets around a body-frame base direction. */
    const bodyLook = (baseYaw: number, basePitch: number): V3 => {
      const yaw = baseYaw + this.yaw;
      const pitch = basePitch + this.pitch;
      return qrot(t.q, { x: Math.cos(pitch) * Math.cos(yaw), y: -Math.cos(pitch) * Math.sin(yaw), z: -Math.sin(pitch) });
    };
    const headingOf = (v: V3) => Math.atan2(vdot(v, east), vdot(v, north));
    const dirFrom = (h: number, p: number): V3 =>
      vadd(vscale(vadd(vscale(east, Math.sin(h)), vscale(north, Math.cos(h))), Math.cos(p)), vscale(up, Math.sin(p)));

    switch (shot) {
      case 'cockpit':
        return { pos: body(t.def.eye), dir: bodyLook(0, 0), up: bodyUp, fov: this.options.cockpitFov * this.fovScale };

      case 'locked': {
        const dist = t.def.chase.distance * this.zoom;
        const dir = bodyLook(0, -Math.atan2(t.def.chase.height, t.def.chase.distance));
        const target = body({ x: 0, y: 0, z: -t.def.chase.height * 0.25 });
        return { pos: vsub(target, vscale(dir, dist)), dir, up: bodyUp, fov: baseFov };
      }

      case 'chase':
      case 'orbit': {
        const speed = vlen(t.vel);
        // Chase along the flight path when moving fast, along the nose when slow.
        const ref = speed > 25 ? vnorm(vadd(vscale(vnorm(t.vel), 0.65), vscale(fwd, 0.35))) : fwd;
        const fh = headingOf(ref);
        const fp = Math.asin(clamp(vdot(ref, up), -1, 1));
        if (this.smoothHeading === null) {
          this.smoothHeading = fh;
          this.smoothPitch = fp;
        }
        const lag = 1.5 + (1 - this.options.smoothing) * 6;
        const k = 1 - Math.exp(-dt * lag);
        this.smoothHeading = this.smoothHeading + wrapPi(fh - this.smoothHeading) * k;
        this.smoothPitch = this.smoothPitch + (fp - this.smoothPitch) * (1 - Math.exp(-dt * lag * 0.7));
        const dist = t.def.chase.distance * this.zoom;
        let h: number;
        let p: number;
        if (shot === 'chase') {
          h = this.smoothHeading + this.yaw;
          p = this.smoothPitch * 0.7 + this.pitch - Math.atan2(t.def.chase.height, t.def.chase.distance);
        } else {
          if (this.mode === 'cinematic') this.yaw += dt * 0.12;
          h = this.yaw;
          p = this.pitch;
        }
        const look = dirFrom(h, p);
        const target = vadd(t.pos, vscale(up, t.def.chase.height * 0.25));
        return { pos: vsub(target, vscale(look, dist)), dir: look, up, fov: baseFov };
      }

      case 'wing': {
        const w = a.wing;
        const pos = body({ x: w.x - 0.6, y: w.y * 0.97, z: w.z - Math.max(0.35, a.span * 0.02) });
        // Look inboard-forward at the fuselage.
        const yaw0 = Math.atan2(w.y * 0.9, a.length * 0.45);
        return { pos, dir: bodyLook(yaw0, -6 * DEG), up: bodyUp, fov: baseFov * 1.1 };
      }

      case 'tail': {
        const f = a.fin;
        const pos = body({ x: f.x - Math.max(1.5, a.length * 0.1), y: 0, z: f.z - Math.max(0.6, a.length * 0.04) });
        return { pos, dir: bodyLook(0, -7 * DEG), up: bodyUp, fov: baseFov * 1.1 };
      }

      case 'belly': {
        const b = a.belly;
        const pos = body({ x: a.gearX + a.length * 0.12, y: 0, z: b.z + 0.35 });
        return { pos, dir: bodyLook(0, -14 * DEG), up: bodyUp, fov: baseFov * 1.15 };
      }

      case 'tower': {
        if (!this.fixedPoint || vlen(vsub(this.fixedPoint, t.pos)) > 9000) {
          // A "tower" ahead and to the side of the aircraft, standing on the ground.
          const vh = vsub(t.vel, vscale(up, vdot(t.vel, up)));
          const along = vlen(vh) > 5 ? vnorm(vh) : vnorm(vsub(fwd, vscale(up, vdot(fwd, up))));
          const side = vnorm(vcross(along, up));
          const agl = Math.max(0, vdot(t.pos, up) - t.groundHeight);
          const ahead = vlen(vh) > 30 ? 2500 : 250;
          let p = vadd(vadd(t.pos, vscale(along, ahead)), vscale(side, 180));
          p = vsub(p, vscale(up, agl - 25));
          this.fixedPoint = p;
        }
        const pos = this.fixedPoint;
        const d = vlen(vsub(t.pos, pos));
        const fov = clamp(2 * Math.atan(a.length / 1.2 / Math.max(1, d)) / DEG, 1.5, 60) * this.fovScale;
        return { pos, dir: vnorm(vsub(t.pos, pos)), up, fov };
      }

      case 'flyby': {
        const speed = vlen(t.vel);
        const along = speed > 5 ? vnorm(t.vel) : fwd;
        if (!this.fixedPoint || vdot(vsub(t.pos, this.fixedPoint), along) > Math.max(120, a.length * 4) || vlen(vsub(this.fixedPoint, t.pos)) > 3000) {
          const side = vnorm(vcross(along, up));
          const lead = clamp(speed * 5, 60, 1200);
          const s = Math.random() < 0.5 ? 1 : -1;
          this.fixedPoint = vadd(vadd(vadd(t.pos, vscale(along, lead)), vscale(side, s * Math.max(15, a.span * 1.4))), vscale(up, t.def.chase.height * (0.2 + Math.random())));
        }
        const pos = this.fixedPoint;
        const d = vlen(vsub(t.pos, pos));
        const fov = clamp(2 * Math.atan(a.length / 0.8 / Math.max(1, d)) / DEG, 12, 70);
        return { pos, dir: vnorm(vsub(t.pos, pos)), up, fov };
      }
    }
  }

  /** Raise the camera if it went below the terrain (called with the terrain height under the camera). */
  clampAboveGround(groundHeightAtCamera: number | undefined, cameraHeight: number, up: V3): void {
    const s = this.activeShot;
    if (groundHeightAtCamera === undefined || s === 'cockpit' || s === 'wing' || s === 'tail' || s === 'belly') return;
    const minH = groundHeightAtCamera + 1.5;
    if (cameraHeight < minH) {
      const c = this.camera.position;
      const lift = minH - cameraHeight;
      const p = { x: c.x + up.x * lift, y: c.y + up.y * lift, z: c.z + up.z * lift };
      const t = this.lastTarget;
      if (t) {
        const dir = vnorm(vsub(t.pos, p));
        const right = vnorm(vcross(dir, up));
        const camUp = vcross(right, dir);
        this.camera.setView({ destination: toCart(p), orientation: { direction: toCart(dir), up: toCart(camUp) } });
      }
    }
  }
}
