import { approach, clamp, clamp1 } from '../sim/math';
import { defaultInputs, type ControlInputs } from '../sim/types';

export type Action =
  | 'camera'
  | 'cockpit'
  | 'pause'
  | 'reset'
  | 'autopilot'
  | 'chat'
  | 'help'
  | 'menu'
  | 'mouseYoke'
  | 'smoke'
  | 'navRange'
  | 'gear'
  | 'flapsDown'
  | 'flapsUp'
  | 'spoilers'
  | 'parkingBrake'
  | 'players'
  | 'fbw'
  | 'sound'
  | 'instruments'
  | 'hideHud';

export interface ControlSettings {
  keyboardRate: number; // how fast keys deflect controls (per second)
  mouseSensitivity: number;
  invertPitch: boolean;
  deadzone: number;
}

const AXIS_KEYS = {
  pitchDown: ['ArrowUp', 'KeyW', 'Numpad8'],
  pitchUp: ['ArrowDown', 'KeyS', 'Numpad2'],
  rollLeft: ['ArrowLeft', 'KeyA', 'Numpad4'],
  rollRight: ['ArrowRight', 'KeyD', 'Numpad6'],
  yawLeft: ['KeyQ', 'Comma', 'Numpad0'],
  yawRight: ['KeyE', 'Period', 'NumpadEnter'],
  throttleUp: ['PageUp', 'Equal', 'NumpadAdd'],
  throttleDown: ['PageDown', 'Minus', 'NumpadSubtract'],
  brakes: ['Space'],
  trimUp: ['End'],
  trimDown: ['Home'],
};

const ACTION_KEYS: Record<string, Action> = {
  KeyC: 'camera',
  KeyV: 'cockpit',
  KeyP: 'pause',
  KeyR: 'reset',
  KeyZ: 'autopilot',
  KeyT: 'chat',
  Enter: 'chat',
  KeyH: 'help',
  Escape: 'menu',
  KeyM: 'mouseYoke',
  KeyK: 'smoke',
  KeyN: 'navRange',
  KeyG: 'gear',
  BracketRight: 'flapsDown',
  KeyF: 'flapsDown',
  BracketLeft: 'flapsUp',
  Slash: 'spoilers',
  KeyB: 'parkingBrake',
  KeyY: 'fbw',
  KeyU: 'sound',
  KeyI: 'instruments',
  F1: 'hideHud',
};

/** Digit keys 1..0 select camera views directly. */
const DIGITS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];

export class Controls {
  readonly inputs: ControlInputs = defaultInputs();
  settings: ControlSettings = { keyboardRate: 2.2, mouseSensitivity: 1, invertPitch: false, deadzone: 0.08 };
  mouseYoke = false;
  enabled = true;
  smoke = false;
  onAction: (a: Action, shift: boolean) => void = () => {};
  /** Digit 1..0 pressed: index 0..9. */
  onViewKey: (index: number) => void = () => {};
  gamepadName = '';

  private keys = new Set<string>();
  private mouse = { x: 0, y: 0 };
  private kbPitch = 0;
  private kbRoll = 0;
  private kbYaw = 0;
  private reverseHold = 0;
  private gpButtons: boolean[] = [];
  private lastGamepadThrottle: number | null = null;

