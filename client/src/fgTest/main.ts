// Standalone visual test for the converted FlightGear c172p (client/fg-test.html).
// Query parameters: view=front34|side|rear|top|cockpit|copilot|free, deflect=1, livery=<id>,
// near=<m> (camera near plane), heading=<deg>, interior=0, exterior=0, hdgView=<deg>, pitchView=<deg>.
import '../cesiumBase';
import * as Cesium from 'cesium';
import { FgModel } from '../models/fgModel';

const q = new URLSearchParams(location.search);
const info = document.getElementById('info')!;
const view = q.get('view') ?? 'front34';
const deflect = q.get('deflect') === '1';

const widget = new Cesium.CesiumWidget('c', {
  baseLayer: false,
  terrainProvider: new Cesium.EllipsoidTerrainProvider(),
  skyBox: false,
  shouldAnimate: false,
  msaaSamples: 4,
});
const scene = widget.scene;
scene.globe.baseColor = Cesium.Color.fromCssColorString('#5d7a45');
scene.globe.showGroundAtmosphere = false;
scene.backgroundColor = Cesium.Color.fromCssColorString('#8fb5dc');
if (scene.skyAtmosphere) scene.skyAtmosphere.show = true;
scene.fog.enabled = false;
widget.clock.currentTime = Cesium.JulianDate.fromIso8601(q.get('time') ?? '2024-06-21T10:30:00Z');
scene.light = new Cesium.SunLight();
const near = Number(q.get('near') ?? '0.05');
(scene.camera.frustum as Cesium.PerspectiveFrustum).near = near;

const lon = 8.55, lat = 47.45;
const heading = (Number(q.get('heading') ?? '0') * Math.PI) / 180;
const origin = Cesium.Cartesian3.fromDegrees(lon, lat, 1.36);

// sim state the test drives (FlightGear property paths)
const props: Record<string, number> = {
  '/fdm/jsbsim/velocities/vias-kts': 100,
  '/instrumentation/airspeed-indicator/indicated-speed-kt': 100,
  '/instrumentation/altimeter/indicated-altitude-ft': 2500,
  '/instrumentation/altimeter/setting-inhg': 29.92,
  '/instrumentation/heading-indicator/indicated-heading-deg': 90,
  '/instrumentation/magnetic-compass/indicated-heading-deg-final': 90,
  '/engines/active-engine/rpm': 2300,
  '/engines/engine/rpm': 2300,
  '/instrumentation/vertical-speed-indicator/indicated-speed-fpm-final': 500,
  '/instrumentation/attitude-indicator/indicated-pitch-deg': 5,
  '/instrumentation/attitude-indicator/indicated-roll-deg': 10,
  '/instrumentation/turn-indicator/indicated-turn-rate': 0.5,
  '/engines/active-engine/indicated-oil-pressure-psi': 60,
  '/engines/active-engine/indicated-oil-final-temperature-degf': 180,
  '/engines/active-engine/egt-norm': 0.6,
  '/consumables/fuel/tank/indicated-level-gal_us': 15,
  '/consumables/fuel/tank[1]/indicated-level-gal_us': 12,
  '/controls/engines/current-engine/throttle': 0.8,
  '/controls/engines/current-engine/mixture': 0.9,
  '/sim/current-view/internal': view === 'cockpit' || view === 'copilot' ? 1 : 0,
};
if (deflect) {
  Object.assign(props, {
    '/surface-positions/elevator-pos-norm': -0.8,
    '/surface-positions/left-aileron-pos-norm': -0.8,
    '/surface-positions/right-aileron-pos-norm': 0.8,
    '/surface-positions/rudder-pos-norm': 0.8,
    '/surface-positions/flap-pos-norm': 1,
    '/controls/flight/elevator': -0.8,
    '/controls/flight/aileron': 0.8,
    '/controls/flight/rudder': 0.8,
    '/sim/model/c172p/cockpit/yoke-aileron': 0.8,
    '/sim/model/c172p/cockpit/pedals-rudder': 0.8,
    '/fdm/jsbsim/fcs/steer-pos-deg': 8,
    '/engines/active-engine/rpm': q.get('rpm') ? Number(q.get('rpm')) : 400,
  });
}
for (const [k, v] of q) if (k.startsWith('/')) props[k] = Number(v);
const get = (p: string) => props[p];

const fg = await FgModel.load(scene, { url: '/aircraft/c172p/c172p.glb', livery: q.get('livery') ?? undefined });
fg.modelMatrix = FgModel.enuModelMatrix(origin, heading, 0, 0);
if (q.get('interior') === '0') fg.setInteriorVisible(false);
if (q.get('exterior') === '0') fg.setExteriorVisible(false);
for (const n of (q.get('hide') ?? '').split(',').filter(Boolean)) {
  const node = fg.model.getNode(n);
  if (node) node.show = false;
  else console.warn('no node', n);
}

