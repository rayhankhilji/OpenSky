// Build/runtime configuration. Values come from .env (see .env.example).
export const ION_TOKEN: string = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim() ?? '';

/**
 * Optional free ArcGIS Location Platform key (2M basemap tiles/month free; with pay-as-you-go off,
 * service stops at the cap instead of billing). Esri's terms expect a key for World Imagery.
 */
export const ARCGIS_KEY: string = (import.meta.env.VITE_ARCGIS_API_KEY as string | undefined)?.trim() ?? '';

export function multiplayerUrl(): string {
  const override = (import.meta.env.VITE_MP_SERVER as string | undefined)?.trim();
  const fromQuery = new URLSearchParams(location.search).get('server');
  if (fromQuery) return fromQuery;
  if (override) return override;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

export const PROTOCOL_VERSION = 1;
