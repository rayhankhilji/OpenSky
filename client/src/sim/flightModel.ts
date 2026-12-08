// OpenSky flight dynamics model.
//
// A six degree-of-freedom rigid body integrated at a fixed sub-step in an Earth-fixed Cartesian
// world frame (ECEF in the game, any right-handed frame in tests). The aerodynamic model is a
// stability-derivative model with a smooth blend into a flat-plate post-stall regime, which gives
// believable stalls, wing drops, spins and tail-first flight without blowing up. Landing gear is a
// spring/damper model with tyre friction, brakes and nose-wheel steering.
//
// The flight control system uses dynamic inversion: because we know the aircraft model exactly we
// can compute the control surface deflection that produces a desired angular acceleration. That
// powers the fly-by-wire laws (airliner "normal law", fighter g/AoA limiting), auto-rudder and the
// autopilot inner loops with one piece of code.

import { atmosphere, RHO0 } from './atmosphere';
import {
  approach,
  clamp,
  clamp1,
  G0,
  KT,
  lerp,
  qmul,
  qnorm,
  qrot,
  qrotInv,
  qrotvec,
  smoothstep,
  v3,
  vadd,
  vclone,
  vcross,
  vdot,
  visFinite,
  vlen,
  vmadd,
  vnorm,
  vscale,
  vsub,
  wrapPi,
  DEG,
  RAD,
  type Quat,
  type V3,
} from './math';
import type { AircraftDef, AutopilotState, ControlInputs, PhysEnv } from './types';

export interface Telemetry {
  ias: number; // knots
  tas: number; // m/s
  groundSpeed: number; // m/s
  mach: number;
  altitude: number; // m MSL
  agl: number; // m above ground (gear on ground ~ 0)
  vs: number; // m/s
  heading: number; // deg true, 0..360
  track: number; // deg true
  pitch: number; // deg
  bank: number; // deg
  alpha: number; // deg
  beta: number; // deg
  gamma: number; // flight path angle, deg
  gLoad: number;
  stallWarning: boolean;
  overspeed: boolean;
  onGround: boolean;
  throttle: number; // commanded 0..1
  n1: number; // engine spool 0..1
  afterburner: number; // 0..1
  rpm: number;
  thrust: number; // total N
  reverser: number;
  flapIndex: number;
  flapPos: number;
  gearPos: number;
  spoilers: number;
  brakes: number;
  parkingBrake: boolean;
  trim: number;
  fbwActive: boolean;
  autothrottle: boolean;
}

export interface FrameEvents {
  touchdown?: { vs: number; groundSpeed: number };
  crash?: string;
  apDisconnect?: boolean;
}

const MAX_SUBSTEP = 1 / 240;
const GENERIC_LIMITS = {
  qMax: 0.25,
  pMax: 0.6,
  nMax: 2.5,
  nMin: -0.5,
  alphaMax: 0,
  bankHold: Math.PI,
  bankMax: 60 * DEG,
  pitchMax: 25 * DEG,
  pitchMin: -20 * DEG,
};

export class FlightModel {
  readonly def: AircraftDef;

  // Rigid body state (world frame).
  pos: V3 = v3();
  vel: V3 = v3();
  q: Quat = { w: 1, x: 0, y: 0, z: 0 };
  /** Body angular rates p, q, r (rad/s). */
  w: V3 = v3();

  // Actuator states.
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

  /** Per-gear strut compression (m), wheel rotation (rad) and steering angle (rad) for visuals. */
  gearCompression: number[];
  wheelAngle: number[];
  steerAngle: number[];

  onGround = false;
  crashed: string | null = null;
  time = 0;

  /** Pilot preferences. */
  fbwEnabled = true;
  autoRudder = true;

  private fbwBlend = 0;
  private gammaRef = 0;
  private gammaHeld = false;
  private bankRef = 0;
  private bankHeld = false;
  private atIntegral = 0;
  private lastIas = 0;
  private wasOnGround = true;
  private iInv: number[];
  private events: FrameEvents = {};
  private lastThrottle = 0;
  private lastInputs: ControlInputs | null = null;
  private specificForce: V3 = v3();
  private lastAlpha = 0;
  private lastBeta = 0;
  private lastQbar = 0;
  private lastV = 0;
  private lastMach = 0;
  private lastThrust = 0;
  private lastAltitude = 0;
  private lastAgl = 0;
  private stallFactor = 0;

