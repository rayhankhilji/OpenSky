import { PROTOCOL_VERSION } from '../config';
import { qnorm, qslerp, vlen, vsub, type Quat, type V3 } from '../sim/math';

export interface PlayerInfo {
  id: number;
  callsign: string;
  aircraft: string;
  livery: string;
}

/** Wire format of an aircraft state (20 numbers). */
export interface NetState {
  pos: V3;
  q: Quat;
  vel: V3;
  elevator: number;
  aileron: number;
  rudder: number;
  flap: number;
  gearPos: number;
  spoiler: number;
  power: number;
  rpm: number;
  afterburner: number;
  smoke: boolean;
}

export function encodeState(s: NetState): number[] {
  const r = (v: number, d: number) => Math.round(v * d) / d;
  return [
    r(s.pos.x, 100), r(s.pos.y, 100), r(s.pos.z, 100),
    r(s.q.w, 1e5), r(s.q.x, 1e5), r(s.q.y, 1e5), r(s.q.z, 1e5),
    r(s.vel.x, 100), r(s.vel.y, 100), r(s.vel.z, 100),
    r(s.elevator, 100), r(s.aileron, 100), r(s.rudder, 100), r(s.flap, 100), r(s.gearPos, 100), r(s.spoiler, 100),
    r(s.power, 100), Math.round(s.rpm), r(s.afterburner, 100), s.smoke ? 1 : 0,
  ];
}

export function decodeState(d: number[], o = 0): NetState {
  return {
    pos: { x: d[o], y: d[o + 1], z: d[o + 2] },
    q: qnorm({ w: d[o + 3], x: d[o + 4], y: d[o + 5], z: d[o + 6] }),
    vel: { x: d[o + 7], y: d[o + 8], z: d[o + 9] },
    elevator: d[o + 10],
    aileron: d[o + 11],
    rudder: d[o + 12],
    flap: d[o + 13],
    gearPos: d[o + 14],
    spoiler: d[o + 15],
    power: d[o + 16],
    rpm: d[o + 17],
    afterburner: d[o + 18],
    smoke: d[o + 19] > 0.5,
  };
}

interface Snapshot {
  t: number; // estimated sender time (local clock, ms)
  s: NetState;
}

/** Interpolation delay bounds (ms). The delay adapts per player to the spacing of their updates. */
const MIN_DELAY = 150;
const MAX_DELAY = 3000;
/** Delay = DELAY_FACTOR x median update interval + DELAY_MARGIN (jitter allowance). */
const DELAY_FACTOR = 1.6;
const DELAY_MARGIN = 60;
/** How fast the playback delay may change: 0.25 = remote playback runs at 75-125 % speed while adapting. */
const DELAY_SLEW = 0.25;

export class RemotePlayer {
  info: PlayerInfo;
  snaps: Snapshot[] = [];
  lastSeen = 0;
  propAngle = 0;
  /** Current playback delay behind the sender (ms) and the value it is easing towards. */
  delay = 1000;
  targetDelay = 1000;
  private intervals: number[] = [];
  private delayKnown = false;
  private lastSample = 0;

  constructor(info: PlayerInfo) {
    this.info = info;
  }

  /** Add a snapshot stamped with the estimated local send time; updates the adaptive delay. */
  push(t: number, s: NetState): boolean {
    const last = this.snaps[this.snaps.length - 1];
    if (last && t <= last.t) return false;
    if (last) {
      const dt = t - last.t;
      if (dt < 10_000) {
        this.intervals.push(dt);
        if (this.intervals.length > 9) this.intervals.shift();
        const sorted = [...this.intervals].sort((a, b) => a - b);
        const median = sorted[sorted.length >> 1];
        this.targetDelay = Math.min(MAX_DELAY, Math.max(MIN_DELAY, median * DELAY_FACTOR + DELAY_MARGIN));
        if (!this.delayKnown) {
          this.delay = this.targetDelay;
          this.delayKnown = true;
        }
      }
    }
    // Teleports (respawn) reset the buffer instead of interpolating across the globe.
    if (last && vlen(vsub(s.pos, last.s.pos)) > 5000) this.snaps = [];
    this.snaps.push({ t, s });
    while (this.snaps.length > 30) this.snaps.shift();
    return true;
  }

