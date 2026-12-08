import type { Telemetry } from '../sim/flightModel';
import type { AircraftDef, AutopilotState } from '../sim/types';
import type { ChatMessage } from '../net/multiplayer';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const FT = 3.28084;

export interface PlayerRow {
  callsign: string;
  aircraft: string;
  altFt: number;
  distNm: number;
  me?: boolean;
}

export class Hud {
  onChatSend: (text: string) => void = () => {};
  onApChange: () => void = () => {};
  private warningsKey = '';
  private lastWarnings: string[] = [];

  constructor(private ap: AutopilotState) {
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

    // Autopilot panel.
    $('ap-master').onclick = () => {
      ap.engaged = !ap.engaged;
      this.onApChange();
    };
    const steps: Record<string, number> = { speed: 5, heading: 5, altitude: 500, vs: 100 };
    document.querySelectorAll<HTMLElement>('.ap-row').forEach((row) => {
      const k = row.dataset.k!;
      const input = row.querySelector('input') as HTMLInputElement;
      const mode = row.querySelector('.ap-mode') as HTMLButtonElement;
      const setVal = (display: number) => {
        if (k === 'speed') ap.speed = Math.max(40, Math.min(900, Math.round(display)));
        if (k === 'heading') ap.heading = ((Math.round(display) % 360) + 360) % 360;
        if (k === 'altitude') ap.altitude = Math.max(0, display) / FT;
        if (k === 'vs') ap.vs = display / 196.85;
      };
      const getVal = () => (k === 'speed' ? ap.speed : k === 'heading' ? ap.heading : k === 'altitude' ? Math.round((ap.altitude * FT) / 100) * 100 : Math.round((ap.vs * 196.85) / 100) * 100);
      row.querySelector('.ap-dec')!.addEventListener('click', () => setVal(getVal() - steps[k]));
      row.querySelector('.ap-inc')!.addEventListener('click', () => setVal(getVal() + steps[k]));
      input.addEventListener('change', () => setVal(Number(input.value)));
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') input.blur();
      });
      mode.onclick = () => {
        const m = mode.dataset.mode as 'spdMode' | 'hdgMode' | 'altMode' | 'vsMode';
        ap[m] = !ap[m];
        if (m === 'vsMode' && ap.vsMode) ap.altMode = true;
      };
    });
  }

  toast(text: string, ms = 2200): void {
    const box = $('toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild?.remove();
    setTimeout(() => el.classList.add('fade'), ms);
    setTimeout(() => el.remove(), ms + 600);
  }

  chat(m: ChatMessage): void {
    const log = $('chat-log');
    const el = document.createElement('div');
    el.className = 'msg' + (m.sys ? ' sys' : '') + (m.self ? ' self' : '');
    if (m.from) {
      const b = document.createElement('b');
      b.textContent = `${m.from}: `;
      el.appendChild(b);
    }
    el.appendChild(document.createTextNode(m.text));
    log.appendChild(el);
    while (log.children.length > 80) log.firstChild?.remove();
    log.scrollTop = log.scrollHeight;
  }

  focusChat(): void {
    $<HTMLInputElement>('chat-input').focus();
  }

  setStatus(text: string, cls: string): void {
    const el = $('net-status');
    el.textContent = text;
    el.className = `pill ${cls}`;
  }

  setInfo(callsign: string, aircraft: string, camera: string): void {
    $('hud-callsign').textContent = callsign;
    $('hud-aircraft').textContent = aircraft;
    $('hud-camera').textContent = `📷 ${camera}`;
  }

  setFps(fps: number): void {
    $('hud-fps').textContent = `${Math.round(fps)} fps`;
  }

  update(t: Telemetry, def: AircraftDef, extra: { paused: boolean; mouseYoke: boolean }): void {
    // Engine panel.
    const thr = t.throttle;
    const thrBar = $('thr-bar');
    thrBar.style.width = `${Math.min(1, thr / (def.engine.afterburnerThrust ? 0.9 : 1)) * 100}%`;
    thrBar.classList.toggle('rev', t.reverser > 0.1);
    $('thr-ab').style.width = def.engine.afterburnerThrust ? `${Math.max(0, (thr - 0.9) / 0.1) * 10}%` : '0';
    $('thr-val').textContent = t.reverser > 0.1 ? 'REV' : t.afterburner > 0.05 ? 'A/B' : `${Math.round(thr * 100)}%`;
    if (def.engine.type === 'prop') {
      $('eng-label').textContent = 'RPM';
      $('eng-bar').style.width = `${(t.rpm / (def.engine.maxRpm ?? 2700)) * 100}%`;
      $('eng-val').textContent = String(Math.round(t.rpm / 10) * 10);
    } else {
      $('eng-label').textContent = 'N1';
      $('eng-bar').style.width = `${t.rpm}%`;
      $('eng-val').textContent = `${t.rpm.toFixed(0)}%`;
    }
    $('flaps-val').textContent = def.flaps.labels[t.flapIndex] ?? '—';
    const gear = $('gear-val');
    if (!def.retractableGear) {
      gear.textContent = 'FIXED';
      gear.className = 'gear-down';
    } else if (t.gearPos > 0.99) {
      gear.textContent = 'DOWN';
      gear.className = 'gear-down';
    } else if (t.gearPos < 0.01) {
      gear.textContent = 'UP';
      gear.className = 'gear-up';
    } else {
      gear.textContent = 'TRANSIT';
      gear.className = 'gear-transit';
    }
    $('trim-val').textContent = `${t.trim > 0 ? '+' : ''}${Math.round(t.trim * 100)}`;
    $('brake-val').textContent = t.parkingBrake ? 'PARK' : t.brakes > 0 ? 'ON' : 'OFF';
    $('spoiler-cell').classList.toggle('hidden', !def.hasSpoilers);
    $('spoiler-val').textContent = t.spoilers > 0.05 ? 'EXT' : 'RET';
    $('fbw-val').textContent = def.fbw ? (t.fbwActive ? 'NORM' : 'DIRECT') : '—';

    // Autopilot panel.
    const ap = this.ap;
    $('ap-master').classList.toggle('on', ap.engaged);
    document.querySelectorAll<HTMLElement>('.ap-row').forEach((row) => {
      const k = row.dataset.k!;
      const input = row.querySelector('input') as HTMLInputElement;
      const mode = row.querySelector('.ap-mode') as HTMLButtonElement;
      mode.classList.toggle('on', ap[mode.dataset.mode as 'spdMode'] && ap.engaged);
      if (document.activeElement !== input) {
        input.value = String(
          k === 'speed' ? ap.speed : k === 'heading' ? String(Math.round(ap.heading)).padStart(3, '0') : k === 'altitude' ? Math.round((ap.altitude * FT) / 100) * 100 : Math.round((ap.vs * 196.85) / 100) * 100,
        );
      }
    });

    // Warnings.
    const w: string[] = [];
    if (!t.onGround) {
      if (t.stallWarning) w.push('STALL');
      if (t.overspeed) w.push('OVERSPEED');
      const sink = -t.vs * 196.85;
      if (t.agl < 750 && sink > 1500 && sink > t.agl * FT * 1.4) w.push('PULL UP');
      else if (t.agl < 750 && sink > 1200) w.push('~SINK RATE');
      if (def.retractableGear && t.gearPos < 0.5 && t.agl < 150 && t.vs < -1 && t.ias < def.speeds.vref * 1.3) w.push('~GEAR');
      if (Math.abs(t.bank) > 60 && def.fbw === null && def.id !== 'aerobatic') w.push('~BANK ANGLE');
    }
    if (t.onGround && t.parkingBrake && t.throttle > 0.5) w.push('~PARKING BRAKE');
    if (extra.mouseYoke) w.push('~MOUSE YOKE');
    const key = w.join('|');
    if (key !== this.warningsKey) {
      this.warningsKey = key;
      this.lastWarnings = w;
      const box = $('warnings');
      box.innerHTML = '';
      for (const x of w) {
        const el = document.createElement('div');
        el.className = 'warning' + (x.startsWith('~') ? ' caution' : '');
        el.textContent = x.replace('~', '');
        box.appendChild(el);
      }
    }
    $('paused').classList.toggle('hidden', !extra.paused);
  }

  get warnings(): string[] {
    return this.lastWarnings;
  }

  showPlayers(show: boolean, rows: PlayerRow[]): void {
    const box = $('players');
    box.classList.toggle('hidden', !show);
    if (!show) return;
    $('players-count').textContent = `(${rows.length})`;
    const body = $('players-body');
    body.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.me) tr.className = 'me';
      for (const v of [r.callsign, r.aircraft, `${Math.round(r.altFt).toLocaleString()} ft`, r.me ? '—' : `${r.distNm.toFixed(1)} NM`]) {
        const td = document.createElement('td');
        td.textContent = v;
        tr.appendChild(td);
      }
      body.appendChild(tr);
    }
  }

  showCrash(reason: string | null): void {
    $('crash').classList.toggle('hidden', !reason);
    if (reason) $('crash-reason').textContent = reason;
  }
}
