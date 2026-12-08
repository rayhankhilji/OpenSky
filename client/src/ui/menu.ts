import { AIRCRAFT, aircraftById } from '../aircraft';
import { LIVERIES } from '../models/aircraftModels';
import { CAMERA_LABELS, CAMERA_MODES, type CameraMode } from '../render/camera';
import type { AircraftDef } from '../sim/types';
import { airportByIdent, searchAirports, type Airport } from '../world/airports';
import type { GraphicsSettings, Quality } from '../world/world';
import { presetGraphics, type Settings } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

/** Top-view silhouettes for the aircraft cards (viewBox 0 0 120 80, nose up). */
const SILHOUETTES: Record<string, string> = {
  trainer: 'M58 6h4l2 18h50v6l-50 3-2 26 13 3v4H45v-4l13-3-2-26-50-3v-6h50z',
  aerobatic: 'M58 8h4l3 20h37v7l-37 3-2 22 11 3v5H46v-5l11-3-2-22-37-3v-7h37z',
  airliner: 'M57 3c2-2 4-2 6 0l2 25 42 20v5l-42-11-1 26 11 7v4l-15-3-15 3v-4l11-7-1-26-42 11v-5l42-20z',
  fighter: 'M58 2h4l4 26 30 26v8l-30-8-1 12 9 6v5l-14-3-14 3v-5l9-6-1-12-30 8v-8l30-26z',
};

const QUALITY_TEXT: Record<Quality, string> = {
  low: 'Laptops & older GPUs',
  medium: 'Balanced',
  high: 'Gaming PCs & recent Macs',
  ultra: 'High-end GPUs',
};

type Tab = 'fly' | 'conditions' | 'graphics' | 'controls' | 'camera' | 'audio' | 'interface';

interface RangeOpts {
  min: number;
  max: number;
  step: number;
  get: () => number;
  set: (v: number) => void;
  fmt?: (v: number) => string;
}

export class Menu {
  onFly: () => void = () => {};
  onResume: () => void = () => {};
  onChange: () => void = () => {};
  gamepadName = '';
  private selected: Airport | undefined;
  private tab: Tab = 'fly';
  private body = $('menu-body');

  constructor(private s: Settings, private hasIon: boolean) {
    this.selected = airportByIdent(s.airport) ?? searchAirports('', 1)[0];
    document.querySelectorAll<HTMLButtonElement>('#menu-tabs button').forEach((b) => {
      b.onclick = () => this.showTab(b.dataset.tab as Tab);
    });
    $('btn-fly').onclick = () => this.onFly();
    $('btn-resume').onclick = () => this.onResume();
    this.showTab('fly');
  }

  get airport(): Airport | undefined {
    return this.selected;
  }

  show(canResume: boolean): void {
    $('menu').classList.remove('hidden');
    $('btn-resume').classList.toggle('hidden', !canResume);
    $('btn-fly').querySelector('span')!.textContent = canResume ? 'Fly from here' : 'Fly';
    this.showTab(this.tab);
  }

  hide(): void {
    $('menu').classList.add('hidden');
  }

  get visible(): boolean {
    return !$('menu').classList.contains('hidden');
  }

  setOnline(text: string, cls: string): void {
    const e = $('menu-online');
    e.className = `net ${cls}`;
    e.querySelector('span')!.textContent = text;
  }

  private changed(): void {
    this.renderSummary();
    this.onChange();
  }

