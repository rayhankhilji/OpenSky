import type { JsbFlightModel } from '../sim/jsbFlightModel';
import type { ControlInputs } from '../sim/types';

const RAD = 180 / Math.PI;
const FT = 0.3048;

/** Game state the FlightGear property tree is built from, besides JSBSim itself. */
export interface FgPropContext {
  inputs: ControlInputs;
  /** True while the camera is in the cockpit. */
  internalView: () => boolean;
  /** Local solar time of day in seconds (for the panel clock). */
  localSeconds: () => number;
  /** Outside air temperature, °C. */
  temperatureC: () => number;
  /** 0..1 rain on the windscreen. */
  rain: () => number;
}

type Getter = () => number;

/**
 * Supplies FlightGear property paths (the ones the converted C172P model animates from) out of
 * JSBSim's state and the game's controls. Instruments get simple first-order lags like the real
 * gauges; unknown paths return undefined so the model's own defaults apply.
 */
export class FgPropertySource {
  private readonly map = new Map<string, Getter>();
  private t = 0;
  private vsi = 0;
  private turn = 0;
  private slip = 0;
  private hobbs = 0;
  private spin = [0, 0, 0];

  constructor(private readonly fm: JsbFlightModel, ctx: FgPropContext) {
    const j = (name: string) => () => fm.jsb.get(name);
    const deg = (name: string) => () => fm.jsb.get(name) * RAD;
    const inp = ctx.inputs;
    const one = () => 1;
    const zero = () => 0;
    const m: Record<string, Getter> = {
      '/sim/time/elapsed-sec': () => this.t,
      '/sim/current-view/internal': () => (ctx.internalView() ? 1 : 0),
      '/sim/model/c172p/local-time-seconds': () => ctx.localSeconds(),
      '/fdm/jsbsim/crash': () => (fm.crashed ? 1 : 0),
      '/engines/active-engine/crashed': () => (fm.crashed ? 1 : 0),

      // Flight controls and surfaces.
      '/surface-positions/rudder-pos-norm': j('fcs/rudder-pos-norm'),
      '/surface-positions/elevator-pos-norm': j('fcs/elevator-pos-norm'),
      '/surface-positions/left-aileron-pos-norm': j('fcs/left-aileron-pos-norm'),
      '/surface-positions/right-aileron-pos-norm': j('fcs/right-aileron-pos-norm'),
      '/surface-positions/flap-pos-norm': j('fcs/flap-pos-norm'),
      '/controls/flight/elevator-trim': () => inp.trim,
      '/controls/flight/rudder-trim': zero,
      '/sim/model/c172p/cockpit/yoke-aileron': () => inp.roll,
      '/sim/model/c172p/cockpit/yoke-aileron-abs': () => Math.abs(inp.roll),
      '/sim/model/c172p/cockpit/yoke-elevator': () => -inp.pitch,
      '/sim/model/c172p/cockpit/pedals-rudder': () => inp.yaw,
      '/sim/model/c172p/cockpit/flaps-lever': () => inp.flapIndex / 3,
      '/sim/model/c172p/cockpit/parking-lever': () => (inp.parkingBrake ? 1 : 0),
      '/controls/gear/brake-left': () => Math.max(inp.brakes, inp.parkingBrake ? 1 : 0),
      '/controls/gear/brake-right': () => Math.max(inp.brakes, inp.parkingBrake ? 1 : 0),
      '/controls/engines/current-engine/throttle': () => inp.throttle,
      '/controls/engines/current-engine/mixture': j('fcs/mixture-cmd-norm'),
      '/fdm/jsbsim/fcs/steer-pos-deg': () => fm.jsb.get('fcs/steer-pos-deg'),

      // Engine.
      '/engines/active-engine/rpm': () => fm.rpm,
      '/engines/active-engine/egt-norm': () => Math.min(1, Math.max(0, (fm.jsb.get('propulsion/engine/egt-degF') - 300) / 1350)),
      '/engines/engine/egt-bug-norm': () => 0.7,
      '/engines/active-engine/indicated-oil-final-temperature-degf': j('propulsion/engine/oil-temperature-degF'),
      '/engines/active-engine/indicated-oil-pressure-psi': j('propulsion/engine/oil-pressure-psi'),
      '/consumables/fuel/tank/indicated-level-gal_us': () => fm.jsb.get('propulsion/tank[0]/contents-lbs') / 6,
      '/consumables/fuel/tank[1]/indicated-level-gal_us': () => fm.jsb.get('propulsion/tank[1]/contents-lbs') / 6,
      '/systems/vacuum/suction-inhg': () => (fm.rpm > 500 ? 5 : fm.rpm / 100),
      '/systems/electrical/amps': () => (fm.rpm > 900 ? 2 : -8),
      '/systems/electrical/outputs/turn-coordinator': () => 24,
      '/instrumentation/low-voltage-led': () => (fm.rpm > 900 ? 0 : 1),

      // Flight instruments.
      '/fdm/jsbsim/velocities/vias-kts': j('velocities/vc-kts'),
      '/velocities/groundspeed-kt': () => fm.jsb.get('velocities/vg-fps') * FT * 1.943844,
      '/instrumentation/altimeter/indicated-altitude-ft': j('position/h-sl-ft'),
      '/instrumentation/altimeter/setting-inhg': () => 29.92,
      '/instrumentation/attitude-indicator/indicated-pitch-deg': deg('attitude/theta-rad'),
      '/instrumentation/attitude-indicator/indicated-roll-deg': deg('attitude/phi-rad'),
      '/instrumentation/attitude-indicator/horizon-offset-deg': zero,
      '/instrumentation/heading-indicator/indicated-heading-deg': deg('attitude/psi-rad'),
      '/instrumentation/heading-indicator/align-deg': zero,
      '/instrumentation/heading-indicator/caged-flag': zero,
      '/autopilot/settings/heading-bug-deg': deg('attitude/psi-rad'),
      '/instrumentation/magnetic-compass/indicated-heading-deg-final': deg('attitude/psi-rad'),
      '/instrumentation/magnetic-compass/pitch-deg': deg('attitude/theta-rad'),
      '/instrumentation/magnetic-compass/roll-deg': deg('attitude/phi-rad'),
      '/instrumentation/vertical-speed-indicator/indicated-speed-fpm-final': () => this.vsi,
      '/instrumentation/turn-indicator/indicated-turn-rate': () => this.turn,
      '/instrumentation/slip-skid-ball/indicated-slip-skid': () => this.slip,
      '/instrumentation/clock/lc2/indicated-hour': () => Math.floor(ctx.localSeconds() / 3600) % 24,
      '/instrumentation/clock/lc2/indicated-min': () => Math.floor(ctx.localSeconds() / 60) % 60,
      '/instrumentation/hobbs-meter/digits0': () => Math.floor(this.hobbs * 10) % 10,
      '/instrumentation/hobbs-meter/digits1': () => Math.floor(this.hobbs) % 10,
      '/instrumentation/hobbs-meter/digits2': () => Math.floor(this.hobbs / 10) % 10,
      '/instrumentation/hobbs-meter/digits3': () => 2,
      '/instrumentation/hobbs-meter/digits4': () => 1,

      // Gear.
      '/gear/gear/compression-norm': j('gear/unit[0]/compression-ft'),
      '/gear/gear[1]/compression-norm': j('gear/unit[1]/compression-ft'),
      '/gear/gear[2]/compression-norm': j('gear/unit[2]/compression-ft'),
      '/gear/gear/rollspeed-ms': () => fm.jsb.get('gear/unit[0]/wheel-speed-fps') * FT,
      '/gear/gear[1]/rollspeed-ms': () => fm.jsb.get('gear/unit[1]/wheel-speed-fps') * FT,
      '/gear/gear[2]/rollspeed-ms': () => fm.jsb.get('gear/unit[2]/wheel-speed-fps') * FT,
      '/fdm/jsbsim/gear/gear-spin-nose': () => this.spin[0],
      '/fdm/jsbsim/gear/gear-spin-left': () => this.spin[1],
      '/fdm/jsbsim/gear/gear-spin-right': () => this.spin[2],

      // Switches: a ready-to-fly aircraft with everything on.
      '/controls/switches/master-bat': one,
      '/controls/switches/master-alt': one,
      '/controls/switches/master-avionics': one,
      '/controls/switches/magnetos': () => 3,
      '/controls/switches/starter': zero,
      '/controls/anti-ice/pitot-heat': zero,
      '/instrumentation/clock/lc2/power': one,
      '/environment/temperature-degc': () => ctx.temperatureC(),
      '/environment/rain-norm': () => ctx.rain(),
      '/sim/model/c172p/cockpit/control-lock-visible': zero,
      '/sim/model/hide-yoke': zero,
      '/sim/model/hide-yoke-alpha': one,
      '/nasal/tutorial/loaded': zero,
    };
    for (const [k, v] of Object.entries(m)) this.map.set(k, v);
  }

