import * as Cesium from 'cesium';
import { loadAircraftModel, type BuiltModel } from '../models/aircraftModels';
import { FgModel, type PropValue } from '../models/fgModel';
import { toGltf } from '../models/gltf';
import { qrot, type Quat, type V3 } from '../sim/math';
import { toCart } from '../world/world';

/** Everything needed to draw an aircraft (local or remote). */
export interface VisualState {
  pos: V3;
  q: Quat;
  elevator: number;
  aileron: number;
  rudder: number;
  flap: number;
  gearPos: number;
  spoiler: number;
  propAngle: number;
  /** 0..1 engine power (prop blur / contrails). */
  power: number;
  rpm: number;
  afterburner: number;
  gearCompression: number[];
  wheelAngle: number[];
  steerAngle: number[];
  smoke: boolean;
  altitude: number;
}

let smokeImage: HTMLCanvasElement | null = null;
function puffImage(): HTMLCanvasElement {
  if (smokeImage) return smokeImage;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  smokeImage = c;
  return c;
}

const scratchM3 = new Cesium.Matrix3();

/** Liveries shipped with the converted FlightGear C172P. */
const FG_LIVERIES = new Set(['N35799', 'D-EEQA', 'OH-CTL']);

export function modelMatrixFor(pos: V3, q: Quat, result = new Cesium.Matrix4()): Cesium.Matrix4 {
  const f = qrot(q, { x: 1, y: 0, z: 0 });
  const r = qrot(q, { x: 0, y: 1, z: 0 });
  const d = qrot(q, { x: 0, y: 0, z: 1 });
  // Cesium model frame (after glTF axis correction): X forward, Y left, Z up.
  const m3 = Cesium.Matrix3.fromColumnMajorArray([f.x, f.y, f.z, -r.x, -r.y, -r.z, -d.x, -d.y, -d.z], scratchM3);
  return Cesium.Matrix4.fromRotationTranslation(m3, toCart(pos), result);
}

export class AircraftVisual {
  model: Cesium.Model | null = null;
  /** The generated model (available once the textures have been painted). */
  built: BuiltModel | null = null;
  private nodes = new Map<string, Cesium.ModelNode>();
  private url = '';
  private destroyed = false;
  private smoke: Cesium.ParticleSystem | null = null;
  private contrails: Cesium.ParticleSystem[] = [];
  private matrix = new Cesium.Matrix4();
  private hidden = false;
  private tailOffset: V3;
  private engineOffsets: V3[];

  constructor(
    private scene: Cesium.Scene,
    readonly aircraftId: string,
    readonly liveryId: string,
    private opts: {
      local: boolean;
      enginePositions: V3[];
      tail: V3;
      /** Converted FlightGear model: glb URL and its origin in the body frame relative to the sim position. */
      fg?: { url: string; offset: V3 };
    },
  ) {
    this.tailOffset = opts.tail;
    this.engineOffsets = opts.enginePositions;
    void this.load();
  }

  /** The FlightGear model, when this aircraft uses one (exterior and 3D cockpit in one). */
  fg: FgModel | null = null;
  /** Live FlightGear property values (local aircraft); remote aircraft fall back to the visual state. */
  propSource: { get(path: string): number | undefined } | null = null;
  private lastTime = -1;
  private fgState: VisualState | null = null;

  private async loadFg(fg: { url: string }): Promise<void> {
    try {
      const livery = FG_LIVERIES.has(this.liveryId) ? this.liveryId : undefined;
      const m = await FgModel.load(this.scene, {
        url: fg.url,
        livery,
        modelOptions: { shadows: Cesium.ShadowMode.ENABLED, minimumPixelSize: this.opts.local ? 0 : 36, maximumScale: 4000 },
      });
      if (this.destroyed) {
        m.destroy(this.scene);
        return;
      }
      this.fg = m;
      this.model = m.model;
      m.model.show = !this.hidden;
    } catch (e) {
      console.error('Failed to load FlightGear model', e);
    }
  }

  /** Property lookup for the FlightGear animations. */
  private fgGet = (p: string): PropValue => {
    const v = this.propSource?.get(p);
    if (v !== undefined) return v;
    const s = this.fgState;
    if (!s) return undefined;
    switch (p) {
      case '/surface-positions/elevator-pos-norm': return -s.elevator;
      case '/surface-positions/rudder-pos-norm': return -s.rudder;
      case '/surface-positions/left-aileron-pos-norm':
      case '/surface-positions/right-aileron-pos-norm': return s.aileron;
      case '/surface-positions/flap-pos-norm': return s.flap;
      case '/engines/active-engine/rpm': return s.rpm;
      case '/gear/gear/compression-norm': return (s.gearCompression[0] ?? 0) / 0.3048;
      case '/gear/gear[1]/compression-norm': return (s.gearCompression[1] ?? 0) / 0.3048;
      case '/gear/gear[2]/compression-norm': return (s.gearCompression[2] ?? 0) / 0.3048;
      case '/sim/model/c172p/cockpit/yoke-aileron': return s.aileron;
      case '/sim/model/c172p/cockpit/yoke-elevator': return -s.elevator;
      case '/sim/model/c172p/cockpit/pedals-rudder': return s.rudder;
      case '/sim/current-view/internal': return this.cockpitView ? 1 : 0;
      default: return undefined;
    }
  };

