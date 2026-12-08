import type { ChatMessage } from '../net/multiplayer';
import { CAMERA_KEYS, CAMERA_LABELS, CAMERA_MODES, type CameraMode } from '../render/camera';
import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';
import type { InterfaceSettings } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FT = 3.28084;
const FPM = 196.85;

export interface PlayerRow {
  callsign: string;
  aircraft: string;
  altFt: number;
  distNm: number;
  me?: boolean;
}

export type Tool = 'camera' | 'pfd' | 'nd' | 'ap' | 'players' | 'chat' | 'help' | 'menu';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

const fmt = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Everything drawn over the 3D view while flying. */
export class Hud {
  onChatSend: (text: string) => void = () => {};
  onApChange: () => void = () => {};
  onTool: (t: Tool) => void = () => {};
  onCamera: (m: CameraMode) => void = () => {};
  units: InterfaceSettings['units'] = 'aviation';

  private warningsKey = '';
  private lastWarnings: string[] = [];
  private fields: Record<string, { root: HTMLElement; v: HTMLElement }> = {};
  private sys: Record<string, HTMLElement> = {};
  private idleTimer = 0;
  private chatOpen = false;

  constructor(private ap: AutopilotState) {
    this.buildDataStrip();
    this.buildSystems();
    this.buildFcu();
    this.buildCameraMenu();
    this.bindChat();

    document.querySelectorAll<HTMLButtonElement>('#toolbar button').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        this.onTool(b.dataset.tool as Tool);
      };
    });
    // Close popovers when clicking elsewhere.
    window.addEventListener('pointerdown', (e) => {
      const m = $('camera-menu');
      if (!m.classList.contains('hidden') && !m.contains(e.target as Node)) m.classList.add('hidden');
    });
    // Fade the chrome when the mouse is idle in flight.
    const wake = () => {
      document.body.classList.remove('idle');
      clearTimeout(this.idleTimer);
      this.idleTimer = window.setTimeout(() => document.body.classList.add('idle'), 3500);
    };
    window.addEventListener('pointermove', wake);
    wake();
  }

  // ---------------------------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------------------------

  private buildDataStrip(): void {
    const strip = $('datastrip');
    strip.innerHTML = '';
    const defs: [string, string, boolean?][] = [
      ['ias', 'IAS'],
      ['gs', 'GS', true],
      ['alt', 'ALT'],
      ['vs', 'V/S'],
      ['hdg', 'HDG'],
      ['agl', 'RA', true],
      ['g', 'G', true],
      ['mach', 'MACH', true],
    ];
    for (const [k, label, opt] of defs) {
      const root = el('div', 'df' + (opt ? ' opt' : ''));
      root.appendChild(el('label', '', label));
      const v = el('div', 'v');
      root.appendChild(v);
      strip.appendChild(root);
      this.fields[k] = { root, v };
    }
  }

  private buildSystems(): void {
    const box = $('systems');
    box.innerHTML = `
      <div class="sys thr"><div class="sys-head"><label>Throttle</label><span class="v" data-s="thr">0%</span></div><div class="thr-track"><div class="thr-fill" data-s="thrbar"></div></div></div>
      <div class="sys"><label data-s="englabel">RPM</label><span class="v" data-s="eng">0</span></div>
      <div class="sys"><div class="sys-head"><label>Flaps</label><span class="v" data-s="flaps">UP</span></div><div class="pips" data-s="flappips"></div></div>
      <div class="sys" data-s="gearbox"><label>Gear</label><span class="v" data-s="geartext"></span><div class="gear-lights" data-s="gear"><i></i><i></i><i></i></div></div>
      <div class="sys" data-s="splrbox"><label>Spoilers</label><span class="v" data-s="splr">RET</span></div>
      <div class="sys"><label>Brakes</label><span class="v" data-s="brk">OFF</span></div>
      <div class="sys"><label>Trim</label><span class="v" data-s="trim">0</span></div>
      <div class="sys"><label>Autoflight</label><div class="ann" data-s="ann"><span>AP</span><span>A/THR</span><span>HDG</span><span>ALT</span><span>V/S</span></div></div>`;
    box.querySelectorAll<HTMLElement>('[data-s]').forEach((e) => (this.sys[e.dataset.s!] = e));
  }

  private buildFcu(): void {
    const fcu = $('fcu');
    fcu.innerHTML = '';
    const master = el('button', 'fcu-btn', 'AP');
    master.id = 'ap-master';
    master.title = 'Autopilot master (Z)';
    master.onclick = () => {
      this.ap.engaged = !this.ap.engaged;
      this.onApChange();
    };
    fcu.appendChild(master);
    const rows: { k: 'speed' | 'heading' | 'altitude' | 'vs'; mode: 'spdMode' | 'hdgMode' | 'altMode' | 'vsMode'; label: string; step: number }[] = [
      { k: 'speed', mode: 'spdMode', label: 'SPD', step: 5 },
      { k: 'heading', mode: 'hdgMode', label: 'HDG', step: 5 },
      { k: 'altitude', mode: 'altMode', label: 'ALT', step: 500 },
      { k: 'vs', mode: 'vsMode', label: 'V/S', step: 100 },
    ];
    const ap = this.ap;
    for (const r of rows) {
      const g = el('div', 'fcu-group');
      g.dataset.k = r.k;
      const mode = el('button', 'fcu-mode', r.label);
      mode.dataset.mode = r.mode;
      mode.title = `${r.label} hold`;
      const dec = el('button', 'fcu-step', '−');
      const input = el('input', 'fcu-val');
      input.type = 'number';
      const inc = el('button', 'fcu-step', '+');
      const getVal = () =>
        r.k === 'speed' ? ap.speed : r.k === 'heading' ? ap.heading : r.k === 'altitude' ? Math.round((ap.altitude * FT) / 100) * 100 : Math.round((ap.vs * FPM) / 100) * 100;
      const setVal = (display: number) => {
        if (r.k === 'speed') ap.speed = Math.max(40, Math.min(900, Math.round(display)));
        if (r.k === 'heading') ap.heading = ((Math.round(display) % 360) + 360) % 360;
        if (r.k === 'altitude') ap.altitude = Math.max(0, Math.min(60000, display)) / FT;
        if (r.k === 'vs') ap.vs = Math.max(-8000, Math.min(8000, display)) / FPM;
      };
      let hold = 0;
      const repeat = (sign: number) => {
        setVal(getVal() + sign * r.step);
        hold = window.setTimeout(() => {
          hold = window.setInterval(() => setVal(getVal() + sign * r.step), 70);
        }, 380);
      };
      const stop = () => {
        clearTimeout(hold);
        clearInterval(hold);
      };
      dec.onpointerdown = () => repeat(-1);
      inc.onpointerdown = () => repeat(1);
      for (const b of [dec, inc]) {
        b.onpointerup = stop;
        b.onpointerleave = stop;
      }
      input.addEventListener('change', () => setVal(Number(input.value)));
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' || e.key === 'Escape') input.blur();
      });
      input.addEventListener('wheel', (e) => {
        e.preventDefault();
        setVal(getVal() - Math.sign(e.deltaY) * r.step);
      });
      mode.onclick = () => {
        ap[r.mode] = !ap[r.mode];
        if (r.mode === 'vsMode' && ap.vsMode) ap.altMode = true;
        if (!ap.engaged) {
          ap.engaged = true;
          this.onApChange();
        }
      };
      g.append(mode, dec, input, inc);
      fcu.appendChild(g);
    }
    const close = el('button', 'icon-btn fcu-close', '<svg><use href="#i-close"/></svg>');
    close.title = 'Hide autopilot panel';
    close.onclick = () => this.onTool('ap');
    fcu.appendChild(close);
  }

  private buildCameraMenu(): void {
    const m = $('camera-menu');
    m.innerHTML = '';
    for (const mode of CAMERA_MODES) {
      const b = el('button', 'cam-item', `<span>${CAMERA_LABELS[mode]}</span><kbd>${CAMERA_KEYS[mode] ?? ''}</kbd>`);
      b.dataset.mode = mode;
      b.onclick = () => {
        this.onCamera(mode);
        m.classList.add('hidden');
      };
      m.appendChild(b);
    }
  }

  toggleCameraMenu(): void {
    $('camera-menu').classList.toggle('hidden');
  }

  private bindChat(): void {
    const input = $<HTMLInputElement>('chat-input');
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const t = input.value.trim();
        if (t) this.onChatSend(t);
        input.value = '';
        input.blur();
      } else if (e.key === 'Escape') {
        input.value = '';
        input.blur();
      }
    });
    input.addEventListener('focus', () => this.setChatOpen(true));
    input.addEventListener('blur', () => this.setChatOpen(false));
  }

  private setChatOpen(open: boolean): void {
    this.chatOpen = open;
    $('chat').classList.toggle('open', open);
  }

  // ---------------------------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------------------------

  toast(text: string, ms = 2400): void {
    const box = $('toasts');
    const t = el('div', 'toast');
    t.textContent = text;
    box.appendChild(t);
    while (box.children.length > 3) box.firstChild?.remove();
    setTimeout(() => t.classList.add('fade'), ms);
    setTimeout(() => t.remove(), ms + 600);
  }

  chat(m: ChatMessage): void {
    const log = $('chat-log');
    const e = el('div', 'msg' + (m.sys ? ' sys' : '') + (m.self ? ' self' : ''));
    if (m.from) {
      const b = el('b');
      b.textContent = `${m.from}  `;
      e.appendChild(b);
    }
    e.appendChild(document.createTextNode(m.text));
    log.appendChild(e);
    while (log.children.length > 60) log.firstChild?.remove();
    setTimeout(() => e.classList.add('old'), 14000);
  }

  focusChat(): void {
    $<HTMLInputElement>('chat-input').focus();
  }

  get chatFocused(): boolean {
    return this.chatOpen;
  }

  setStatus(text: string, cls: string): void {
    const e = $('net-status');
    e.className = `net ${cls}`;
    e.querySelector('span')!.textContent = text;
  }

  setInfo(callsign: string, aircraft: string): void {
    $('hud-callsign').textContent = callsign;
    $('hud-aircraft').textContent = aircraft;
  }

  setCamera(mode: CameraMode): void {
    $('tool-camera-label').textContent = CAMERA_LABELS[mode];
    document.querySelectorAll<HTMLElement>('.cam-item').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  }

  setToolState(tool: Tool, on: boolean): void {
    document.querySelector(`#toolbar button[data-tool='${tool}']`)?.classList.toggle('on', on);
  }

  setFps(fps: number | null): void {
    const e = $('fps');
    e.classList.toggle('hidden', fps === null);
    if (fps !== null) e.textContent = `${Math.round(fps)} FPS`;
  }

  /** Apply interface visibility settings. */
  applyInterface(ui: InterfaceSettings, apPanel: boolean): void {
    const b = document.body.classList;
    b.toggle('no-strip', !ui.dataStrip);
    b.toggle('no-systems', !ui.systemsBar);
    b.toggle('no-pfd', !ui.pfd);
    b.toggle('no-nd', !ui.nd);
    b.toggle('no-chat', !ui.chat);
    b.toggle('clean-cockpit', ui.cleanCockpit);
    document.documentElement.style.setProperty('--hud-scale', String(ui.hudScale));
    $('fcu').classList.toggle('hidden', !apPanel);
    this.units = ui.units;
    this.setToolState('pfd', ui.pfd);
    this.setToolState('nd', ui.nd);
    this.setToolState('chat', ui.chat);
    this.setToolState('ap', apPanel);
  }

  // ---------------------------------------------------------------------------------------------
  // Per-frame
  // ---------------------------------------------------------------------------------------------

  update(t: Telemetry, def: AircraftDef, extra: { paused: boolean; mouseYoke: boolean }): void {
    this.updateStrip(t, def);
    this.updateSystems(t, def);
    this.updateFcu();
    this.updateWarnings(t, def, extra.mouseYoke);
    $('paused').classList.toggle('hidden', !extra.paused);
  }

  private set(k: string, html: string, cls = ''): void {
    const f = this.fields[k];
    if (f.v.innerHTML !== html) f.v.innerHTML = html;
    const c = 'df' + (f.root.classList.contains('opt') ? ' opt' : '') + (cls ? ' ' + cls : '');
    if (f.root.className !== c) f.root.className = c;
  }

  private updateStrip(t: Telemetry, def: AircraftDef): void {
    const metric = this.units === 'metric';
    const spd = (kt: number) => (metric ? `${fmt(kt * 1.852)}<small>km/h</small>` : `${fmt(kt)}<small>kt</small>`);
    this.set('ias', spd(t.ias), t.overspeed ? 'alert' : t.stallWarning ? 'alert' : '');
    this.set('gs', spd(t.groundSpeed / 0.514444));
    this.set('alt', metric ? `${fmt(t.altitude)}<small>m</small>` : `${fmt(Math.round((t.altitude * FT) / 10) * 10)}<small>ft</small>`);
    const vs = metric ? `${t.vs >= 0 ? '+' : ''}${fmt(t.vs, 1)}<small>m/s</small>` : `${t.vs * FPM >= 0 ? '+' : ''}${fmt(Math.round((t.vs * FPM) / 10) * 10)}<small>fpm</small>`;
    this.set('vs', vs, t.vs * FPM < -2000 && t.agl < 600 ? 'warn' : '');
    this.set('hdg', `${String(Math.round(t.heading) % 360).padStart(3, '0')}°`);
    const showRa = t.agl * FT < 2500 && !t.onGround;
    this.fields.agl.root.classList.toggle('hidden', !showRa);
    if (showRa) this.set('agl', metric ? `${fmt(t.agl)}<small>m</small>` : `${fmt(t.agl * FT)}<small>ft</small>`);
    this.set('g', `${t.gLoad.toFixed(1)}`, Math.abs(t.gLoad) > def.maxG * 0.85 ? 'warn' : '');
    const showMach = def.engine.type === 'jet';
    this.fields.mach.root.classList.toggle('hidden', !showMach);
    if (showMach) this.set('mach', t.mach.toFixed(2).replace(/^0/, ''));
  }

  private updateSystems(t: Telemetry, def: AircraftDef): void {
    const s = this.sys;
    const ab = !!def.engine.afterburnerThrust;
    const rev = t.reverser > 0.1;
    const thrText = rev ? 'REV' : t.afterburner > 0.05 ? 'AB' : `${Math.round(t.throttle * 100)}%`;
    if (s.thr.textContent !== thrText) s.thr.textContent = thrText;
    s.thrbar.style.width = `${Math.min(1, t.throttle) * 100}%`;
    s.thrbar.className = 'thr-fill' + (rev ? ' rev' : ab && t.afterburner > 0.05 ? ' ab' : '');
    if (def.engine.type === 'prop') {
      s.englabel.textContent = 'RPM';
      s.eng.textContent = fmt(Math.round(t.rpm / 10) * 10);
    } else {
      s.englabel.textContent = 'N1';
      s.eng.textContent = `${t.rpm.toFixed(1)}%`;
    }
    s.flaps.textContent = def.flaps.labels[t.flapIndex] ?? '—';
    const n = def.flaps.positions.length - 1;
    if (s.flappips.childElementCount !== n) s.flappips.innerHTML = '<i></i>'.repeat(n);
    Array.from(s.flappips.children).forEach((p, i) => p.classList.toggle('on', i < t.flapIndex));
    if (!def.retractableGear) {
      s.geartext.textContent = 'Fixed';
      s.gear.classList.add('hidden');
      s.geartext.classList.remove('hidden');
    } else {
      s.geartext.classList.add('hidden');
      s.gear.classList.remove('hidden');
      s.gear.className = 'gear-lights' + (t.gearPos > 0.99 ? ' down' : t.gearPos > 0.01 ? ' transit' : '');
    }
    s.splrbox.classList.toggle('hidden', !def.hasSpoilers);
    s.splr.textContent = t.spoilers > 0.05 ? 'EXT' : 'RET';
    s.splr.className = 'v' + (t.spoilers > 0.05 ? ' on' : '');
    s.brk.textContent = t.parkingBrake ? 'PARK' : t.brakes > 0.05 ? 'ON' : 'OFF';
    s.brk.className = 'v' + (t.parkingBrake || t.brakes > 0.05 ? ' on' : '');
    s.trim.textContent = `${t.trim > 0.005 ? '+' : ''}${Math.round(t.trim * 100)}`;
    const ap = this.ap;
    const on = [ap.engaged, ap.engaged && ap.spdMode, ap.engaged && ap.hdgMode, ap.engaged && ap.altMode, ap.engaged && ap.vsMode];
    Array.from(s.ann.children).forEach((c, i) => c.classList.toggle('on', on[i]));
  }

  private updateFcu(): void {
    if ($('fcu').classList.contains('hidden')) return;
    const ap = this.ap;
    $('ap-master').classList.toggle('on', ap.engaged);
    document.querySelectorAll<HTMLElement>('#fcu .fcu-group').forEach((g) => {
      const k = g.dataset.k!;
      const input = g.querySelector('input') as HTMLInputElement;
      const mode = g.querySelector('.fcu-mode') as HTMLButtonElement;
      mode.classList.toggle('on', ap.engaged && ap[mode.dataset.mode as 'spdMode']);
      if (document.activeElement !== input) {
        const v =
          k === 'speed' ? String(ap.speed) : k === 'heading' ? String(Math.round(ap.heading)).padStart(3, '0') : k === 'altitude' ? String(Math.round((ap.altitude * FT) / 100) * 100) : String(Math.round((ap.vs * FPM) / 100) * 100);
        if (input.value !== v) input.value = v;
      }
    });
  }

  private updateWarnings(t: Telemetry, def: AircraftDef, mouseYoke: boolean): void {
    const w: string[] = [];
    if (!t.onGround) {
      if (t.stallWarning) w.push('STALL');
      if (t.overspeed) w.push('OVERSPEED');
      const sink = -t.vs * FPM;
      if (t.agl < 750 && sink > 1500 && sink > t.agl * FT * 1.4) w.push('PULL UP');
      else if (t.agl < 750 && sink > 1200) w.push('~SINK RATE');
      if (def.retractableGear && t.gearPos < 0.5 && t.agl < 150 && t.vs < -1 && t.ias < def.speeds.vref * 1.3) w.push('~GEAR');
      if (Math.abs(t.bank) > 60 && def.fbw === null && def.id !== 'aerobatic') w.push('~BANK ANGLE');
    }
    if (t.onGround && t.parkingBrake && t.throttle > 0.5) w.push('~PARKING BRAKE');
    if (mouseYoke) w.push('~MOUSE YOKE');
    const key = w.join('|');
    if (key === this.warningsKey) return;
    this.warningsKey = key;
    this.lastWarnings = w;
    const box = $('warnings');
    box.innerHTML = '';
    for (const x of w) {
      const caution = x.startsWith('~');
      const e = el('div', 'warning' + (caution ? ' caution' : ''), caution ? '' : '<svg><use href="#i-warn"/></svg>');
      e.appendChild(document.createTextNode(x.replace('~', '')));
      box.appendChild(e);
    }
  }

  get warnings(): string[] {
    return this.lastWarnings;
  }

  showPlayers(show: boolean, rows: PlayerRow[]): void {
    const box = $('players');
    box.classList.toggle('hidden', !show);
    this.setToolState('players', show);
    if (!show) return;
    $('players-count').textContent = `${rows.length} flying`;
    const body = $('players-body');
    body.innerHTML = '';
    for (const r of rows) {
      const tr = el('tr', r.me ? 'me' : '');
      const cells = [r.callsign + (r.me ? ' (you)' : ''), r.aircraft, `${fmt(Math.round(r.altFt / 10) * 10)} ft`, r.me ? '—' : `${r.distNm.toFixed(1)} NM`];
      cells.forEach((v, i) => {
        const td = el('td', i >= 2 ? 'num' : '');
        td.textContent = v;
        tr.appendChild(td);
      });
      body.appendChild(tr);
    }
  }

  showCrash(reason: string | null): void {
    $('crash').classList.toggle('hidden', !reason);
    if (reason) $('crash-reason').textContent = reason;
  }
}
