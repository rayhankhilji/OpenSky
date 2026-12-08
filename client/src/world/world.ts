import * as Cesium from 'cesium';
import { ARCGIS_KEY, ION_TOKEN } from '../config';
import { DEG, KT, RAD, v3, vadd, vscale, type V3 } from '../sim/math';
import type { PhysEnv } from '../sim/types';
import { configureAtmosphere, configureModelLighting, createWaterMaterial, fogDensity, sunColour, sunElevation, updateWaterMaterial } from './look';
import { createTerrarium, type Terrarium } from './terrarium';

export interface WeatherSettings {
  windDir: number; // deg, direction the wind blows FROM
  windSpeed: number; // kt
  turbulence: number; // 0..1
  clouds: number; // 0..1 coverage
  cloudBase: number; // ft MSL... above ground level of spawn
  visibility: number; // km
}

export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  preset: Quality | 'custom';
  /** Render resolution relative to the device's pixels (0.5 - 1.5). */
  renderScale: number;
  /** 1 (low) .. 4 (ultra) terrain & imagery detail. */
  terrainDetail: number;
  antialiasing: 'off' | 'fxaa' | 'msaa2' | 'msaa4' | 'msaa8';
  shadows: 'off' | 'low' | 'high';
  ambientOcclusion: boolean;
  bloom: boolean;
  hdr: boolean;
  lensFlare: boolean;
  clouds: 'off' | 'low' | 'high';
  /** 0 = unlimited. */
  fpsCap: 0 | 30 | 60;
  showFps: boolean;
  // World detail (OpenStreetMap layers, night lights, Cesium ion content).
  buildings: boolean;
  buildingRange: number; // km
  roads: boolean;
  trees: boolean;
  airportDetail: boolean;
  water: boolean;
  nightLights: boolean;
  ionBuildings: boolean;
  photorealistic: boolean;
}

export const toCart = (v: V3) => new Cesium.Cartesian3(v.x, v.y, v.z);
export const fromCart = (c: Cesium.Cartesian3): V3 => ({ x: c.x, y: c.y, z: c.z });

export class World {
  viewer!: Cesium.Viewer;
  scene!: Cesium.Scene;
  readonly hasIon = ION_TOKEN.length > 0;
  private terrarium: Terrarium | null = null;
  private buildings: Cesium.Cesium3DTileset | null = null;
  private photoreal: Cesium.Cesium3DTileset | null = null;
  private clouds: Cesium.CloudCollection | null = null;
  private cloudCentre: Cesium.Cartesian3 | null = null;
  private cloudSettings = { cover: -1, base: 0 };
  private lastGround: { point: V3; normal: V3; at: V3 } | null = null;
  /** Last ground height the physics saw (fallback that is never a 0 m placeholder). */
  private lastGroundHeight: number | null = null;
  private waterOn = false;
  private waterMaterial: Cesium.Material | null = null;
  private sunLight = new Cesium.SunLight({ intensity: 2.2 });
  private skyTint = new Cesium.Color();
  private horizonTint = new Cesium.Color();
  private sunTint = new Cesium.Color();
  /** Sun elevation (deg) at the camera, updated every frame. */
  sunElevationDeg = 45;
  private gust: V3 = v3();
  weather: WeatherSettings = { windDir: 270, windSpeed: 0, turbulence: 0, clouds: 0.3, cloudBase: 4000, visibility: 60 };

