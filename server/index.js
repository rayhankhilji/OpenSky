// OpenSky multiplayer server.
// Serves the built client from ../dist and relays aircraft state between pilots over WebSocket (/ws).
// Clients are authoritative for their own aircraft; the server validates, rate-limits and fans out.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PROTOCOL_VERSION = 1;
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 250;
const TICK_HZ = 10;
const NEAR_RANGE_M = 150_000; // full-rate updates inside this range, 1 Hz beyond
const STATE_LEN = 20;
const AIRCRAFT = new Set(['trainer', 'aerobatic', 'airliner', 'fighter']);
const LIVERIES = new Set(['classic', 'sunset', 'racing', 'crimson', 'midnight', 'arctic', 'violet', 'grey']);
const MOTD = process.env.MOTD || 'Welcome to OpenSky! Press T to chat, H for help.';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.xml': 'application/xml',
  '.ktx2': 'image/ktx2',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// ------------------------------------------------------------------------------------------------
// Static file server
// ------------------------------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, players: players.size, uptime: Math.round(process.uptime()) }));
    return;
  }
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(DIST, path));
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not a file');
    const body = await readFile(file);
    const ext = extname(file);
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': path.startsWith('/assets/') || path.startsWith('/cesium/') ? 'public, max-age=604800' : 'no-cache',
    });
    res.end(body);
  } catch {
    if (!extname(path)) {
      try {
        const body = await readFile(join(DIST, 'index.html'));
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
        res.end(body);
        return;
      } catch {
        /* fall through */
      }
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found. Did you run `npm run build`?');
  }
});

// ------------------------------------------------------------------------------------------------
// Multiplayer
// ------------------------------------------------------------------------------------------------

/** @typedef {{ id: number, ws: import('ws').WebSocket, callsign: string, aircraft: string, livery: string, state: number[] | null, stateTime: number, alive: boolean, chatTokens: number, lastFar: Map<number, number>, joined: boolean, msgCount: number }} Player */

/** @type {Map<number, Player>} */
const players = new Map();
let nextId = 1;

const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

function send(p, msg) {
  if (p.ws.readyState === 1) p.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
}

function broadcast(msg, except) {
  const data = JSON.stringify(msg);
  for (const p of players.values()) if (p !== except && p.joined) send(p, data);
}

function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  // Strip control characters and collapse whitespace.
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanCallsign(s, id) {
  const c = cleanText(s, 16).replace(/[^\p{L}\p{N} _\-.]/gu, '');
  return c.length >= 2 ? c : `Pilot${id}`;
}