  constructor(_target: HTMLElement) {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
    });
    window.addEventListener('gamepadconnected', (e) => {
      this.gamepadName = (e as GamepadEvent).gamepad.id;
    });
  }

  /** Whether typing in a text field should swallow keys. */
  private typing(): boolean {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }

  private keyDown(e: KeyboardEvent): void {
    if (this.typing()) {
      if (e.code === 'Escape') (document.activeElement as HTMLElement).blur();
      return;
    }
    if (!this.enabled && e.code !== 'Escape') return;
    const isAxis = Object.values(AXIS_KEYS).some((list) => list.includes(e.code));
    if (isAxis || e.code === 'Tab') e.preventDefault();
    if (e.repeat && !isAxis) return;
    this.keys.add(e.code);
    if (e.code === 'Tab') {
      this.onAction('players', e.shiftKey);
      return;
    }
    const digit = DIGITS.indexOf(e.code);
    if (digit >= 0 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      this.onViewKey(digit);
      return;
    }
    let action = ACTION_KEYS[e.code];
    if (e.code === 'KeyF' && e.shiftKey) action = 'flapsUp';
    if (action) {
      if (action === 'chat' || action === 'menu' || action === 'help' || action === 'hideHud') e.preventDefault();
      this.onAction(action, e.shiftKey);
      this.applyAction(action);
    }
  }

  private applyAction(a: Action): void {
    const inp = this.inputs;
    switch (a) {
      case 'gear':
        inp.gearDown = !inp.gearDown;
        break;
      case 'flapsDown':
        inp.flapIndex++;
        break;
      case 'flapsUp':
        inp.flapIndex = Math.max(0, inp.flapIndex - 1);
        break;
      case 'spoilers':
        inp.spoilers = inp.spoilers > 0 ? 0 : 1;
        break;
      case 'parkingBrake':
        inp.parkingBrake = !inp.parkingBrake;
        break;
      case 'mouseYoke':
        this.mouseYoke = !this.mouseYoke;
        break;
      case 'smoke':
        this.smoke = !this.smoke;
        break;
    }
  }

  isHeld(codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  update(dt: number, maxFlapIndex: number, onGround: boolean, inMenu: boolean): void {
    const inp = this.inputs;
    if (!this.enabled || inMenu) {
      this.keys.clear();
    }
    const rate = this.settings.keyboardRate;
    const axis = (neg: string[], pos: string[], cur: number) => {
      const n = this.isHeld(neg), p = this.isHeld(pos);
      const target = (p ? 1 : 0) - (n ? 1 : 0);
      if (target === 0) return approach(cur, 0, rate * 1.8 * dt);
      // Reversing direction snaps through centre quickly.
      if (Math.sign(cur) !== target && cur !== 0) return approach(cur, 0, rate * 3 * dt);
      return approach(cur, target, rate * dt);
    };
    this.kbPitch = axis(AXIS_KEYS.pitchDown, AXIS_KEYS.pitchUp, this.kbPitch);
    this.kbRoll = axis(AXIS_KEYS.rollLeft, AXIS_KEYS.rollRight, this.kbRoll);
    this.kbYaw = axis(AXIS_KEYS.yawLeft, AXIS_KEYS.yawRight, this.kbYaw);

    let pitch = this.kbPitch;
    let roll = this.kbRoll;
    let yaw = this.kbYaw;

    if (this.mouseYoke && !inMenu) {
      const w = window.innerWidth, h = window.innerHeight;
      const s = this.settings.mouseSensitivity;
      const mx = clamp1(((this.mouse.x - w / 2) / (Math.min(w, h) * 0.38)) * s);
      const my = clamp1(((this.mouse.y - h / 2) / (Math.min(w, h) * 0.38)) * s);
      const expo = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 1.6);
      if (Math.abs(this.kbRoll) < 0.01) roll = expo(mx);
      if (Math.abs(this.kbPitch) < 0.01) pitch = expo(my);
    }

    // Throttle.
    const thrUp = this.isHeld(AXIS_KEYS.throttleUp);
    const thrDown = this.isHeld(AXIS_KEYS.throttleDown);
    if (thrUp) {
      inp.throttle = clamp(inp.throttle + 0.45 * dt, 0, 1);
      inp.reverse = false;
      this.reverseHold = 0;
    }
    if (thrDown) {
      if (inp.throttle <= 0 && onGround) {
        this.reverseHold += dt;
        if (this.reverseHold > 0.35) inp.reverse = true;
      }
      inp.throttle = clamp(inp.throttle - 0.45 * dt, 0, 1);
    } else {
      this.reverseHold = 0;
    }
    if (!onGround) inp.reverse = false;

    // Trim.
    if (this.isHeld(AXIS_KEYS.trimUp)) inp.trim = clamp(inp.trim + 0.25 * dt, -1, 1);
    if (this.isHeld(AXIS_KEYS.trimDown)) inp.trim = clamp(inp.trim - 0.25 * dt, -1, 1);

    let brakes = this.isHeld(AXIS_KEYS.brakes) ? 1 : 0;

    // Gamepad / joystick.
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp || !gp.connected) continue;
      this.gamepadName = gp.id;
      const d = clamp(this.settings.deadzone, 0, 0.5);
      const dz = (v: number) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
      const expo = (v: number) => Math.sign(v) * (0.35 * Math.abs(v) + 0.65 * v * v);
      const ax = gp.axes;
      const gRoll = expo(dz(ax[0] ?? 0));
      const gPitch = expo(dz(ax[1] ?? 0));
      if (Math.abs(gRoll) > 0) roll = gRoll;
      if (Math.abs(gPitch) > 0) pitch = gPitch;
      const btn = (i: number) => gp.buttons[i]?.pressed ?? false;
      const val = (i: number) => gp.buttons[i]?.value ?? 0;
      if (gp.mapping === 'standard') {
        const gYaw = expo(dz(ax[2] ?? 0));
        if (Math.abs(gYaw) > 0) yaw = gYaw;
        inp.throttle = clamp(inp.throttle + (val(7) - val(6)) * 0.5 * dt, 0, 1);
        if (btn(1)) brakes = 1;
        const edge = (i: number, a: Action) => {
          const p = btn(i);
          if (p && !this.gpButtons[i]) {
            this.onAction(a, false);
            this.applyAction(a);
          }
          this.gpButtons[i] = p;
        };
        edge(0, 'gear');
        edge(3, 'flapsDown');
        edge(2, 'flapsUp');
        edge(4, 'camera');
        edge(5, 'spoilers');
        edge(8, 'reset');
        edge(9, 'pause');
        if (btn(12)) inp.trim = clamp(inp.trim - 0.25 * dt, -1, 1);
        if (btn(13)) inp.trim = clamp(inp.trim + 0.25 * dt, -1, 1);
      } else if (ax.length >= 3) {
        // Typical HOTAS/joystick: axis 2 throttle (absolute), axis 5 or 3 twist rudder.
        const thr = clamp((1 - (ax[2] ?? 1)) / 2, 0, 1);
        if (this.lastGamepadThrottle === null || Math.abs(thr - this.lastGamepadThrottle) > 0.01) {
          inp.throttle = thr;
          this.lastGamepadThrottle = thr;
        }
        const tw = dz(ax[5] ?? ax[3] ?? 0);
        if (Math.abs(tw) > 0) yaw = tw;
        if (btn(0)) brakes = 1;
      }
    }

    if (this.settings.invertPitch) pitch = -pitch;
    inp.pitch = clamp1(pitch);
    inp.roll = clamp1(roll);
    inp.yaw = clamp1(yaw);
    inp.brakes = brakes;
    inp.flapIndex = clamp(inp.flapIndex, 0, maxFlapIndex);
  }

  setThrottle(v: number): void {
    this.inputs.throttle = clamp(v, 0, 1);
  }
}
