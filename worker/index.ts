// OpenSky on Cloudflare: static client from Workers Static Assets (free, never invokes this script),
// multiplayer relay in a single Durable Object. This script only runs for /ws and /health (see
// run_worker_first in wrangler.jsonc) and for requests that match no asset.

import { type Env, QUOTA_MESSAGE, nextUtcMidnight } from './shared';

export { SkyRoom } from './room';

/** Per-isolate memory of a refused connection, so repeat attempts don't each cost a Durable Object request. */
let restingUntil = 0;

function originAllowed(request: Request, env: Env): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return true; // non-browser client
  let o: URL;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  if (o.host === new URL(request.url).host) return true;
  if (o.hostname === 'localhost' || o.hostname === '127.0.0.1') return true;
  const extra = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return extra.includes(o.origin);
}

/** Accept the socket here, deliver an error message and close, without touching the Durable Object. */
function refuse(payload: object, code: number, reason: string): Response {
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
  server.accept();
  server.send(JSON.stringify(payload));
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

const quota = (retryAt: number) => refuse({ t: 'error', code: 'quota', message: QUOTA_MESSAGE, retryAt }, 4029, 'quota');

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      // Answered by the Worker alone: no Durable Object request is spent on health checks.
      return Response.json(
        { ok: true, multiplayer: Date.now() < restingUntil ? 'resting' : 'up', restingUntil: restingUntil || null },
        { headers: { 'cache-control': 'no-store' } },
      );
    }

    if (url.pathname === '/ws') {
      // Validate here so invalid requests never reach (and are never billed to) the Durable Object.
      if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected a WebSocket upgrade', { status: 426 });
      }
      if (!originAllowed(request, env)) return new Response('Forbidden origin', { status: 403 });
      if (Date.now() < restingUntil) return quota(restingUntil);
      const stub = env.ROOM.get(env.ROOM.idFromName('global'));
      const res = await stub.fetch(request);
      if (res.status === 429) {
        const body = (await res.json().catch(() => null)) as { retryAt?: number } | null;
        restingUntil = body?.retryAt ?? nextUtcMidnight();
        return quota(restingUntil);
      }
      if (res.status === 503) return refuse(await res.json(), 1013, 'full');
      return res;
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