  private async load(): Promise<void> {
    if (this.opts.fg) return this.loadFg(this.opts.fg);
    try {
      const built = await loadAircraftModel(this.aircraftId, this.liveryId);
      if (this.destroyed) return;
      this.built = built;
      this.url = URL.createObjectURL(new Blob([built.glb], { type: 'model/gltf-binary' }));
      const model = await Cesium.Model.fromGltfAsync({
        url: this.url,
        minimumPixelSize: this.opts.local ? 0 : 36,
        maximumScale: 4000,
        shadows: Cesium.ShadowMode.ENABLED,
        scene: this.scene,
        backFaceCulling: true,
      });
      if (this.destroyed) {
        model.destroy();
        return;
      }
      this.model = model;
      this.scene.primitives.add(model);
      model.readyEvent.addEventListener(() => {
        const collect = (name: string) => {
          try {
            const n = model.getNode(name);
            if (n) this.nodes.set(name, n);
          } catch {
            /* node missing */
          }
        };
        for (const a of built.articulations) collect(a.node);
        [built.propBlur, built.propBlades, built.afterburner, ...built.strobes, ...built.beacons]
          .filter((n): n is string => !!n)
          .forEach(collect);
        built.cockpitHide.forEach(collect);
      });
    } catch (e) {
      console.error('Failed to load aircraft model', e);
    }
  }

  private cockpitView = false;

  /** Hide parts that would block the view from the pilot's seat. */
  setCockpitView(on: boolean): void {
    if (on === this.cockpitView) return;
    this.cockpitView = on;
    if (!on && this.built) for (const n of this.built.cockpitHide) { const node = this.nodes.get(n); if (node) node.show = true; }
  }

  setHidden(h: boolean): void {
    this.hidden = h;
    if (this.model) this.model.show = !h;
  }

  update(s: VisualState, timeSec: number): void {
    const model = this.model;
    const dt = this.lastTime < 0 ? 0 : Math.max(0, Math.min(0.25, timeSec - this.lastTime));
    this.lastTime = timeSec;
    if (this.opts.fg) {
      const o = qrot(s.q, this.opts.fg.offset);
      modelMatrixFor({ x: s.pos.x + o.x, y: s.pos.y + o.y, z: s.pos.z + o.z }, s.q, this.matrix);
      if (model && this.fg) {
        model.modelMatrix = this.matrix;
        model.show = !this.hidden;
        this.fgState = s;
        if (!this.hidden) this.fg.update(this.fgGet, dt, this.scene.camera.positionWC);
      }
      this.updateParticles(s);
      return;
    }
    modelMatrixFor(s.pos, s.q, this.matrix);
    if (model) {
      model.modelMatrix = this.matrix;
      model.show = !this.hidden;
      if (this.nodes.size && this.built) this.animate(this.built, s, timeSec);
    }
    this.updateParticles(s);
  }

  private setNode(name: string, translation: V3, axis: V3, angle: number, extra?: V3): void {
    const node = this.nodes.get(name);
    if (!node) return;
    const t = toGltf(extra ? { x: translation.x + extra.x, y: translation.y + extra.y, z: translation.z + extra.z } : translation);
    const a = toGltf(axis);
    const q = Cesium.Quaternion.fromAxisAngle(new Cesium.Cartesian3(a[0], a[1], a[2]), angle);
    node.matrix = Cesium.Matrix4.fromTranslationQuaternionRotationScale(new Cesium.Cartesian3(t[0], t[1], t[2]), q, new Cesium.Cartesian3(1, 1, 1));
  }

