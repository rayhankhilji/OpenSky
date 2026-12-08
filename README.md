# OpenSky

Free, open-source **multiplayer flight simulator that runs in the browser** over the whole planet:
real terrain, satellite imagery, 3D cities and roads from OpenStreetMap, more than 9,500 airports
with painted runways and lights, four detailed aircraft with 3D cockpits and a full
six-degree-of-freedom flight model, and live multiplayer with chat.

Live: https://opensky.rayhankhilji.workers.dev (Cloudflare Workers free tier).

No plug-ins and no install for players: open the page and fly.

## Features

**Flight model**
- 6-DOF rigid-body simulation at 240 Hz, in an Earth-centred frame, so you can fly around the world.
- Stability-derivative aerodynamics blended into a post-stall flat-plate model. Stalls, wing drops
  and spins are possible.
- Also modelled: ground effect, Mach wave drag, prop slipstream over the tail, ISA atmosphere,
  wind with shear, turbulence and gusts.
- Spring-damper landing gear with tyre friction, differential braking, nose-wheel/tail-wheel
  steering and gear retraction. Crashes are detected on airframe contact points.
- Engines: piston/propeller with RPM and torque, turbofans with spool-up lag, reversers and an
  afterburner.
- Fly-by-wire:
  - Airliner "normal law": the stick commands pitch rate, flight path is held hands-off, with
    bank, AoA and g protections.
  - Fighter: 9 g and 25° AoA limits.
  - Optional auto-coordinated rudder.
- Autopilot: heading, altitude, vertical speed and speed modes, with an autothrottle.

**Aircraft** (procedurally modelled glTF with painted textures, 19k–43k triangles, eight liveries each)

| | Type | Highlights |
|---|---|---|
| OS-1 Trainer | single-engine high wing | forgiving, fixed tricycle gear, stalls at 48 kt |
| OS-3 Aerobat | aerobatic taildragger | 300 hp, ±10 g, 400°/s roll, smoke (K) |
| OS-320 Airliner | twin-jet narrow-body | FBW normal law, spoilers, reversers, autothrottle |
| OS-F2 Fighter | supersonic jet | afterburner, 9 g FBW, Mach 2 |

Control surfaces, flaps, spoilers, gear (with strut compression and wheel spin), propellers,
afterburner flame, nav lights, strobes and beacons are all animated. This also applies to
other players' aircraft.

