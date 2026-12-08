// OpenSky multiplayer server.
// Serves the built client from ../dist and relays aircraft state between pilots over WebSocket (/ws).
// Clients are authoritative for their own aircraft; the server validates, rate-limits and fans out
// (relay.js). Used for local development and self-hosting; production on Cloudflare runs the same
// relay core inside a Durable Object (worker/).

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Relay, DEFAULT_MOTD, MAX_MESSAGE_BYTES } from './relay.js';

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 100;
const MOTD = process.env.MOTD || DEFAULT_MOTD;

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
// Multiplayer (shared relay core, see relay.js; the Cloudflare Durable Object uses the same code)
// ------------------------------------------------------------------------------------------------

const relay = new Relay({ maxPlayers: MAX_PLAYERS, motd: MOTD, log: (m) => console.log(`    ${m}`) });
const players = relay.players;

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  const p = relay.add({
    send: (data) => ws.readyState === 1 && ws.send(data),
    close: (code, reason) => ws.close(code, reason),
  });
  if (!p) return;
  let alive = true;
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[+] connection #${p.id} from ${ip} (${players.size} online)`);

  ws.on('pong', () => (alive = true));
  ws.on('message', (raw, isBinary) => relay.message(p, isBinary ? null : raw.toString()));
  ws.on('close', () => {
    clearInterval(heartbeat);
    relay.remove(p);
    console.log(`[-] #${p.id} ${p.callsign || ''} disconnected (${players.size} online)`);
  });
  ws.on('error', () => {});
  // Drop dead connections (protocol-level ping; browsers answer automatically).
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 15000);
});

server.listen(PORT, HOST, () => {
  console.log(`OpenSky server on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}  (WebSocket: /ws)`);
});
