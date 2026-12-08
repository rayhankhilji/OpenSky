import * as Cesium from 'cesium';
import { JSB_RATE, JSBSim } from '../fdm/jsbsim';
import { fromCart, toCart } from '../world/world';
import type { FrameEvents, Telemetry } from './flightModel';
import { clamp, clamp1, FT, KT, qfromBasis, qrot, RAD, v3, vadd, vdot, vscale, type Quat, type V3 } from './math';
import type { AircraftDef, AutopilotState, ControlInputs, PhysEnv } from './types';

/** Per-frame JSBSim reads, registered once (relative names are JSBSim properties). */
const READ = {
  lat: 'position/lat-geod-deg',
  lon: 'position/long-gc-deg',
  h: 'position/h-sl-ft',
  agl: 'position/h-agl-ft',
  phi: 'attitude/phi-rad',
  theta: 'attitude/theta-rad',
  psi: 'attitude/psi-rad',
  vn: 'velocities/v-north-fps',
  ve: 'velocities/v-east-fps',
  vd: 'velocities/v-down-fps',
  p: 'velocities/p-rad_sec',
  q: 'velocities/q-rad_sec',
  r: 'velocities/r-rad_sec',
  vc: 'velocities/vc-kts',
  vt: 'velocities/vtrue-fps',
  mach: 'velocities/mach',
  hdot: 'velocities/h-dot-fps',
  alpha: 'aero/alpha-rad',
  beta: 'aero/beta-rad',
  nz: 'accelerations/Nz',
  rpm: 'propulsion/engine/engine-rpm',
  thrust: 'propulsion/engine/thrust-lbs',
  elev: 'fcs/elevator-pos-norm',
  ail: 'fcs/left-aileron-pos-norm',
  rud: 'fcs/rudder-pos-norm',
  flap: 'fcs/flap-pos-norm',
  qbar: 'aero/qbar-psf',
} as const;
type ReadKey = keyof typeof READ;

const GEAR_UNITS = 3;
const STRUCTURE_UNITS = [3, 4, 5, 6];
const STRUCTURE_NAMES = ['nose', 'tail', 'left wingtip', 'right wingtip'];

/**
 * Flight model backed by JSBSim (WebAssembly), with the same surface the game uses from
 * FlightModel. Positions are at the JSBSim visual reference point (VRP), which is where
 * FlightGear-style visual models are anchored.
 */
export class JsbFlightModel {
  readonly def: AircraftDef;
  pos: V3 = v3();
  vel: V3 = v3();
  q: Quat = { w: 1, x: 0, y: 0, z: 0 };
  w: V3 = v3();
  elevator = 0;
  aileron = 0;
  rudder = 0;
  flap = 0;
  gearPos = 1;
  spoiler = 0;
  n1 = 0;
  ab = 0;
  reverser = 0;
  rpm = 0;
  propAngle = 0;
  gearCompression: number[];
  wheelAngle: number[];
  steerAngle: number[];
  onGround = false;
  crashed: string | null = null;
  time = 0;
  fbwEnabled = false;
  autoRudder = true;

  private acc = 0;
  private pending: { pos: V3; q: Quat; vel: V3; onGround: boolean } | null = null;
  private terrainFt = 0;
  private wasOnGround = true;
  private lastInputs: ControlInputs | null = null;
  private lastThrottle = 0;
  private atActive = false;
  private apInt = { alt: 0, spd: 0 };

  constructor(def: AircraftDef, readonly jsb: JSBSim) {
    this.def = def;
    const n = def.gear.length;
    this.gearCompression = new Array(n).fill(0);
    this.wheelAngle = new Array(n).fill(0);
    this.steerAngle = new Array(n).fill(0);
    for (const k of Object.keys(READ) as ReadKey[]) jsb.prop(READ[k]);
  }

  private r(k: ReadKey): number {
    return this.jsb.get(READ[k]);
  }

  /** Loads JSBSim and the aircraft's flight model from the static data folder. */
  static async create(def: AircraftDef, fdmName: string): Promise<JsbFlightModel> {
    const base = `${import.meta.env.BASE_URL ?? '/'}jsbsim/`;
    const read = async (f: string) => new Uint8Array(await (await fetch(`${base}data/${f}`)).arrayBuffer());
    const jsb = await JSBSim.load(new URL(`${base}jsbsim.mjs`, location.href).href, read, fdmName);
    return new JsbFlightModel(def, jsb);
  }