  constructor(def: AircraftDef) {
    this.def = def;
    const n = def.gear.length;
    this.gearCompression = new Array(n).fill(0);
    this.wheelAngle = new Array(n).fill(0);
    this.steerAngle = new Array(n).fill(0);
    const { xx, zz, xz } = def.inertia;
    const det = xx * zz - xz * xz;
    // Inverse of [[xx,0,-xz],[0,yy,0],[-xz,0,zz]]
    this.iInv = [zz / det, 1 / def.inertia.yy, xz / det, xx / det];
  }

  /** Pitch attitude the aircraft sits at with every wheel on level ground. */
  static groundPitch(def: AircraftDef): number {
    const mains = def.gear.filter((g) => Math.abs(g.pos.y) > 0.1);
    const centre = def.gear.filter((g) => Math.abs(g.pos.y) <= 0.1);
    if (!mains.length || !centre.length) return 0;
    const xm = mains.reduce((s, g) => s + g.pos.x, 0) / mains.length;
    const zm = mains.reduce((s, g) => s + g.pos.z, 0) / mains.length;
    const c = centre[0].pos;
    return Math.atan((zm - c.z) / (xm - c.x));
  }

  /** Height of the centre of gravity above the ground when resting on the gear. */
  static groundHeight(def: AircraftDef): number {
    const th = FlightModel.groundPitch(def);
    const mains = def.gear.filter((g) => Math.abs(g.pos.y) > 0.1);
    const g = mains[0] ?? def.gear[0];
    const staticComp = (def.mass * G0) / Math.max(1, def.gear.reduce((s, gg) => s + gg.k, 0));
    return g.pos.z * Math.cos(th) - g.pos.x * Math.sin(th) - staticComp * 0.8;
  }

  reset(pos: V3, q: Quat, vel: V3, onGround: boolean): void {
    this.pos = vclone(pos);
    this.q = qnorm(q);
    this.vel = vclone(vel);
    this.w = v3();
    this.crashed = null;
    this.onGround = onGround;
    this.wasOnGround = onGround;
    this.elevator = this.aileron = this.rudder = 0;
    this.gearPos = 1;
    this.spoiler = 0;
    this.reverser = 0;
    this.ab = 0;
    this.fbwBlend = onGround ? 0 : 1;
    this.gammaHeld = false;
    this.bankHeld = false;
    this.lastIas = vlen(vel) / KT;
    this.gearCompression.fill(0);
  }

  setEngineState(n1: number, flap: number, gearDown: boolean): void {
    this.n1 = n1;
    this.lastThrottle = n1;
    this.flap = flap;
    this.gearPos = gearDown ? 1 : 0;
  }

  /** Advance the simulation by `dt` seconds. */
  step(dt: number, inputs: ControlInputs, env: PhysEnv, ap: AutopilotState): FrameEvents {
    this.events = {};
    if (this.crashed) return this.events;
    dt = Math.min(dt, 0.1);
    const n = Math.max(1, Math.ceil(dt / MAX_SUBSTEP - 1e-9));
    const h = dt / n;
    this.lastInputs = inputs;

    // Autothrottle (PI on indicated airspeed with acceleration damping) runs once per frame.
    let throttle = inputs.throttle;
    const at = ap.engaged && ap.spdMode && !this.onGround;
    const accel = (this.lastIas - (this.prevIas ?? this.lastIas)) / Math.max(dt, 1e-3);
    if (at) {
      const err = ap.speed - this.lastIas;
      this.atIntegral = clamp(this.atIntegral + err * 0.004 * dt, 0, 1);
      throttle = clamp(this.atIntegral + err * 0.04 - accel * 0.12, 0, 1);
    } else {
      this.atIntegral = throttle;
    }
    this.atActive = at;
    this.prevIas = this.lastIas;
    this.lastThrottle = throttle;

    for (let i = 0; i < n; i++) {
      this.substep(h, inputs, throttle, env, ap);
      if (this.crashed) break;
    }
    return this.events;
  }

  private prevIas: number | null = null;
  private atActive = false;