**World**
- Global terrain and satellite imagery (see [Terrain & imagery](#terrain--imagery)).
- 9,575 airports from OurAirports. Runways are painted on the terrain with threshold bars,
  designators, touchdown-zone and aiming-point markings and centrelines. Lights include edge
  and approach lights and working PAPIs.
- Time of day (or real local time), a sun-lit atmosphere, fog, cumulus clouds and visibility.
- 3D buildings for every city on Earth, extruded from OpenStreetMap vector tiles (OpenFreeMap) with
  real heights, roof shapes and facade textures; draped roads with street lights at night; trees;
  airport taxiways and aprons. Built in Web Workers, streamed around the camera.
- NASA Black Marble city lights at night, HDR tone mapping, shadows, ambient occlusion, bloom
  and lens flare.
- Optional Cesium OSM Buildings and Google Photorealistic 3D cities (Cesium ion token required).

**Cockpits**
- Full 3D cockpit for every aircraft (Three.js overlay), with live needles and glass displays:
  - Trainer: six-pack, engine gauges, radio stack, yokes, throttle/mixture.
  - Aerobat: g-meter with min/max needles, stick and bubble canopy.
  - Airliner: two PFDs and NDs, E/WD, SD, FCU, MCDUs, side sticks and thrust levers.
  - Fighter: conformal HUD, MFDs, standby instruments, side stick and throttle.
- Sun shadows inside the cockpit, instrument backlighting at night.

**Interface**
- Glass primary flight display: speed and altitude tapes, attitude, heading, vertical speed,
  flight-mode annunciators and flight path vector.
- Navigation display (2–160 NM) with nearby airports and traffic.
- Warnings: stall, overspeed, pull-up, sink rate, gear, bank angle.
- Procedural engine, wind, rolling, stall-horn and touchdown sounds.
- Ten camera views (keys 1–0): chase, cockpit, locked chase, free orbit, wingtip, tail, gear,
  tower, fly-by and cinematic, with smooth transitions and camera shake.
- Settings: graphics presets (Low/Medium/High/Ultra) plus every option individually,
  controls, camera, sound and interface (units, panel visibility, size).
- Inputs: keyboard, mouse yoke, and gamepads/joysticks/HOTAS.

**Multiplayer**
- Runs on a Cloudflare Durable Object (or the bundled Node server for self-hosting). Clients send
  5 Hz when another pilot is within 30 km, 1 Hz when others are far, and every 3 s when alone;
  the server relays each update immediately (throttled to ~1 Hz beyond 150 km).
- Remote aircraft use buffered Hermite interpolation, so they move smoothly even over a
  bad connection.
- The server provides chat, callsigns, a player list (Tab), and traffic on the nav display.
- It also validates input, rate-limits chat and kicks flooding clients.

## Quick start

Requires Node.js 20 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. Dev mode runs the Vite client and the multiplayer server
(port 8787) together; the client proxies `/ws` to the server.

### Production

```bash
npm run build
```

```bash
npm start
```

#### Cloudflare (free plan)

```bash
npx wrangler login
```

```bash
npm run deploy
```

This builds the client and deploys one Worker (`wrangler.jsonc`) with static assets and a
SQLite-backed Durable Object (`worker/room.ts`) for multiplayer, using the WebSocket Hibernation
API. Static assets are free and unlimited. A daily budget guard (`DAILY_MESSAGE_BUDGET`,
`DAILY_CONNECTION_BUDGET` in `wrangler.jsonc`) keeps multiplayer at about 32k Durable Object
requests a day, about a third of the free allowance; when it runs out, multiplayer rests until
00:00 UTC and players keep flying solo. On the Free plan, going over a limit fails rather than
bills. Local test: `npm run dev:cf`.

#### Node

`npm start` serves the built game **and** the multiplayer WebSocket from one port
(`PORT`, default 8787): open http://localhost:8787. Health check: `GET /health`.

With Docker:

```bash
docker build -t opensky .
```

```bash
docker run -p 8787:8787 opensky
```

### Configuration

Copy `.env.example` to `.env` (all values are optional; they are read at build time):

| Variable | Purpose |
|---|---|
| `VITE_CESIUM_ION_TOKEN` | Free [Cesium ion](https://ion.cesium.com/tokens) token. Enables Cesium World Terrain, Bing aerial imagery, OSM 3D buildings and Google Photorealistic 3D Tiles. |
| `VITE_ARCGIS_API_KEY` | Free [ArcGIS Location Platform](https://developers.arcgis.com/) key for Esri World Imagery (2M tiles/month free; keep pay-as-you-go off and it stops at the cap instead of billing). Esri's terms expect a key; without one the app falls back to the public tile endpoint. |
| `VITE_MP_SERVER` | WebSocket URL of the multiplayer server if it is not on the same host as the page (e.g. `wss://mp.example.com/ws`). You can also use `?server=wss://…` in the page URL. |

Server environment: `PORT` (default 8787), `HOST` (default 0.0.0.0).

### Terrain & imagery

OpenSky works out of the box with **no API keys**:
- terrain from the AWS Open Data [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Terrarium encoding, up to zoom 15);
- imagery from Esri World Imagery (set `VITE_ARCGIS_API_KEY` for terms-compliant use);
- buildings, roads and land cover from OpenStreetMap via [OpenFreeMap](https://openfreemap.org/) vector tiles;
- night lights from NASA GIBS (VIIRS Black Marble).

With a Cesium ion token it switches to Cesium World Terrain and Bing imagery, and it unlocks
the 3D buildings and photorealistic cities options in the menu. Please respect each provider's
terms of use when you deploy publicly.

## Controls

| Key | Action |
|---|---|
| ↑ ↓ / W S | Pitch (↓ / S pulls up) |
| ← → / A D | Roll |
| Q E | Rudder |
| PgUp / PgDn, + / − | Throttle (keep pulling back at idle on the ground for reverse thrust) |
| Home / End | Pitch trim |
| Space | Brakes |
| B | Parking brake |
| G | Gear |
| F / Shift+F, ] / [ | Flaps down / up |
| / | Spoilers / speed brake |
| Z | Autopilot on/off |
| Y | Fly-by-wire on/off (airliner, fighter) |
| K | Smoke (aerobat) |
| C | Cycle camera |
| V | Cockpit view |
| M | Mouse yoke |
| N | Nav display range |
| R | Reset to the start position |
| P | Pause |
| T / Enter | Chat |
| Tab | Player list |
| U | Mute |
| H | Help |
| Esc | Menu |

Drag with the mouse to look around and use the wheel to zoom. Gamepads and joysticks are
detected automatically.

## Project layout

```
client/                 Vite app (TypeScript + CesiumJS)
  src/sim/              flight model, atmosphere, vector math (no rendering dependencies)
  src/aircraft/         aircraft definitions (mass, aero, engines, gear, FBW)
  src/models/           procedural glTF builder and the aircraft 3D models
  src/world/            Cesium viewer, terrain, weather, clouds, airports & runways
  src/render/           aircraft visuals and cameras
  src/net/              multiplayer client and interpolation
  src/ui/               menu, HUD, PFD, nav display, settings
  src/audio/            WebAudio sound
  public/data/          airports database (generated by `npm run data:airports`)
server/index.js         static file server and WebSocket relay
scripts/                data build scripts
tests/                  flight model and 3D model tests (Vitest)
```

The flight model in `client/src/sim` is plain TypeScript with no browser APIs, so it can be
tested headlessly. `npm test` runs these checks:
- takeoff;
- stall behaviour;
- autopilot holds;
- fly-by-wire g and bank limits;
- every aircraft model against the official glTF validator.

### Multiplayer protocol (v1)

JSON over WebSocket at `/ws`.

Client to server: `hello` (callsign, aircraft, livery), `s` (state, adaptive 0.3–5 Hz), `meta`,
`chat`, `ping`.

Server to client: `welcome`, `join`, `leave`, `meta`, `snap` (batched states), `chat`, `count`,
`you`, `error` (with `code`: `quota`, `full` or `version`; quota errors carry `retryAt`).

A state is 20 numbers:
- ECEF position;
- orientation quaternion;
- velocity;
- control surfaces, flaps, gear, spoilers;
- power, RPM, afterburner, smoke.

### Updating the airport database

```bash
npm run data:airports
```

This downloads the latest OurAirports CSVs and rewrites `client/public/data/airports.json`.

## Credits

- [CesiumJS](https://cesium.com/platform/cesiumjs/) (Apache 2.0) for the 3D globe.
- Airport data: [OurAirports](https://ourairports.com/data/) (public domain).
- Terrain: Mapzen/Tilezen terrain tiles on AWS Open Data (SRTM, GMTED, ETOPO1 and other sources).
- Imagery: Esri World Imagery. Its attribution is shown in the app.
- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL), served by
  [OpenFreeMap](https://openfreemap.org/) (OpenMapTiles schema).
- Night lights: NASA Earth Observatory / GIBS, VIIRS Black Marble.
- [Three.js](https://threejs.org/) (MIT) for the 3D cockpits.
- Flight dynamics: [JSBSim](https://github.com/JSBSim-Team/jsbsim) (LGPL-2.1), compiled to WebAssembly,
  with its stock C172P model. Build script in `jsbsim-wasm/`.
- Cessna 172P exterior, 3D cockpit and liveries: the [FlightGear c172p](https://github.com/c172p-team/c172p)
  team (GPL-2), converted to glTF by `scripts/ac2gltf/`. It ships as a separate asset with its own
  licence and source notes in `client/public/aircraft/c172p/`; the OpenSky code stays MIT.
