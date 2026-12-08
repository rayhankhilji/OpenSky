import { AIRCRAFT } from '../aircraft';
import { LIVERIES } from '../models/aircraftModels';
import { airportByIdent, searchAirports, type Airport } from '../world/airports';
import type { Settings } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export class Menu {
  onFly: () => void = () => {};
  onResume: () => void = () => {};
  onChange: () => void = () => {};
  private selected: Airport | undefined;

  constructor(private s: Settings, hasIon: boolean) {
    // Aircraft cards.
    const list = $('aircraft-list');
    for (const a of AIRCRAFT) {
      const b = document.createElement('button');
      b.className = 'ac-card';
      b.dataset.id = a.id;
      b.innerHTML = `<span class="role">${esc(a.role)}</span><b>${esc(a.name)}</b><p>${esc(a.description)}</p>`;
      b.onclick = () => {
        s.aircraft = a.id;
        if (a.id === 'fighter' && s.livery === 'classic') s.livery = 'grey';
        this.render();
        this.onChange();
      };
      list.appendChild(b);
    }
    const liv = $('livery-list');
    for (const l of LIVERIES) {
      const b = document.createElement('button');
      b.className = 'livery';
      b.title = l.name;
      b.dataset.id = l.id;
      const c = (x: number[]) => `rgb(${x.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})`;
      b.style.background = `linear-gradient(135deg, ${c(l.base)} 0 45%, ${c(l.primary)} 45% 75%, ${c(l.secondary)} 75%)`;
      b.onclick = () => {
        s.livery = l.id;
        this.render();
        this.onChange();
      };
      liv.appendChild(b);
    }

    const cs = $<HTMLInputElement>('callsign');
    cs.value = s.callsign;
    cs.oninput = () => (s.callsign = cs.value.trim());

    const search = $<HTMLInputElement>('airport-search');
    search.oninput = () => this.renderResults(search.value);
    search.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const first = searchAirports(search.value, 1)[0];
        if (first) this.selectAirport(first);
      }
    };

    $('start-mode').querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        s.startMode = b.dataset.v as Settings['startMode'];
        this.render();
      };
    });

    const bindRange = (id: string, get: () => number, set: (v: number) => void) => {
      const el = $<HTMLInputElement>(id);
      el.value = String(get());
      el.oninput = () => {
        set(Number(el.value));
        this.render();
        this.onChange();
      };
    };
    const bindCheck = (id: string, get: () => boolean, set: (v: boolean) => void) => {
      const el = $<HTMLInputElement>(id);
      el.checked = get();
      el.onchange = () => {
        set(el.checked);
        this.render();
        this.onChange();
      };
    };
    bindRange('tod', () => s.timeOfDay, (v) => ((s.timeOfDay = v), (s.realTime = false), ($<HTMLInputElement>('tod-real').checked = false)));
    bindCheck('tod-real', () => s.realTime, (v) => (s.realTime = v));
    bindRange('wind-dir', () => s.weather.windDir, (v) => (s.weather.windDir = v));
    bindRange('wind-speed', () => s.weather.windSpeed, (v) => (s.weather.windSpeed = v));
    bindRange('turb', () => s.weather.turbulence, (v) => (s.weather.turbulence = v));
    bindRange('clouds', () => s.weather.clouds, (v) => (s.weather.clouds = v));
    bindRange('vis', () => s.weather.visibility, (v) => (s.weather.visibility = v));
    bindRange('volume', () => s.volume, (v) => (s.volume = v));
    bindCheck('shadows', () => s.graphics.shadows, (v) => (s.graphics.shadows = v));
    bindCheck('buildings', () => s.graphics.buildings, (v) => (s.graphics.buildings = v));
    bindCheck('photoreal', () => s.graphics.photorealistic, (v) => (s.graphics.photorealistic = v));
    bindCheck('autorudder', () => s.autoRudder, (v) => (s.autoRudder = v));
    bindCheck('invert', () => s.invertPitch, (v) => (s.invertPitch = v));
    const q = $<HTMLSelectElement>('quality');
    q.value = s.graphics.quality;
    q.onchange = () => {
      s.graphics.quality = q.value as Settings['graphics']['quality'];
      this.onChange();
    };
    if (!hasIon) {
      document.querySelectorAll('.ion-only').forEach((el) => {
        el.classList.add('disabled');
        (el as HTMLElement).title = 'Set VITE_CESIUM_ION_TOKEN to enable';
      });
    }
    $('btn-fly').onclick = () => this.onFly();
    $('btn-resume').onclick = () => this.onResume();

    this.selected = airportByIdent(s.airport) ?? searchAirports('', 1)[0];
    this.renderResults('');
    this.render();
  }

  get airport(): Airport | undefined {
    return this.selected;
  }

  show(canResume: boolean): void {
    $('menu').classList.remove('hidden');
    $('btn-resume').classList.toggle('hidden', !canResume);
    $<HTMLButtonElement>('btn-fly').textContent = canResume ? 'Fly from here ✈' : 'Fly ✈';
    this.render();
  }

  hide(): void {
    $('menu').classList.add('hidden');
  }

  get visible(): boolean {
    return !$('menu').classList.contains('hidden');
  }

  setOnline(text: string, cls: string): void {
    const el = $('menu-online');
    el.textContent = text;
    el.className = `pill ${cls}`;
  }

  private selectAirport(a: Airport): void {
    this.selected = a;
    this.s.airport = a.ident;
    this.s.runway = '';
    this.renderResults(($<HTMLInputElement>('airport-search')).value);
    this.render();
  }

  private renderResults(q: string): void {
    const box = $('airport-results');
    box.innerHTML = '';
    const results = searchAirports(q, 40);
    for (const a of results) {
      const b = document.createElement('button');
      b.className = 'ap-item' + (this.selected?.ident === a.ident ? ' active' : '');
      b.innerHTML = `<span class="id">${esc(a.ident)}</span><span class="nm">${esc(a.name)}</span><span class="ct">${esc([a.city, a.country].filter(Boolean).join(', '))}</span>`;
      b.onclick = () => this.selectAirport(a);
      box.appendChild(b);
    }
  }

  render(): void {
    const s = this.s;
    document.querySelectorAll<HTMLElement>('.ac-card').forEach((el) => el.classList.toggle('active', el.dataset.id === s.aircraft));
    document.querySelectorAll<HTMLElement>('.livery').forEach((el) => el.classList.toggle('active', el.dataset.id === s.livery));
    $('start-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.v === s.startMode));
    const h = Math.floor(s.timeOfDay), m = Math.round((s.timeOfDay - h) * 60);
    $('tod-val').textContent = s.realTime ? 'real time' : `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')} local`;
    $('wind-val').textContent = s.weather.windSpeed > 0 ? `${String(s.weather.windDir).padStart(3, '0')}° at ${s.weather.windSpeed} kt` : 'calm';
    $('vis-val').textContent = `${s.weather.visibility} km`;
    const sel = $('airport-selected');
    const a = this.selected;
    if (!a) {
      sel.innerHTML = '';
      return;
    }
    sel.innerHTML = `<div><b>${esc(a.ident)}</b> ${esc(a.name)} <span class="muted">· ${Math.round(a.elevFt)} ft</span></div><div class="rwy-list"></div>`;
    const rl = sel.querySelector('.rwy-list')!;
    const auto = document.createElement('button');
    auto.textContent = 'Auto (into wind)';
    auto.className = s.runway === '' ? 'active' : '';
    auto.onclick = () => ((s.runway = ''), this.render());
    rl.appendChild(auto);
    for (const r of a.runways) {
      for (const end of [r.le, r.he]) {
        const b = document.createElement('button');
        b.textContent = end.ident;
        b.title = `${r.lengthFt.toLocaleString()} ft × ${r.widthFt} ft${r.hard ? '' : ' (soft)'}`;
        b.className = s.runway === end.ident ? 'active' : '';
        b.onclick = () => ((s.runway = end.ident), this.render());
        rl.appendChild(b);
      }
    }
  }
}