// Camera helpers in the Cesium model frame (X forward, Y left, Z up).
const toWorld = (x: number, y: number, z: number) => Cesium.Matrix4.multiplyByPoint(fg.modelMatrix, new Cesium.Cartesian3(x, y, z), new Cesium.Cartesian3());
const toWorldDir = (x: number, y: number, z: number) => Cesium.Cartesian3.normalize(Cesium.Matrix4.multiplyByPointAsVector(fg.modelMatrix, new Cesium.Cartesian3(x, y, z), new Cesium.Cartesian3()), new Cesium.Cartesian3());
function lookFrom(eye: Cesium.Cartesian3, target: Cesium.Cartesian3) {
  const dir = Cesium.Cartesian3.normalize(Cesium.Cartesian3.subtract(target, eye, new Cesium.Cartesian3()), new Cesium.Cartesian3());
  const upG = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(eye, new Cesium.Cartesian3());
  const right = Cesium.Cartesian3.normalize(Cesium.Cartesian3.cross(dir, upG, new Cesium.Cartesian3()), new Cesium.Cartesian3());
  const up = Cesium.Cartesian3.cross(right, dir, new Cesium.Cartesian3());
  scene.camera.setView({ destination: eye, orientation: { direction: dir, up } });
}
// glTF (X left, Y up, Z fwd) -> Cesium model frame (X fwd, Y left, Z up)
const g2c = (p: number[]) => [p[2], p[0], p[1]] as const;
const eyes = fg.anim.eyePoints;
const fov = (deg: number) => ((scene.camera.frustum as Cesium.PerspectiveFrustum).fov = (deg * Math.PI) / 180);
switch (view) {
  case 'front34': fov(40); lookFrom(toWorld(9, -7, 2.2), toWorld(-0.6, 0, -0.2)); break;
  case 'side': fov(40); lookFrom(toWorld(-2, -17, 0.4), toWorld(-2, 0, -0.1)); break;
  case 'rear': fov(40); lookFrom(toWorld(-12, -5, 2.8), toWorld(-1, 0, -0.2)); break;
  case 'top': fov(40); lookFrom(toWorld(-0.5, -0.01, 22), toWorld(-0.5, 0, 0)); break;
  case 'tail': fov(40); lookFrom(toWorld(-10.5, -4.5, 2.2), toWorld(-5.2, 0, 0.2)); break;
  case 'wingR': fov(40); lookFrom(toWorld(-5.5, -3.2, 0.9), toWorld(-1.1, -4.6, 0.5)); break;
  case 'topnorth': {
    // world-aligned: image up = north, so the nose must point up for heading 0
    fov(40);
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    const upW = Cesium.Matrix4.multiplyByPointAsVector(enu, new Cesium.Cartesian3(0, 0, 1), new Cesium.Cartesian3());
    const northW = Cesium.Matrix4.multiplyByPointAsVector(enu, new Cesium.Cartesian3(0, 1, 0), new Cesium.Cartesian3());
    scene.camera.setView({ destination: Cesium.Cartesian3.add(origin, Cesium.Cartesian3.multiplyByScalar(upW, 25, new Cesium.Cartesian3()), new Cesium.Cartesian3()), orientation: { direction: Cesium.Cartesian3.negate(upW, new Cesium.Cartesian3()), up: northW } });
    break;
  }
  case 'deflect': fov(45); lookFrom(toWorld(-11, -6.5, 1.7), toWorld(-2.2, -1.2, 0.2)); break;
  case 'cockpit':
  case 'copilot': {
    const e = view === 'cockpit' ? eyes.pilot : eyes.copilot;
    const [x, y, z] = g2c(e.gltf);
    const hv = ((Number(q.get('hdgView') ?? (view === 'copilot' ? '75' : '0'))) * Math.PI) / 180;
    const pv = ((Number(q.get('pitchView') ?? String(e.pitchDeg))) * Math.PI) / 180;
    fov(Number(q.get('fov') ?? e.fovDeg));
    const eye = toWorld(x, y, z);
    const d = toWorldDir(Math.cos(pv) * Math.cos(hv), Math.cos(pv) * Math.sin(hv), Math.sin(pv));
    lookFrom(eye, Cesium.Cartesian3.add(eye, d, new Cesium.Cartesian3()));
    break;
  }
}

let frames = 0;
let lastT = performance.now();
scene.preUpdate.addEventListener(() => {
  const t = performance.now();
  const dt = Math.min(0.1, (t - lastT) / 1000);
  lastT = t;
  fg.update(get, q.get('spin') === '0' ? 0 : dt, scene.camera.positionWC);
});
scene.postRender.addEventListener(() => {
  frames++;
  if (frames === 30) (window as unknown as { fgReady: boolean }).fgReady = true;
});
info.textContent = `c172p ${view}  near=${near}  anims=${fg.anim.animations.length}  skipped=${JSON.stringify(fg.skipped)}`;
(window as unknown as { fg: FgModel; props: Record<string, number> }).fg = fg;
(window as unknown as { props: Record<string, number> }).props = props;
