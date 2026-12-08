// Photoreal look: atmosphere and aerial perspective, sun colour through the day, water shading and
// image-based lighting for glTF models. Driven once per frame from World (scene.preRender).
import * as Cesium from 'cesium';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------------------------
// Water: Cesium's globe draws animated specular water where the terrain has a water mask. This
// material (applied after Cesium's water term) adds a deep-water body colour, a Fresnel sky
// reflection and a tight, sun-coloured glint on wind ripples, so oceans read deep blue and
// reflective at noon and golden at sunset regardless of the satellite photo's water colour.
// ---------------------------------------------------------------------------------------------

const WATER_GLSL = /* glsl */ `
uniform vec4 deepColor;
uniform vec4 skyColor;
uniform vec4 horizonColor;
uniform vec4 sunColor;
uniform float bodyAlpha;
uniform float time;
uniform sampler2D normalMap;
uniform vec3 eastWC;
uniform vec3 northWC;
uniform vec2 camOffset;

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material m = czm_getDefaultMaterial(materialInput);
    float mask = clamp(materialInput.waterMask, 0.0, 1.0);
    m.alpha = 0.0;
    if (mask <= 0.004) return m;

    // Up from the tangent frame (the material must not read the surface normal input: Cesium
    // drops globe materials that do unless the terrain has vertex normals).
    vec3 up = normalize(materialInput.tangentToEyeMatrix[2]);
    vec3 toEye = materialInput.positionToEyeEC;
    float dist = length(toEye);
    vec3 v = toEye / dist;

    // Ripples: two scrolling samples of Cesium's ocean normal map in a local east/north frame.
    // Coordinates are camera-relative (offset by the camera position modulo the pattern size,
    // computed in double precision on the CPU), so they stay precise and continuous.
    vec3 rel = czm_inverseViewRotation * (-toEye);
    vec2 en = vec2(dot(rel, eastWC), dot(rel, northWC)) + camOffset;
    vec2 uv1 = en / 96.0 + vec2(time * 0.011, time * 0.007);
    vec2 uv2 = en / 24.0 + vec2(-time * 0.023, time * 0.017);
    vec3 n1 = texture(normalMap, fract(uv1)).rgb * 2.0 - 1.0;
    vec3 n2 = texture(normalMap, fract(uv2)).rgb * 2.0 - 1.0;
    float waveFade = 1.0 - smoothstep(1500.0, 30000.0, dist);
    vec2 tilt = (n1.xy * 0.55 + n2.xy * 0.45) * (0.12 + 0.5 * waveFade);
    vec3 nT = normalize(vec3(tilt, 1.0));
    vec3 n = normalize(materialInput.tangentToEyeMatrix * nT);

    float cosV = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
    fresnel = min(fresnel, 0.6);

    vec3 L = normalize(czm_sunDirectionEC);
    // Sun glint (Blinn-Phong with a broad and a sharp lobe), only while the sun is up.
    float sunUp = smoothstep(-0.03, 0.06, dot(L, up));
    vec3 h = normalize(L + v);
    float nh = max(dot(n, h), 0.0);
    // A low sun spreads the glitter into a wide path towards the viewer.
    float low = 1.0 - smoothstep(0.05, 0.4, dot(L, up));
    float glint = (pow(nh, 900.0) * 6.0 + pow(nh, mix(90.0, 25.0, low)) * mix(0.35, 0.8, low)) * sunUp;

    vec3 body = deepColor.rgb;
    // Reflected sky: bright haze at the horizon to deeper blue overhead, so ripples that tilt
    // the reflection up or down show as light and dark streaks.
    vec3 r = reflect(-v, n);
    float rz = clamp(dot(r, up), 0.0, 1.0);
    // The (warm) horizon colour applies towards the sun; away from it the horizon is a cooler,
    // lighter version of the zenith colour.
    vec3 rh = r - up * dot(r, up);
    vec3 lh = L - up * dot(L, up);
    float toward = clamp(dot(normalize(rh + 1e-6), normalize(lh + 1e-6)) * 0.5 + 0.5, 0.0, 1.0);
    vec3 horizon = mix(skyColor.rgb * 1.7, horizonColor.rgb, toward * toward);
    vec3 refl = mix(horizon, skyColor.rgb, pow(rz, 0.45));
    m.diffuse = mix(body, refl * 0.85, fresnel) + sunColor.rgb * glint;
    // Opacity over the imagery: the body colour lets some of the photo (shallows, sand) through;
    // reflections and glints are added on top.
    m.alpha = mask * clamp(mix(bodyAlpha, 0.85, fresnel) + glint, 0.0, 1.0);
    return m;
}
`;