  private substep(h: number, inp: ControlInputs, throttle: number, env: PhysEnv, ap: AutopilotState): void {
    const def = this.def;
    const aero = def.aero;
    const prev = { pos: this.pos, vel: this.vel, q: this.q, w: this.w };

    // ---- Actuators that do not depend on the FCS ------------------------------------------------
    const flapTarget = def.flaps.positions[clamp(inp.flapIndex, 0, def.flaps.positions.length - 1)];
    this.flap = approach(this.flap, flapTarget, def.flaps.rate * h);
    if (def.retractableGear) {
      const want = inp.gearDown || this.onGround ? 1 : 0;
      this.gearPos = approach(this.gearPos, want, h / def.gearTransitTime);
    }
    this.spoiler = approach(this.spoiler, def.hasSpoilers ? inp.spoilers : 0, 1.5 * h);
    const revWanted = inp.reverse && this.onGround && def.engine.reverseFraction ? 1 : 0;
    this.reverser = approach(this.reverser, revWanted, 0.8 * h);

    const eng = def.engine;
    const hasAb = !!eng.afterburnerThrust;
    const milCmd = hasAb ? Math.min(1, throttle / 0.9) : throttle;
    const abCmd = hasAb ? clamp((throttle - 0.9) / 0.1, 0, 1) : 0;
    // Jets spool faster near the top of the range, slower from idle.
    const spoolT = eng.type === 'jet' ? eng.spoolTime * (1.4 - 0.8 * this.n1) : eng.spoolTime;
    this.n1 += (milCmd - this.n1) * (1 - Math.exp(-h / spoolT));
    this.ab = approach(this.ab, this.n1 > 0.85 ? abCmd : 0, h * 1.5);

    // ---- Kinematics ---------------------------------------------------------------------------------
    const q = this.q;
    const bx = qrot(q, { x: 1, y: 0, z: 0 });
    const by = qrot(q, { x: 0, y: 1, z: 0 });
    const bz = qrot(q, { x: 0, y: 0, z: 1 });
    const vAir = vsub(this.vel, env.wind);
    const vb = { x: vdot(vAir, bx), y: vdot(vAir, by), z: vdot(vAir, bz) };
    const V = vlen(vb);
    const altitude = env.refAltitude + vdot(vsub(this.pos, env.refPos), env.up);
    const atmo = atmosphere(altitude, env.tempOffset);
    const rho = atmo.density;
    const qbar = 0.5 * rho * V * V;
    const mach = V / atmo.speedOfSound;
    let alpha = 0;
    let beta = 0;
    if (V > 0.5) {
      alpha = Math.atan2(vb.z, vb.x);
      beta = Math.asin(clamp1(vb.y / V));
    }
    const Vn = Math.max(V, 1);
    const { x: p, y: qr, z: r } = this.w;
    const pH = (p * aero.b) / (2 * Vn);
    const qH = (qr * aero.c) / (2 * Vn);
    const rH = (r * aero.b) / (2 * Vn);

    // Height of CG above the local ground plane (for ground effect and AGL).
    const cgHeight = env.groundValid ? vdot(vsub(this.pos, env.groundPoint), env.groundNormal) : 1e5;

    // ---- Thrust -------------------------------------------------------------------------------------
    const sigma = rho / RHO0;
    let thrustPer: number;
    if (eng.type === 'prop') {
      const P = (eng.power ?? 1e5) * (eng.propEfficiency ?? 0.8);
      const V0 = P / eng.staticThrust;
      thrustPer = (this.n1 * Math.pow(sigma, 0.85) * P) / Math.sqrt(V * V + V0 * V0);
      // Windmilling drag of an idling propeller.
      const area = Math.PI * Math.pow((eng.propDiameter ?? 1.8) / 2, 2);
      thrustPer -= (1 - this.n1) * 0.08 * qbar * area * Math.min(1, V / 20);
      const maxRpm = eng.maxRpm ?? 2700;
      const idle = eng.idleRpm ?? 700;
      const target = idle + (maxRpm - idle) * Math.pow(this.n1, 0.6) + Math.min(V * 6, 600) * (1 - this.n1);
      this.rpm = Math.min(maxRpm * 1.08, target);
    } else {
      const f = 0.035 + 0.965 * this.n1 * this.n1;
      const machFactor = 1 - 0.25 * mach + 0.25 * mach * mach;
      thrustPer = eng.staticThrust * f * Math.pow(sigma, 0.75) * machFactor;
      if (hasAb) thrustPer += (eng.afterburnerThrust! - eng.staticThrust) * this.ab * Math.pow(sigma, 0.7) * machFactor;
      this.rpm = 20 + 80 * this.n1; // percent N1 for jets
    }
    if (this.reverser > 0) thrustPer *= 1 - this.reverser * (1 + (eng.reverseFraction ?? 0));
    const thrustTotal = thrustPer * eng.positions.length;

    // Propeller slipstream over the tail boosts elevator/rudder authority at low speed.
    let qbarCtrl = qbar;
    if (eng.type === 'prop') {
      const area = Math.PI * Math.pow((eng.propDiameter ?? 1.8) / 2, 2);
      qbarCtrl += (0.45 * Math.max(0, thrustPer)) / area;
    }

    // ---- Aerodynamic coefficients --------------------------------------------------------------------
    const flaps = def.flaps;
    const aS = aero.alphaStall + flaps.dAlphaStall * this.flap;
    const aSn = aero.alphaStallNeg;
    const CL0 = aero.CL0 + flaps.dCL * this.flap;
    const CLlin = CL0 + aero.CLa * alpha;
    const sPos = smoothstep(aS, aS + 8 * DEG, alpha);
    const sNeg = smoothstep(-aSn, -aSn - 8 * DEG, alpha);
    const s = Math.max(sPos, sNeg);
    this.stallFactor = s;
    const CLflat = aero.CLflat * Math.sin(2 * alpha);
    const spoil = this.spoiler;
    let CL = (1 - s) * (CLlin + aero.CLq * qH) + s * CLflat;
    CL -= (aero.spoilers?.dCL ?? 0) * spoil * (1 - s);
    const AR = (aero.b * aero.b) / aero.S;
    let k = 1 / (Math.PI * aero.e * AR);
    if (cgHeight < aero.b) {
      const rr = (16 * Math.max(cgHeight, 0.1)) / aero.b;
      k *= (rr * rr) / (1 + rr * rr);
    }
    const sinA = Math.sin(alpha);
    const sinB = Math.sin(beta);
    const wave =
      aero.waveDrag * smoothstep(aero.mcrit, aero.mcrit + 0.15, mach) * (1 - 0.4 * smoothstep(1.05, 1.6, mach));
    const CD =
      aero.CD0 +
      flaps.dCD * this.flap +
      aero.CDgear * this.gearPos +
      (aero.spoilers?.dCD ?? 0) * spoil +
      k * CL * CL * (1 - s) +
      s * aero.CDflat * sinA * sinA +
      aero.CDbeta * sinB * sinB +
      wave;
    const CY = aero.CYb * sinB;
    let Cl = aero.Clb * sinB + aero.Clp * pH * (1 - 1.9 * s) + aero.Clr * rH;
    // Post-stall wing drop: a slip at the stall drops a wing (enter a spin with rudder at the stall).
    Cl += s * 0.6 * aero.Clb * sinB * 4;
    let Cm = aero.Cm0 + aero.Cma * sinA + aero.Cmq * qH + aero.Cmtrim * inp.trim + flaps.dCm * this.flap;
    let Cn = aero.Cnb * sinB + aero.Cnr * rH + aero.Cnp * pH;

    // Base aerodynamic force & moment (without control surfaces).
    const S = aero.S;
    const L = qbar * S * CL;
    const D = qbar * S * CD;
    const Y = qbar * S * CY;
    let Fb = v3();
    if (V > 0.5) {
      const vh = vscale(vb, 1 / V);
      const lxz = Math.hypot(vh.x, vh.z);
      const liftDir = lxz > 1e-6 ? { x: vh.z / lxz, y: 0, z: -vh.x / lxz } : v3();
      Fb = vadd(vadd(vscale(vh, -D), vscale(liftDir, L)), { x: 0, y: Y, z: 0 });
    }
    let Mb = { x: qbar * S * aero.b * Cl, y: qbar * S * aero.c * Cm, z: qbar * S * aero.b * Cn };

    // Thrust force & moment.
    for (const ep of eng.positions) {
      const F = { x: thrustPer, y: 0, z: 0 };
      Fb = vadd(Fb, F);
      Mb = vadd(Mb, vcross(ep, F));
    }
    if (eng.type === 'prop' && eng.propYaw) {
      Mb.z -= eng.propYaw * thrustTotal * (25 / (25 + V));
    }

    // Control surface effectiveness (moment per unit normalised deflection).
    const ctrlEff = 1 - 0.5 * s;
    const effPitch = qbarCtrl * S * aero.c * aero.Cmde * ctrlEff;
    const effRoll = qbar * S * aero.b * aero.Clda * ctrlEff;
    const effYaw = qbarCtrl * S * aero.b * aero.Cndr;

    // ---- Ground contact -----------------------------------------------------------------------------
    const gravity = vscale(env.up, -def.mass * G0);
    let Fw = gravity; // world-frame non-aero forces
    let anyWheel = false;
    let touchdownVs = 0;
    const groundSpeed = vlen(vsub(this.vel, vscale(env.up, vdot(this.vel, env.up))));
    if (env.groundValid) {
      const n = env.groundNormal;
      const gearDown = this.gearPos > 0.98;
      for (let i = 0; i < def.gear.length; i++) {
        const g = def.gear[i];
        this.gearCompression[i] = 0;
        if (!gearDown) continue;
        const pw = vadd(this.pos, qrot(q, g.pos));
        const hgt = vdot(vsub(pw, env.groundPoint), n);
        if (hgt >= 0) continue;
        anyWheel = true;
        const comp = -hgt;
        const vPoint = vadd(this.vel, qrot(q, vcross(this.w, g.pos)));
        const vn = vdot(vPoint, n);
        if (vn < -def.crashSpeed && !this.crashed) {
          this.crash(`Hard landing (${Math.round(-vn * 196.85)} fpm)`);
          return;
        }
        if (!this.wasOnGround) touchdownVs = Math.min(touchdownVs, vn);
        let Fn = g.k * comp - g.c * vn;
        if (comp > g.travel) Fn += g.k * 20 * (comp - g.travel);
        Fn = Math.max(0, Fn);
        this.gearCompression[i] = Math.min(comp, g.travel);
        // Wheel heading.
        let steer = 0;
        if (g.steer > 0) {
          const fade = Math.max(0.12, 1 - groundSpeed / 30);
          steer = g.steer * inp.yaw * fade * (g.pos.x < 0 ? -1 : 1);
        }
        this.steerAngle[i] = steer;
        const fwdB = { x: Math.cos(steer), y: Math.sin(steer), z: 0 };
        const fwdW0 = qrot(q, fwdB);
        const fwdG = vnorm(vsub(fwdW0, vscale(n, vdot(fwdW0, n))));
        const sideG = vcross(n, fwdG);
        const vt = vsub(vPoint, vscale(n, vn));
        const vf = vdot(vt, fwdG);
        const vs = vdot(vt, sideG);
        const brake = g.brake ? Math.max(inp.brakes, inp.parkingBrake ? 1 : 0) : 0;
        const muRoll = 0.015 + 0.55 * brake;
        const Ff = -clamp1(vf / (brake > 0.5 ? 0.05 : 0.3)) * muRoll * Fn;
        const Fs = -clamp1(vs / 0.12) * 0.8 * Fn;
        const F = vadd(vadd(vscale(n, Fn), vscale(fwdG, Ff)), vscale(sideG, Fs));
        Fw = vadd(Fw, F);
        Mb = vadd(Mb, vcross(g.pos, qrotInv(q, F)));
        this.wheelAngle[i] += (vf / g.wheelRadius) * h;
      }
      // Airframe hard points.
      for (const c of def.contacts) {
        const pw = vadd(this.pos, qrot(q, c.pos));
        const hgt = vdot(vsub(pw, env.groundPoint), n);
        if (hgt >= 0) continue;
        const vPoint = vadd(this.vel, qrot(q, vcross(this.w, c.pos)));
        const vn = vdot(vPoint, n);
        const vt = vsub(vPoint, vscale(n, vn));
        const vtl = vlen(vt);
        const limitVn = c.scrape ? 3 : 1.5;
        const limitVt = c.scrape ? 80 : this.gearPos < 0.5 ? 40 : 12;
        if (vn < -limitVn || vtl > limitVt) {
          this.crash(c.scrape ? 'Tail strike' : `Impact (${c.name})`);
          return;
        }
        const kk = def.mass * 400;
        const Fn = Math.max(0, kk * -hgt - 2 * Math.sqrt(kk * def.mass) * vn);
        const Ft = vtl > 1e-3 ? vscale(vt, (-0.45 * Fn * clamp(vtl / 0.3, 0, 1)) / vtl) : v3();
        const F = vadd(vscale(n, Fn), Ft);
        Fw = vadd(Fw, F);
        Mb = vadd(Mb, vcross(c.pos, qrotInv(q, F)));
      }
    }
    if (anyWheel && !this.wasOnGround && touchdownVs < -0.05) {
      this.events.touchdown = { vs: touchdownVs, groundSpeed };
    }
    this.onGround = anyWheel;
    this.wasOnGround = anyWheel;

    // ---- Flight control system -------------------------------------------------------------------
    const upB = qrotInv(q, env.up);
    const theta = Math.asin(clamp1(upB.x));
    const phi = Math.atan2(-upB.y, -upB.z);
    const vMag = vlen(this.vel);
    const gamma = vMag > 1 ? Math.asin(clamp1(vdot(this.vel, env.up) / vMag)) : 0;
    const airborne = !this.onGround;
    this.fbwBlend = approach(this.fbwBlend, airborne && V > 30 ? 1 : 0, h * (airborne ? 0.6 : 3));

    let pitchCmd = inp.pitch;
    let rollCmd = inp.roll;
    let yawCmd = inp.yaw;

    const useFbw = !!def.fbw && this.fbwEnabled;
    const apOn = ap.engaged && airborne && V > 25;
    if (ap.engaged && (Math.abs(inp.pitch) > 0.6 || Math.abs(inp.roll) > 0.6)) {
      ap.engaged = false;
      this.events.apDisconnect = true;
    }
    if (this.fbwBlend > 0 && V > 20) {
      const lim = def.fbw ?? GENERIC_LIMITS;
      const gv = G0 / Vn;
      const cphi = Math.cos(phi);
      const phiC = clamp(phi, -70 * DEG, 70 * DEG);
      const qComp = gv * Math.cos(gamma) * Math.sin(phiC) * Math.tan(phiC);
      const qLo = gv * (lim.nMin - Math.cos(theta) * cphi);
      const qHi = gv * (lim.nMax - Math.cos(theta) * cphi);

      let qDes: number | null = null;
      let pDes: number | null = null;

      // Pitch axis.
      if (apOn && (ap.altMode || ap.vsMode)) {
        const altErr = ap.altitude - altitude;
        let vsT = ap.vsMode ? ap.vs : 0;
        const vsAlt = clamp(altErr * 0.1, -def.apMaxVs, def.apMaxVs);
        if (ap.altMode && (!ap.vsMode || Math.abs(altErr) < Math.abs(ap.vs) * 8 + 15 || Math.sign(altErr) !== Math.sign(ap.vs))) {
          vsT = vsAlt;
        }
        const gT = Math.asin(clamp(vsT / Vn, -0.35, 0.35));
        qDes = clamp(0.9 * (gT - gamma) * cphi, -gv * 0.3, gv * 0.3) + qComp;
        this.gammaHeld = false;
      } else if (useFbw) {
        const st = inp.pitch;
        let qc = st >= 0 ? st * lim.qMax : st * lim.qMax * 0.75;
        if (Math.abs(st) < 0.04) {
          if (!this.gammaHeld) {
            this.gammaRef = gamma;
            this.gammaHeld = true;
          }
          qc += 0.6 * (this.gammaRef - gamma) * cphi;
        } else {
          this.gammaHeld = false;
        }
        qDes = qc + qComp;
      }
      if (qDes !== null) {
        qDes = clamp(qDes, qLo, qHi);
        const aMax = lim.alphaMax > 0 ? Math.min(lim.alphaMax, aS - 1.5 * DEG) : aS - 2 * DEG;
        if (alpha > aMax - 4 * DEG) qDes = Math.min(qDes, 1.5 * (aMax - alpha));
        if (theta > lim.pitchMax) qDes = Math.min(qDes, 1.0 * (lim.pitchMax - theta));
        if (theta < lim.pitchMin) qDes = Math.max(qDes, 1.0 * (lim.pitchMin - theta));
      }

      // Roll axis.
      if (apOn && ap.hdgMode) {
        const hdg = Math.atan2(vdot(bx, env.east), vdot(bx, env.north));
        const err = wrapPi(ap.heading * DEG - hdg);
        const bankT = clamp(err * 2.2, -25 * DEG, 25 * DEG);
        pDes = clamp(1.5 * (bankT - phi), -0.15, 0.15);
        this.bankHeld = false;
      } else if (useFbw || apOn) {
        const st = inp.roll;
        if (Math.abs(st) < 0.04) {
          if (!this.bankHeld) {
            this.bankRef = clamp(phi, -lim.bankHold, lim.bankHold);
            this.bankHeld = true;
          }
          if (Math.abs(phi) > lim.bankHold) this.bankRef = Math.sign(phi) * lim.bankHold;
          pDes = clamp(2 * wrapPi(this.bankRef - phi), -lim.pMax * 0.5, lim.pMax * 0.5);
        } else {
          this.bankHeld = false;
          pDes = st * lim.pMax;
        }
        if (lim.bankMax < Math.PI) {
          if (phi > lim.bankMax) pDes = Math.min(pDes, 2 * (lim.bankMax - phi));
          if (phi < -lim.bankMax) pDes = Math.max(pDes, 2 * (-lim.bankMax - phi));
        }
      }

      // Yaw axis: turn coordination plus pilot input.
      let rDes: number | null = null;
      if (useFbw || this.autoRudder || apOn) {
        rDes = gv * Math.sin(phi) * Math.cos(theta) + 1.5 * beta + inp.yaw * 0.25;
      }

      const { xx, yy, zz } = def.inertia;
      const wv = this.w;
      const Iw = { x: xx * wv.x - def.inertia.xz * wv.z, y: yy * wv.y, z: zz * wv.z - def.inertia.xz * wv.x };
      const gyro = vcross(wv, Iw);
      const b = this.fbwBlend;
      if (qDes !== null && Math.abs(effPitch) > 1e-3 * yy) {
        const Mreq = yy * 4 * (qDes - qr) + gyro.y;
        const cmd = clamp1(this.elevator + (Mreq - (Mb.y + effPitch * this.elevator)) / effPitch);
        pitchCmd = lerp(inp.pitch, cmd, b);
      }
      if (pDes !== null && Math.abs(effRoll) > 1e-3 * xx) {
        const Mreq = xx * 5 * (pDes - p) + gyro.x;
        const cmd = clamp1(this.aileron + (Mreq - (Mb.x + effRoll * this.aileron)) / effRoll);
        rollCmd = lerp(inp.roll, cmd, b);
      }
      if (rDes !== null && Math.abs(effYaw) > 1e-3 * zz) {
        const Mreq = zz * 2.5 * (rDes - r) + gyro.z;
        const cmd = clamp1(this.rudder + (Mreq - (Mb.z + effYaw * this.rudder)) / effYaw);
        yawCmd = lerp(inp.yaw, cmd, b);
      }
    }

    // Actuator dynamics.
    const rate = def.surfaceRate * h;
    this.elevator = approach(this.elevator, clamp1(pitchCmd), rate);
    this.aileron = approach(this.aileron, clamp1(rollCmd), rate);
    this.rudder = approach(this.rudder, clamp1(yawCmd), rate);

    // Control surface forces & moments with the updated surfaces.
    Mb.x += effRoll * this.aileron + qbar * S * aero.b * aero.Cldr * this.rudder;
    Mb.y += effPitch * this.elevator;
    Mb.z += effYaw * this.rudder + qbar * S * aero.b * aero.Cnda * this.aileron;
    Fb.y += qbarCtrl * S * aero.CYdr * this.rudder;
    Fb.z -= qbar * S * aero.CLde * this.elevator; // body z is down, lift is up

    // ---- Integrate ----------------------------------------------------------------------------------
    const Fworld = vadd(Fw, qrot(q, Fb));
    const acc = vscale(Fworld, 1 / def.mass);
    this.specificForce = qrotInv(q, vscale(vsub(Fworld, gravity), 1 / def.mass));
    this.vel = vmadd(this.vel, acc, h);
    this.pos = vmadd(this.pos, this.vel, h);

    const { xx, yy, zz, xz } = def.inertia;
    const wv = this.w;
    const Iw = { x: xx * wv.x - xz * wv.z, y: yy * wv.y, z: zz * wv.z - xz * wv.x };
    const rhs = vsub(Mb, vcross(wv, Iw));
    const [a, yyInv, c, d] = this.iInv;
    const wdot = { x: a * rhs.x + c * rhs.z, y: yyInv * rhs.y, z: c * rhs.x + d * rhs.z };
    this.w = vmadd(this.w, wdot, h);
    // Keep rates bounded so a wild spin cannot diverge numerically.
    this.w = { x: clamp(this.w.x, -12, 12), y: clamp(this.w.y, -8, 8), z: clamp(this.w.z, -8, 8) };
    this.q = qnorm(qmul(this.q, qrotvec(vscale(this.w, h))));

    // Propeller animation.
    this.propAngle = (this.propAngle + (this.rpm / 60) * 2 * Math.PI * h) % (Math.PI * 2);

    if (!visFinite(this.pos) || !visFinite(this.vel) || !Number.isFinite(this.q.w)) {
      this.pos = prev.pos;
      this.vel = v3();
      this.q = prev.q;
      this.w = v3();
      this.crash('Simulation error');
      return;
    }

    const gLoad = -this.specificForce.z / G0;
    if (Math.abs(gLoad) > def.maxG * 1.5 && !this.onGround) {
      this.crash(`Structural failure (${gLoad.toFixed(1)} g)`);
      return;
    }

    this.time += h;
    this.lastAlpha = alpha;
    this.lastBeta = beta;
    this.lastQbar = qbar;
    this.lastV = V;
    this.lastMach = mach;
    this.lastThrust = thrustTotal;
    this.lastAltitude = altitude;
    this.lastAgl = cgHeight;
    this.lastIas = (V * Math.sqrt(sigma)) / KT;
  }

