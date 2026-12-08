// The multiplayer room: one Durable Object instance (idFromName('global')) holding every pilot's
// WebSocket. Uses the WebSocket Hibernation API so the object is only billed while it is actually
// handling a message, and relays on receipt (no timers, no alarms).
//
// Cost guard: every incoming WebSocket message and every new connection is a billed Durable Object
// request (messages at a 20:1 ratio). A per-UTC-day budget is kept in storage; once it is used up all
// pilots are told (error code 'quota') and disconnected, and new connections are refused until
// 00:00 UTC.

import { DurableObject } from 'cloudflare:workers';
import { Relay, type Conn, type Persisted, type Player } from '../server/relay.js';
import { type Env, intVar, nextUtcMidnight, quotaPayload, utcDay } from './shared';

interface Budget {
  day: string;
  msgs: number;
  conns: number;
}

/** What each socket carries through hibernation: the relay's persisted fields plus unflushed message count. */
interface Attachment extends Persisted {
  u: number;
}

interface WsConn extends Conn {
  ws: WebSocket;
}

/** Write the budget to storage at least this often while messages flow... */
const FLUSH_INTERVAL_MS = 10_000;
/** ...or after this many unflushed messages, whichever comes first. */
const FLUSH_EVERY_MSGS = 2_000;

export class SkyRoom extends DurableObject<Env> {
  private relay: Relay;
  private byWs = new Map<WebSocket, Player>();
  private unflushed = new Map<Player, number>();
  private budget: Budget = { day: utcDay(), msgs: 0, conns: 0 };
  private flushedMsgs = 0;
  private lastFlush = 0;
  private readonly msgBudget: number;
  private readonly connBudget: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.msgBudget = intVar(env.DAILY_MESSAGE_BUDGET, 600_000);
    this.connBudget = intVar(env.DAILY_CONNECTION_BUDGET, 2_000);
    // Keep-alive pings from clients are answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    this.relay = new Relay({
      maxPlayers: intVar(env.MAX_PLAYERS, 100),
      motd: env.MOTD || undefined,
      onPersist: (p) => this.attach(p),
    });
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<Budget>('budget');
      const today = utcDay();
      this.budget = stored && stored.day === today ? stored : { day: today, msgs: 0, conns: 0 };
      this.flushedMsgs = this.budget.msgs;
      // Rebuild the room from the sockets that stayed connected while the object hibernated.
      for (const ws of ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as Attachment | null;
        if (!att || typeof att.id !== 'number') {
          ws.close(1011, 'lost state');
          continue;
        }
        const p = this.relay.restore(this.conn(ws), att);
        this.byWs.set(ws, p);
        if (att.u > 0 && stored?.day === today) {
          // Messages counted in memory but not yet flushed before hibernation.
          this.unflushed.set(p, att.u);
          this.budget.msgs += att.u;
        }
      }
      this.lastFlush = Date.now();
    });
  }

  private conn(ws: WebSocket): WsConn {
    return { ws, send: (data) => ws.send(data), close: (code, reason) => ws.close(code, reason) };
  }

  private attach(p: Player): void {
    const att: Attachment = { ...this.relay.persisted(p), u: this.unflushed.get(p) ?? 0 };
    try {
      (p.conn as WsConn).ws.serializeAttachment(att);
    } catch {
      /* socket already closed */
    }
  }

  private rollDay(): void {
    const today = utcDay();
    if (this.budget.day === today) return;
    this.budget = { day: today, msgs: 0, conns: 0 };
    this.flushedMsgs = 0;
    for (const p of this.unflushed.keys()) {
      this.unflushed.delete(p);
      this.attach(p);
    }
    this.flush();
  }

  private exhausted(): boolean {
    return this.budget.msgs >= this.msgBudget || this.budget.conns >= this.connBudget;
  }

  private flush(): void {
    this.lastFlush = Date.now();
    this.flushedMsgs = this.budget.msgs;
    void this.ctx.storage.put('budget', { ...this.budget });
    for (const p of [...this.unflushed.keys()]) {
      this.unflushed.delete(p);
      if (!p.closed) this.attach(p);
    }
  }

  private maybeFlush(): void {
    if (this.budget.msgs - this.flushedMsgs >= FLUSH_EVERY_MSGS || Date.now() - this.lastFlush >= FLUSH_INTERVAL_MS) this.flush();
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    this.rollDay();
    if (this.exhausted()) {
      return Response.json(quotaPayload(), { status: 429, headers: { 'retry-after': String(Math.ceil((nextUtcMidnight() - Date.now()) / 1000)) } });
    }
    if (this.relay.players.size >= this.relay.maxPlayers) {
      // Refused by the Worker (accept, explain, close) so the client gets the message reliably.
      return Response.json({ t: 'error', code: 'full', message: 'Server full, try again later.' }, { status: 503 });
    }
    this.budget.conns++;
    this.flush(); // connections are rare (bounded by the connection budget); count them exactly
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    const p = this.relay.add(this.conn(server));
    if (p) this.byWs.set(server, p);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const p = this.byWs.get(ws);
    if (!p) {
      ws.close(1011, 'unknown socket');
      return;
    }
    this.rollDay();
    this.budget.msgs++;
    if (this.budget.msgs >= this.msgBudget) {
      this.shutDown();
      return;
    }
    this.unflushed.set(p, (this.unflushed.get(p) ?? 0) + 1);
    this.relay.message(p, typeof message === 'string' ? message : null);
    if (p.closed) this.drop(ws);
    else this.attach(p);
    this.maybeFlush();
  }

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.drop(ws);
    try {
      // Acknowledge the client's Close frame (1005/1006 cannot be sent back).
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      /* already closed */
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.drop(ws);
  }

  private drop(ws: WebSocket): void {
    const p = this.byWs.get(ws);
    if (!p) return;
    this.byWs.delete(ws);
    this.relay.remove(p);
    // Keep the unflushed count in memory (budget.msgs already includes it); persist it now.
    this.unflushed.delete(p);
    if (this.budget.msgs !== this.flushedMsgs) this.flush();
  }

  /** Daily budget used up: tell everyone, disconnect everyone, remember it in storage. */
  private shutDown(): void {
    const data = JSON.stringify(quotaPayload());
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(data);
        ws.close(4029, 'quota');
      } catch {
        /* already closed */
      }
    }
    this.byWs.clear();
    this.unflushed.clear();
    this.relay.players.clear();
    this.flush();
  }
}