export function createWaterMaterial(): Cesium.Material {
  return new Cesium.Material({
    translucent: false,
    fabric: {
      type: 'OpenSkyWater',
      uniforms: {
        deepColor: new Cesium.Color(0.012, 0.05, 0.1, 1),
        skyColor: new Cesium.Color(0.1, 0.2, 0.42, 1),
        horizonColor: new Cesium.Color(0.5, 0.6, 0.72, 1),
        sunColor: new Cesium.Color(1, 0.95, 0.85, 1),
        bodyAlpha: 0.55,
        time: 0,
        eastWC: new Cesium.Cartesian3(1, 0, 0),
        northWC: new Cesium.Cartesian3(0, 1, 0),
        camOffset: new Cesium.Cartesian2(0, 0),
        normalMap: Cesium.buildModuleUrl('Assets/Textures/waterNormals.jpg'),
      },
      source: WATER_GLSL,
    },
  });
}

const waterOrigin = { at: new Cesium.Cartesian3(), east: new Cesium.Cartesian3(), north: new Cesium.Cartesian3(), set: false };
const enuScratch = new Cesium.Matrix4();
const relScratch = new Cesium.Cartesian3();

/** Per-frame water uniforms: animation time and the camera-relative ripple frame. */
export function updateWaterMaterial(m: Cesium.Material, camera: Cesium.Cartesian3, seconds: number, sky: Cesium.Color, horizon: Cesium.Color, sun: Cesium.Color): void {
  const o = waterOrigin;
  // Re-anchor the ripple frame when the camera is far from it (a jump nobody sees from 50 km).
  if (!o.set || Cesium.Cartesian3.distance(o.at, camera) > 50000) {
    Cesium.Transforms.eastNorthUpToFixedFrame(camera, Cesium.Ellipsoid.WGS84, enuScratch);
    Cesium.Cartesian3.clone(camera, o.at);
    o.east = new Cesium.Cartesian3(enuScratch[0], enuScratch[1], enuScratch[2]);
    o.north = new Cesium.Cartesian3(enuScratch[4], enuScratch[5], enuScratch[6]);
    o.set = true;
  }
  const rel = Cesium.Cartesian3.subtract(camera, o.at, relScratch);
  const u = m.uniforms;
  u.eastWC = o.east;
  u.northWC = o.north;
  const P = 960; // multiple of both ripple wavelengths
  const mod = (x: number) => ((x % P) + P) % P;
  u.camOffset = new Cesium.Cartesian2(mod(Cesium.Cartesian3.dot(rel, o.east)), mod(Cesium.Cartesian3.dot(rel, o.north)));
  u.time = seconds % 100000;
  u.skyColor = sky;
  u.horizonColor = horizon;
  u.sunColor = sun;
}

// ---------------------------------------------------------------------------------------------
// Sun
// ---------------------------------------------------------------------------------------------

const icrf = new Cesium.Matrix3();
const sunPos = new Cesium.Cartesian3();
const toSun = new Cesium.Cartesian3();
const normal = new Cesium.Cartesian3();

/** Sun elevation (degrees) above the horizon at a position on the globe. */
export function sunElevation(time: Cesium.JulianDate, at: Cesium.Cartesian3): number {
  if (!Cesium.defined(Cesium.Transforms.computeIcrfToFixedMatrix(time, icrf))) Cesium.Transforms.computeTemeToPseudoFixedMatrix(time, icrf);
  Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(time, sunPos);
  Cesium.Matrix3.multiplyByVector(icrf, sunPos, sunPos);
  Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(sunPos, at, toSun), toSun);
  Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(at, normal);
  return Math.asin(Math.max(-1, Math.min(1, Cesium.Cartesian3.dot(toSun, normal)))) / DEG;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Sun light colour by elevation: white-warm at noon, golden at 5-10 deg, deep orange at the horizon. */
