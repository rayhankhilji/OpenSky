// OpenSky multiplayer relay core (protocol v1), shared by the Node server (server/index.js) and the
// Cloudflare Durable Object (worker/room.ts) so both behave identically.
//
// Clients are authoritative for their own aircraft; the relay validates, rate-limits and fans out.
// There is no tick loop: every accepted state update is relayed the moment it arrives.
//  - recipients within NEAR_RANGE_M of the sender get every update;
//  - everyone else gets at most one update per sender per FAR_INTERVAL_MS.
// The transport is abstracted as a `conn` with send(string) and close(code, reason).

export const PROTOCOL_VERSION = 1;
export const STATE_LEN = 20;
export const MAX_MESSAGE_BYTES = 4096;
export const NEAR_RANGE_M = 150_000;
/** Minimum spacing of relayed updates to distant recipients (a little under 1 s to absorb jitter). */
export const FAR_INTERVAL_MS = 900;
/** A recipient's own position is used for range checks only while it is this fresh. */
export const STALE_STATE_MS = 10_000;
export const CHAT_BURST = 5;
export const CHAT_REFILL_MS = 2000;
/** More than this many messages inside one second gets the connection closed. */
export const FLOOD_MAX_PER_SEC = 60;
export const AIRCRAFT = new Set(['trainer', 'aerobatic', 'airliner', 'fighter']);
export const LIVERIES = new Set(['classic', 'sunset', 'racing', 'crimson', 'midnight', 'arctic', 'violet', 'grey']);
export const DEFAULT_MOTD = 'Welcome to OpenSky! Press T to chat, H for help.';

/** Strip control characters and collapse whitespace. */
export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function cleanCallsign(s, id) {
  const c = cleanText(s, 16).replace(/[^\p{L}\p{N} _\-.]/gu, '');
  return c.length >= 2 ? c : `Pilot${id}`;
}

/** @param {unknown} d */
export function validState(d) {
  if (!Array.isArray(d) || d.length !== STATE_LEN) return false;
  for (const v of d) if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  // Position must be near the Earth's surface (ECEF metres) and speed sane.
  const r = Math.hypot(d[0], d[1], d[2]);
  if (r < 6_300_000 || r > 6_500_000) return false;
  if (Math.hypot(d[7], d[8], d[9]) > 1500) return false;
  return true;
}

/**
 * @typedef {{ send(data: string): void, close(code?: number, reason?: string): void }} Conn
 * @typedef {{ id: number, callsign: string, aircraft: string, livery: string, joined: boolean }} Persisted
 * @typedef {Persisted & {
 *   conn: Conn,
 *   state: number[] | null,
 *   stateTime: number,
 *   chatTokens: number,
 *   chatTime: number,
 *   floodStart: number,
 *   floodCount: number,
 *   lastFrom: Map<number, number>,
 *   closed: boolean,
 * }} Player
 */

const info = (p) => ({ id: p.id, callsign: p.callsign, aircraft: p.aircraft, livery: p.livery });

export class Relay {
  /**
   * @param {{ maxPlayers?: number, motd?: string, now?: () => number, log?: (msg: string) => void,
   *           onPersist?: (p: Player) => void }} [opts]
   */
  constructor(opts = {}) {
    this.maxPlayers = opts.maxPlayers || 100;
    this.motd = opts.motd || DEFAULT_MOTD;
    this.now = opts.now || Date.now;
    this.log = opts.log || (() => {});
    /** Called whenever a player's persisted fields (see Persisted) change. */
    this.onPersist = opts.onPersist || (() => {});
    /** @type {Map<number, Player>} */
    this.players = new Map();
    this.nextId = 1;
  }

  /** @returns {Player} */
  makePlayer(conn, /** @type {Partial<Persisted>} */ saved = {}) {
    const now = this.now();
    return {
      id: saved.id ?? this.nextId++,
      callsign: saved.callsign ?? '',
      aircraft: saved.aircraft ?? 'trainer',
      livery: saved.livery ?? 'classic',
      joined: saved.joined ?? false,
      conn,
      state: null,
      stateTime: 0,
      chatTokens: CHAT_BURST,
      chatTime: now,
      floodStart: now,
      floodCount: 0,
      lastFrom: new Map(),
      closed: false,
    };
  }

  /** The fields a transport must keep to rebuild a player (e.g. across Durable Object hibernation). */
  persisted(/** @type {Player} */ p) {
    return { id: p.id, callsign: p.callsign, aircraft: p.aircraft, livery: p.livery, joined: p.joined };
  }

  /** Register a new connection. Returns null (and closes it) when the server is full. */
  add(/** @type {Conn} */ conn) {
    if (this.players.size >= this.maxPlayers) {
      conn.send(JSON.stringify({ t: 'error', code: 'full', message: 'Server full, try again later.' }));
      conn.close(1013, 'full');
      return null;
    }
    const p = this.makePlayer(conn);
    this.players.set(p.id, p);
    this.onPersist(p);
    this.broadcastCount();
    return p;
  }

  /** Re-register a connection that survived a restart of the relay (Durable Object hibernation). */
  restore(/** @type {Conn} */ conn, /** @type {Persisted} */ saved) {
    const p = this.makePlayer(conn, saved);
    this.players.set(p.id, p);
    if (p.id >= this.nextId) this.nextId = p.id + 1;
    return p;
  }

  send(/** @type {Player} */ p, msg) {
    if (p.closed) return;
    try {
      p.conn.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } catch {
      /* socket already closing */
    }
  }