  private animate(built: BuiltModel, s: VisualState, t: number): void {
    const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
    for (const a of built.articulations) {
      let angle = 0;
      let extra: V3 | undefined;
      switch (a.kind) {
        case 'elevator':
          angle = -s.elevator * a.scale;
          break;
        case 'aileronR':
          angle = -s.aileron * a.scale;
          break;
        case 'aileronL':
          angle = s.aileron * a.scale;
          break;
        case 'flap':
          angle = s.flap * a.scale;
          break;
        case 'flaperonR':
          angle = clamp1(s.flap - s.aileron) * a.scale;
          break;
        case 'flaperonL':
          angle = clamp1(s.flap + s.aileron) * a.scale;
          break;
        case 'spoiler': {
          const right = a.node.includes('_R_');
          const roll = right ? Math.max(0, s.aileron) : Math.max(0, -s.aileron);
          angle = -Math.max(s.spoiler, roll * 0.6) * a.scale;
          break;
        }
        case 'stabR':
          angle = -(s.elevator + 0.4 * s.aileron) * a.scale;
          break;
        case 'stabL':
          angle = -(s.elevator - 0.4 * s.aileron) * a.scale;
          break;
        case 'rudder':
          angle = s.rudder * a.scale;
          break;
        case 'prop':
          angle = s.propAngle;
          break;
        case 'wheel':
          angle = -(s.wheelAngle[a.gearIndex ?? 0] ?? 0);
          break;
        case 'steer':
          angle = -(s.steerAngle[a.gearIndex ?? 0] ?? 0);
          break;
        case 'oleo':
          // Strut compression slides the lower gear (piston, axle, wheels) straight up.
          extra = { x: 0, y: 0, z: -(s.gearCompression[a.gearIndex ?? 0] ?? 0) };
          break;
        case 'gear': {
          angle = (1 - s.gearPos) * (a.retract ?? 0);
          const comp = s.gearCompression[a.gearIndex ?? 0] ?? 0;
          if (!a.oleo) extra = { x: 0, y: 0, z: -comp };
          const node = this.nodes.get(a.node);
          if (node) node.show = s.gearPos > 0.02 || !a.retract;
          break;
        }
      }
      this.setNode(a.node, a.hinge, a.axis, angle, extra);
    }
    const blur = built.propBlur ? this.nodes.get(built.propBlur) : undefined;
    const blades = built.propBlades ? this.nodes.get(built.propBlades) : undefined;
    const fast = s.rpm > 1100;
    if (blur) blur.show = s.rpm > 500;
    if (blades) blades.show = !fast;
    const ab = built.afterburner ? this.nodes.get(built.afterburner) : undefined;
    if (ab) ab.show = s.afterburner > 0.05;
    // Anti-collision lights.
    const strobeOn = t % 1.2 < 0.06 || (t % 1.2 > 0.14 && t % 1.2 < 0.2);
    for (const n of built.strobes) {
      const node = this.nodes.get(n);
      if (node) node.show = strobeOn;
    }
    if (this.cockpitView) {
      for (const n of built.cockpitHide) {
        const node = this.nodes.get(n);
        if (node) node.show = false;
      }
    }
    const beaconOn = t % 1.0 < 0.15;
    for (const n of built.beacons) {
      const node = this.nodes.get(n);
      if (node) node.show = beaconOn;
    }
  }

  private updateParticles(s: VisualState): void {
    // Display smoke for aerobatics.
    if (s.smoke && !this.smoke) {
      this.smoke = this.scene.primitives.add(
        new Cesium.ParticleSystem({
          image: puffImage(),
          startColor: Cesium.Color.WHITE.withAlpha(0.75),
          endColor: Cesium.Color.WHITE.withAlpha(0.0),
          startScale: 1,
          endScale: 9,
          minimumParticleLife: 6,
          maximumParticleLife: 9,
          minimumSpeed: 0.2,
          maximumSpeed: 1.0,
          imageSize: new Cesium.Cartesian2(2.2, 2.2),
          sizeInMeters: true,
          emissionRate: 90,
          emitter: new Cesium.CircleEmitter(0.2),
          lifetime: 16,
        }),
      );
    } else if (!s.smoke && this.smoke) {
      this.scene.primitives.remove(this.smoke);
      this.smoke = null;
    }
    if (this.smoke) {
      const p = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
      const tail = qrot(s.q, this.tailOffset);
      this.smoke.modelMatrix = Cesium.Matrix4.fromTranslation(toCart({ x: p.x + tail.x, y: p.y + tail.y, z: p.z + tail.z }));
    }
    // Contrails for jets at altitude.
    const wantContrail = this.aircraftId !== 'trainer' && this.aircraftId !== 'aerobatic' && s.altitude > 7800 && s.power > 0.3;
    if (wantContrail && !this.contrails.length) {
      for (let i = 0; i < this.engineOffsets.length; i++) {
        this.contrails.push(
          this.scene.primitives.add(
            new Cesium.ParticleSystem({
              image: puffImage(),
              startColor: Cesium.Color.WHITE.withAlpha(0.55),
              endColor: Cesium.Color.WHITE.withAlpha(0.0),
              startScale: 1,
              endScale: 6,
              minimumParticleLife: 10,
              maximumParticleLife: 14,
              minimumSpeed: 0,
              maximumSpeed: 0.3,
              imageSize: new Cesium.Cartesian2(3, 3),
              sizeInMeters: true,
              emissionRate: 70,
              emitter: new Cesium.CircleEmitter(0.3),
              lifetime: 16,
            }),
          ),
        );
      }
    } else if (!wantContrail && this.contrails.length) {
      for (const c of this.contrails) this.scene.primitives.remove(c);
      this.contrails = [];
    }
    this.contrails.forEach((c, i) => {
      const e = qrot(s.q, { ...this.engineOffsets[i], x: this.engineOffsets[i].x - 25 });
      c.modelMatrix = Cesium.Matrix4.fromTranslation(toCart({ x: s.pos.x + e.x, y: s.pos.y + e.y, z: s.pos.z + e.z }));
    });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.fg) this.fg.destroy(this.scene);
    else if (this.model) this.scene.primitives.remove(this.model);
    this.fg = null;
    if (this.smoke) this.scene.primitives.remove(this.smoke);
    for (const c of this.contrails) this.scene.primitives.remove(c);
    this.model = null;
    if (this.url) URL.revokeObjectURL(this.url);
  }
}
