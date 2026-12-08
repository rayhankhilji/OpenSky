# OpenSky

Free, open-source **multiplayer flight simulator that runs in the browser** over the whole planet:
real terrain, satellite imagery, more than 9,500 airports with painted runways and lights, four
aircraft with a full six-degree-of-freedom flight model, and live multiplayer with chat.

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

**Aircraft** (procedurally modelled, eight liveries each)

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
- Optional 3D buildings and Google Photorealistic 3D cities (Cesium ion token required).

**Cockpit & UI**
- Glass primary flight display: speed and altitude tapes, attitude, heading, vertical speed,
  flight-mode annunciators and flight path vector.
- Navigation display (2–160 NM) with nearby airports and traffic.
- Warnings: stall, overspeed, pull-up, sink rate, gear, bank angle.
- Procedural engine, wind, rolling, stall-horn and touchdown sounds.
- Cameras: chase, cockpit, free orbit, tower and fly-by.
- Inputs: keyboard, mouse yoke, and gamepads/joysticks/HOTAS.

**Multiplayer**
- One lightweight Node server relays positions. It sends 10 Hz updates for nearby players and
  1 Hz for players further than 150 km.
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
| `VITE_MP_SERVER` | WebSocket URL of the multiplayer server if it is not on the same host as the page (e.g. `wss://mp.example.com/ws`). You can also use `?server=wss://…` in the page URL. |

Server environment: `PORT` (default 8787), `HOST` (default 0.0.0.0).

### Terrain & imagery

OpenSky works out of the box with **no API keys**:
- terrain from the AWS Open Data [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
  (Terrarium encoding, up to zoom 15);
- imagery from Esri World Imagery.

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

Client to server: `hello` (callsign, aircraft, livery), `s` (state at 10 Hz), `meta`, `chat`,
`ping`.

Server to client: `welcome`, `join`, `leave`, `meta`, `snap` (batched states), `chat`, `count`,
`you`, `error`.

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
