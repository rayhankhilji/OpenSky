import type { GraphicsSettings, WeatherSettings } from '../world/world';

export interface Settings {
  callsign: string;
  aircraft: string;
  livery: string;
  airport: string;
  runway: string; // runway end ident ('' = best)
  startMode: 'runway' | 'approach' | 'air';
  timeOfDay: number;
  realTime: boolean;
  weather: WeatherSettings;
  graphics: GraphicsSettings;
  autoRudder: boolean;
  invertPitch: boolean;
  volume: number;
}

const KEY = 'opensky.settings.v1';

export function defaultSettings(): Settings {
  return {
    callsign: '',
    aircraft: 'trainer',
    livery: 'classic',
    airport: 'KSFO',
    runway: '',
    startMode: 'runway',
    timeOfDay: 10,
    realTime: false,
    weather: { windDir: 280, windSpeed: 8, turbulence: 0.15, clouds: 0.35, cloudBase: 4500, visibility: 60 },
    graphics: { quality: 'high', shadows: false, buildings: true, photorealistic: false },
    autoRudder: true,
    invertPitch: false,
    volume: 0.7,
  };
}

export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const s = JSON.parse(raw);
    return { ...d, ...s, weather: { ...d.weather, ...s.weather }, graphics: { ...d.graphics, ...s.graphics } };
  } catch {
    return d;
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}
