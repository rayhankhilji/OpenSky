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

export class RemotePlayer {
  info: PlayerInfo;
  snaps: Snapshot[] = [];
  lastSeen = 0;
  propAngle = 0;
  constructor(info: PlayerInfo) {
    this.info = info;
  }

  /** Interpolated state at local time `t` (ms). Uses cubic Hermite on position with velocities. */
  sample(t: number): NetState | null {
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

/** Interpolation delay behind real time (ms): two server ticks plus jitter margin. */
const INTERP_DELAY = 220;

export class Multiplayer {
  status: NetStatus = 'offline';
  statusText = 'Offline';
  myId = -1;
  myCallsign = '';
  online = 0;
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
  private lastSend = 0;
  private clockOffset: number | null = null; // serverTime - localTime

  constructor(private url: string) {}

  connect(callsign: string, aircraft: string, livery: string): void {
    this.hello = { callsign, aircraft, livery };
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      if (this.ws.readyState === WebSocket.OPEN) this.sendRaw({ t: 'meta', aircraft, livery, callsign });
      return;
    }
    this.open();
  }

  private open(): void {
    if (!this.hello) return;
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
      this.retry = 0;
      this.sendRaw({ t: 'hello', v: PROTOCOL_VERSION, ...this.hello });
    };
    ws.onmessage = (e) => this.handle(e.data);
    ws.onclose = () => {
      for (const p of this.players.values()) this.onLeave(p);
      this.players.clear();
      this.myId = -1;
      this.ws = null;
      if (this.status !== 'error') this.setStatus('offline', 'Offline – reconnecting');
      const delay = Math.min(30000, 1500 * 2 ** this.retry++);
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };
    ws.onerror = () => {
      /* close follows */
    };
  }

  disconnect(): void {
    this.hello = null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.ws?.close();
  }

  private setStatus(s: NetStatus, text: string): void {
    this.status = s;
    this.statusText = text;
    this.onStatus();
  }

  private sendRaw(msg: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  setAircraft(aircraft: string, livery: string): void {
    if (this.hello) Object.assign(this.hello, { aircraft, livery });
    this.sendRaw({ t: 'meta', aircraft, livery });
  }

  chat(text: string): void {
    this.sendRaw({ t: 'chat', text });
  }

  /** Send our state at ~10 Hz. */
  sendState(now: number, s: NetState): void {
    if (this.myId < 0 || now - this.lastSend < 100) return;
    this.lastSend = now;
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
        for (const p of msg.players as PlayerInfo[]) this.addPlayer(p);
        this.online = msg.players.length + 1;
        this.setStatus('online', 'Online');
        if (msg.motd) this.onChat({ sys: true, text: msg.motd });
        break;
      case 'join':
        this.addPlayer(msg.p);
        this.online++;
        this.onStatus();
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
        this.setStatus('error', msg.message);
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
          const s = decodeState(row, 2);
          const last = p.snaps[p.snaps.length - 1];
          if (last && sentLocal <= last.t) continue;
          // Teleports (respawn) reset the buffer instead of interpolating across the globe.
          if (last && vlen(vsub(s.pos, last.s.pos)) > 5000) p.snaps = [];
          p.snaps.push({ t: sentLocal, s });
          p.lastSeen = now;
          while (p.snaps.length > 30) p.snaps.shift();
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

  /** Time at which remote aircraft should be rendered. */
  renderTime(now: number): number {
    return now - INTERP_DELAY;
  }
}
