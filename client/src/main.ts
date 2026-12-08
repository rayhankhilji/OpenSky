import './cesiumBase';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import './styles.css';
import * as Cesium from 'cesium';
import { aircraftById } from './aircraft';
import { FlightAudio } from './audio/audio';
import { multiplayerUrl } from './config';
import { Controls, type Action } from './input/controls';
import { Multiplayer, type RemotePlayer } from './net/multiplayer';
import { AircraftVisual, type VisualState } from './render/aircraftVisual';
import { CameraController, CAMERA_LABELS, CAMERA_MODES, type CameraMode } from './render/camera';
import { FlightModel, type Telemetry } from './sim/flightModel';
import { DEG, FT, KT, qfromBasis, RAD, v3, vadd, vcross, vdot, vscale, type V3 } from './sim/math';
import { JsbFlightModel } from './sim/jsbFlightModel';
import { FgPropertySource, type FgPropContext } from './models/fgProps';
import { defaultAutopilot, type AircraftDef, type PhysEnv } from './sim/types';
import { Hud, type Tool } from './ui/hud';
import { Menu } from './ui/menu';
import { NavDisplay, type Traffic } from './ui/navDisplay';
import { PrimaryFlightDisplay } from './ui/pfd';
import { loadSettings, saveSettings, type Settings } from './ui/settings';
import { AirportRenderer, bestRunway, destination, distance, loadAirports, runwayStart, type Airport, type RunwayStart } from './world/airports';
import { CityLayer } from './world/osm/cityLayer';
import { fromCart, toCart, World } from './world/world';
import { CockpitRenderer } from './cockpit';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface RemoteVisual {
  player: RemotePlayer;
  visual: AircraftVisual;
  label: Cesium.Label;
  last: { lat: number; lon: number; altFt: number; heading: number } | null;
}

class Game {
  world = new World();
  settings: Settings = loadSettings();
  ap = defaultAutopilot();
  controls!: Controls;
  camera!: CameraController;
  menu!: Menu;
  hud!: Hud;
  pfd!: PrimaryFlightDisplay;
  nd!: NavDisplay;
  audio = new FlightAudio();
  net = new Multiplayer(multiplayerUrl());
  airports!: AirportRenderer;
  city!: CityLayer;

  def: AircraftDef = aircraftById(this.settings.aircraft);
  fm: FlightModel | JsbFlightModel | null = null;
  private jsbCache = new Map<string, Promise<JsbFlightModel>>();
  private fgProps: FgPropertySource | null = null;
  private litModels = new WeakSet<Cesium.Model>();
  visual: AircraftVisual | null = null;
  cockpit: CockpitRenderer | null = null;
  env: PhysEnv | null = null;
  tel: Telemetry | null = null;
  remotes = new Map<number, RemoteVisual>();
  labels!: Cesium.LabelCollection;

  flying = false;
  paused = false;
  spawning = false;
  showPlayers = false;
  apPanel = false;
  hudHidden = false;
  private lastFrame = performance.now();
  private hudTimer = 0;
  private pfdTimer = 0;
  private ndTimer = 0;
  private fpsAcc = { t: 0, n: 0 };
  private menuOrbit = 0;
  private spawnInfo: RunwayStart | null = null;
  private groundElevation = 0;

  async start(): Promise<void> {
    await this.world.init($('globe'), $('credits'));
    this.world.weather = this.settings.weather;
    const scene = this.world.scene;
    this.labels = scene.primitives.add(new Cesium.LabelCollection({ scene }));
    this.airports = new AirportRenderer(scene, () => scene.terrainProvider);
    this.city = new CityLayer(scene, { sampleHeights: (ll) => this.world.sampleHeights(ll) });
    this.camera = new CameraController(scene.camera);
    this.cockpit = new CockpitRenderer(scene);
    this.controls = new Controls(scene.canvas);
    this.controls.onAction = (a, shift) => this.onAction(a, shift);
    this.controls.onViewKey = (i) => {
      if (!this.menu.visible && this.flying) this.setCamera(CAMERA_MODES[i], true);
    };
    this.hud = new Hud(this.ap);
    this.hud.onChatSend = (t) => this.net.chat(t);
    this.hud.onApChange = () => this.onApToggle(false);
    this.hud.onTool = (t) => this.onTool(t);
    this.hud.onCamera = (m) => this.setCamera(m, false);
    this.pfd = new PrimaryFlightDisplay($('pfd-holder'));
    this.nd = new NavDisplay($('nd-holder'));
    this.bindPointer(scene.canvas);
    $('help-close').onclick = () => $('help').classList.add('hidden');
    $('crash-reset').onclick = () => this.respawn();
    $('crash-menu').onclick = () => this.openMenu();

    $('loading-text').textContent = 'Loading airports…';
    await loadAirports();
    this.menu = new Menu(this.settings, this.world.hasIon);
    this.menu.onFly = () => void this.fly();
    this.menu.onResume = () => this.closeMenu();
    this.menu.onChange = () => this.applySettings();
    this.applySettings();

    this.net.onStatus = () => this.onNetStatus();
    this.net.onChat = (m) => this.hud.chat(m);
    this.net.onRenamed = (cs) => {
      if (this.flying) this.hud.setInfo(cs, this.def.name);
    };
    this.net.onJoin = (p) => this.addRemote(p);
    this.net.onLeave = (p) => this.removeRemote(p.info.id);
    this.net.onMeta = (p) => {
      this.removeRemote(p.info.id);
      this.addRemote(p);
    };
    // Connect immediately so the menu shows who is online.
    this.net.connect(this.callsign(), this.settings.aircraft, this.settings.livery);

    scene.preUpdate.addEventListener(() => this.frame());
    this.previewAirport();
    $('loading').classList.add('hidden');
    this.menu.show(false);
    window.addEventListener('resize', () => this.pfd.resize());
    window.addEventListener('beforeunload', () => saveSettings(this.settings));
  }