  /** Newest known position (ECEF), or null. */
  latestPos(): V3 | null {
    return this.snaps.length ? this.snaps[this.snaps.length - 1].s.pos : null;
  }

  /**
   * Interpolated state for local time `now` (ms, performance.now()). The player's own adaptive delay is
   * applied here. Uses cubic Hermite on position with velocities.
   */
  sample(now: number): NetState | null {
    if (this.lastSample) {
      const step = Math.min(250, Math.max(0, now - this.lastSample)) * DELAY_SLEW;
      this.delay += Math.max(-step, Math.min(step, this.targetDelay - this.delay));
    }
    this.lastSample = now;
    const t = now - this.delay;
    const s = this.snaps;
    if (!s.length) return null;
    if (t <= s[0].t) return s[0].s;
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (t >= a.t && t <= b.t) {
        const dt = (b.t - a.t) / 1000;
        const u = (t - a.t) / (b.t - a.t);
        const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
        const comp = (k: 'x' | 'y' | 'z') => h00 * a.s.pos[k] + h10 * dt * a.s.vel[k] + h01 * b.s.pos[k] + h11 * dt * b.s.vel[k];
        const l = (x: number, y: number) => x + (y - x) * u;
        return {
          ...b.s,
          pos: { x: comp('x'), y: comp('y'), z: comp('z') },
          q: qslerp(a.s.q, b.s.q, u),
          vel: { x: l(a.s.vel.x, b.s.vel.x), y: l(a.s.vel.y, b.s.vel.y), z: l(a.s.vel.z, b.s.vel.z) },
          elevator: l(a.s.elevator, b.s.elevator),
          aileron: l(a.s.aileron, b.s.aileron),
          rudder: l(a.s.rudder, b.s.rudder),
          flap: l(a.s.flap, b.s.flap),
          gearPos: l(a.s.gearPos, b.s.gearPos),
          spoiler: l(a.s.spoiler, b.s.spoiler),
        };
      }
    }
    // Extrapolate up to 1.5 s past the last snapshot.
    const last = s[s.length - 1];
    const ex = Math.min(1.5, (t - last.t) / 1000);
    return { ...last.s, pos: { x: last.s.pos.x + last.s.vel.x * ex, y: last.s.pos.y + last.s.vel.y * ex, z: last.s.pos.z + last.s.vel.z * ex } };
  }
}

export type NetStatus = 'offline' | 'connecting' | 'online' | 'error';

export interface ChatMessage {
  from?: string;
  text: string;
  sys?: boolean;
  self?: boolean;
}

/**
 * Adaptive send rate. Every message costs server budget, so send only as often as anyone can see:
 * fast when another pilot is close, slow when everyone is far away, a trickle when alone.
 */
const SEND_NEAR_MS = 200; // 5 Hz with another pilot within NEAR_PLAYER_M
const SEND_FAR_MS = 1000; // 1 Hz when others are online but farther away
const SEND_ALONE_MS = 3000; // every 3 s when nobody else is online
const NEAR_PLAYER_M = 30_000;
/** Send at once (but not faster than near rate) after a jump this large, e.g. a respawn. */
const TELEPORT_M = 5000;
/** Keep-alive while idle (menu): answered by the server without waking it (auto-response). */
const KEEPALIVE_MS = 120_000;
const KEEPALIVE_MSG = '{"t":"ping"}';
/** Reconnect backoff (ms). Each attempt costs a request, so back off firmly. */
const RETRY_BASE = 2000;
const RETRY_MAX = 60_000;

