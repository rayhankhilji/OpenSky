import type { SkyRoom } from './room';

export interface Env {
  ASSETS: Fetcher;
  ROOM: DurableObjectNamespace<SkyRoom>;
  /** Incoming WebSocket messages allowed per UTC day (billed as 1 request per 20 messages). */
  DAILY_MESSAGE_BUDGET?: string | number;
  /** New WebSocket connections allowed per UTC day (each one is a Worker + a Durable Object request). */
  DAILY_CONNECTION_BUDGET?: string | number;
  MAX_PLAYERS?: string | number;
  MOTD?: string;
  /** Extra origins (comma separated, e.g. "https://example.com") allowed to open /ws. */
  ALLOWED_ORIGINS?: string;
}

export function intVar(v: string | number | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const utcDay = (t = Date.now()): string => new Date(t).toISOString().slice(0, 10);

export function nextUtcMidnight(t = Date.now()): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export const QUOTA_MESSAGE = 'Multiplayer is resting until 00:00 UTC (daily free quota). You can keep flying solo.';

export function quotaPayload(): { t: 'error'; code: 'quota'; message: string; retryAt: number } {
  return { t: 'error', code: 'quota', message: QUOTA_MESSAGE, retryAt: nextUtcMidnight() };
}