  private fgPropContext(fm: JsbFlightModel): FgPropContext {
    return {
      inputs: this.controls.inputs,
      internalView: () => this.camera.activeShot === 'cockpit',
      localSeconds: () => {
        const t = Cesium.JulianDate.toDate(this.world.viewer.clock.currentTime);
        const utc = t.getUTCHours() * 3600 + t.getUTCMinutes() * 60 + t.getUTCSeconds();
        return (((utc + (this.currentLatLon().lon / 15) * 3600) % 86400) + 86400) % 86400;
      },
      temperatureC: () => (fm.jsb.get('atmosphere/T-R') - 491.67) / 1.8,
      rain: () => 0,
    };
  }

  private callsign(): string {
    if (!this.settings.callsign) {
      this.settings.callsign = `Pilot${Math.floor(100 + Math.random() * 900)}`;
      ($('callsign') as HTMLInputElement | null)?.setAttribute('placeholder', this.settings.callsign);
    }
    return this.settings.callsign;
  }

  private applySettings(): void {
    const s = this.settings;
    this.world.weather = s.weather;
    this.world.applyGraphics(s.graphics);
    const g = s.graphics;
    const q = g.preset === 'custom' ? (['low', 'medium', 'high', 'ultra'] as const)[g.terrainDetail - 1] : g.preset;
    // Cesium OSM Buildings replaces the built-in OpenStreetMap buildings when enabled.
    this.city?.setOptions({
      buildings: g.buildings && !(this.world.hasIon && g.ionBuildings) && !g.photorealistic,
      roads: g.roads && !g.photorealistic,
      trees: g.trees && !g.photorealistic,
      airportDetail: g.airportDetail && !g.photorealistic,
      radiusKm: g.buildingRange,
      quality: q,
    });
    this.world.applyVisibility();
    void this.world.setBuildings(s.graphics.ionBuildings);
    void this.world.setPhotorealistic(s.graphics.photorealistic);
    this.audio.volume = s.audio.volume;
    this.audio.muted = s.audio.muted;
    const c = this.controls.settings;
    c.invertPitch = s.controls.invertPitch;
    c.keyboardRate = 2.2 * s.controls.keyboardSensitivity;
    c.mouseSensitivity = s.controls.mouseSensitivity;
    c.deadzone = s.controls.deadzone;
    if (this.fm) this.fm.autoRudder = s.controls.autoRudder;
    this.camera.options = {
      fov: s.camera.fov,
      cockpitFov: s.camera.cockpitFov,
      shake: s.camera.shake,
      smoothing: s.camera.smoothing,
      transitions: s.camera.transitions,
    };
    this.hud.applyInterface(s.ui, this.apPanel);
    if (!s.graphics.showFps) this.hud.setFps(null);
    const range = new Cesium.DistanceDisplayCondition(0, s.camera.labelRangeKm * 1000);
    for (const r of this.remotes.values()) r.label.distanceDisplayCondition = range;
    const ap = this.menu?.airport;
    if (s.realTime) this.world.setRealTime();
    else this.world.setTimeOfDay(s.timeOfDay, this.fm && this.env ? this.currentLatLon().lon : ap?.lon ?? 0);
    saveSettings(s);
  }

  private onNetStatus(): void {
    const n = this.net;
    const cls = n.status === 'online' ? 'online' : n.status === 'error' ? 'error' : 'offline';
    const text = n.status === 'online' ? `● ${n.online} online` : n.statusText;
    this.hud.setStatus(text, cls);
    this.menu?.setOnline(n.status === 'online' ? `● ${n.online} pilot${n.online === 1 ? '' : 's'} online` : n.statusText, cls);
  }

  // ------------------------------------------------------------------------------------------------
  // Menu / spawning
  // ------------------------------------------------------------------------------------------------

