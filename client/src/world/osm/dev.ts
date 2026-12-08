// Dev-only harness for the OSM city layer (served by Vite at /src/world/osm/dev.html; not part of
// the production build). Exposes window.opensky = { world, city } and window.Cesium.
import '../../cesiumBase';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import * as Cesium from 'cesium';
import { World } from '../world';
import { CityLayer } from './cityLayer';

const world = new World();
await world.init(document.getElementById('globe')!, document.getElementById('credits')!);
world.scene.screenSpaceCameraController.enableInputs = true;
const city = new CityLayer(world.scene, { sampleHeights: (ll) => world.sampleHeights(ll) });
const stats = document.getElementById('stats')!;
let n = 0;
world.scene.preUpdate.addEventListener(() => {
  const now = performance.now();
  city.update(world.scene.camera.positionWC, now);
  if (n++ % 30 === 0) stats.textContent = JSON.stringify(city.stats(), null, 1);
});
Object.assign(window, { opensky: { world, city, flying: true }, Cesium });

// Optional view from the URL: ?lon=&lat=&h=&hdg=&pitch=&hour=&quality=&shadows=1
const q = new URLSearchParams(location.search);
if (q.has('lon')) {
  const lon = +q.get('lon')!, lat = +q.get('lat')!;
  world.scene.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, +(q.get('h') ?? 500)),
    orientation: { heading: Cesium.Math.toRadians(+(q.get('hdg') ?? 0)), pitch: Cesium.Math.toRadians(+(q.get('pitch') ?? -20)), roll: 0 },
  });
  if (q.has('hour')) world.setTimeOfDay(+q.get('hour')!, lon);
}
if (q.has('quality')) city.setOptions({ quality: q.get('quality') as 'low' | 'medium' | 'high' | 'ultra' });
if (q.get('shadows') === '1') {
  world.viewer.shadows = true;
  world.viewer.terrainShadows = Cesium.ShadowMode.RECEIVE_ONLY;
}