  private crash(reason: string): void {
    this.crashed = reason;
    this.events.crash = reason;
    this.vel = v3();
    this.w = v3();
    this.n1 = 0;
    this.ab = 0;
  }

  telemetry(env: PhysEnv): Telemetry {
    const def = this.def;
    const q = this.q;
    const bx = qrot(q, { x: 1, y: 0, z: 0 });
    const upB = qrotInv(q, env.up);
    const pitch = Math.asin(clamp1(upB.x));
    const bank = Math.atan2(-upB.y, -upB.z);
    const heading = Math.atan2(vdot(bx, env.east), vdot(bx, env.north));
    const vUp = vdot(this.vel, env.up);
    const vHor = vsub(this.vel, vscale(env.up, vUp));
    const gs = vlen(vHor);
    const track = gs > 1 ? Math.atan2(vdot(vHor, env.east), vdot(vHor, env.north)) : heading;
    const vMag = vlen(this.vel);
    const inp = this.lastInputs;
    const restHeight = FlightModel.groundHeight(def);
    const stallMargin = def.aero.alphaStall + def.flaps.dAlphaStall * this.flap - 3 * DEG;
    const fi = inp ? clamp(inp.flapIndex, 0, def.flaps.positions.length - 1) : 0;
    return {
      ias: this.lastIas,
      tas: this.lastV,
      groundSpeed: gs,
      mach: this.lastMach,
      altitude: this.lastAltitude,
      agl: Math.max(0, this.lastAgl - restHeight),
      vs: vUp,
      heading: ((heading * RAD) % 360 + 360) % 360,
      track: ((track * RAD) % 360 + 360) % 360,
      pitch: pitch * RAD,
      bank: bank * RAD,
      alpha: this.lastAlpha * RAD,
      beta: this.lastBeta * RAD,
      gamma: vMag > 1 ? Math.asin(clamp1(vUp / vMag)) * RAD : 0,
      gLoad: -this.specificForce.z / G0,
      stallWarning: !this.onGround && this.lastV > 10 && (this.lastAlpha > stallMargin || this.stallFactor > 0.05),
      overspeed: this.lastIas > def.speeds.vne,
      onGround: this.onGround,
      throttle: this.lastThrottle,
      n1: this.n1,
      afterburner: this.ab,
      rpm: this.rpm,
      thrust: this.lastThrust,
      reverser: this.reverser,
      flapIndex: fi,
      flapPos: this.flap,
      gearPos: this.gearPos,
      spoilers: this.spoiler,
      brakes: inp ? inp.brakes : 0,
      parkingBrake: inp ? inp.parkingBrake : false,
      trim: inp ? inp.trim : 0,
      fbwActive: !!def.fbw && this.fbwEnabled && this.fbwBlend > 0.5,
      autothrottle: this.atActive,
    };
  }

  /** Dynamic pressure of the last step (Pa), used by effects and audio. */
  get dynamicPressure(): number {
    return this.lastQbar;
  }

  get stall(): number {
    return this.stallFactor;
  }
}