  private previewAirport(): void {
    const a = this.menu.airport;
    if (!a) return;
    this.menuOrbit = 0;
    if (!this.settings.realTime) this.world.setTimeOfDay(this.settings.timeOfDay, a.lon);
  }

  openMenu(): void {
    this.menu.gamepadName = this.controls.gamepadName;
    this.menu.show(this.flying && !this.fm?.crashed);
    this.controls.enabled = false;
  }

  closeMenu(): void {
    this.menu.hide();
    this.controls.enabled = true;
    this.applySettings();
  }

  private chooseStart(a: Airport): RunwayStart {
    const s = this.settings;
    for (const r of a.runways) {
      if (r.le.ident === s.runway) return runwayStart(r, 'le');
      if (r.he.ident === s.runway) return runwayStart(r, 'he');
    }
    return bestRunway(a, s.weather.windDir);
  }

  async fly(): Promise<void> {
    const a = this.menu.airport;
    if (!a || this.spawning) return;
    this.audio.start();
    this.closeMenu();
    this.callsign();
    saveSettings(this.settings);
    const newDef = aircraftById(this.settings.aircraft);
    const changed = !this.visual || this.visual.aircraftId !== newDef.id || this.visual.liveryId !== this.settings.livery;
    this.def = newDef;
    // Sends our (possibly renamed) callsign and aircraft if already connected.
    this.net.connect(this.callsign(), newDef.id, this.settings.livery);
    this.spawnInfo = this.chooseStart(a);
    await this.spawn(changed);
  }

  respawn(): void {
    if (this.spawning) return;
    void this.spawn(false);
  }