  async init(container: HTMLElement, creditContainer: HTMLElement): Promise<void> {
    Cesium.Ion.defaultAccessToken = ION_TOKEN;
    let terrainProvider: Cesium.TerrainProvider;
    let baseLayer: Cesium.ImageryLayer;
    if (this.hasIon) {
      terrainProvider = await Cesium.createWorldTerrainAsync({ requestVertexNormals: true, requestWaterMask: true });
      baseLayer = Cesium.ImageryLayer.fromProviderAsync(Cesium.IonImageryProvider.fromAssetId(2), {});
    } else {
      this.terrarium = createTerrarium();
      terrainProvider = this.terrarium.provider;
      if (ARCGIS_KEY) Cesium.ArcGisMapService.defaultAccessToken = ARCGIS_KEY;
      baseLayer = ARCGIS_KEY
        ? Cesium.ImageryLayer.fromProviderAsync(Cesium.ArcGisMapServerImageryProvider.fromBasemapType(Cesium.ArcGisBaseMapType.SATELLITE), {})
        : new Cesium.ImageryLayer(
        new Cesium.UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          maximumLevel: 19,
          credit: new Cesium.Credit('Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community', true),
        }),
        {},
      );
    }

    this.viewer = new Cesium.Viewer(container, {
      baseLayer,
      terrainProvider,
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      creditContainer,
      msaaSamples: 4,
      shadows: false,
      shouldAnimate: true,
      contextOptions: { webgl: { powerPreference: 'high-performance', alpha: false } },
    });
    const scene = (this.scene = this.viewer.scene);
    const globe = scene.globe;
    globe.enableLighting = true;
    globe.depthTestAgainstTerrain = true;
    globe.showGroundAtmosphere = true;
    globe.tileCacheSize = 400;
    globe.preloadAncestors = true;
    globe.showWaterEffect = false; // see setWater
    scene.light = this.sunLight;
    configureAtmosphere(scene);
    scene.fog.density = 1.2e-4;
    scene.preRender.addEventListener(() => this.updateLook());
    if (scene.sun) scene.sun.show = true;
    if (scene.moon) scene.moon.show = true;
    scene.postProcessStages.fxaa.enabled = true;
    scene.screenSpaceCameraController.enableInputs = false;
    // Allow the camera to sit right next to the aircraft without near-plane clipping.
    scene.camera.frustum.near = 0.1;
    (scene as unknown as { logarithmicDepthBuffer: boolean }).logarithmicDepthBuffer = true;
    this.viewer.clock.multiplier = 1;
    this.gradeImagery();
    globe.lightingFadeOutDistance = 6.5e6;
    globe.nightFadeInDistance = 9e6;
  }

  /** Apply every rendering option. Cheap to call repeatedly (only changed state costs anything). */
  applyGraphics(g: GraphicsSettings): void {
    const scene = this.scene;
    const globe = scene.globe;
    const stages = scene.postProcessStages;
    const dpr = window.devicePixelRatio || 1;
    // Render at device pixels times the chosen scale (capped so 4K/retina screens stay fast).
    this.viewer.useBrowserRecommendedResolution = false;
    this.viewer.resolutionScale = Math.min(g.renderScale, 2.6 / dpr);
    const sse = [3.5, 2.4, 1.8, 1.25][Math.max(0, Math.min(3, Math.round(g.terrainDetail) - 1))];
    globe.maximumScreenSpaceError = sse;
    // Low, horizon-level views need many tiles; a small cache makes the globe thrash between levels.
    globe.tileCacheSize = [300, 500, 800, 1200][Math.max(0, Math.min(3, Math.round(g.terrainDetail) - 1))];
    globe.loadingDescendantLimit = 20;

    // Anti-aliasing.
    const msaa = { off: 1, fxaa: 1, msaa2: 2, msaa4: 4, msaa8: 8 }[g.antialiasing];
    scene.msaaSamples = scene.msaaSupported ? msaa : 1;
    stages.fxaa.enabled = g.antialiasing === 'fxaa' || (!scene.msaaSupported && g.antialiasing !== 'off');

    // Shadows from the sun on the aircraft, buildings and terrain.
    const on = g.shadows !== 'off';
    this.viewer.shadows = on;
    if (on) {
      // Cascaded sun shadows. A short maximum distance keeps the near cascades dense enough for
      // crisp aircraft shadows at chase distances (10-40 m); the biases avoid acne on the
      // flattened runways without visibly detaching the shadow from the wheels.
      const sm = scene.shadowMap;
      const high = g.shadows === 'high';
      sm.softShadows = high;
      sm.size = high ? 4096 : 2048;
      sm.maximumDistance = high ? 1500 : 600;
      sm.darkness = 0.42;
      sm.fadingEnabled = true;
      sm.normalOffset = true;
      const bias = sm as unknown as { _primitiveBias?: { normalOffsetScale: number; depthBias: number }; _terrainBias?: { normalOffsetScale: number; depthBias: number } };
      if (bias._primitiveBias) {
        bias._primitiveBias.normalOffsetScale = 0.05;
        bias._primitiveBias.depthBias = 1.5e-5;
      }
      if (bias._terrainBias) {
        bias._terrainBias.normalOffsetScale = 0.3;
        bias._terrainBias.depthBias = 6e-5;
      }
    }
    this.viewer.terrainShadows = on ? Cesium.ShadowMode.RECEIVE_ONLY : Cesium.ShadowMode.DISABLED;

    // High dynamic range with a filmic curve: deeper skies, bright sun glints, no blown-out snow.
    scene.highDynamicRange = g.hdr;
    if (g.hdr) {
      stages.tonemapper = Cesium.Tonemapper.PBR_NEUTRAL;
      stages.exposure = 1.0;
    }
    this.hdrOn = g.hdr;
    this.gradeImagery();
    this.setWater(g.water);

    const ao = stages.ambientOcclusion;
    ao.enabled = g.ambientOcclusion;
    if (g.ambientOcclusion) {
      ao.uniforms.intensity = 2.2;
      ao.uniforms.bias = 0.12;
      ao.uniforms.lengthCap = 0.12;
      ao.uniforms.directionCount = 8;
      ao.uniforms.stepCount = 24;
      ao.uniforms.stepSize = 1.0;
      ao.uniforms.blurStepSize = 0.86;
    }

    const bloom = stages.bloom;
    bloom.enabled = g.bloom;
    if (g.bloom) {
      // Only very bright things (sun glint, lights) should bloom.
      bloom.uniforms.glowOnly = false;
      bloom.uniforms.contrast = 119;
      bloom.uniforms.brightness = -0.42;
      bloom.uniforms.delta = 0.9;
      bloom.uniforms.sigma = 2.6;
      bloom.uniforms.stepSize = 1.0;
    }

    if (g.lensFlare && !this.lensFlare) {
      const lf = Cesium.PostProcessStageLibrary.createLensFlareStage();
      lf.uniforms.intensity = 1.6;
      lf.uniforms.distortion = 12;
      lf.uniforms.ghostDispersal = 0.36;
      lf.uniforms.haloWidth = 0.42;
      lf.uniforms.dirtAmount = 0.25;
      lf.uniforms.earthRadius = Cesium.Ellipsoid.WGS84.maximumRadius;
      this.lensFlare = stages.add(lf);
    }
    if (this.lensFlare) this.lensFlare.enabled = g.lensFlare;

    this.viewer.targetFrameRate = g.fpsCap > 0 ? g.fpsCap : (undefined as unknown as number);
    this.cloudQuality = g.clouds;
    if (g.clouds === 'off' && this.clouds) this.clouds.show = false;
    this.cloudSettings.cover = -1; // rebuild clouds with the new density
    this.setNightLights(g.nightLights);
  }


  private lensFlare: Cesium.PostProcessStage | Cesium.PostProcessStageComposite | null = null;
  private hdrOn = true;

  /**
   * Esri World Imagery is shot through haze and looks grey and flat once tone mapped; restore
   * contrast and saturation and pull the gamma down a little so greens and water read as real.
   */
  private gradeImagery(): void {
    const base = this.viewer?.imageryLayers.get(0);
    if (!base || this.hasIon) return;
    base.brightness = this.hdrOn ? 1.0 : 1.02;
    base.contrast = this.hdrOn ? 1.16 : 1.1;
    base.saturation = this.hdrOn ? 1.22 : 1.12;
    base.gamma = this.hdrOn ? 1.06 : 1.0;
    base.hue = 0;
    base.nightAlpha = 0.35;
  }

  /** Animated reflective water (masks from OpenFreeMap water polygons). */
  private setWater(on: boolean): void {
    // ion terrain carries its own water mask.
    if (this.terrarium) this.terrarium.water.enabled = on;
    const globe = this.scene.globe;
    // With our own terrain the water is shaded entirely by the water material (Cesium's built-in
    // ocean shader would add a second, cyan-tinted highlight layer and 8 more texture reads).
    globe.showWaterEffect = on && !this.terrarium;
    if (on && this.terrarium && !this.waterMaterial) this.waterMaterial = createWaterMaterial();
    globe.material = on && this.terrarium ? this.waterMaterial! : (undefined as unknown as Cesium.Material);
    this.waterOn = on;
  }

  /** Per-frame lighting: sun colour, fog from visibility, water uniforms. */
  private updateLook(): void {
    const scene = this.scene;
    const cam = scene.camera;
    const time = this.viewer.clock.currentTime;
    const elev = sunElevation(time, cam.positionWC);
    this.sunElevationDeg = elev;
    sunColour(elev, this.sunTint);
    // Golden hour: warm, slightly dimmer key light low in the sky.
    this.sunLight.color = Cesium.Color.clone(this.sunTint, this.sunLight.color);
    this.sunLight.intensity = 2.2 * (0.55 + 0.45 * Math.min(1, Math.max(0, (elev + 2) / 20)));
    // Night lights only once the sun is really down: Cesium's day/night blend starts at the
    // terminator, which washed the whole landscape grey-peach at sunset.
    if (this.nightLayer) this.nightLayer.alpha = Math.min(1, Math.max(0, (-1 - elev) / 7));
    const h = cam.positionCartographic.height;
    if (Number.isFinite(h)) scene.fog.density = fogDensity(scene.fog, this.weather.visibility, h);
    if (this.waterOn && this.waterMaterial) {
      // Sky reflected by the water: blue by day, warm near sunset, dark at night.
      const day = Math.min(1, Math.max(0, (elev + 4) / 14));
      const warm = 1 - Math.min(1, Math.max(0, (elev - 2) / 18));
      const sky = this.skyTint;
      sky.red = (0.08 + 0.08 * warm) * day;
      sky.green = (0.18 + 0.02 * warm) * day;
      sky.blue = (0.42 - 0.12 * warm) * day;
      sky.alpha = 1;
      const hz = this.horizonTint;
      hz.red = (0.3 + 0.55 * warm) * day;
      hz.green = (0.42 + 0.12 * warm) * day;
      hz.blue = (0.58 - 0.3 * warm) * day;
      hz.alpha = 1;
      updateWaterMaterial(this.waterMaterial, cam.positionWC, performance.now() / 1000, sky, hz, this.sunTint);
    }
  }

  /** Image-based lighting and shadows for a glTF aircraft model (call once the model is created). */
  configureModelLighting(model: Cesium.Model): void {
    configureModelLighting(model);
  }
  private cloudQuality: GraphicsSettings['clouds'] = 'high';
  private nightLayer: Cesium.ImageryLayer | null = null;

  /** NASA Black Marble city lights, blended in on the night side of the globe. */
  private setNightLights(on: boolean): void {
    // Cesium ion's Bing imagery may not be combined with non-Bing imagery, so no overlay with ion.
    if (this.hasIon) on = false;
    if (on && !this.nightLayer) {
      const provider = new Cesium.UrlTemplateImageryProvider({
        url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
        maximumLevel: 8,
        credit: new Cesium.Credit('Night lights: NASA Earth Observatory / GIBS (VIIRS Black Marble)', false),
      });
      const layer = this.viewer.imageryLayers.addImageryProvider(provider);
      layer.dayAlpha = 0;
      layer.nightAlpha = 0.9;
      layer.brightness = 1.6;
      layer.contrast = 1.25;
      this.nightLayer = layer;
    }
    if (this.nightLayer) this.nightLayer.show = on;
  }

  async setBuildings(on: boolean): Promise<void> {
    if (!this.hasIon) return;
    if (on && !this.buildings) {
      try {
        this.buildings = await Cesium.createOsmBuildingsAsync();
        this.scene.primitives.add(this.buildings);
      } catch (e) {
        console.warn('OSM buildings unavailable', e);
      }
    }
    if (this.buildings) this.buildings.show = on;
  }

  async setPhotorealistic(on: boolean): Promise<void> {
    if (!this.hasIon) return;
    if (on && !this.photoreal) {
      try {
        this.photoreal = await Cesium.createGooglePhotorealistic3DTileset();
        this.scene.primitives.add(this.photoreal);
      } catch (e) {
        console.warn('Photorealistic 3D tiles unavailable', e);
      }
    }
    if (this.photoreal) this.photoreal.show = on;
    this.scene.globe.show = !on;
  }

  get photorealActive(): boolean {
    return !!this.photoreal && this.photoreal.show;
  }

  /** Set the local time of day at a longitude (hours, 0-24). */
  setTimeOfDay(hours: number, longitudeDeg: number): void {
    const now = new Date();
    const utcHours = hours - longitudeDeg / 15;
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0));
    d.setTime(d.getTime() + utcHours * 3600 * 1000);
    this.viewer.clock.currentTime = Cesium.JulianDate.fromDate(d);
  }

  setRealTime(): void {
    this.viewer.clock.currentTime = Cesium.JulianDate.now();
  }

  localHours(longitudeDeg: number): number {
    const d = Cesium.JulianDate.toDate(this.viewer.clock.currentTime);
    const h = d.getUTCHours() + d.getUTCMinutes() / 60 + longitudeDeg / 15;
    return ((h % 24) + 24) % 24;
  }

  applyVisibility(): void {
    // Fog density follows weather.visibility every frame (see updateLook); refresh it now.
    const h = this.scene.camera.positionCartographic.height;
    this.scene.fog.density = fogDensity(this.scene.fog, this.weather.visibility, Number.isFinite(h) ? h : 1000);
  }

  /** Local frame and ground plane for the physics at the given world position. */
  physEnv(pos: V3, dt: number): PhysEnv {
    const c = toCart(pos);
    const ellipsoid = this.scene.globe.ellipsoid;
    const carto = ellipsoid.cartesianToCartographic(c) ?? new Cesium.Cartographic(0, 0, 0);
    const m = Cesium.Transforms.eastNorthUpToFixedFrame(c);
    const east = v3(m[0], m[1], m[2]);
    const north = v3(m[4], m[5], m[6]);
    const up = v3(m[8], m[9], m[10]);

    // Ground plane from three terrain samples around the aircraft.
    const ground = this.sampleGroundPlane(carto);
    let groundPoint: V3;
    let groundNormal: V3;
    let groundValid = false;
    if (ground) {
      groundPoint = ground.point;
      groundNormal = ground.normal;
      groundValid = true;
      this.lastGround = { point: ground.point, normal: ground.normal, at: pos };
    } else if (this.lastGround && Cesium.Cartesian3.distance(toCart(this.lastGround.at), c) < 3000) {
      groundPoint = this.lastGround.point;
      groundNormal = this.lastGround.normal;
      groundValid = true;
    } else {
      // No detailed ground yet: use the rendered globe or the last known ground height, never a
      // 0 m placeholder (that would yank the aircraft to sea level).
      const h = this.scene.globe.getHeight(carto) ?? this.lastGroundHeight ?? carto.height - 1000;
      const p = Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, h);
      groundPoint = fromCart(p);
      groundNormal = up;
      groundValid = false;
    }

    // Wind with Dryden-like low-pass filtered gusts.
    const w = this.weather;
    const from = w.windDir * DEG;
    const agl = carto.height - this.heightOf(groundPoint);
    const shear = Math.min(1, 0.55 + 0.45 * Math.log10(1 + Math.max(0, agl) / 10));
    const sp = w.windSpeed * KT * shear;
    let wind = vadd(vscale(east, -Math.sin(from) * sp), vscale(north, -Math.cos(from) * sp));
    if (w.turbulence > 0) {
      const sigma = w.turbulence * (1.5 + 0.08 * w.windSpeed) * Math.min(1, 0.3 + agl / 600);
      const tau = 1.2;
      const k = Math.min(1, dt / tau);
      const rnd = () => (Math.random() * 2 - 1) * Math.sqrt(3);
      const target = vadd(vadd(vscale(east, rnd() * sigma * 2), vscale(north, rnd() * sigma * 2)), vscale(up, rnd() * sigma * 1.2));
      this.gust = vadd(vscale(this.gust, 1 - k), vscale(target, k));
      wind = vadd(wind, this.gust);
    }

    return {
      up,
      north,
      east,
      refPos: pos,
      refAltitude: carto.height,
      groundPoint,
      groundNormal,
      groundValid,
      wind,
      tempOffset: 0,
    };
  }

  private heightOf(p: V3): number {
    return this.scene.globe.ellipsoid.cartesianToCartographic(toCart(p))?.height ?? 0;
  }

  /** Terrain (or 3D tiles) height at a position; undefined if not loaded yet. */
  groundHeight(carto: Cesium.Cartographic): number | undefined {
    if (this.photorealActive && this.scene.sampleHeightSupported) {
      const h = this.scene.sampleHeight(carto);
      if (h !== undefined) return h;
    }
    if (this.terrarium) {
      // Full-detail data, so the physics does not depend on the globe's current level of detail.
      const h = this.terrarium.heightAt(carto.longitude * RAD, carto.latitude * RAD);
      if (h !== undefined) return h;
    }
    return this.scene.globe.getHeight(carto);
  }

  private physHeight(carto: Cesium.Cartographic): number | undefined {
    if (this.terrarium && !this.photorealActive) return this.terrarium.heightAt(carto.longitude * RAD, carto.latitude * RAD);
    return this.groundHeight(carto);
  }

  /** True once full-detail physics terrain is available at a point (always true with ion terrain). */
  detailedGroundReady(lon: number, lat: number): boolean {
    return !this.terrarium || this.terrarium.heightAt(lon, lat) !== undefined;
  }

  private sampleGroundPlane(carto: Cesium.Cartographic): { point: V3; normal: V3 } | null {
    const R = 6378137;
    const d = 6;
    const dLat = d / R;
    const dLon = d / (R * Math.max(0.05, Math.cos(carto.latitude)));
    const c0 = new Cesium.Cartographic(carto.longitude, carto.latitude);
    const cE = new Cesium.Cartographic(carto.longitude + dLon, carto.latitude);
    const cN = new Cesium.Cartographic(carto.longitude, carto.latitude + dLat);
    // Physics only uses full-detail (and runway-flattened) heights, never the globe's current
    // level of detail, so the ground under a parked aircraft cannot change as tiles refine.
    const h0 = this.physHeight(c0);
    if (h0 === undefined) return null;
    this.lastGroundHeight = h0;
    const hE = this.physHeight(cE) ?? h0;
    const hN = this.physHeight(cN) ?? h0;
    const p0 = Cesium.Cartesian3.fromRadians(c0.longitude, c0.latitude, h0);
    const pE = Cesium.Cartesian3.fromRadians(cE.longitude, cE.latitude, hE);
    const pN = Cesium.Cartesian3.fromRadians(cN.longitude, cN.latitude, hN);
    const n = Cesium.Cartesian3.normalize(
      Cesium.Cartesian3.cross(Cesium.Cartesian3.subtract(pE, p0, new Cesium.Cartesian3()), Cesium.Cartesian3.subtract(pN, p0, new Cesium.Cartesian3()), new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    );
    return { point: fromCart(p0), normal: fromCart(n) };
  }

  /** Whether terrain around a point is loaded well enough to put an aircraft on it. */
  /** Terrain height from the provider's most detailed data (independent of what is rendered). */
  async exactHeight(lon: number, lat: number, timeoutMs = 10000): Promise<number | undefined> {
    const provider = this.scene.terrainProvider;
    const carto = [Cesium.Cartographic.fromDegrees(lon, lat)];
    const req = provider.availability
      ? Cesium.sampleTerrainMostDetailed(provider, carto)
      : Cesium.sampleTerrain(provider, 15, carto);
    const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), timeoutMs));
    try {
      const res = await Promise.race([req, timeout]);
      const h = res?.[0]?.height;
      return h !== undefined && Number.isFinite(h) ? h : undefined;
    } catch {
      return undefined;
    }
  }

  groundReady(lon: number, lat: number): boolean {
    return this.groundHeight(Cesium.Cartographic.fromDegrees(lon, lat)) !== undefined;
  }

  /**
   * Batched terrain heights for [lon0, lat0, lon1, lat1, ...] (degrees) from the most detailed
   * terrain data (not what the globe currently renders); NaN where unavailable. Used by the OSM
   * city layer to seat buildings.
   */
  async sampleHeights(lonlat: Float64Array): Promise<Float64Array> {
    if (this.terrarium) return this.terrarium.sampleHeights(lonlat);
    const n = lonlat.length >> 1;
    const out = new Float64Array(n).fill(NaN);
    const cartos = Array.from({ length: n }, (_, i) => Cesium.Cartographic.fromDegrees(lonlat[2 * i], lonlat[2 * i + 1]));
    try {
      const res = await Cesium.sampleTerrainMostDetailed(this.scene.terrainProvider, cartos);
      res.forEach((c, i) => {
        if (Number.isFinite(c.height)) out[i] = c.height;
      });
    } catch {
      // Leave NaN: the caller retries later.
    }
    return out;
  }

  /** Maintain a field of cumulus clouds around the aircraft. */
  updateClouds(pos: V3, groundElevation: number): void {
    const cover = this.weather.clouds;
    const base = groundElevation + this.weather.cloudBase * 0.3048;
    const c = toCart(pos);
    const moved = !this.cloudCentre || Cesium.Cartesian3.distance(this.cloudCentre, c) > 25000;
    const changed = Math.abs(this.cloudSettings.cover - cover) > 1e-3 || Math.abs(this.cloudSettings.base - base) > 50;
    if (!moved && !changed) return;
    this.cloudSettings = { cover, base };
    this.cloudCentre = c;
    if (!this.clouds) {
      this.clouds = new Cesium.CloudCollection({ noiseDetail: 16, noiseOffset: Cesium.Cartesian3.ZERO });
      this.scene.primitives.add(this.clouds);
    }
    this.clouds.show = this.cloudQuality !== 'off';
    this.clouds.removeAll();
    if (cover <= 0.01 || this.cloudQuality === 'off') return;
    const carto = Cesium.Cartographic.fromCartesian(c);
    const count = Math.round((40 + cover * 260) * (this.cloudQuality === 'low' ? 0.45 : 1));
    const radius = 45000;
    let seed = Math.floor(carto.longitude * 1000) * 7919 + Math.floor(carto.latitude * 1000) * 104729;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed & 0xffff) / 0xffff;
    };
    for (let i = 0; i < count; i++) {
      const r = Math.sqrt(rand()) * radius;
      const a = rand() * Math.PI * 2;
      const lat = carto.latitude + (r * Math.cos(a)) / 6378137;
      const lon = carto.longitude + (r * Math.sin(a)) / (6378137 * Math.cos(carto.latitude));
      const size = 600 + rand() * 1800 * (0.5 + cover);
      const height = base + rand() * 250;
      this.clouds.add({
        position: Cesium.Cartesian3.fromRadians(lon, lat, height + size * 0.15),
        scale: new Cesium.Cartesian2(size, size * (0.32 + rand() * 0.2)),
        maximumSize: new Cesium.Cartesian3(30 + rand() * 20, 12 + rand() * 8, 15 + rand() * 10),
        slice: 0.36 + rand() * 0.2,
        brightness: 1,
      });
    }
  }
}
