import type { CameraMode } from '../render/camera';
import type { GraphicsSettings, Quality, WeatherSettings } from '../world/world';

export interface ControlSettingsModel {
  invertPitch: boolean;
  autoRudder: boolean;
  /** Keyboard control rate multiplier. */
  keyboardSensitivity: number;
  mouseSensitivity: number;
  /** Gamepad / joystick dead zone 0..0.3. */
  deadzone: number;
}

export interface CameraSettings {
  defaultView: CameraMode;
  fov: number;
  cockpitFov: number;
  shake: boolean;
  smoothing: number;
  transitions: boolean;
  labels: boolean;
  labelRangeKm: number;
}

export interface AudioSettings {
  volume: number;
  muted: boolean;
}

export interface InterfaceSettings {
  units: 'aviation' | 'metric';
  hudScale: number;
  dataStrip: boolean;
  systemsBar: boolean;
  pfd: boolean;
  nd: boolean;
  chat: boolean;
  /** Hide 2D instruments while in the 3D cockpit. */
  cleanCockpit: boolean;
}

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
  controls: ControlSettingsModel;
  camera: CameraSettings;
  audio: AudioSettings;
  ui: InterfaceSettings;
}

const KEY = 'opensky.settings.v2';
const OLD_KEY = 'opensky.settings.v1';

/** Graphics presets. World-detail toggles are kept separate (see WORLD_PRESETS). */
export const GRAPHICS_PRESETS: Record<Quality, Omit<GraphicsSettings, 'preset' | 'showFps' | 'ionBuildings' | 'photorealistic'>> = {
  low: {
    renderScale: 0.75, terrainDetail: 1, antialiasing: 'fxaa', shadows: 'off', ambientOcclusion: false, bloom: false, hdr: false,
    lensFlare: false, clouds: 'low', fpsCap: 30,
    buildings: true, buildingRange: 2, roads: false, trees: false, airportDetail: true, water: false, nightLights: true,
  },
  medium: {
    renderScale: 1, terrainDetail: 2, antialiasing: 'fxaa', shadows: 'off', ambientOcclusion: false, bloom: false, hdr: true,
    lensFlare: false, clouds: 'high', fpsCap: 60,
    buildings: true, buildingRange: 3.5, roads: true, trees: false, airportDetail: true, water: true, nightLights: true,
  },
  high: {
    renderScale: 1, terrainDetail: 3, antialiasing: 'msaa4', shadows: 'low', ambientOcclusion: false, bloom: false, hdr: true,
    lensFlare: true, clouds: 'high', fpsCap: 0,
    buildings: true, buildingRange: 5, roads: true, trees: true, airportDetail: true, water: true, nightLights: true,
  },
  ultra: {
    renderScale: 1.25, terrainDetail: 4, antialiasing: 'msaa8', shadows: 'high', ambientOcclusion: true, bloom: true, hdr: true,
    lensFlare: true, clouds: 'high', fpsCap: 0,
    buildings: true, buildingRange: 8, roads: true, trees: true, airportDetail: true, water: true, nightLights: true,
  },
};

export function presetGraphics(q: Quality, keep?: Partial<GraphicsSettings>): GraphicsSettings {
  return {
    preset: q,
    showFps: keep?.showFps ?? false,
    ionBuildings: keep?.ionBuildings ?? true,
    photorealistic: keep?.photorealistic ?? false,
    ...GRAPHICS_PRESETS[q],
  };
}

/** A sensible starting preset for this device. */
function detectPreset(): Quality {
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency ?? 4;
  if (mobile) return 'low';
  if (cores <= 4) return 'medium';
  return 'high';
}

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
    graphics: presetGraphics(detectPreset()),
    controls: { invertPitch: false, autoRudder: true, keyboardSensitivity: 1, mouseSensitivity: 1, deadzone: 0.06 },
    camera: { defaultView: 'chase', fov: 60, cockpitFov: 80, shake: true, smoothing: 0.5, transitions: true, labels: true, labelRangeKm: 40 },
    audio: { volume: 0.7, muted: false },
    ui: { units: 'aviation', hudScale: 1, dataStrip: true, systemsBar: true, pfd: true, nd: true, chat: true, cleanCockpit: true },
  };
}

type Loose = Record<string, unknown>;

export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Loose;
      return {
        ...d,
        ...s,
        weather: { ...d.weather, ...(s.weather as Loose) },
        graphics: { ...d.graphics, ...(s.graphics as Loose) },
        controls: { ...d.controls, ...(s.controls as Loose) },
        camera: { ...d.camera, ...(s.camera as Loose) },
        audio: { ...d.audio, ...(s.audio as Loose) },
        ui: { ...d.ui, ...(s.ui as Loose) },
      } as Settings;
    }
    // Carry over the basics from the first settings format.
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const o = JSON.parse(old) as Loose;
      for (const k of ['callsign', 'aircraft', 'livery', 'airport', 'runway', 'startMode', 'timeOfDay', 'realTime'] as const) {
        if (o[k] !== undefined) (d as unknown as Loose)[k] = o[k];
      }
      if (o.weather) d.weather = { ...d.weather, ...(o.weather as Loose) };
      if (typeof o.autoRudder === 'boolean') d.controls.autoRudder = o.autoRudder;
      if (typeof o.invertPitch === 'boolean') d.controls.invertPitch = o.invertPitch;
      if (typeof o.volume === 'number') d.audio.volume = o.volume;
    }
  } catch {
    /* corrupted settings: use defaults */
  }
  return d;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}