  showTab(tab: Tab): void {
    this.tab = tab;
    document.querySelectorAll<HTMLElement>('#menu-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    const body = this.body;
    body.innerHTML = '';
    const wrap = h('div', 'tab');
    body.appendChild(wrap);
    ({
      fly: () => this.renderFly(wrap),
      conditions: () => this.renderConditions(wrap),
      graphics: () => this.renderGraphics(wrap),
      controls: () => this.renderControls(wrap),
      camera: () => this.renderCamera(wrap),
      audio: () => this.renderAudio(wrap),
      interface: () => this.renderInterface(wrap),
    })[tab]();
    this.renderSummary();
  }

  // ---------------------------------------------------------------------------------------------
  // Building blocks
  // ---------------------------------------------------------------------------------------------

  private title(parent: HTMLElement, title: string, sub: string): void {
    parent.appendChild(h('div', 'tab-title', `<h2>${esc(title)}</h2><p>${esc(sub)}</p>`));
  }

  private group(parent: HTMLElement, title: string): HTMLElement {
    const g = h('div', 'group');
    g.appendChild(h('h3', '', esc(title)));
    const rows = h('div', 'rows');
    g.appendChild(rows);
    parent.appendChild(g);
    return rows;
  }

  private row(parent: HTMLElement, label: string, hint: string, ...controls: HTMLElement[]): HTMLElement {
    const r = h('div', 'set-row');
    r.appendChild(h('div', 'lbl', `<b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}`));
    const c = h('div', 'ctl');
    c.append(...controls);
    r.appendChild(c);
    parent.appendChild(r);
    return r;
  }

  private toggle(get: () => boolean, set: (v: boolean) => void, after?: () => void): HTMLElement {
    const sw = h('label', 'switch');
    const input = h('input');
    input.type = 'checkbox';
    input.checked = get();
    input.onchange = () => {
      set(input.checked);
      after?.();
      this.changed();
    };
    sw.append(input, h('span'));
    return sw;
  }

  private range(o: RangeOpts, after?: () => void): HTMLElement {
    const wrap = h('div', 'row');
    wrap.style.width = '100%';
    const input = h('input');
    input.type = 'range';
    input.min = String(o.min);
    input.max = String(o.max);
    input.step = String(o.step);
    input.value = String(o.get());
    const val = h('span', 'val');
    const paint = () => {
      const p = ((Number(input.value) - o.min) / (o.max - o.min)) * 100;
      input.style.setProperty('--p', `${p}%`);
      val.textContent = o.fmt ? o.fmt(Number(input.value)) : input.value;
    };
    input.oninput = () => {
      o.set(Number(input.value));
      paint();
      after?.();
      this.changed();
    };
    paint();
    wrap.append(input, val);
    return wrap;
  }

  private select<T extends string | number>(options: [T, string][], get: () => T, set: (v: T) => void, after?: () => void): HTMLElement {
    const sel = h('select', 'sel');
    for (const [v, label] of options) {
      const o = h('option');
      o.value = String(v);
      o.textContent = label;
      sel.appendChild(o);
    }
    sel.value = String(get());
    sel.onchange = () => {
      const opt = options.find(([v]) => String(v) === sel.value);
      if (opt) set(opt[0]);
      after?.();
      this.changed();
    };
    return sel;
  }

  private seg<T extends string>(options: [T, string][], get: () => T, set: (v: T) => void, full = false, after?: () => void): HTMLElement {
    const box = h('div', 'seg' + (full ? ' full' : ''));
    const paint = () => box.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.v === get()));
    for (const [v, label] of options) {
      const b = h('button', '', esc(label));
      b.dataset.v = v;
      b.onclick = () => {
        set(v);
        paint();
        after?.();
        this.changed();
      };
      box.appendChild(b);
    }
    paint();
    return box;
  }

  // ---------------------------------------------------------------------------------------------
  // Fly
  // ---------------------------------------------------------------------------------------------

  private renderFly(root: HTMLElement): void {
    const s = this.s;
    this.title(root, 'Plan your flight', 'Pick an aircraft and anywhere on Earth to start from.');
    const grid = h('div', 'fly-grid');
    root.appendChild(grid);

    // Left: aircraft + livery.
    const left = h('div');
    left.appendChild(h('div', 'section-label', 'Aircraft'));
    const list = h('div', 'ac-list');
    for (const a of AIRCRAFT) list.appendChild(this.aircraftCard(a));
    left.appendChild(list);
    left.appendChild(h('div', 'section-label', 'Livery')).style.marginTop = '20px';
    const liv = h('div', 'liveries');
    left.appendChild(liv);
    const paintLiveries = () => {
      liv.innerHTML = '';
      const fgList = aircraftById(s.aircraft).fgLiveries;
      if (fgList && !fgList.some((l) => l.id === s.livery)) s.livery = fgList[0].id;
      if (!fgList && !LIVERIES.some((l) => l.id === s.livery)) s.livery = LIVERIES[0].id;
      for (const l of fgList ?? LIVERIES) {
        const b = h('button', 'livery' + (s.livery === l.id ? ' active' : ''));
        const c = (x: number[]) => `rgb(${x.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})`;
        const sw = h('i');
        sw.style.background = `linear-gradient(135deg, ${c(l.base)} 0 48%, ${c(l.primary)} 48% 74%, ${c(l.secondary)} 74%)`;
        b.append(sw, document.createTextNode(l.name));
        b.onclick = () => {
          s.livery = l.id;
          paintLiveries();
          this.changed();
        };
        liv.appendChild(b);
      }
    };
    paintLiveries();
    grid.appendChild(left);

    // Right: pilot, airport, start.
    const right = h('div');
    const csField = h('div', 'field');
    csField.appendChild(h('div', 'section-label', 'Callsign'));
    const cs = h('input', 'text-input');
    cs.id = 'callsign';
    cs.maxLength = 16;
    cs.placeholder = s.callsign || 'e.g. Maverick';
    cs.value = s.callsign;
    cs.autocomplete = 'off';
    cs.oninput = () => {
      s.callsign = cs.value.trim();
      this.renderSummary();
    };
    cs.onkeydown = (e) => e.stopPropagation();
    csField.appendChild(cs);
    right.appendChild(csField);

    right.appendChild(h('div', 'section-label', 'Departure airport'));
    const search = h('div', 'search', '<svg><use href="#i-search"/></svg>');
    const q = h('input', 'text-input');
    q.id = 'airport-search';
    q.placeholder = 'Search 9,500 airports: ICAO, IATA, city or name';
    q.autocomplete = 'off';
    search.appendChild(q);
    right.appendChild(search);
    const results = h('div', 'airport-results');
    right.appendChild(results);
    const card = h('div', 'ap-card');
    right.appendChild(card);

    const renderResults = () => {
      results.innerHTML = '';
      for (const a of searchAirports(q.value, 40)) {
        const b = h('button', 'ap-item' + (this.selected?.ident === a.ident ? ' active' : ''));
        b.innerHTML = `<span class="id">${esc(a.ident)}</span><span class="nm">${esc(a.name)}</span><span class="ct">${esc([a.city, a.country].filter(Boolean).join(', '))}</span>`;
        b.onclick = () => {
          this.selected = a;
          s.airport = a.ident;
          s.runway = '';
          renderResults();
          renderCard();
          this.changed();
        };
        results.appendChild(b);
      }
    };
    const renderCard = () => {
      const a = this.selected;
      card.innerHTML = '';
      if (!a) return;
      card.appendChild(h('div', 'ap-title', `<b>${esc(a.ident)}</b><span>${esc(a.name)}</span><span class="muted">${Math.round(a.elevFt).toLocaleString()} ft</span>`));
      const chips = h('div', 'chips');
      const chip = (label: string, v: string, title = '') => {
        const b = h('button', 'chip' + (s.runway === v ? ' active' : ''), esc(label));
        if (title) b.title = title;
        b.onclick = () => {
          s.runway = v;
          renderCard();
          this.changed();
        };
        chips.appendChild(b);
      };
      chip('Best for wind', '');
      for (const r of a.runways) for (const end of [r.le, r.he]) chip(end.ident, end.ident, `${r.lengthFt.toLocaleString()} × ${r.widthFt} ft${r.hard ? '' : ' (unpaved)'}`);
      card.appendChild(chips);
    };
    q.oninput = renderResults;
    q.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') results.querySelector<HTMLButtonElement>('.ap-item')?.click();
    };
    renderResults();
    renderCard();

    right.appendChild(h('div', 'section-label', 'Start')).style.marginTop = '20px';
    right.appendChild(
      this.seg<Settings['startMode']>(
        [
          ['runway', 'On the runway'],
          ['approach', 'On final (10 NM)'],
          ['air', 'In the air (5,000 ft)'],
        ],
        () => s.startMode,
        (v) => (s.startMode = v),
        true,
      ),
    );
    grid.appendChild(right);
  }

  private aircraftCard(a: AircraftDef): HTMLElement {
    const s = this.s;
    const b = h('button', 'ac-card' + (s.aircraft === a.id ? ' active' : ''));
    b.dataset.id = a.id;
    const engines = a.engine.positions.length;
    const engine = a.engine.type === 'prop' ? `${engines > 1 ? engines + '× ' : ''}piston` : `${engines > 1 ? engines + '× ' : ''}jet${a.engine.afterburnerThrust ? ' + AB' : ''}`;
    b.innerHTML = `
      <svg class="sil" viewBox="0 0 120 80"><path d="${SILHOUETTES[a.id] ?? SILHOUETTES.trainer}"/></svg>
      <div>
        <div class="ac-role">${esc(a.role)}</div>
        <div class="ac-name">${esc(a.name)}</div>
        <p>${esc(a.description)}</p>
        <div class="specs"><span>Cruise ${a.speeds.cruise} kt</span><span>Stall ${a.speeds.stall} kt</span><span>${engine}</span><span>${(a.mass / 1000).toFixed(a.mass < 10000 ? 1 : 0)} t</span></div>
      </div>`;
    b.onclick = () => {
      s.aircraft = a.id;
      if (a.id === 'fighter' && s.livery === 'classic' && LIVERIES.some((l) => l.id === 'grey')) s.livery = 'grey';
      document.querySelectorAll<HTMLElement>('.ac-card').forEach((c) => c.classList.toggle('active', c.dataset.id === a.id));
      this.showTab('fly');
      this.changed();
    };
    return b;
  }

  private renderSummary(): void {
    const s = this.s;
    const ac = AIRCRAFT.find((a) => a.id === s.aircraft);
    const a = this.selected;
    const start = s.startMode === 'runway' ? `runway ${s.runway || '(best for wind)'}` : s.startMode === 'approach' ? `10 NM final ${s.runway ? 'runway ' + s.runway : ''}` : '5,000 ft overhead';
    $('menu-summary').innerHTML = `<b>${esc(ac?.name ?? '')}</b><span>${a ? `${esc(a.ident)} · ${esc(a.name)} · ${esc(start)}` : 'Choose an airport'}</span>`;
  }

  // ---------------------------------------------------------------------------------------------
  // Conditions
  // ---------------------------------------------------------------------------------------------

  private renderConditions(root: HTMLElement): void {
    const s = this.s;
    const w = s.weather;
    this.title(root, 'Conditions', 'Time of day and weather at your departure.');
    const time = this.group(root, 'Time');
    const hhmm = (v: number) => `${String(Math.floor(v) % 24).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`;
    this.row(time, 'Use real local time', 'The sun where you are flying, right now', this.toggle(() => s.realTime, (v) => (s.realTime = v), () => this.showTab('conditions')));
    const tod = this.row(time, 'Time of day', 'Local solar time at the airport', this.range({ min: 0, max: 24, step: 0.25, get: () => s.timeOfDay, set: (v) => (s.timeOfDay = v), fmt: hhmm }));
    tod.classList.toggle('disabled', s.realTime);

    const presets = this.group(root, 'Weather presets');
    const apply = (clouds: number, base: number, vis: number, wind: number, turb: number) => {
      Object.assign(w, { clouds, cloudBase: base, visibility: vis, windSpeed: wind, turbulence: turb });
      this.showTab('conditions');
      this.changed();
    };
    const chips = h('div', 'chips');
    const preset = (label: string, f: () => void) => {
      const b = h('button', 'chip', label);
      b.onclick = f;
      chips.appendChild(b);
    };
    preset('Clear', () => apply(0, 5000, 100, 4, 0.05));
    preset('Fair', () => apply(0.3, 4500, 60, 8, 0.15));
    preset('Broken', () => apply(0.65, 3500, 35, 14, 0.3));
    preset('Overcast', () => apply(0.95, 2200, 15, 18, 0.4));
    preset('Gusty', () => apply(0.4, 4000, 40, 28, 0.75));
    this.row(presets, 'Quick set', 'Overwrites the values below', chips);

    const wx = this.group(root, 'Weather');
    this.row(wx, 'Wind direction', 'Where the wind blows from', this.range({ min: 0, max: 355, step: 5, get: () => w.windDir, set: (v) => (w.windDir = v), fmt: (v) => `${String(v).padStart(3, '0')}°` }));
    this.row(wx, 'Wind speed', '', this.range({ min: 0, max: 45, step: 1, get: () => w.windSpeed, set: (v) => (w.windSpeed = v), fmt: (v) => (v ? `${v} kt` : 'Calm') }));
    this.row(wx, 'Turbulence', 'Gusts and bumps near the ground', this.range({ min: 0, max: 1, step: 0.05, get: () => w.turbulence, set: (v) => (w.turbulence = v), fmt: (v) => `${Math.round(v * 100)}%` }));
    this.row(wx, 'Cloud cover', '', this.range({ min: 0, max: 1, step: 0.05, get: () => w.clouds, set: (v) => (w.clouds = v), fmt: (v) => (v < 0.05 ? 'Clear' : v < 0.35 ? 'Few' : v < 0.6 ? 'Scattered' : v < 0.88 ? 'Broken' : 'Overcast') }));
    this.row(wx, 'Cloud base', 'Above the airport', this.range({ min: 1000, max: 12000, step: 250, get: () => w.cloudBase, set: (v) => (w.cloudBase = v), fmt: (v) => `${v.toLocaleString()} ft` }));
    this.row(wx, 'Visibility', '', this.range({ min: 2, max: 120, step: 1, get: () => w.visibility, set: (v) => (w.visibility = v), fmt: (v) => `${v} km` }));
  }

  // ---------------------------------------------------------------------------------------------
  // Graphics
  // ---------------------------------------------------------------------------------------------

  private renderGraphics(root: HTMLElement): void {
    const s = this.s;
    const g = s.graphics;
    this.title(root, 'Graphics', 'Changes apply instantly. Pick a preset, then fine-tune.');
    const custom = () => {
      g.preset = 'custom';
      root.querySelectorAll('.preset').forEach((p) => p.classList.remove('active'));
    };
    const presets = h('div', 'presets');
    for (const q of ['low', 'medium', 'high', 'ultra'] as Quality[]) {
      const b = h('button', 'preset' + (g.preset === q ? ' active' : ''), `<b>${q[0].toUpperCase() + q.slice(1)}</b><small>${QUALITY_TEXT[q]}</small>`);
      b.onclick = () => {
        s.graphics = presetGraphics(q, g);
        this.showTab('graphics');
        this.changed();
      };
      presets.appendChild(b);
    }
    root.appendChild(presets);

    const set = <K extends keyof GraphicsSettings>(k: K) => (v: GraphicsSettings[K]) => {
      g[k] = v;
      custom();
    };
    const display = this.group(root, 'Display');
    this.row(display, 'Render resolution', 'Lower is faster; above 100% supersamples', this.range({ min: 0.5, max: 1.5, step: 0.05, get: () => g.renderScale, set: set('renderScale'), fmt: (v) => `${Math.round(v * 100)}%` }));
    this.row(display, 'Anti-aliasing', 'Smooths jagged edges',
      this.select<GraphicsSettings['antialiasing']>([['off', 'Off'], ['fxaa', 'FXAA (fast)'], ['msaa2', 'MSAA 2×'], ['msaa4', 'MSAA 4×'], ['msaa8', 'MSAA 8×']], () => g.antialiasing, set('antialiasing')));
    this.row(display, 'Frame-rate limit', 'Saves battery and heat', this.select<string>([['0', 'Unlimited'], ['60', '60 FPS'], ['30', '30 FPS']], () => String(g.fpsCap), (v) => set('fpsCap')(Number(v) as GraphicsSettings['fpsCap'])));
    this.row(display, 'Show FPS counter', '', this.toggle(() => g.showFps, (v) => (g.showFps = v)));

    const light = this.group(root, 'Lighting & effects');
    this.row(light, 'HDR lighting', 'Filmic tone-mapping, realistic sun and sky', this.toggle(() => g.hdr, set('hdr')));
    this.row(light, 'Shadows', 'Aircraft, buildings and terrain shadows from the sun',
      this.seg<GraphicsSettings['shadows']>([['off', 'Off'], ['low', 'Low'], ['high', 'High']], () => g.shadows, set('shadows')));
    this.row(light, 'Ambient occlusion', 'Contact shadows in creases (GPU heavy)', this.toggle(() => g.ambientOcclusion, set('ambientOcclusion')));
    this.row(light, 'Bloom', 'Glow around the sun and bright lights', this.toggle(() => g.bloom, set('bloom')));
    this.row(light, 'Lens flare', 'When looking towards the sun', this.toggle(() => g.lensFlare, set('lensFlare')));
    this.row(light, 'City lights at night', 'NASA night-time satellite imagery', this.toggle(() => g.nightLights, set('nightLights')));

    const terrain = this.group(root, 'Terrain & sky');
    this.row(terrain, 'Terrain detail', 'Ground mesh and satellite imagery sharpness',
      this.range({ min: 1, max: 4, step: 1, get: () => g.terrainDetail, set: set('terrainDetail'), fmt: (v) => ['Low', 'Medium', 'High', 'Ultra'][v - 1] }));
    this.row(terrain, 'Clouds', '', this.seg<GraphicsSettings['clouds']>([['off', 'Off'], ['low', 'Low'], ['high', 'High']], () => g.clouds, set('clouds')));

    const world = this.group(root, 'World detail (OpenStreetMap)');
    this.row(world, '3D buildings', 'Every city in the world, from OpenStreetMap', this.toggle(() => g.buildings, set('buildings')));
    this.row(world, 'Building draw distance', '', this.range({ min: 1, max: 10, step: 0.5, get: () => g.buildingRange, set: set('buildingRange'), fmt: (v) => `${v} km` }));
    this.row(world, 'Roads', 'Draped road network, street lights at night', this.toggle(() => g.roads, set('roads')));
    this.row(world, 'Trees', 'Forests and parks', this.toggle(() => g.trees, set('trees')));
    this.row(world, 'Airport detail', 'Taxiways, aprons and markings', this.toggle(() => g.airportDetail, set('airportDetail')));

    const ion = this.group(root, 'Cesium ion content');
    if (!this.hasIon) {
      const n = h('div', 'notice', '<svg><use href="#i-help"/></svg><div>Add a free <b>Cesium ion</b> token (<code>VITE_CESIUM_ION_TOKEN</code>) to unlock Cesium World Terrain, Bing aerial imagery and Google Photorealistic 3D cities.</div>');
      ion.appendChild(n);
    }
    const r1 = this.row(ion, 'Cesium OSM Buildings', 'Global building tileset (replaces the built-in buildings)', this.toggle(() => g.ionBuildings, set('ionBuildings')));
    const r2 = this.row(ion, 'Photorealistic 3D cities', 'Google 3D tiles: photogrammetry of whole cities', this.toggle(() => g.photorealistic, set('photorealistic')));
    if (!this.hasIon) [r1, r2].forEach((r) => r.classList.add('disabled'));
  }

  // ---------------------------------------------------------------------------------------------
  // Controls, camera, audio, interface
  // ---------------------------------------------------------------------------------------------

  private renderControls(root: HTMLElement): void {
    const c = this.s.controls;
    this.title(root, 'Controls', 'Keyboard, mouse and joystick.');
    const fly = this.group(root, 'Flying');
    this.row(fly, 'Invert pitch', 'Up arrow pulls the nose up', this.toggle(() => c.invertPitch, (v) => (c.invertPitch = v)));
    this.row(fly, 'Auto-coordinate rudder', 'Rudder follows the ailerons for clean turns', this.toggle(() => c.autoRudder, (v) => (c.autoRudder = v)));
    this.row(fly, 'Keyboard sensitivity', 'How fast keys move the controls', this.range({ min: 0.4, max: 2, step: 0.1, get: () => c.keyboardSensitivity, set: (v) => (c.keyboardSensitivity = v), fmt: (v) => `${v.toFixed(1)}×` }));
    this.row(fly, 'Mouse yoke sensitivity', 'Toggle the mouse yoke with M', this.range({ min: 0.4, max: 2, step: 0.1, get: () => c.mouseSensitivity, set: (v) => (c.mouseSensitivity = v), fmt: (v) => `${v.toFixed(1)}×` }));
    const pad = this.group(root, 'Joystick & gamepad');
    this.row(pad, 'Detected device', 'Plug in and press any button', h('span', 'muted', esc(this.gamepadName || 'None')));
    this.row(pad, 'Dead zone', 'Ignore small stick movements', this.range({ min: 0, max: 0.3, step: 0.01, get: () => c.deadzone, set: (v) => (c.deadzone = v), fmt: (v) => `${Math.round(v * 100)}%` }));
    const keys = this.group(root, 'Keyboard reference');
    const list = h('div', 'keys');
    list.style.padding = '6px 16px';
    const k: [string, string][] = [
      ['Pitch / roll', '↑ ↓ ← → or W S A D'], ['Rudder', 'Q / E'], ['Throttle', 'PgUp / PgDn or + / −'], ['Trim', 'Home / End'],
      ['Flaps', 'F / Shift+F'], ['Gear', 'G'], ['Brakes / parking brake', 'Space / B'], ['Spoilers', '/'],
      ['Autopilot / panel', 'Z / Shift+Z'], ['Fly-by-wire', 'Y'], ['Camera', 'C, V, 1–0'], ['Mouse yoke', 'M'],
      ['Instruments / ND range', 'I / N'], ['Chat / pilots', 'T / Tab'], ['Hide interface', 'F1'], ['Respawn / pause', 'R / P'],
    ];
    for (const [a, b] of k) list.appendChild(h('div', '', `<span>${esc(a)}</span><span>${esc(b)}</span>`));
    keys.appendChild(list);
  }

  private renderCamera(root: HTMLElement): void {
    const c = this.s.camera;
    this.title(root, 'Camera', 'Views and how they move.');
    const g = this.group(root, 'Views');
    this.row(g, 'Default view', 'Used when you spawn', this.select<CameraMode>(CAMERA_MODES.map((m) => [m, CAMERA_LABELS[m]] as [CameraMode, string]), () => c.defaultView, (v) => (c.defaultView = v)));
    this.row(g, 'Field of view', 'Outside views', this.range({ min: 35, max: 90, step: 1, get: () => c.fov, set: (v) => (c.fov = v), fmt: (v) => `${v}°` }));
    this.row(g, 'Cockpit field of view', '', this.range({ min: 45, max: 100, step: 1, get: () => c.cockpitFov, set: (v) => (c.cockpitFov = v), fmt: (v) => `${v}°` }));
    const m = this.group(root, 'Motion');
    this.row(m, 'Camera shake', 'Turbulence, runway bumps and buffet', this.toggle(() => c.shake, (v) => (c.shake = v)));
    this.row(m, 'Chase smoothing', 'How lazily the chase camera follows', this.range({ min: 0, max: 1, step: 0.05, get: () => c.smoothing, set: (v) => (c.smoothing = v), fmt: (v) => `${Math.round(v * 100)}%` }));
    this.row(m, 'Smooth transitions', 'Glide between views instead of cutting', this.toggle(() => c.transitions, (v) => (c.transitions = v)));
    const l = this.group(root, 'Other pilots');
    this.row(l, 'Name labels', 'Callsigns above other aircraft', this.toggle(() => c.labels, (v) => (c.labels = v)));
    this.row(l, 'Label distance', '', this.range({ min: 5, max: 150, step: 5, get: () => c.labelRangeKm, set: (v) => (c.labelRangeKm = v), fmt: (v) => `${v} km` }));
  }

  private renderAudio(root: HTMLElement): void {
    const a = this.s.audio;
    this.title(root, 'Sound', 'Engine, wind, ground roll and warnings.');
    const g = this.group(root, 'Volume');
    this.row(g, 'Master volume', '', this.range({ min: 0, max: 1, step: 0.05, get: () => a.volume, set: (v) => (a.volume = v), fmt: (v) => `${Math.round(v * 100)}%` }));
    this.row(g, 'Mute', 'Shortcut: U', this.toggle(() => a.muted, (v) => (a.muted = v)));
  }

  private renderInterface(root: HTMLElement): void {
    const u = this.s.ui;
    this.title(root, 'Interface', 'What is shown on screen while flying.');
    const g = this.group(root, 'General');
    this.row(g, 'Units', '', this.seg<'aviation' | 'metric'>([['aviation', 'Knots · feet'], ['metric', 'km/h · metres']], () => u.units, (v) => (u.units = v)));
    this.row(g, 'Interface size', '', this.range({ min: 0.7, max: 1.4, step: 0.05, get: () => u.hudScale, set: (v) => (u.hudScale = v), fmt: (v) => `${Math.round(v * 100)}%` }));
    const p = this.group(root, 'Panels');
    this.row(p, 'Flight data strip', 'Speed, altitude, vertical speed, heading', this.toggle(() => u.dataStrip, (v) => (u.dataStrip = v)));
    this.row(p, 'Systems bar', 'Throttle, flaps, gear, brakes, autopilot', this.toggle(() => u.systemsBar, (v) => (u.systemsBar = v)));
    this.row(p, 'Primary flight display', 'Shortcut: I', this.toggle(() => u.pfd, (v) => (u.pfd = v)));
    this.row(p, 'Navigation display', '', this.toggle(() => u.nd, (v) => (u.nd = v)));
    this.row(p, 'Chat', '', this.toggle(() => u.chat, (v) => (u.chat = v)));
    this.row(p, 'Clean cockpit', 'Hide the 2D panels in the 3D cockpit', this.toggle(() => u.cleanCockpit, (v) => (u.cleanCockpit = v)));
  }
}