  broadcast(msg, /** @type {Player | undefined} */ except) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const p of this.players.values()) if (p !== except && p.joined) this.send(p, data);
  }

  broadcastCount() {
    this.broadcast({ t: 'count', n: this.players.size });
  }

  close(/** @type {Player} */ p, code, reason) {
    if (p.closed) return;
    p.closed = true;
    try {
      p.conn.close(code, reason);
    } catch {
      /* already closed */
    }
  }

  uniqueCallsign(name, /** @type {Player} */ self) {
    const taken = new Set();
    for (const p of this.players.values()) if (p !== self && p.joined) taken.add(p.callsign.toLowerCase());
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; i < 100; i++) {
      const n = `${name.slice(0, 13)}-${i}`;
      if (!taken.has(n.toLowerCase())) return n;
    }
    return `${name.slice(0, 10)}-${self.id}`;
  }

  /** Handle one incoming message. `raw` is the text frame (binary frames should be passed as null). */
  message(/** @type {Player} */ p, /** @type {string | null} */ raw) {
    const now = this.now();
    // Flood protection: count every frame, valid or not.
    if (now - p.floodStart >= 1000) {
      p.floodStart = now;
      p.floodCount = 0;
    }
    if (++p.floodCount > FLOOD_MAX_PER_SEC) {
      this.log(`#${p.id} ${p.callsign} kicked for flooding`);
      this.close(p, 4008, 'flood');
      return;
    }
    if (typeof raw !== 'string') return;
    if (raw.length > MAX_MESSAGE_BYTES) {
      this.close(p, 1009, 'too big');
      return;
    }
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    switch (msg.t) {
      case 'hello': {
        if (p.joined) return;
        if (msg.v !== PROTOCOL_VERSION) {
          this.send(p, { t: 'error', code: 'version', message: 'Your game version is out of date - please refresh the page.' });
          this.close(p, 4000, 'version');
          return;
        }
        p.callsign = this.uniqueCallsign(cleanCallsign(msg.callsign, p.id), p);
        p.aircraft = AIRCRAFT.has(msg.aircraft) ? msg.aircraft : 'trainer';
        p.livery = LIVERIES.has(msg.livery) ? msg.livery : 'classic';
        p.joined = true;
        this.onPersist(p);
        const others = [];
        for (const o of this.players.values()) if (o !== p && o.joined) others.push(info(o));
        this.send(p, { t: 'welcome', id: p.id, callsign: p.callsign, motd: this.motd, players: others });
        this.send(p, { t: 'count', n: this.players.size });
        this.broadcast({ t: 'join', p: info(p) }, p);
        this.broadcast({ t: 'chat', sys: true, text: `${p.callsign} joined (${this.players.size} online)` }, p);
        this.log(`#${p.id} is "${p.callsign}" flying ${p.aircraft}`);
        break;
      }
      case 's': {
        if (!p.joined || !validState(msg.d)) return;
        p.state = msg.d;
        p.stateTime = now;
        this.relayState(p, now);
        break;
      }
      case 'meta': {
        if (!p.joined) return;
        if (AIRCRAFT.has(msg.aircraft)) p.aircraft = msg.aircraft;
        if (LIVERIES.has(msg.livery)) p.livery = msg.livery;
        if (typeof msg.callsign === 'string') {
          const cs = this.uniqueCallsign(cleanCallsign(msg.callsign, p.id), p);
          if (cs !== p.callsign) {
            p.callsign = cs;
            this.send(p, { t: 'you', callsign: cs });
          }
        }
        p.state = null;
        this.onPersist(p);
        this.broadcast({ t: 'meta', p: info(p) }, p);
        break;
      }
      case 'chat': {
        if (!p.joined) return;
        // Token bucket: one message per CHAT_REFILL_MS, bursts of CHAT_BURST.
        p.chatTokens = Math.min(CHAT_BURST, p.chatTokens + (now - p.chatTime) / CHAT_REFILL_MS);
        p.chatTime = now;
        if (p.chatTokens < 1) return;
        const text = cleanText(msg.text, 200);
        if (!text) return;
        p.chatTokens -= 1;
        this.broadcast({ t: 'chat', id: p.id, from: p.callsign, text });
        break;
      }
      case 'ping': {
        this.send(p, { t: 'pong', c: msg.c, s: now });
        break;
      }
    }
  }

  /** Fan a fresh state out: every update to nearby pilots, at most ~1/s to distant ones. */
  relayState(/** @type {Player} */ p, now) {
    const d = /** @type {number[]} */ (p.state);
    let data = null;
    for (const o of this.players.values()) {
      if (o === p || !o.joined || o.closed) continue;
      let near = false;
      if (o.state && now - o.stateTime < STALE_STATE_MS) {
        const dx = d[0] - o.state[0], dy = d[1] - o.state[1], dz = d[2] - o.state[2];
        near = dx * dx + dy * dy + dz * dz < NEAR_RANGE_M * NEAR_RANGE_M;
      }
      if (!near) {
        const last = o.lastFrom.get(p.id);
        if (last !== undefined && now - last < FAR_INTERVAL_MS) continue;
      }
      o.lastFrom.set(p.id, now);
      data ??= JSON.stringify({ t: 'snap', s: now, p: [[p.id, 0, ...d]] });
      this.send(o, data);
    }
  }

  /** Forget a connection (after it closed). */
  remove(/** @type {Player} */ p) {
    if (!this.players.delete(p.id)) return;
    p.closed = true;
    for (const o of this.players.values()) o.lastFrom.delete(p.id);
    if (p.joined) {
      this.broadcast({ t: 'leave', id: p.id });
      this.broadcast({ t: 'chat', sys: true, text: `${p.callsign} left (${this.players.size} online)` });
    }
    this.broadcastCount();
  }
}