export function sunColour(elev: number, out: Cesium.Color): Cesium.Color {
  const g = smooth(-2, 22, elev); // 0 at the horizon .. 1 from ~22 deg
  out.red = 1.0;
  out.green = lerp(0.7, 0.97, Math.pow(g, 0.7));
  out.blue = lerp(0.45, 0.93, Math.pow(g, 0.8));
  out.alpha = 1;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Atmosphere
// ---------------------------------------------------------------------------------------------

/** One-off atmosphere setup: hazy blue horizon, aerial perspective, no grey wash. */
export function configureAtmosphere(scene: Cesium.Scene): void {
  const globe = scene.globe;
  // Ground atmosphere (also the fog colour): slightly stronger Rayleigh for bluer distance and a
  // moderate Mie term for sun-side haze.
  globe.atmosphereLightIntensity = 11;
  globe.atmosphereRayleighCoefficient = new Cesium.Cartesian3(5.8e-6, 13.5e-6, 30.5e-6);
  globe.atmosphereMieCoefficient = new Cesium.Cartesian3(13e-6, 13e-6, 13e-6);
  globe.atmosphereMieAnisotropy = 0.85;
  globe.atmosphereSaturationShift = 0.08;
  globe.atmosphereBrightnessShift = 0.0;
  globe.dynamicAtmosphereLighting = true;
  globe.dynamicAtmosphereLightingFromSun = true;
  globe.lambertDiffuseMultiplier = 0.9;
  globe.vertexShadowDarkness = 0.3;

  const atm = scene.atmosphere; // models and the dynamic environment maps
  atm.lightIntensity = 11;
  atm.rayleighCoefficient = new Cesium.Cartesian3(5.8e-6, 13.5e-6, 30.5e-6);
  atm.mieCoefficient = new Cesium.Cartesian3(13e-6, 13e-6, 13e-6);
  atm.mieAnisotropy = 0.85;
  atm.saturationShift = 0.05;
  atm.dynamicLighting = Cesium.DynamicAtmosphereLightingType.SUNLIGHT;

  const sky = scene.skyAtmosphere;
  if (sky) {
    sky.show = true;
    sky.perFragmentAtmosphere = true;
    sky.atmosphereLightIntensity = 40;
    sky.atmosphereRayleighCoefficient = new Cesium.Cartesian3(5.5e-6, 13.0e-6, 29.5e-6);
    sky.atmosphereMieCoefficient = new Cesium.Cartesian3(21e-6, 21e-6, 21e-6);
    sky.atmosphereMieAnisotropy = 0.9;
    sky.saturationShift = 0.1;
    sky.brightnessShift = -0.05;
  }
  scene.fog.enabled = true;
  scene.fog.visualDensityScalar = 0.55;
  scene.fog.minimumBrightness = 0.06;
  scene.fog.screenSpaceErrorFactor = 3;
}

/**
 * Fog density for a meteorological visibility (km) at the camera height. Cesium scales the fog
 * density by camera height (fog.density * heightScalar * (h / maxHeight)^-heightFalloff); this
 * undoes that scaling and applies a gentler, physically motivated boundary-layer falloff instead.
 */
export function fogDensity(fog: Cesium.Fog, visibilityKm: number, cameraHeight: number): number {
  const vis = Math.max(0.5, visibilityKm) * 1000;
  // Cesium's fog curve reaches ~95% at s = d * density ~ 1.36 with visualDensityScalar 0.55.
  const want = 1.36 / vis;
  // The haze layer thins above ~1.5 km.
  const h = Math.max(1, cameraHeight);
  const layer = 0.35 + 0.65 * Math.exp(-Math.max(0, h - 1500) / 2500);
  const cesiumScale = fog.heightScalar * Math.pow(Math.max(h / fog.maxHeight, 1e-4), -fog.heightFalloff);
  return (want * layer) / cesiumScale;
}

// ---------------------------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------------------------

/** Image-based lighting + shadows suited to aircraft models (PBR glTF). */
export function configureModelLighting(model: Cesium.Model): void {
  model.shadows = Cesium.ShadowMode.ENABLED;
  const ibl = model.imageBasedLighting;
  if (ibl) ibl.imageBasedLightingFactor = new Cesium.Cartesian2(1.0, 1.0);
  const env = model.environmentMapManager;
  if (env) {
    env.enabled = true;
    // An aircraft moves fast: refresh the sky/ground environment every few km or minutes, not
    // continuously (each refresh renders and convolves a cube map).
    env.maximumPositionEpsilon = 4000;
    env.maximumSecondsDifference = 10 * 60;
    env.atmosphereScatteringIntensity = 2.2;
    env.groundColor = Cesium.Color.fromCssColorString('#4a5340');
    env.groundAlbedo = 0.3;
    env.brightness = 1.0;
    env.saturation = 1.0;
    env.gamma = 1.0;
  }
}