  reset(pos: V3, q: Quat, vel: V3, onGround: boolean): void {
    this.pending = { pos, q, vel, onGround };
    this.pos = pos;
    this.q = q;
    this.vel = vel;
    this.crashed = null;
    this.onGround = onGround;
    this.wasOnGround = onGround;
    this.acc = 0;
    this.apInt = { alt: 0, spd: 0 };
  }

  setEngineState(n1: number): void {
    // Start with the engine running (mixture rich, both magnetos) at the requested power.
    const j = this.jsb;
    j.set('fcs/mixture-cmd-norm', 1);
    j.set('propulsion/magneto_cmd', 3);
    j.set('fcs/throttle-cmd-norm', n1);
    j.set('propulsion/set-running', -1);
  }

  private frames(env: PhysEnv) {
    const north = env.north, east = env.east, down = vscale(env.up, -1);
    return { north, east, down };
  }

  private applyInit(env: PhysEnv): void {
    const p = this.pending!;
    this.pending = null;
    const c = Cesium.Cartographic.fromCartesian(toCart(p.pos));
    const { north, east } = this.frames(env);
    const fwd = qrot(p.q, { x: 1, y: 0, z: 0 });
    const heading = Math.atan2(vdot(fwd, east), vdot(fwd, north)) * RAD;
    const pitch = Math.asin(clamp1(vdot(fwd, env.up))) * RAD;
    const terrainFt = this.groundAltitude(env) / FT;
    this.terrainFt = terrainFt;
    const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z) / KT;
    const altFt = p.onGround ? terrainFt + 4.5 : c.height / FT;
    this.jsb.set('position/terrain-elevation-asl-ft', terrainFt);
    this.jsb.init({
      latDeg: c.latitude * RAD,
      lonDeg: c.longitude * RAD,
      altFtMsl: altFt,
      terrainFtMsl: terrainFt,
      headingDeg: (heading + 360) % 360,
      kcas: p.onGround ? 0 : speed,
      pitchDeg: p.onGround ? 0 : pitch,
    });
    this.readState();
  }

  private groundAltitude(env: PhysEnv): number {
    if (!env.groundValid) return this.terrainFt * FT;
    return env.refAltitude + vdot({ x: env.groundPoint.x - env.refPos.x, y: env.groundPoint.y - env.refPos.y, z: env.groundPoint.z - env.refPos.z }, env.up);
  }

  step(dt: number, inp: ControlInputs, env: PhysEnv, ap: AutopilotState): FrameEvents {
    const ev: FrameEvents = {};
    if (this.pending) this.applyInit(env);
    if (this.crashed) return ev;
    this.lastInputs = inp;
    const j = this.jsb;
    if (env.groundValid) {
      this.terrainFt = this.groundAltitude(env) / FT;
      j.set('position/terrain-elevation-asl-ft', this.terrainFt);
    }
    // Wind (world frame, m/s) into JSBSim's local NED frame (ft/s).
    const { north, east, down } = this.frames(env);
    j.set('atmosphere/wind-north-fps', vdot(env.wind, north) / FT);
    j.set('atmosphere/wind-east-fps', vdot(env.wind, east) / FT);
    j.set('atmosphere/wind-down-fps', vdot(env.wind, down) / FT);

    // Pilot or autopilot commands. JSBSim: negative elevator = nose up, positive rudder = yaw left.
    let pitchCmd = inp.pitch;
    let rollCmd = inp.roll;
    let throttle = inp.throttle;
    const airborne = !this.onGround && this.r('vc') > 40;
    if (ap.engaged && (Math.abs(inp.pitch) > 0.6 || Math.abs(inp.roll) > 0.6)) {
      ap.engaged = false;
      ev.apDisconnect = true;
    }
    this.atActive = false;
    if (ap.engaged && airborne) {
      ({ pitchCmd, rollCmd, throttle } = this.autopilot(dt, ap, inp));
    }
    this.lastThrottle = throttle;
    j.set('fcs/elevator-cmd-norm', -pitchCmd);
    j.set('fcs/aileron-cmd-norm', rollCmd);
    j.set('fcs/rudder-cmd-norm', -inp.yaw);
    j.set('fcs/steer-cmd-norm', -inp.yaw);
    j.set('fcs/pitch-trim-cmd-norm', -inp.trim);
    j.set('fcs/throttle-cmd-norm', throttle);
    j.set('fcs/mixture-cmd-norm', 1);
    j.set('fcs/flap-cmd-norm', clamp(inp.flapIndex / Math.max(1, this.def.flaps.labels.length - 1), 0, 1));
    const brake = Math.max(inp.brakes, inp.parkingBrake ? 1 : 0);
    j.set('fcs/left-brake-cmd-norm', brake);
    j.set('fcs/right-brake-cmd-norm', brake);

    this.acc += dt;
    const n = Math.min(24, Math.floor(this.acc * JSB_RATE));
    this.acc -= n / JSB_RATE;
    if (n > 0) j.run(n);
    this.time += dt;
    this.readState();

    // Ground contact, touchdown and crash detection.
    let wow = false;
    for (let i = 0; i < GEAR_UNITS; i++) if (j.get(`gear/unit[${i}]/WOW`) > 0) wow = true;
    const vsMs = -this.r('vd') * FT;
    if (wow && !this.wasOnGround) {
      ev.touchdown = { vs: vsMs, groundSpeed: Math.hypot(this.r('vn'), this.r('ve')) * FT };
      if (vsMs < -4.5) this.crashed = `Hard landing (${Math.round(-vsMs * 196.85)} fpm)`;
    }
    for (let k = 0; k < STRUCTURE_UNITS.length; k++) {
      if (j.get(`gear/unit[${STRUCTURE_UNITS[k]}]/WOW`) > 0 && Math.hypot(this.r('vn'), this.r('ve')) * FT > 4) {
        this.crashed ??= `Struck the ground with the ${STRUCTURE_NAMES[k]}`;
      }
    }
    if (this.r('agl') < -3) this.crashed ??= 'Flew into terrain';
    if (this.crashed) ev.crash = this.crashed;
    this.wasOnGround = wow;
    this.onGround = wow;
    return ev;
  }

  private autopilot(dt: number, ap: AutopilotState, inp: ControlInputs) {
    const hdg = this.r('psi') * RAD;
    const bank = this.r('phi') * RAD;
    const pitch = this.r('theta') * RAD;
    const ias = this.r('vc');
    let rollCmd = inp.roll;
    let pitchCmd = inp.pitch;
    let throttle = inp.throttle;
    if (ap.hdgMode) {
      const err = ((ap.heading - hdg + 540) % 360) - 180;
      const bankTgt = clamp(err * 1.2, -25, 25);
      rollCmd = clamp((bankTgt - bank) * 0.035 - this.r('p') * RAD * 0.012, -0.5, 0.5);
    }
    const altFt = this.r('h');
    let vsTgt: number | null = null; // fpm
    if (ap.vsMode) vsTgt = ap.vs * 196.85;
    if (ap.altMode) {
      const err = ap.altitude / FT - altFt;
      const cap = ap.vsMode ? Math.abs(ap.vs * 196.85) || 700 : 700;
      vsTgt = Math.abs(err) < 400 || !ap.vsMode ? clamp(err * 2.5, -cap, cap) : vsTgt;
    }
    if (vsTgt !== null) {
      const vs = this.r('hdot') * 60;
      const pitchTgt = clamp(2 + (vsTgt - vs) * 0.004 + this.apInt.alt, -8, 12);
      this.apInt.alt = clamp(this.apInt.alt + (vsTgt - vs) * 0.00004 * dt * 60, -4, 6);
      pitchCmd = clamp((pitchTgt - pitch) * 0.06 - this.r('q') * RAD * 0.03, -0.6, 0.6);
    }
    if (ap.spdMode) {
      this.atActive = true;
      const err = ap.speed - ias;
      this.apInt.spd = clamp(this.apInt.spd + err * 0.004 * dt, 0, 1);
      throttle = clamp(0.55 + err * 0.04 + this.apInt.spd, 0, 1);
    }
    return { pitchCmd, rollCmd, throttle };
  }

  private readState(): void {
    const j = this.jsb;
    const lat = this.r('lat');
    const lon = this.r('lon');
    const h = this.r('h') * FT;
    this.pos = fromCart(Cesium.Cartesian3.fromDegrees(lon, lat, h));
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(toCart(this.pos));
    const east = v3(enu[0], enu[1], enu[2]);
    const north = v3(enu[4], enu[5], enu[6]);
    const up = v3(enu[8], enu[9], enu[10]);
    const down = vscale(up, -1);
    const ned = (n: number, e: number, d: number) => vadd(vadd(vscale(north, n), vscale(east, e)), vscale(down, d));
    const phi = this.r('phi'), th = this.r('theta'), ps = this.r('psi');
    const cf = Math.cos(phi), sf = Math.sin(phi), ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ps), sp = Math.sin(ps);
    const bx = ned(ct * cp, ct * sp, -st);
    const by = ned(sf * st * cp - cf * sp, sf * st * sp + cf * cp, sf * ct);
    const bz = ned(cf * st * cp + sf * sp, cf * st * sp - sf * cp, cf * ct);
    this.q = qfromBasis(bx, by, bz);
    this.vel = vscale(ned(this.r('vn'), this.r('ve'), this.r('vd')), FT);
    this.w = v3(this.r('p'), this.r('q'), this.r('r'));
    this.elevator = -this.r('elev');
    this.aileron = this.r('ail');
    this.rudder = -this.r('rud');
    this.flap = this.r('flap');
    this.rpm = this.r('rpm');
    this.n1 = clamp(this.rpm / 2700, 0, 1);
    this.propAngle = (this.propAngle + (this.rpm / 60) * 2 * Math.PI * (1 / 60)) % (2 * Math.PI);
    for (let i = 0; i < Math.min(GEAR_UNITS, this.gearCompression.length); i++) {
      this.gearCompression[i] = j.get(`gear/unit[${i}]/compression-ft`) * FT;
    }
  }

  /** Raw JSBSim property, for instrument animation. */
  prop(name: string): number {
    return this.jsb.get(name);
  }

  telemetry(env: PhysEnv): Telemetry {
    const vn = this.r('vn'), ve = this.r('ve');
    const gs = Math.hypot(vn, ve) * FT;
    const heading = (this.r('psi') * RAD + 360) % 360;
    const track = gs > 1 ? (Math.atan2(ve, vn) * RAD + 360) % 360 : heading;
    const vt = this.r('vt') * FT;
    const vs = this.r('hdot') * FT;
    const inp = this.lastInputs;
    const alpha = this.r('alpha') * RAD;
    void env;
    return {
      ias: this.r('vc'),
      tas: vt,
      groundSpeed: gs,
      mach: this.r('mach'),
      altitude: this.r('h') * FT,
      agl: Math.max(0, (this.r('agl') - 4.4) * FT),
      vs,
      heading,
      track,
      pitch: this.r('theta') * RAD,
      bank: this.r('phi') * RAD,
      alpha,
      beta: this.r('beta') * RAD,
      gamma: vt > 1 ? Math.asin(clamp1(vs / vt)) * RAD : 0,
      gLoad: -this.r('nz') || 1,
      stallWarning: !this.onGround && this.r('vc') > 25 && alpha > 14 - this.flap * 2,
      overspeed: this.r('vc') > this.def.speeds.vne,
      onGround: this.onGround,
      throttle: this.lastThrottle,
      n1: this.n1,
      afterburner: 0,
      rpm: this.rpm,
      thrust: this.r('thrust') * 4.448,
      reverser: 0,
      flapIndex: inp ? clamp(inp.flapIndex, 0, this.def.flaps.labels.length - 1) : 0,
      flapPos: this.flap,
      gearPos: 1,
      spoilers: 0,
      brakes: inp ? inp.brakes : 0,
      parkingBrake: inp ? inp.parkingBrake : false,
      trim: inp ? inp.trim : 0,
      fbwActive: false,
      autothrottle: this.atActive,
    };
  }

  get dynamicPressure(): number {
    return this.r('qbar') * 47.88;
  }

  get stall(): number {
    return 0;
  }
}