export class Multiplayer {
  status: NetStatus = 'offline';
  statusText = 'Offline';
  myId = -1;
  myCallsign = '';
  online = 0;
  /** If the server's daily quota is used up: epoch ms when multiplayer comes back. */
  restingUntil = 0;
  readonly players = new Map<number, RemotePlayer>();
  onChat: (m: ChatMessage) => void = () => {};
  onJoin: (p: RemotePlayer) => void = () => {};
  onLeave: (p: RemotePlayer) => void = () => {};
  onMeta: (p: RemotePlayer) => void = () => {};
  onRenamed: (callsign: string) => void = () => {};
  onStatus: () => void = () => {};

  private ws: WebSocket | null = null;
  private hello: { callsign: string; aircraft: string; livery: string } | null = null;
  private retry = 0;
  private retryTimer: number | null = null;
  private keepaliveTimer: number | null = null;
  private lastSend = 0;
  private lastSentPos: V3 | null = null;
  private lastTx = 0;
  private noRetry = false;
  private clockOffset: number | null = null; // serverTime - localTime

  constructor(private url: string) {}

  connect(callsign: string, aircraft: string, livery: string): void {
    this.hello = { callsign, aircraft, livery };
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN) this.sendRaw({ t: 'meta', aircraft, livery, callsign });
      return;
    }
    // Pointless while the server is resting or our version is outdated; open() reschedules either way.
    if (this.noRetry || Date.now() < this.restingUntil) return;
    // An explicit (user-driven) connect skips the remaining backoff of a pending reconnect.
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.open();
  }

  private open(): void {
    this.retryTimer = null;
    if (!this.hello) return;
    if (Date.now() < this.restingUntil) {
      this.scheduleReconnect();
      return;
    }
    this.setStatus('connecting', 'Connecting…');
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.setStatus('error', 'Bad server URL');
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.sendRaw({ t: 'hello', v: PROTOCOL_VERSION, ...this.hello });
      this.keepaliveTimer = window.setInterval(() => {
        if (performance.now() - this.lastTx > KEEPALIVE_MS) this.sendText(KEEPALIVE_MSG);
      }, 5000);
    };
    ws.onmessage = (e) => this.handle(e.data);
    ws.onclose = () => {
      if (this.keepaliveTimer !== null) clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
      for (const p of this.players.values()) this.onLeave(p);
      this.players.clear();
      this.myId = -1;
      this.ws = null;
      if (this.status !== 'error') this.setStatus('offline', 'Offline – reconnecting');
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      /* close follows */
    };
  }

  /** Reconnect with exponential backoff + jitter; after a quota refusal, not before the reset time. */
  private scheduleReconnect(): void {
    if (!this.hello || this.noRetry || this.retryTimer !== null) return;
    let delay = Math.min(RETRY_MAX, RETRY_BASE * 2 ** this.retry++) * (0.75 + Math.random() * 0.5);
    const resting = this.restingUntil - Date.now();
    // Spread reconnects over the first minutes after the reset so pilots don't all arrive at once.
    if (resting > 0) delay = resting + 5000 + Math.random() * 120_000;
    // Timers this long can be clamped/throttled by browsers; re-check periodically instead.
    this.retryTimer = window.setTimeout(() => this.open(), Math.min(delay, 10 * 60_000));
  }

  disconnect(): void {
    this.hello = null;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.ws?.close();
  }

  private setStatus(s: NetStatus, text: string): void {
    this.status = s;
    this.statusText = text;
    this.onStatus();
  }

  private sendText(data: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
      this.lastTx = performance.now();
    }
  }

  private sendRaw(msg: unknown): void {
    this.sendText(JSON.stringify(msg));
  }

  setAircraft(aircraft: string, livery: string): void {
    if (this.hello) Object.assign(this.hello, { aircraft, livery });
    this.sendRaw({ t: 'meta', aircraft, livery });
    this.lastSend = 0; // the server forgets our state on meta: resend promptly
  }

  chat(text: string): void {
    this.sendRaw({ t: 'chat', text });
  }

  /** Current state send interval (ms) for an aircraft at `pos`. */
  sendInterval(pos: V3): number {
    if (this.players.size === 0) return SEND_ALONE_MS;
    for (const p of this.players.values()) {
      const q = p.latestPos();
      if (q && vlen(vsub(q, pos)) < NEAR_PLAYER_M) return SEND_NEAR_MS;
    }
    return SEND_FAR_MS;
  }

  /** Send our state at an adaptive rate (see sendInterval). */
  sendState(now: number, s: NetState): void {
    if (this.myId < 0) return;
    const since = now - this.lastSend;
    const jumped = this.lastSentPos !== null && vlen(vsub(s.pos, this.lastSentPos)) > TELEPORT_M;
    if (since < this.sendInterval(s.pos) && !(jumped && since >= SEND_NEAR_MS)) return;
    this.lastSend = now;
    this.lastSentPos = { ...s.pos };
    this.sendRaw({ t: 's', d: encodeState(s) });
  }

  private handle(data: string): void {
    let msg: any;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    const now = performance.now();
    switch (msg.t) {
      case 'welcome':
        this.myId = msg.id;
        this.myCallsign = msg.callsign;
        this.retry = 0; // only a real welcome resets the backoff (not a socket that opens and is refused)
        this.restingUntil = 0;
        this.lastSend = 0;
        for (const p of msg.players as PlayerInfo[]) this.addPlayer(p);
        this.online = msg.players.length + 1;
        this.setStatus('online', 'Online');
        if (msg.motd) this.onChat({ sys: true, text: msg.motd });
        break;
      case 'join':
        this.addPlayer(msg.p);
        this.online++;
        this.onStatus();
        this.lastSend = 0; // let the newcomer see us right away
        break;
      case 'leave': {
        const p = this.players.get(msg.id);
        if (p) {
          this.players.delete(msg.id);
          this.onLeave(p);
        }
        this.online = Math.max(1, this.online - 1);
        this.onStatus();
        break;
      }
      case 'you':
        this.myCallsign = msg.callsign;
        this.onRenamed(msg.callsign);
        break;
      case 'meta': {
        const p = this.players.get(msg.p.id);
        if (p) {
          p.info = msg.p;
          p.snaps = [];
          this.onMeta(p);
        }
        break;
      }
      case 'count':
        this.online = msg.n;
        this.onStatus();
        break;
      case 'chat':
        this.onChat({ from: msg.from, text: msg.text, sys: !!msg.sys, self: msg.id === this.myId });
        break;
      case 'error':
        if (msg.code === 'quota') {
          const retryAt = Number(msg.retryAt);
          this.restingUntil = Number.isFinite(retryAt) && retryAt > Date.now() ? retryAt : Date.now() + 60 * 60_000;
          this.setStatus('error', 'Multiplayer resting until 00:00 UTC');
        } else {
          if (msg.code === 'version') this.noRetry = true; // only a page reload helps
          this.setStatus('error', msg.message);
        }
        this.onChat({ sys: true, text: msg.message });
        break;
      case 'snap': {
        // Map server time to local time with a slowly adapting offset (max of samples = least delayed).
        const off = msg.s - now;
        this.clockOffset = this.clockOffset === null ? off : Math.max(off, this.clockOffset - 2);
        for (const row of msg.p as number[][]) {
          const p = this.players.get(row[0]);
          if (!p) continue;
          const sentLocal = msg.s - row[1] - this.clockOffset;
          if (p.push(sentLocal, decodeState(row, 2))) p.lastSeen = now;
        }
        break;
      }
    }
  }

  private addPlayer(info: PlayerInfo): void {
    if (this.players.has(info.id)) return;
    const p = new RemotePlayer(info);
    this.players.set(info.id, p);
    this.onJoin(p);
  }

  /**
   * Time to pass to RemotePlayer.sample(). Each remote player applies its own adaptive
   * interpolation delay inside sample(), so this is simply the current local time.
   */
  renderTime(now: number): number {
    return now;
  }
}