  private async spawn(rebuildVisual: boolean): Promise<void> {
    const rs = this.spawnInfo;
    if (!rs) return;
    this.spawning = true;
    this.hud.showCrash(null);
    $('hud').classList.remove('hidden');
    const def = this.def;
    const mode = this.settings.startMode;
    if (!this.settings.realTime) this.world.setTimeOfDay(this.settings.timeOfDay, rs.lon);

    let lat = rs.lat, lon = rs.lon, heading = rs.heading;
    const rwyEnd = rs.end === 'le' ? rs.runway.le : rs.runway.he;
    if (mode === 'approach') {
      const p = destination(rwyEnd.lat, rwyEnd.lon, heading + 180, 18520);
      lat = p.lat;
      lon = p.lon;
    }

    // Look at the spawn point so its terrain streams in, then wait for it.
    const loading = $('loading');
    loading.classList.remove('hidden');
    $('loading-text').textContent = `Loading terrain at ${this.menu.airport?.ident ?? ''}…`;
    const scene = this.world.scene;
    const elevGuess = (this.menu.airport?.elevFt ?? 0) * FT;
    scene.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, elevGuess + 60),
      orientation: { heading: heading * DEG, pitch: -20 * DEG, roll: 0 },
    });
    const t0 = performance.now();
    const exact = await this.world.exactHeight(rs.lon, rs.lat);
    // Physics needs full-detail ground; the rendered globe should also have refined (so the aircraft
    // does not visibly float), but on a slow connection we stop waiting for the visuals after a while.
    let groundH: number | undefined;
    while (performance.now() - t0 < 25000) {
      await new Promise((r) => setTimeout(r, 150));
      const physicsReady = this.world.detailedGroundReady(rs.lon, rs.lat);
      groundH = this.world.groundHeight(Cesium.Cartographic.fromDegrees(rs.lon, rs.lat));
      const rendered = scene.globe.getHeight(Cesium.Cartographic.fromDegrees(rs.lon, rs.lat));
      const visualReady = rendered !== undefined && (exact === undefined || Math.abs(rendered - exact) < 1.5);
      const waited = performance.now() - t0;
      if (groundH !== undefined && physicsReady && waited > 600 && (visualReady || waited > 12000)) break;
    }
    if (groundH === undefined) groundH = exact;
    if (groundH === undefined) groundH = elevGuess;
    this.groundElevation = groundH;
    loading.classList.add('hidden');

    // Build the aircraft.
    let fm: FlightModel | JsbFlightModel;
    if (def.jsbsim) {
      $('loading-text').textContent = 'Loading JSBSim flight dynamics…';
      loading.classList.remove('hidden');
      let p = this.jsbCache.get(def.jsbsim);
      if (!p) {
        p = JsbFlightModel.create(def, def.jsbsim);
        this.jsbCache.set(def.jsbsim, p);
        p.catch(() => this.jsbCache.delete(def.jsbsim!));
      }
      try {
        fm = await p;
      } catch (e) {
        console.error('JSBSim failed to load, falling back to the built-in model', e);
        fm = new FlightModel(def);
      }
      loading.classList.add('hidden');
    } else {
      fm = new FlightModel(def);
    }
    fm.autoRudder = this.settings.controls.autoRudder;
    let alt: number;
    let pitch = 0;
    let speed = 0;
    let onGround = false;
    const inp = this.controls.inputs;
    if (mode === 'runway') {
      alt = groundH + FlightModel.groundHeight(def) + 0.15;
      pitch = FlightModel.groundPitch(def);
      onGround = true;
    } else if (mode === 'approach') {
      alt = groundH + 18520 * Math.tan(3 * DEG) + 15;
      speed = (def.speeds.vref + 15) * KT;
    } else {
      alt = groundH + 5000 * FT;
      speed = Math.min(def.speeds.cruise * 0.8, def.id === 'airliner' ? 250 : def.id === 'fighter' ? 350 : def.speeds.cruise) * KT;
      pitch = 2 * DEG;
    }
    const pos = fromCart(Cesium.Cartesian3.fromDegrees(lon, lat, alt));
    const env0 = this.world.physEnv(pos, 0);
    const h = heading * DEG;
    const horiz = vadd(vscale(env0.east, Math.sin(h)), vscale(env0.north, Math.cos(h)));
    const bx = vadd(vscale(horiz, Math.cos(pitch)), vscale(env0.up, Math.sin(pitch)));
    const by = vadd(vscale(env0.east, Math.cos(h)), vscale(env0.north, -Math.sin(h)));
    const bz = vcross(bx, by);
    const q = qfromBasis(bx, by, bz);
    fm.reset(pos, q, vscale(horiz, speed), onGround);

    // Controls & configuration for the start.
    inp.parkingBrake = false;
    inp.reverse = false;
    inp.trim = 0;
    inp.spoilers = 0;
    if (mode === 'runway') {
      inp.throttle = 0;
      inp.flapIndex = Math.min(1, def.flaps.positions.length - 1);
      inp.gearDown = true;
      fm.setEngineState(0, def.flaps.positions[inp.flapIndex], true);
    } else if (mode === 'approach') {
      inp.flapIndex = def.flaps.positions.length - 1;
      inp.gearDown = true;
      inp.throttle = def.engine.type === 'jet' ? 0.55 : 0.45;
      fm.setEngineState(inp.throttle, def.flaps.positions[inp.flapIndex], true);
    } else {
      inp.flapIndex = 0;
      inp.gearDown = !def.retractableGear;
      inp.throttle = def.engine.type === 'jet' ? 0.65 : 0.75;
      fm.setEngineState(inp.throttle, 0, inp.gearDown);
    }
    this.fm = fm;
    this.ap.engaged = false;

    if (rebuildVisual || !this.visual) {
      this.visual?.destroy();
      this.visual = new AircraftVisual(scene, def.id, this.settings.livery, {
        local: true,
        enginePositions: def.engine.positions,
        tail: { x: Math.min(...def.contacts.map((c) => c.pos.x)) - 0.5, y: 0, z: 0 },
        fg: fgVisual(def),
      });
    }
    this.fgProps = fm instanceof JsbFlightModel && def.fgModel ? new FgPropertySource(fm, this.fgPropContext(fm)) : null;
    this.visual.propSource = this.fgProps;
    const firstFlight = !this.flying;
    const view = firstFlight ? this.settings.camera.defaultView : this.camera.mode === 'tower' || this.camera.mode === 'flyby' ? 'chase' : this.camera.mode;
    this.setCamera(view, false);
    this.flying = true;
    this.paused = false;
    this.spawning = false;
    this.lastFrame = performance.now();
    this.hud.setInfo(this.net.myCallsign || this.callsign(), def.name);
    const where = mode === 'runway' ? `Runway ${rwyEnd.ident}` : mode === 'approach' ? `10 NM final runway ${rwyEnd.ident}` : '5,000 ft';
    this.hud.toast(`${def.name} · ${this.menu.airport?.ident} · ${where}`, 4000);
    if (mode === 'runway') this.hud.toast('Throttle up with PgUp / + and rotate at ' + def.speeds.vr + ' kt', 6000);
  }

  // ------------------------------------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------------------------------------

  private bindPointer(canvas: HTMLCanvasElement): void {
    let dragging = false;
    let lx = 0, ly = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.controls.mouseYoke && e.button === 0) return;
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.camera.drag(e.clientX - lx, e.clientY - ly);
      lx = e.clientX;
      ly = e.clientY;
    });
    const end = () => (dragging = false);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('dblclick', () => this.camera.resetLook());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.camera.wheel(e.deltaY);
      },
      { passive: false },
    );
  }

  private onAction(a: Action, shift: boolean): void {
    if (a === 'menu') {
      if (!$('help').classList.contains('hidden')) $('help').classList.add('hidden');
      else if (this.menu.visible) {
        if (this.flying) this.closeMenu();
      } else this.openMenu();
      return;
    }
    if (this.menu.visible) return;
    const def = this.def;
    switch (a) {
      case 'camera': {
        const i = CAMERA_MODES.indexOf(this.camera.mode);
        this.setCamera(CAMERA_MODES[(i + (shift ? -1 : 1) + CAMERA_MODES.length) % CAMERA_MODES.length], true);
        break;
      }
      case 'cockpit':
        this.setCamera(this.camera.mode === 'cockpit' ? 'chase' : 'cockpit', true);
        break;
      case 'instruments': {
        const u = this.settings.ui;
        const on = !(u.pfd || u.nd);
        u.pfd = on;
        u.nd = on;
        this.applySettings();
        break;
      }
      case 'hideHud':
        this.hudHidden = !this.hudHidden;
        document.body.classList.toggle('hud-off', this.hudHidden);
        if (this.hudHidden) this.hud.toast('Interface hidden · F1 to show', 1800);
        break;
      case 'pause':
        this.paused = !this.paused;
        break;
      case 'reset':
        this.respawn();
        break;
      case 'autopilot':
        if (shift) {
          this.toggleApPanel();
          break;
        }
        this.ap.engaged = !this.ap.engaged;
        this.onApToggle(true);
        break;
      case 'chat':
        this.hud.focusChat();
        break;
      case 'help':
        $('help').classList.toggle('hidden');
        break;
      case 'players':
        this.showPlayers = !this.showPlayers;
        this.hud.setToolState('players', this.showPlayers);
        break;
      case 'mouseYoke':
        this.hud.toast(this.controls.mouseYoke ? 'Mouse yoke ON - move the mouse to fly, right-drag to look' : 'Mouse yoke OFF', 2500);
        break;
      case 'smoke':
        if (!def.hasSmoke) {
          this.controls.smoke = false;
          this.hud.toast('No smoke system on this aircraft', 1500);
        } else this.hud.toast(this.controls.smoke ? 'Smoke ON' : 'Smoke OFF', 1200);
        break;
      case 'navRange':
        this.hud.toast(`Nav display: ${this.nd.cycleRange()} NM`, 1000);
        break;
      case 'gear':
        if (!def.retractableGear) this.hud.toast('Fixed landing gear', 1200);
        else if (this.fm?.onGround && !this.controls.inputs.gearDown) {
          this.controls.inputs.gearDown = true;
          this.hud.toast('Gear cannot retract on the ground', 1500);
        } else this.hud.toast(this.controls.inputs.gearDown ? 'Gear DOWN' : 'Gear UP', 1200);
        break;
      case 'flapsDown':
      case 'flapsUp': {
        const i = Math.min(this.controls.inputs.flapIndex, def.flaps.labels.length - 1);
        this.controls.inputs.flapIndex = i;
        if (def.flaps.labels.length > 1) this.hud.toast(`Flaps ${def.flaps.labels[i]}`, 1000);
        break;
      }
      case 'spoilers':
        if (!def.hasSpoilers) this.controls.inputs.spoilers = 0;
        else this.hud.toast(this.controls.inputs.spoilers > 0 ? 'Spoilers EXTENDED' : 'Spoilers RETRACTED', 1200);
        break;
      case 'parkingBrake':
        this.hud.toast(this.controls.inputs.parkingBrake ? 'Parking brake SET' : 'Parking brake RELEASED', 1200);
        break;
      case 'fbw':
        if (this.fm && def.fbw) {
          this.fm.fbwEnabled = !this.fm.fbwEnabled;
          this.hud.toast(this.fm.fbwEnabled ? 'Fly-by-wire: NORMAL LAW' : 'Fly-by-wire: DIRECT LAW', 2000);
        }
        break;
      case 'sound':
        this.settings.audio.muted = !this.settings.audio.muted;
        this.audio.muted = this.settings.audio.muted;
        this.hud.toast(this.audio.muted ? 'Sound muted' : 'Sound on', 1000);
        saveSettings(this.settings);
        break;
    }
  }

  private setCamera(m: CameraMode, announce: boolean): void {
    this.camera.setMode(m);
    this.hud.setCamera(m);
    if (announce) this.hud.toast(`Camera: ${CAMERA_LABELS[m]}`, 1200);
  }

  private toggleApPanel(): void {
    this.apPanel = !this.apPanel;
    this.hud.applyInterface(this.settings.ui, this.apPanel);
  }

  private onTool(t: Tool): void {
    const u = this.settings.ui;
    switch (t) {
      case 'camera':
        this.hud.toggleCameraMenu();
        return;
      case 'pfd':
        u.pfd = !u.pfd;
        break;
      case 'nd':
        u.nd = !u.nd;
        break;
      case 'ap':
        this.toggleApPanel();
        return;
      case 'players':
        this.onAction('players', false);
        return;
      case 'chat':
        u.chat = !u.chat;
        if (u.chat) setTimeout(() => this.hud.focusChat(), 0);
        break;
      case 'help':
        $('help').classList.toggle('hidden');
        return;
      case 'menu':
        this.openMenu();
        return;
    }
    this.applySettings();
  }

  private onApToggle(fromKey: boolean): void {
    const t = this.tel;
    if (this.ap.engaged) {
      if (!t || t.onGround) {
        this.ap.engaged = false;
        this.hud.toast('Autopilot needs to be airborne', 1500);
        return;
      }
      if (fromKey || !this.apInitialised) {
        this.ap.heading = Math.round(t.heading);
        this.ap.altitude = (Math.round((t.altitude * 3.28084) / 100) * 100) / 3.28084;
        this.ap.speed = Math.round(t.ias / 5) * 5;
        this.ap.vs = 0;
        this.ap.hdgMode = true;
        this.ap.altMode = true;
        this.ap.spdMode = true;
        this.ap.vsMode = false;
        this.apInitialised = true;
      }
      this.audio.chime(1100, 1);
      this.hud.toast('Autopilot ENGAGED', 1500);
    } else {
      this.audio.chime(700, 3);
      this.hud.toast('Autopilot DISENGAGED', 1500);
    }
  }
  private apInitialised = false;
  private night = false;

  // ------------------------------------------------------------------------------------------------
  // Main loop
  // ------------------------------------------------------------------------------------------------

  private currentLatLon(): { lat: number; lon: number; alt: number } {
    const c = Cesium.Cartographic.fromCartesian(toCart(this.fm!.pos));
    return { lat: c.latitude * RAD, lon: c.longitude * RAD, alt: c.height };
  }

  private frame(): void {
    const now = performance.now();
    this.city.update(this.world.scene.camera.positionWC, now, this.night);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.fpsAcc.t += dt;
    this.fpsAcc.n++;
    if (this.fpsAcc.t > 1) {
      this.hud.setFps(this.settings.graphics.showFps ? this.fpsAcc.n / this.fpsAcc.t : null);
      this.fpsAcc = { t: 0, n: 0 };
    }

    const fm = this.fm;
    if (!fm || !this.flying || this.spawning) {
      this.cockpit?.setActive(false);
      this.menuBackdrop(dt);
      this.updateRemotes(now, null);
      return;
    }

    const def = this.def;
    this.controls.update(dt, def.flaps.positions.length - 1, fm.onGround, this.menu.visible);
    const env = this.world.physEnv(fm.pos, dt);
    this.env = env;
    if (!this.paused) {
      const ev = fm.step(dt, this.controls.inputs, env, this.ap);
      if (ev.touchdown) {
        const fpm = Math.round(-ev.touchdown.vs * 196.85);
        this.audio.touchdown(-ev.touchdown.vs);
        if (ev.touchdown.groundSpeed > 15) {
          const grade = fpm < 120 ? 'Butter!' : fpm < 300 ? 'Smooth' : fpm < 500 ? 'Firm' : 'Hard';
          this.hud.toast(`Touchdown ${fpm} fpm · ${grade}`, 4000);
        }
      }
      if (ev.apDisconnect) this.onApToggle(false);
      if (ev.crash) {
        this.audio.crash();
        this.hud.showCrash(ev.crash);
        this.ap.engaged = false;
      }
    }
    const tel = fm.telemetry(env);
    this.tel = tel;

    // Visuals.
    const vs: VisualState = {
      pos: fm.pos,
      q: fm.q,
      elevator: fm.elevator,
      aileron: fm.aileron,
      rudder: fm.rudder,
      flap: fm.flap,
      gearPos: fm.gearPos,
      spoiler: fm.spoiler,
      propAngle: fm.propAngle,
      power: fm.n1,
      rpm: fm.rpm,
      afterburner: fm.ab,
      gearCompression: fm.gearCompression,
      wheelAngle: fm.wheelAngle,
      steerAngle: fm.steerAngle,
      smoke: this.controls.smoke && def.hasSmoke && !fm.crashed,
      altitude: tel.altitude,
    };
    const inCockpit = this.camera.activeShot === 'cockpit';
    document.body.classList.toggle('view-cockpit', inCockpit);
    this.visual?.setCockpitView(inCockpit);
    this.fgProps?.update(dt);
    this.visual?.update(vs, now / 1000);
    const vm = this.visual?.model;
    if (vm && !this.litModels.has(vm)) {
      this.litModels.add(vm);
      this.world.configureModelLighting(vm);
    }
    // FlightGear models carry their own 3D cockpit; the generic one is only for the others.
    this.cockpit?.setAircraft(def);
    this.cockpit?.setActive(inCockpit && !fm.crashed && !def.fgModel);

    // Camera.
    const groundH = tel.altitude - tel.agl - FlightModel.groundHeight(def);
    // Camera shake: rough ground roll, turbulence, stall buffet and high-g.
    const turb = this.settings.weather.turbulence * Math.max(0, 1 - tel.agl / 1500);
    const shake = Math.min(
      1,
      (tel.onGround ? Math.min(1, tel.groundSpeed / 70) * 0.45 : 0) + turb * 0.5 + (tel.stallWarning ? 0.45 : 0) + Math.max(0, Math.abs(tel.gLoad) - 2.5) * 0.08,
    );
    this.camera.update(dt, { pos: fm.pos, q: fm.q, vel: fm.vel, def, groundHeight: vdot(env.groundPoint, env.up), shake }, env);
    const camCarto = this.world.scene.camera.positionCartographic;
    this.camera.clampAboveGround(this.world.groundHeight(camCarto), camCarto.height, env.up);

    // World updates.
    const ll = this.currentLatLon();
    const night = this.sunElevation(env.up) < 6 || this.settings.weather.visibility < 5;
    this.night = this.sunElevation(env.up) < -2;
    this.airports.update(ll.lat, ll.lon, now, night, this.world.scene.camera.positionWC);
    this.world.updateClouds(fm.pos, Math.min(groundH, this.groundElevation + 300));

    // Multiplayer.
    this.net.sendState(now, {
      pos: fm.pos,
      q: fm.q,
      vel: fm.vel,
      elevator: fm.elevator,
      aileron: fm.aileron,
      rudder: fm.rudder,
      flap: fm.flap,
      gearPos: fm.gearPos,
      spoiler: fm.spoiler,
      power: fm.n1,
      rpm: fm.rpm,
      afterburner: fm.ab,
      smoke: vs.smoke,
    });
    const traffic = this.updateRemotes(now, ll);
    if (inCockpit) this.cockpit?.update({ pos: fm.pos, q: fm.q, tel, inputs: this.controls.inputs, ap: this.ap, traffic, lat: ll.lat, lon: ll.lon }, now / 1000);

    // Instruments & HUD.
    this.pfdTimer += dt;
    if (this.pfdTimer > 1 / 40) {
      this.pfdTimer = 0;
      this.pfd.draw(tel, def, this.ap, now);
    }
    this.ndTimer += dt;
    if (this.ndTimer > 0.15) {
      this.ndTimer = 0;
      this.nd.draw(tel, ll.lat, ll.lon, traffic);
    }
    this.hudTimer += dt;
    if (this.hudTimer > 1 / 15) {
      this.hudTimer = 0;
      this.hud.update(tel, def, { paused: this.paused, mouseYoke: this.controls.mouseYoke });
      if (this.showPlayers) this.hud.showPlayers(true, this.playerRows(ll, tel));
      else this.hud.showPlayers(false, []);
    }

    this.audio.update({
      engineType: def.engine.type,
      rpm: fm.crashed ? 0 : fm.rpm,
      power: fm.n1,
      afterburner: fm.ab,
      airspeed: tel.tas,
      onGround: tel.onGround,
      groundSpeed: tel.groundSpeed,
      stall: tel.stallWarning,
      gearWarning: this.hud.warnings.includes('~GEAR') || this.hud.warnings.includes('PULL UP'),
      cockpit: inCockpit,
      paused: this.paused || this.menu.visible,
    });
  }

  private sunElevation(up: V3): number {
    const time = this.world.viewer.clock.currentTime;
    const sun = Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(time);
    const m = Cesium.Transforms.computeTemeToPseudoFixedMatrix(time);
    const fixed = Cesium.Matrix3.multiplyByVector(m, sun, new Cesium.Cartesian3());
    Cesium.Cartesian3.normalize(fixed, fixed);
    return Math.asin(vdot(fromCart(fixed), up)) * RAD;
  }

  private menuBackdrop(dt: number): void {
    const a = this.menu?.airport;
    if (!a || this.flying || this.spawning) return;
    this.menuOrbit += dt * 0.04;
    const elev = a.elevFt * FT;
    const r = 2600;
    const p = destination(a.lat, a.lon, (this.menuOrbit * RAD) % 360, r);
    const cam = this.world.scene.camera;
    cam.setView({
      destination: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, elev + 700),
      orientation: { heading: ((this.menuOrbit * RAD + 180) % 360) * DEG, pitch: -14 * DEG, roll: 0 },
    });
    this.airports.update(a.lat, a.lon, performance.now(), false, cam.positionWC);
  }

  // ------------------------------------------------------------------------------------------------
  // Remote players
  // ------------------------------------------------------------------------------------------------

  private addRemote(p: RemotePlayer): void {
    const def = aircraftById(p.info.aircraft);
    const visual = new AircraftVisual(this.world.scene, def.id, p.info.livery, {
      local: false,
      enginePositions: def.engine.positions,
      tail: { x: Math.min(...def.contacts.map((c) => c.pos.x)) - 0.5, y: 0, z: 0 },
      fg: fgVisual(def),
    });
    const label = this.labels.add({
      position: Cesium.Cartesian3.ZERO,
      text: p.info.callsign,
      font: '600 14px Inter, system-ui, sans-serif',
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(0, -28),
      showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString('#0b1220').withAlpha(0.55),
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, this.settings.camera.labelRangeKm * 1000),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      show: false,
    });
    this.remotes.set(p.info.id, { player: p, visual, label, last: null });
  }

  private removeRemote(id: number): void {
    const r = this.remotes.get(id);
    if (!r) return;
    r.visual.destroy();
    this.labels.remove(r.label);
    this.remotes.delete(id);
  }

  private updateRemotes(now: number, me: { lat: number; lon: number } | null): Traffic[] {
    const traffic: Traffic[] = [];
    const t = this.net.renderTime(now);
    const def0 = { gc: [] as number[] };
    for (const r of this.remotes.values()) {
      const s = r.player.sample(t);
      if (!s || now - r.player.lastSeen > 10000) {
        r.visual.setHidden(true);
        r.label.show = false;
        continue;
      }
      r.visual.setHidden(false);
      const def = aircraftById(r.player.info.aircraft);
      const nGear = def.gear.length;
      if (def0.gc.length !== nGear) def0.gc = new Array(nGear).fill(0);
      r.player.propAngle = (r.player.propAngle + (s.rpm / 60) * 2 * Math.PI * 0.016) % (2 * Math.PI);
      const c = Cesium.Cartographic.fromCartesian(toCart(s.pos));
      r.visual.update(
        {
          pos: s.pos,
          q: s.q,
          elevator: s.elevator,
          aileron: s.aileron,
          rudder: s.rudder,
          flap: s.flap,
          gearPos: s.gearPos,
          spoiler: s.spoiler,
          propAngle: r.player.propAngle,
          power: s.power,
          rpm: s.rpm,
          afterburner: s.afterburner,
          gearCompression: def0.gc,
          wheelAngle: def0.gc,
          steerAngle: def0.gc,
          smoke: s.smoke,
          altitude: c.height,
        },
        now / 1000,
      );
      const upPos = toCart(vadd(s.pos, vscale(fromCart(Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(toCart(s.pos))), 4)));
      r.label.position = upPos;
      r.label.show = this.settings.camera.labels && !this.hudHidden;
      const lat = c.latitude * RAD, lon = c.longitude * RAD;
      // Heading from the body x axis projected on the local horizon.
      const enu = Cesium.Transforms.eastNorthUpToFixedFrame(toCart(s.pos));
      const fx = { x: 1 - 2 * (s.q.y * s.q.y + s.q.z * s.q.z), y: 2 * (s.q.x * s.q.y + s.q.w * s.q.z), z: 2 * (s.q.x * s.q.z - s.q.w * s.q.y) };
      const heading = Math.atan2(vdot(fx, v3(enu[0], enu[1], enu[2])), vdot(fx, v3(enu[4], enu[5], enu[6]))) * RAD;
      r.last = { lat, lon, altFt: c.height * 3.28084, heading };
      if (me) {
        const d = distance(me.lat, me.lon, lat, lon);
        const nm = d / 1852;
        r.label.text = `${r.player.info.callsign}\n${def.short} · ${nm < 10 ? nm.toFixed(1) : Math.round(nm)} NM`;
      }
      traffic.push({ callsign: r.player.info.callsign, lat, lon, altFt: r.last.altFt, heading });
    }
    return traffic;
  }

  private playerRows(me: { lat: number; lon: number; alt: number }, tel: Telemetry) {
    const rows = [{ callsign: this.net.myCallsign || this.callsign(), aircraft: this.def.short, altFt: tel.altitude * 3.28084, distNm: 0, me: true }];
    for (const r of this.remotes.values()) {
      if (!r.last) continue;
      rows.push({
        callsign: r.player.info.callsign,
        aircraft: aircraftById(r.player.info.aircraft).short,
        altFt: r.last.altFt,
        distNm: distance(me.lat, me.lon, r.last.lat, r.last.lon) / 1852,
        me: false,
      });
    }
    return rows.sort((a, b) => a.distNm - b.distNm);
  }
}

const game = new Game();
game.start().catch((e) => {
  console.error(e);
  $('loading-text').textContent = `Failed to start: ${e?.message ?? e}. WebGL 2 is required.`;
});
(window as unknown as { opensky: Game }).opensky = game;
if (import.meta.env.DEV) (window as unknown as { Cesium: typeof Cesium }).Cesium = Cesium;

/** Visual options for aircraft that use a converted FlightGear model. */
function fgVisual(def: AircraftDef): { url: string; offset: V3 } | undefined {
  if (!def.fgModel) return undefined;
  const id = def.fgModel.id;
  return { url: `${import.meta.env.BASE_URL}aircraft/${id}/${id}.glb`, offset: def.fgModel.origin };
}