  /** Advances the gauge lags; call once per frame after the flight model step. */
  update(dt: number): void {
    const fm = this.fm;
    this.t += dt;
    if (fm.rpm > 300) this.hobbs += dt / 3600;
    const k = (tau: number) => 1 - Math.exp(-dt / tau);
    // A real VSI lags several seconds; the turn coordinator and ball are near-instant.
    this.vsi += (fm.jsb.get('velocities/h-dot-fps') * 60 - this.vsi) * k(1.8);
    const turnRate = fm.jsb.get('velocities/psidot-rad_sec') * RAD / 3; // 1 = standard rate
    this.turn += (turnRate - this.turn) * k(0.4);
    const ay = fm.jsb.get('accelerations/a-pilot-y-ft_sec2');
    const az = -fm.jsb.get('accelerations/a-pilot-z-ft_sec2');
    const slip = az > 1 ? Math.max(-1, Math.min(1, (-ay / az) * 10)) : 0;
    this.slip += (slip - this.slip) * k(0.25);
    // Wheel rotation in degrees (contact radius ≈ 0.19 m).
    for (let i = 0; i < 3; i++) {
      const v = fm.jsb.get(`gear/unit[${i}]/wheel-speed-fps`) * FT;
      this.spin[i] = (this.spin[i] + (v * dt / 0.19) * RAD) % 360;
    }
  }

  get(path: string): number | undefined {
    const f = this.map.get(path);
    return f ? f() : undefined;
  }
}
