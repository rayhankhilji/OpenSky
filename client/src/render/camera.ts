import * as Cesium from 'cesium';
import { clamp, DEG, qrot, vadd, vcross, vdot, vlen, vnorm, vscale, vsub, wrapPi, type Quat, type V3 } from '../sim/math';
import type { PhysEnv } from '../sim/types';
import { toCart } from '../world/world';

export type CameraMode = 'chase' | 'cockpit' | 'orbit' | 'tower' | 'flyby';
export const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'orbit', 'tower', 'flyby'];
export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  cockpit: 'Cockpit',
  orbit: 'Free orbit',
  tower: 'Tower',
  flyby: 'Fly-by',
};

export interface CameraTarget {
  pos: V3;
  q: Quat;
  vel: V3;
  eye: V3;
  chase: { distance: number; height: number };
  groundHeight: number;
}

export class CameraController {
  mode: CameraMode = 'chase';
  /** User look offsets (radians) & zoom. */
  yaw = 0;
  pitch = 0;
  zoom = 1;
  fov = 60;
  private smoothHeading: number | null = null;
  private smoothPitch = 0;
  private fixedPoint: V3 | null = null;
  private lastTarget: CameraTarget | null = null;

  constructor(private camera: Cesium.Camera) {}

  setMode(m: CameraMode): void {
    this.mode = m;
    this.yaw = 0;
    this.pitch = m === 'orbit' ? -12 * DEG : 0;
    this.zoom = 1;
    this.fixedPoint = null;
    this.smoothHeading = null;
    this.fov = 60;
  }

  cycle(dir = 1): CameraMode {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + dir + CAMERA_MODES.length) % CAMERA_MODES.length]);
    return this.mode;
  }

  drag(dx: number, dy: number): void {
    const k = this.mode === 'cockpit' ? 0.0035 * (this.fov / 60) : 0.006;
    this.yaw = wrapPi(this.yaw - dx * k);
    const lim = this.mode === 'cockpit' ? 80 * DEG : 85 * DEG;
    this.pitch = clamp(this.pitch - dy * k, -lim, lim);
  }

  wheel(delta: number): void {
    if (this.mode === 'cockpit' || this.mode === 'tower') {
      this.fov = clamp(this.fov * Math.exp(delta * 0.001), 8, 95);
    } else {
      this.zoom = clamp(this.zoom * Math.exp(delta * 0.001), 0.25, 12);
    }
  }

  resetLook(): void {
    this.yaw = 0;
    this.pitch = this.mode === 'orbit' ? -12 * DEG : 0;
  }

  update(dt: number, t: CameraTarget, env: PhysEnv): void {
    this.lastTarget = t;
    const { east, north, up } = env;
    const fwd = qrot(t.q, { x: 1, y: 0, z: 0 });
    const right = qrot(t.q, { x: 0, y: 1, z: 0 });
    const down = qrot(t.q, { x: 0, y: 0, z: 1 });
    const frustum = this.camera.frustum as Cesium.PerspectiveFrustum;
    let fovDeg = 60;
    let pos: V3;
    let dir: V3;
    let camUp: V3 = up;

    const headingOf = (v: V3) => Math.atan2(vdot(v, east), vdot(v, north));
    const dirFrom = (h: number, p: number): V3 =>
      vadd(vscale(vadd(vscale(east, Math.sin(h)), vscale(north, Math.cos(h))), Math.cos(p)), vscale(up, Math.sin(p)));

    switch (this.mode) {
      case 'cockpit': {
        pos = vadd(t.pos, qrot(t.q, t.eye));
        // Look direction in body frame.
        const lb = { x: Math.cos(this.pitch) * Math.cos(this.yaw), y: -Math.cos(this.pitch) * Math.sin(this.yaw), z: -Math.sin(this.pitch) };
        dir = qrot(t.q, lb);
        camUp = vscale(down, -1);
        // Keep "up" orthogonal to dir.
        camUp = vnorm(vsub(camUp, vscale(dir, vdot(camUp, dir))));
        fovDeg = this.fov;
        break;
      }
      case 'chase':
      case 'orbit': {
        const fh = headingOf(fwd);
        const fp = Math.asin(clamp(vdot(fwd, up), -1, 1));
        if (this.smoothHeading === null) {
          this.smoothHeading = fh;
          this.smoothPitch = fp;
        }
        const k = 1 - Math.exp(-dt * 3.2);
        this.smoothHeading = this.smoothHeading + wrapPi(fh - this.smoothHeading) * k;
        this.smoothPitch = this.smoothPitch + (fp - this.smoothPitch) * (1 - Math.exp(-dt * 2));
        const dist = t.chase.distance * this.zoom;
        let h: number;
        let p: number;
        if (this.mode === 'chase') {
          h = this.smoothHeading + this.yaw;
          p = this.smoothPitch * 0.6 + this.pitch - Math.atan2(t.chase.height, t.chase.distance);
        } else {
          h = this.yaw;
          p = this.pitch;
        }
        const look = dirFrom(h, p);
        const target = vadd(t.pos, vscale(up, t.chase.height * 0.25));
        pos = vsub(target, vscale(look, dist));
        dir = look;
        break;
      }
      case 'tower': {
        if (!this.fixedPoint || vlen(vsub(this.fixedPoint, t.pos)) > 9000) {
          // Place the "tower" ahead and to the side of the aircraft, on the ground.
          const vh = vsub(t.vel, vscale(up, vdot(t.vel, up)));
          const along = vlen(vh) > 5 ? vnorm(vh) : vnorm(vsub(fwd, vscale(up, vdot(fwd, up))));
          const side = vnorm(vcross(along, up));
          const agl = Math.max(0, vdot(t.pos, up) - t.groundHeight);
          const ahead = vlen(vh) > 30 ? 2500 : 250;
          let p = vadd(vadd(t.pos, vscale(along, ahead)), vscale(side, 180));
          p = vsub(p, vscale(up, agl - 25));
          this.fixedPoint = p;
        }
        pos = this.fixedPoint;
        dir = vnorm(vsub(t.pos, pos));
        const d = vlen(vsub(t.pos, pos));
        fovDeg = clamp(2 * Math.atan(t.chase.distance / 1.5 / Math.max(1, d)) / DEG, 2, 60) * (this.fov / 60);
        break;
      }
      case 'flyby': {
        const speed = vlen(t.vel);
        const along = speed > 5 ? vnorm(t.vel) : fwd;
        if (!this.fixedPoint || vdot(vsub(t.pos, this.fixedPoint), along) > 120 || vlen(vsub(this.fixedPoint, t.pos)) > 3000) {
          const side = vnorm(vcross(along, up));
          const lead = clamp(speed * 6, 60, 1200);
          this.fixedPoint = vadd(vadd(vadd(t.pos, vscale(along, lead)), vscale(side, t.chase.distance * 1.4)), vscale(up, t.chase.height * 0.7));
        }
        pos = this.fixedPoint;
        dir = vnorm(vsub(t.pos, pos));
        fovDeg = 45;
        break;
      }
    }

    camUp = vnorm(vsub(camUp, vscale(dir, vdot(camUp, dir))));
    this.camera.setView({
      destination: toCart(pos),
      orientation: { direction: toCart(vnorm(dir)), up: toCart(camUp) },
    });
    frustum.fov = clamp(fovDeg, 1, 120) * DEG;
  }

  /** Raise the camera if it went below the terrain (called with the terrain height under the camera). */
  clampAboveGround(groundHeightAtCamera: number | undefined, cameraHeight: number, up: V3): void {
    if (groundHeightAtCamera === undefined || this.mode === 'cockpit') return;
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