function uniqueCallsign(name, self) {
  const taken = new Set([...players.values()].filter((p) => p !== self && p.joined).map((p) => p.callsign.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; i < 100; i++) {
    const n = `${name.slice(0, 13)}-${i}`;
    if (!taken.has(n.toLowerCase())) return n;
  }
  return `${name.slice(0, 10)}-${self.id}`;
}

function validState(d) {
  if (!Array.isArray(d) || d.length !== STATE_LEN) return false;
  for (const v of d) if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  // Position must be near the Earth's surface (ECEF metres) and speed sane.
  const r = Math.hypot(d[0], d[1], d[2]);
  if (r < 6_300_000 || r > 6_500_000) return false;
  if (Math.hypot(d[7], d[8], d[9]) > 1500) return false;
  return true;
}

const info = (p) => ({ id: p.id, callsign: p.callsign, aircraft: p.aircraft, livery: p.livery });

wss.on('connection', (ws, req) => {
  if (players.size >= MAX_PLAYERS) {
    ws.send(JSON.stringify({ t: 'error', message: 'Server full, try again later.' }));
    ws.close(1013, 'full');
    return;
  }
  /** @type {Player} */
  const p = {
    id: nextId++,
    ws,
    callsign: '',
    aircraft: 'trainer',
    livery: 'classic',
    state: null,
    stateTime: 0,
    alive: true,
    chatTokens: 5,
    lastFar: new Map(),
    joined: false,
    msgCount: 0,
  };
  players.set(p.id, p);
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[+] connection #${p.id} from ${ip} (${players.size} online)`);

  ws.on('pong', () => (p.alive = true));
  ws.on('message', (raw) => {
    p.msgCount++;
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    switch (msg.t) {
      case 'hello': {
        if (p.joined) return;
        if (msg.v !== PROTOCOL_VERSION) {
          send(p, { t: 'error', message: 'Your game version is out of date - please refresh the page.' });
          ws.close(4000, 'version');
          return;
        }
        p.callsign = uniqueCallsign(cleanCallsign(msg.callsign, p.id), p);
        p.aircraft = AIRCRAFT.has(msg.aircraft) ? msg.aircraft : 'trainer';
        p.livery = LIVERIES.has(msg.livery) ? msg.livery : 'classic';
        p.joined = true;
        send(p, {
          t: 'welcome',
          id: p.id,
          callsign: p.callsign,
          motd: MOTD,
          players: [...players.values()].filter((o) => o !== p && o.joined).map(info),
        });
        broadcast({ t: 'join', p: info(p) }, p);
        broadcast({ t: 'chat', sys: true, text: `${p.callsign} joined (${players.size} online)` }, p);
        console.log(`    #${p.id} is "${p.callsign}" flying ${p.aircraft}`);
        break;
      }
      case 's': {
        if (!p.joined || !validState(msg.d)) return;
        p.state = msg.d;
        p.stateTime = Date.now();
        break;
      }
      case 'meta': {
        if (!p.joined) return;
        if (AIRCRAFT.has(msg.aircraft)) p.aircraft = msg.aircraft;
        if (LIVERIES.has(msg.livery)) p.livery = msg.livery;
        if (typeof msg.callsign === 'string') {
          const cs = uniqueCallsign(cleanCallsign(msg.callsign, p.id), p);
          if (cs !== p.callsign) {
            p.callsign = cs;
            send(p, { t: 'you', callsign: cs });
          }
        }
        p.state = null;
        broadcast({ t: 'meta', p: info(p) }, p);
        break;
      }
      case 'chat': {
        if (!p.joined || p.chatTokens < 1) return;
        const text = cleanText(msg.text, 200);
        if (!text) return;
        p.chatTokens -= 1;
        broadcast({ t: 'chat', id: p.id, from: p.callsign, text });
        break;
      }
      case 'ping': {
        send(p, { t: 'pong', c: msg.c, s: Date.now() });
        break;
      }
    }
  });

  ws.on('close', () => {
    players.delete(p.id);
    if (p.joined) {
      broadcast({ t: 'leave', id: p.id });
      broadcast({ t: 'chat', sys: true, text: `${p.callsign} left (${players.size} online)` });
    }
    console.log(`[-] #${p.id} ${p.callsign || ''} disconnected (${players.size} online)`);
  });
  ws.on('error', () => {});
});

// Broadcast snapshots: nearby traffic every tick, distant traffic once a second.
let tick = 0;
setInterval(() => {
  tick++;
  const now = Date.now();
  const active = [...players.values()].filter((p) => p.joined && p.state && now - p.stateTime < 5000);
  for (const p of players.values()) {
    if (!p.joined) continue;
    const list = [];
    for (const o of active) {
      if (o === p) continue;
      let near = true;
      if (p.state) {
        const dx = o.state[0] - p.state[0], dy = o.state[1] - p.state[1], dz = o.state[2] - p.state[2];
        near = dx * dx + dy * dy + dz * dz < NEAR_RANGE_M * NEAR_RANGE_M;
      }
      if (!near && tick % TICK_HZ !== o.id % TICK_HZ) continue;
      list.push([o.id, now - o.stateTime, ...o.state]);
    }
    if (list.length) send(p, { t: 'snap', s: now, p: list });
    if (tick % (TICK_HZ * 5) === 0) send(p, { t: 'count', n: players.size });
  }
  // Refill chat tokens: 1 per 2 s, burst of 5.
  if (tick % (TICK_HZ * 2) === 0) for (const p of players.values()) p.chatTokens = Math.min(5, p.chatTokens + 1);
  // Flood protection: more than 60 messages a second gets you disconnected.
  if (tick % TICK_HZ === 0) {
    for (const p of players.values()) {
      if (p.msgCount > 60) p.ws.close(4008, 'flood');
      p.msgCount = 0;
    }
  }
}, 1000 / TICK_HZ);

// Drop dead connections.
setInterval(() => {
  for (const p of players.values()) {
    if (!p.alive) {
      p.ws.terminate();
      continue;
    }
    p.alive = false;
    p.ws.ping();
  }
}, 15000);

server.listen(PORT, HOST, () => {
  console.log(`OpenSky server on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (WebSocket: /ws)`);
});
