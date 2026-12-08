// Build/runtime configuration. Values come from .env (see .env.example).
export const ION_TOKEN: string = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim() ?? '';

export function multiplayerUrl(): string {
  const override = (import.meta.env.VITE_MP_SERVER as string | undefined)?.trim();
  const fromQuery = new URLSearchParams(location.search).get('server');
  if (fromQuery) return fromQuery;
  if (override) return override;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export const PROTOCOL_VERSION = 1;
