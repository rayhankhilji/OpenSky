# GeoFS: addon ecosystem, multiplayer, flight model and business model (researched 2026-12-08)

Method note: Besides web sources, I downloaded the live production client (`https://www.geo-fs.com/geofs.php?v=3.9` page and `/js/geofs.js?kc=3910`, ~755 KB minified, fetched 2026-12-08) and read the multiplayer, physics and imagery code directly. Findings marked "[client code]" come from that file. They are verified for the shipped v3.9 client on that date, but the code is minified and undocumented, so field meanings are my reading of it. GitHub star counts come from `gh search repos geofs --sort stars` on 2026-12-08. Repos that are actually maintained have pushes in Oct-Dec 2026.

## Q1. Community addons: what exists, what each adds, how, keys, popularity, maintenance

### Takeaway
The GeoFS addon scene is large but small-scale: dozens of Tampermonkey userscripts, console paste-ins and bookmarklets on GitHub, each with roughly 5-150 stars. Most add sim systems GeoFS lacks (fuel, failures, GPWS, ILS, MCDU, landing stats, pushback, AI ATC, liveries). Visual addons are few and narrow: hand-placed 3D airport/landmark models, OSM-extruded airport buildings, taxiway lights and signs, one SSR post-process shader and an old cloud-shader rework. The biggest visual jump, Google Photorealistic 3D Tiles, is not a community addon. It is now built into the official GeoFS client and experimental (see Q4). The fact that bundles like "26 addons in one" and "25 userscripts" are popular shows that players see the base sim as missing systems depth and airport detail.

### Cited Findings

**Most-starred GeoFS repos (GitHub, as of 2026-12-08)**
- kolos26/GEOFS-LiverySelector: "Unified livery handler addon for GeoFS", **146 stars**, last push 2026-11-21. This is the most-starred GeoFS addon. — [GitHub search results, repo](https://github.com/kolos26/GEOFS-LiverySelector)
- af267/GeoFS-Extra-Vehicles: "Extra vehicles in GeoFS presented by JXT", 61 stars, pushed 2026-11-16. — [repo](https://github.com/af267/GeoFS-Extra-Vehicles)
- seabus0316/GeoFS-flightradar: FR24-style radar of GeoFS players, 43 stars, pushed 2026-12-03. — [repo](https://github.com/seabus0316/GeoFS-flightradar)
- geofs-pilot/GeoFS-All-in-one-Addon: "26 addons, their instructions, and detailed flight procedures, compiled together", 32 stars, pushed 2026-12-03. An older gist version loads several community scripts, including autothrottle and cockpit volume. — [repo](https://github.com/geofs-pilot/GeoFS-All-in-one-Addon); [gist](https://gist.github.com/Airbus-A380/5a1d6874385531d1e65674136f233322)
- AMFI-Disable/GeoFS_Extension: "All-in-one GeoFS V3.9 & V4.0 addon suite: AP++ Autopilot, Autothrottle, Landing Stats, SimBrief, GPWS, Realism Pack, Fuel, Failures, TCAS Mini-Map, Pushback Tug & 25 Userscripts", 10 stars, pushed 2026-12-04. — [repo](https://github.com/AMFI-Disable/GeoFS_Extension)
- daflamingo89/GeoFS-HD-Free ("Use GeoFS HD for free WITH ADS", 32 stars) and Determina54/GeoFS-free-HDfixed-with-ADs (9 stars, pushed 2026-11-27, "all the previous scripts had become invalid"). These are console scripts that get around the HD imagery paywall, and they get patched repeatedly. — [repo](https://github.com/daflamingo89/GeoFS-HD-Free); [repo](https://github.com/Determina54/GeoFS-free-HDfixed-with-ADs)

**Visual and scenery addons**
- **GeoFS-3D-Buildings** (CementAndRebar, 9 stars, pushed 2026-10-18): "adds 3D buildings for airports, landmarks, and other stuff. We also have carriers with collision points". The models are hand-placed glTF assets sourced from Sketchfab, Free3D and CGTrader, made by a named modeller team. It runs a Discord and a "buildtheearth" Wix site. — [README](https://raw.githubusercontent.com/CementAndRebar/GeoFS-3D-Buildings/main/README.md)
- **GeoFS-OSM-Airport-Models** (greenairways, 19 stars, pushed 2026-10-21): "Adds basic OSM models to airports that are missing buildings… very basic but do the job". Some contributed models are detailed. It includes a "Default Building Remover" that hides GeoFS's own building so the two don't overlap, and it auto-updates. The v4.0 list covers about 30+ major airports, including KIAD, KSEA, KDEN, BIKF, OTHH, OMDB, EGLL, KLAX, KMIA, RJTT, VHHH and Kai Tak (VHHX). — [README](https://raw.githubusercontent.com/greenairways/GeoFS-OSM-Airport-Models/main/README.md)
- **GeoFS-Extra-Maritime-Structures** (CementAndRebar, 19 stars, pushed 2026-11-23). — [repo](https://github.com/CementAndRebar/GeoFS-Extra-Maritime-Structures)
- **GeoFS-Taxiway-Lights** (21 stars) and **GeoFS-Taxiway-Signs** (15 stars, "Adds taxiway sign board things"), both tylerbmusic, pushed Aug 2026. — [repo](https://github.com/tylerbmusic/GeoFS-Taxiway-Lights); [repo](https://github.com/tylerbmusic/GeoFS-Taxiway-Signs)
- **Geofs-Jetbridge** (Spice9, 24 stars): loads an adjustable jetbridge model. — [repo](https://github.com/Spice9/Geofs-Jetbridge)
- **GeoFS-Shaders-Repository** (Ariakim-Taiyo, 14 stars, pushed 2026-11-28): "plug-and-play shaders for geofs (and possibly cesium as well)". **Only one shader is released: Screen-Space Reflections.** SSGI, world-space path tracing, dynamic point lights and god rays are "planned". The author notes that SSAO, bloom, DoF, lens flares and AA are stock Cesium. — [README](https://raw.githubusercontent.com/Ariakim-Taiyo/GeoFS-Shaders-Repository/main/README.md)
- **GeoFS-Clouds-Rework** (Ariakim-Taiyo, 9 stars, last push 2026-04-24, code from 2022): an experimental cloud shader for the 3.3 beta. It adds self-shadowing, ambient occlusion, object occlusion, cloud layers and new noise, and is installed by pasting into the console. Listed bugs: the upper layer is missing below the horizon, a halo around the aircraft from a blurred depth buffer, clouds penetrating the cockpit, "fake light scattering looks fake", and clouds glowing at night. It lags on Chromebooks and mobile. — [README](https://raw.githubusercontent.com/Ariakim-Taiyo/GeoFS-Clouds-Rework/main/README.md)
- **GeoFS-Faster-FPS** (Indonesiaboy, 10 stars): a userscript for low-end phones and PCs that trades visuals for FPS. — [repo](https://github.com/Indonesiaboy/GeoFS-Faster-FPS)
- **Photorealistic tiles addon:** I found **no GitHub repo** matching "geofs photorealistic" or "geofs google tiles" (gh search, 2026-12-08). The capability is in the official client instead (see Q4). — [GitHub search, no results]

**Realism and systems addons**
- **Realism-pack** (NVB9ALT, 30 stars, last push 2026-09-27): "adds over 30 new features, realism fixes, and a few bug fixes", including carrier catapults on the USS John C. Stennis and clickable cockpits. Ships as a Tampermonkey script or bookmarklet. "WILL NO LONGER BE UPDATED EXCEPT OCCASIONAL BUG FIXES" because the author is building a new modular system. — [README](https://raw.githubusercontent.com/NVB9ALT/Realism-pack./main/README.md)
- **GeoFS-Landing-Stats** (tylerbmusic, 16 stars, pushed 2026-08-25): after touchdown it shows vertical speed, G-force, ground and air speed, roll and tilt, a touchdown-zone hit or miss, centreline deviation and a bounce count. Grades run "SUPER BUTTER", "ACCEPTABLE", "HARD LANDING" and "u ded". Tampermonkey or Violentmonkey. — [README](https://raw.githubusercontent.com/tylerbmusic/GeoFS-Landing-Stats/main/README.md)
- **Autopilot++** (Qantas94Heavy/autopilot-pp, 18 stars, GPLv3, (c) 2013-2021 Karl Cheng): "new mode settings for the autopilot… as well as other minor changes". This is a long-lived but legacy plugin. — [README](https://raw.githubusercontent.com/Qantas94Heavy/autopilot-pp/master/README.md)
- **GeoFS-MCDU** (bilizm, 27 stars) "MCDU for all GeoFS aircrafts". **fmc-requirejs** (gefs-plugins, 14 stars) is an FMC. **GeoFs-ILS** (Ariakim-Taiyo, 22 stars) "Adds an ILS system to all geofs aircraft for every runway". — [MCDU](https://github.com/bilizm/GeoFS-MCDU); [FMC](https://github.com/gefs-plugins/fmc-requirejs); [ILS](https://github.com/Ariakim-Taiyo/GeoFs-ILS)
- tylerbmusic suite: **GeoFS-Fuel** (15 stars), **GeoFS-Failures** (12), **GeoFS-GPWS-Callouts** (16), **GeoFS-Minimap** "from MSFS2024" (12), and **GeoFS-Addon-Menu** (10), a shared menu that all addons can use. — [GitHub](https://github.com/tylerbmusic)
- **GeoFS-Pushback** (CementAndRebar, 30 stars); **GeoFs-737-Immersion-SFX** (27 stars, new sounds); **777-Realism-Overhaul** (11); **GeoFS-Clickable-Cockpits** (NVB9ALT, 14). — [GitHub search results](https://github.com/topics/geofs)
- **immersive-airports** (neutrino-labs-studio, 10 stars, pushed 2026-12-06): "Taxiway overlays, moving maps, stand guidance and marshalling". **geofs-gate-spawner** (machpoint82, 10 stars) spawns you at real gates using open airport data and supports v3.9 and v4.0. — [repo](https://github.com/neutrino-labs-studio/immersive-airports); [repo](https://github.com/machpoint82/geofs-gate-spawner)

**AI traffic and ATC**
- **GeoFS-Global-Traffic** (drew-crypto, 10 stars, pushed 2026-11-26): "Adds planes all around the globe", with an in-game options panel and density settings of 33/66/100%. Pasted into the console or Tampermonkey. — [README](https://raw.githubusercontent.com/drew-crypto/GeoFS-Global-Traffic/main/README.md)
- **GeoFS-AI-ATC** (avramovic, 14 stars, pushed 2026-08-02): ATC using the free Puter.js GPT API (needs a free Puter.com login, no paid key). It uses Web Speech recognition and text-to-speech, works within 50 nm of an airport, and lets you tune by ICAO code. Known issues: ATC "will never contact you first", and it doesn't know runway layouts, so it "may hallucinate". — [README](https://raw.githubusercontent.com/avramovic/GeoFS-AI-ATC/main/README.md)
- Other ATC repos are small (0-15 stars): KingBeiLiYa/GeoFS-ATC-Test-Version (15), CementAndRebar/GeoFS-ATC-Chat (5), and a Chinese AI-ATC userscript (GEOFS-ZBTJ) that reads in-game chat and issues clearances. — [GitHub search](https://github.com/topics/geofs)

**Infrastructure and other**
- geofs-plugins/plugin-manager (2 stars) and NVB9ALT/GeoFS-Plugin-Manager-Repository: a plugin manager. Jminding/GeoFS-Desktop (11 stars) wraps GeoFS as an Electron-style desktop app. NVB9ALT/GeoFS-source-code (9 stars) mirrors the client source. gpsystem's "geofs-types" publishes unofficial TypeScript typings for `Aircraft.definition`, `parts` and `addParts`. — [plugin-manager](https://github.com/geofs-plugins/plugin-manager); [geofs-types](https://gpsystem.github.io/geofs-types/classes/aircraft.Aircraft.html)
- How they inject: almost all addons are plain JS run in the page context, through Tampermonkey or Violentmonkey userscripts, by pasting into DevTools, or as bookmarklets. They patch global objects (`geofs.*`, `multiplayer.*`, `flight.*`, `controls.*`) and add Cesium primitives or models to `geofs.api.viewer`. — [Realism-pack README](https://raw.githubusercontent.com/NVB9ALT/Realism-pack./main/README.md); [Clouds-Rework README](https://raw.githubusercontent.com/Ariakim-Taiyo/GeoFS-Clouds-Rework/main/README.md); globals confirmed [client code]

### Inferences
- There is no single dominant community graphics pack. Visual modding is shallow: one SSR shader, one cloud rework stuck on 3.3, and hand-placed buildings at about 30 airports. Real gains in visual fidelity have come from GeoFS itself (v3 clouds and water, v4 lighting, the Google tiles test).
- What players most often add themselves is systems depth (FMC/MCDU, ILS, fuel, failures, GPWS, landing grading), airport life (jetbridges, pushback, gates, taxi signs and lights, AI traffic) and ATC. A competitor that ships these natively would match the "26-addon bundle" experience out of the box.
- Repeated "free HD" bypass scripts suggest the HD gate can at least partly be bypassed in the client.
- Addons depend on unstable, minified globals, so they break across versions ("previous scripts had become invalid"; v3.9 vs v4.0 compatibility notes).

### Gaps
- I couldn't read READMEs of some repos (LiverySelector, Extra-Vehicles, flightradar) in detail. I only have their descriptions.
- I found no "GeoFS Photorealistic tiles" community addon or Google key instructions. If one exists, it is not on GitHub under obvious names.
- I didn't verify Discord sizes or Chrome Web Store extension user counts.

## Q2. Multiplayer architecture

### Takeaway
GeoFS multiplayer is HTTP polling, not WebSockets. Each client POSTs its state to `https://mps.geo-fs.com/update?l=<integer longitude>` about every 500 ms at most (≈2 Hz), and gets back nearby users plus chat in the same response. Remote aircraft are dead-reckoned from velocity and angular rate against an estimated server-clock offset, with soft correction blending and hard snaps. Real-world ADS-B traffic is optional and comes through the same channel.

### Cited Findings
- Server host is `geofs.multiplayerHost || "https://mps.geo-fs.com"`. Updates go via `geofs.ajax.post(multiplayerHost + "/update?l=" + parseInt(longitude), payload, ...)`, so this is HTTP request/response, not a socket. — [client code]
- Rate: `multiplayer.minUpdateDelay = geofs.MPSMinUpdateDelay || 500` ms. The next send is scheduled at `clamp(minUpdateDelay − RTT, 0, minUpdateDelay)` after a response, so the effective rate is ≤2 Hz and adapts to ping. Only one request is in flight at a time. The world-map player list refreshes every 10 s (`mapUpdatePeriod = 1e4`) via a separate POST that returns `userCount` and users. — [client code]
- Upload payload: lat/lon to 7 decimals, altitude to 2 decimals, heading/tilt/roll (`htr`), linear velocity converted to LLA rates, angular velocity, gear state, rounded KIAS, livery id, aircraft id, user and session id, server-time timestamp, and any pending chat message plus the last chat id. Chat is piggybacked on position updates. — [client code]
- Clock sync: the client estimates server time offset from `serverTime + RTT/2`, exponentially smoothed. It also tracks average and minimum ping. — [client code]
- Interpolation: remote state is extrapolated as `co + ve × elapsedTime` (6-DOF: position plus attitude rates). When a new packet differs from the extrapolated pose, the error is spread over `10 × minUpdateDelay` (≈5 s) as a velocity correction. It snaps (resets) if position error is >40 m or angle error >30°. For ADS-B traffic the snap threshold is 5 km. — [client code]
- LOD and visibility: 3 model LODs. Ranges are near 10 m, low-detail 1 km, far 10 km, and labels to 50 km. Remote liveries use `texture-low_*.jpg`. Contrail particle emitters apply at LOD 2. — [client code]
- Timeouts: a player is hidden after 10 s without updates and removed after 20 s. ADS-B "traffic" entries are hidden after 120 s and removed after 240 s. — [client code]
- Real traffic: a preference `adsb` (default **off**) shows real-world ADS-B aircraft, marked `ad`, in the same user stream, with terrain-clamped altitude when on the ground. Other defaults are `multiplayer: true`, `chat: false` and `showCommunityMultiplayer: false`. — [client code]; App Store listing advertises "ADS-B real-life commercial traffic" — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773)
- Shared cockpit: "Flight sharing" sends a peer the raw controls (pitch, roll, yaw, throttle, gear, flaps, airbrakes, brakes, trim), linear and angular velocity and acceleration, so two users can fly one aircraft. — [client code]
- Social signals: subscribers get a gold "premium" label and icon above their aircraft, and the developer account (acid 1, "xavier") has its own label style. Chat has a per-user mute list. — [client code]
- Scale claims: the fandom wiki calls GeoFS "massively multiplayer" with "hundreds of pilots online at any given time" (community source, undated). — [GeoFS fandom wiki](https://geofs.fandom.com/wiki/GeoFS). A user outage report mentions the AJAX resource used for "most multiplayer features" in the debug log, which is consistent with the code. — [fandom blog](https://geofs.fandom.com/wiki/User_blog:UndefinableContent/Potential_Server_Outage%3F)
- Cesium's write-up says multiplayer users "can hail each other or fly group flights together", without architecture details. — [Cesium blog, 2021-12-06](https://cesium.com/blog/2021/12/06/geofs-is-a-flight-simulator-that-showcases-global-satellite/)

### Inferences
- The `?l=<longitude>` query parameter suggests sharding or area-of-interest by longitude band. This is an inference, not confirmed.
- At ≤2 Hz HTTP polling with ~5 s error smoothing, remote aircraft will visibly lag or rubber-band in close formation and on the ground. A WebSocket/WebRTC design at 10-20 Hz with snapshot interpolation would be a clear improvement.
- Chat being off by default and riding on position packets shows it is a low-priority feature. There is no voice or ATC network; community "ATC" is done through chat addons.

### Gaps
- I found no official statement of server count, concurrent-user peaks or server tech stack. Player counts beyond "hundreds" are unverified.
- Whether the server filters nearby users by distance or by longitude band is not visible client-side.

## Q3. Flight model and aircraft definitions

### Takeaway
GeoFS uses a 6-DOF rigid-body simulation where forces are summed per part. Each aircraft is a JSON "definition" with a tree of `parts`, and each part can be an `airfoil` (lift and drag from angle of attack, span, chord, aspect ratio and stall angles), an `engine`, a `wheel`, or a body with collision points, buoyancy and drag vectors. Physics sub-steps up to 10× per frame. There is no official public spec. The format is documented only by the fandom wiki, unofficial TypeScript typings and the client source.

### Cited Findings
- Per-airfoil aerodynamics (minified code, paraphrased). Local airflow per part includes weather turbulence sampled at that part's position. Angle of attack comes from the part's `forceDirection` axis against the airflow. If `span` is set, the lift coefficient is `AoA × 2π × AR/(AR+2)` and induced drag is `CL²/(π·AR·e)` with `e = efficiencyFactor || 0.7`. Force is `0.5·ρ(alt)·V²·area`. If only `area` is set, simpler flat-plate coefficients apply (`MIN_DRAG_COEF 0.02 + DRAG_CONSTANT 0.07·CL²`). Otherwise legacy `liftFactor`/`dragFactor` are used. — [client code]
- Stall: an airfoil with `stalls: true` cuts lift linearly once |AoA| > `stallIncidence` (default 12°), falling toward `zeroLiftIncidence` (default 16°). Default airfoil aspect ratio is 7. — [client code]
- Other part types: `wheel` (radius, angular velocity), `engine` (rpm, inertia, contrail emitter, `zeroThrustAltitude`/`zeroRPMAltitude` thrust lapse), `collisionPoints` with per-type `contactProperties`, `volume` → buoyancy for water ops (`WATER_DENSITY·g·volume`), `dragVector`, and `controller` bindings. Parts can be templated with `include` and duplicated with `indices`. The cockpit is a separate parts file loaded on demand. — [client code]
- Atmosphere constants are ISA-like: sea-level density 1.22, pressure 101325 Pa, lapse rate 0.0065 K/m, and a fixed speed of sound of 350 m/s. — [client code]
- Integration: `flight.tick` sub-steps `n = clamp(floor(frameDt / physicsDeltaMs), 1, 10)`. The rigid body exposes linear and angular velocity and acceleration (`rigidBody.getLinearVelocity/getAngularVelocity`). — [client code]
- Community documentation: the fandom "Console" page documents editing `geofs.aircraft.instance.definition` (drag, mass, scale, start altitude) and the `parts` subsection for animations such as gear and flaps, and warns that only experienced users should go beyond that. — [GeoFS fandom: Console](https://geofs.fandom.com/wiki/Console); typings: [geofs-types Aircraft](https://gpsystem.github.io/geofs-types/classes/aircraft.Aircraft.html)
- Marketing claims: the App Store listing says "Realistic flight models". Secondary sources say the model simulates lift, stall and drag "across all aircraft surfaces" (promotional, consistent with the code). One app reviewer calls the flight models poorly designed. — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773); [flyawaysimulation comparison](https://flyawaysimulation.com/ask/answers/flightgear-vs-geofs/)
- Aircraft count: the App Store description cites both "20 available aircraft" and "30+ different aircraft", from a Piper J3 Cub to an A380. Cesium cites "dozens", including an F-16 and a hot-air balloon. v4.0 beta adds or revamps the Cessna 152 and DC-10. — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773); [Cesium blog](https://cesium.com/blog/2021/12/06/geofs-is-a-flight-simulator-that-showcases-global-satellite/); [GeoFS blog 2026](https://blog.geo-fs.com/2026/)

### Inferences
- This is a lightweight blade-element-style model: a linear lift slope, a crude linear stall, no Mach effects (fixed speed of sound), and no ground-effect or propwash modelling visible. It is good enough for casual flight, which explains community addons for fuel, failures and realism fixes.
- Because aircraft are data (JSON parts), a competitor could define a similar open format and publish the documentation GeoFS lacks.

### Gaps
- I found no official aircraft-definition documentation from GeoFS. I didn't check whether the community aircraft program (`isCommunity` flag in code) has a public submission spec.
- The exact `physicsDeltaMs` default was not extracted.

## Q4. Monetisation: HD subscription, ads, schools, apps; plus the 2026 imagery shake-up

### Takeaway
GeoFS is free and ad-supported (Google AdSense on the web). It earns money mainly from a non-auto-renewing **GeoFS HD** subscription that unlocks sub-meter aerial imagery and removes ads. Historically the price was €9.99/year. A 1-month option was added in Oct 2026, and the App Store lists about $1.99/month and $13.99/year (unverified snippet). HD is being moved from Microsoft Bing to ESRI because Bing's Azure pricing became unaffordable. Google Photorealistic 3D Tiles and Google imagery are being tested in the 4.0 beta for HD subscribers. The client already contains code that loads `Cesium.createGooglePhotorealistic3DTileset()` with a GeoFS-owned Google key embedded in the page. Schools and licences are a second revenue line.

### Cited Findings
**Tiers (official HD page, fetched 2026-12-08)**
- Free "Legacy" imagery: Sentinel-2 (ESA Copernicus, 2016) at 10-60 m/px. "GeoFS overlays generic graphics for all runways longer than 5000 feet." — [GeoFS HD page](https://www.geo-fs.com/pages/hd.php); [pro mirror](https://pro.geo-fs.com/pages/hd.php)
- Free "Super Resolution": AI-enhanced satellite imagery at 1 m/px, "sufficient for VFR flight". — [pro.geo-fs.com HD page](https://pro.geo-fs.com/pages/hd.php)
- GeoFS HD: sub-meter aerial imagery ("per year"), and "subscribers also get GeoFS ads free". A free 1-day trial requires login. "Subscription and trial do not renew automatically." — [GeoFS HD page](https://www.geo-fs.com/pages/hd.php)
- The HD page loads prices dynamically through **Paddle**, with two price IDs (`HDPriceId` yearly and `HDMonthPriceId` monthly), so no static price appears in the HTML. — [GeoFS HD page source](https://www.geo-fs.com/pages/hd.php)
- Price: the legacy HD page and the 2018 launch blog state **€9.99 per year**. The fandom wiki says "10 Euros a year". — [legacy HD page](https://legacy.geo-fs.com/pages/hd.php); [GeoFS blog 2018](https://blog.geo-fs.com/2018/04/geofs-hd.html); [fandom](https://geofs.fandom.com/wiki/GeoFS_HD)
- The Oct 2026 blog says "Subscription prices will remain the same for the time being" and introduces a shorter "1 month" HD subscription. — [GeoFS blog, 2026-10-01](https://blog.geo-fs.com/2026/10/)
- App stores: the apps are free with HD as an in-app subscription. A search snippet of the US App Store listing showed "HD - 1 Month Subscription $1.99" and "HD - 1 Year Subscription $13.99", and a European listing showed 5,49 €. My direct fetch of the US listing did not display the IAP prices, so treat these as unverified. — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773); [GeoFS mobile page](https://www.geo-fs.com/pages/mobile.php)
- iOS app facts (fetched 2026-12-08): developer Xavier Tassin, **3.8★ from 726 ratings**, version 2.0.12 released **2024-11-01** (no update in over 2 years). — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773)
- Ads: the web client loads `pagead2.googlesyndication.com/pagead/js/adsbygoogle.js` twice on the main sim page. — [client code / geofs.php page source]
- Schools: there is a dedicated schools page. Page config defines user roles `student`, `instructor`, `licenseadmin`, `editor`, `subscribed` (80) and `admin`, which points to an institutional licence product. Cesium notes instructors and schools use GeoFS for training. — [GeoFS Schools](https://www.geo-fs.com/pages/schools.php); [Cesium blog](https://cesium.com/blog/2021/12/06/geofs-is-a-flight-simulator-that-showcases-global-satellite/); roles [client page source]

**2026 imagery transition (official)**
- "Microsoft Bing HD Imagery Retirement" (2026-10-01): Microsoft moved Bing imagery to Azure with a commercial plan "too expensive" for GeoFS, so ESRI replaces it, labelled "HD*". Both sources work from 1 Nov 2026 to 31 Oct 2027, then Bing stops even for active subscriptions. Trials were reset for accounts active in the last 6 months. GeoFS is also "experimenting with Google Maps imagery for a few months" in **Beta 4.0** for HD subscribers, "can be stopped at any time". — [GeoFS blog Oct 2026](https://blog.geo-fs.com/2026/10/)
- The HD page warns that ESRI "may differ substantially from the old data set", and suggests subscribing for one month or trying it first. — [GeoFS HD page](https://www.geo-fs.com/pages/hd.php)
- Google 3D tiles in the client: `geofs.api.setGoogleTiles` sets `Cesium.GoogleMaps.defaultApiKey = geofs.googleAPIKey`. It turns off GeoFS vegetation, buildings and the globe/terrain, applies a "google" configuration, destroys GeoFS objects, then creates `Cesium.createGooglePhotorealistic3DTileset()` with custom `googleVS/FS.glsl` shaders, collision disabled, a 512 MB tile cache, and `foveatedScreenSpaceError` and `cullRequestsWhileMoving` off. The Google API key is a plain string in the public page HTML. Cesium Ion is also used (`Cesium.Ion.defaultAccessToken = geofs.ionkey`). — [client code]
- The v4 client uses Cesium's bundled NaturalEarthII as its low-res base layer and streams its own **buildings and trees as custom 3D tiles (.glb)** from `geofs.buildingServer`/`geofs.treeServer`, with seasonal and snow shaders. — [client code]
- v4.0 beta: the fandom says it was released **2026-03-27**, with reworked SSR water, toggleable city lights, cockpit lights on all official aircraft, new GPWS and co-pilot, and a revamped Cessna 152. At FlightSimExpo (June 2026) GeoFS showed v4.0 running smoothly on a Raspberry Pi 5, with new aircraft shading, night lighting, water reflections, and "a new map and building dataset". — [fandom search snippet, Version 4.0 beta](https://geofs.fandom.com/wiki/Version_4.0_beta) (page returned HTTP 402 on direct fetch); [GeoFS blog 2026](https://blog.geo-fs.com/2026/)
- Rendering history: built on CesiumJS since about 2016. v3.0 added ray-marched volumetric clouds and atmospheric scattering as Cesium post-process stages, a water mask fed into a modified Globe material with waves, reflections and foam, and trees placed through the undocumented `ModelInstanceCollection` from land-use classification. — [Cesium blog 2021](https://cesium.com/blog/2021/12/06/geofs-is-a-flight-simulator-that-showcases-global-satellite/)

### Inferences
- GeoFS's margin is squeezed by imagery licensing: Bing became unaffordable, and ESRI is a cheaper downgrade. Google 3D tiles are metered per root-tile session by Google, so Google tiles at about €10/yr per user may not be sustainable, which explains the "can be stopped at any time" caveat. A competitor relying on Google 3D Tiles faces the same cost problem. Bring-your-own-key or capped sessions are options.
- With non-auto-renewing, very cheap HD (about €10/yr), plus ads and school licences, GeoFS is a low-ARPU, one-developer business (Xavier Tassin is the named developer on the App Store).
- Turning on Google tiles disables GeoFS's own buildings, trees and terrain, so there are two incompatible visual modes. Community 3D-building addons are likely redundant or conflicting in Google mode.

### Gaps
- I could not confirm the exact current web prices (Paddle-rendered) in EUR or USD for the yearly and monthly plans, or Google Play IAP prices. An attempt to query the price programmatically was blocked, and I didn't pursue it further.
- I don't know whether Google 3D tiles are HD-gated in the client (gating is likely server-side or by role) or whether they are in the production 3.9 UI.
- I found no public subscriber, revenue or user-count numbers.

## Q5. Known limitations and community criticisms (what to beat)

### Takeaway
Common complaints fall into five groups: (1) visuals look flat with free imagery, with generic runways and few 3D buildings outside about 30 hand-modded airports; (2) performance, battery and heat on low-end hardware and mobile; (3) shallow systems (no fuel, failures, FMC, ILS or real ATC without addons); (4) a basic flight model and glitchy crash detection; (5) a stale mobile app. Multiplayer at ≤2 Hz with interpolation is also a weak point for formation and ground ops.

### Cited Findings
- Cesium's own write-up says GeoFS "makes no pretense" of matching MSFS graphics. A guide notes higher rendering settings can't restore detail missing from free imagery. — [search summary of flyawaysimulation](https://flyawaysimulation.com/ask/answers/geofs-free-online/); [Cesium blog 2017](https://cesium.com/blog/2017/11/16/gefs/)
- App Store review complaints (some from 2019): fast battery drain and heating, stutter on a 2017 iPad, glitchy crash detection ("turn it off"), no rudder control, camera switching on tap, and requests for more airports, better graphics and physics, crash animations and offline maps. — [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773)
- Free imagery is 10-60 m/px (legacy) or 1 m/px (AI super-res), with "generic graphics" overlaid on runways longer than 5000 ft. Shorter strips get nothing. — [GeoFS HD page](https://pro.geo-fs.com/pages/hd.php)
- Addon authors document shader limits: clouds penetrate the cockpit, halos around the aircraft, "fake light scattering looks fake", glowing clouds at night, and heavy lag on Chromebooks and mobile. — [Clouds-Rework README](https://raw.githubusercontent.com/Ariakim-Taiyo/GeoFS-Clouds-Rework/main/README.md)
- The OSM airport models are "very basic but do the job in lack of any building", which shows many airports have no buildings by default. — [OSM-Airport-Models README](https://raw.githubusercontent.com/greenairways/GeoFS-OSM-Airport-Models/main/README.md)
- The popularity of system addons (MCDU, FMC, ILS, fuel, failures, GPWS, pushback, landing stats, AI ATC) shows what players miss natively. AI ATC addons have to work around missing runway data. — [GitHub search](https://github.com/topics/geofs); [AI-ATC README](https://raw.githubusercontent.com/avramovic/GeoFS-AI-ATC/main/README.md)
- The 2026 imagery switch may lower HD quality. GeoFS itself warns ESRI "may differ substantially". — [GeoFS HD page](https://www.geo-fs.com/pages/hd.php)
- Strengths to respect: instant browser play with no install, runs on Chromebooks and phones (even a Raspberry Pi 5), global coverage, free tier, and real ADS-B traffic plus METAR weather. — [Cesium blog](https://cesium.com/blog/2021/12/06/geofs-is-a-flight-simulator-that-showcases-global-satellite/); [GeoFS blog 2026](https://blog.geo-fs.com/2026/); [App Store](https://apps.apple.com/us/app/geofs-flight-simulator/id1438750773)

### Inferences
- Opportunities to beat GeoFS: photoreal 3D tiles or a good default 3D-building layer everywhere (not about 30 modded airports); high-rate multiplayer; built-in landing stats, ILS, fuel, failures and AI ATC; a documented aircraft format; and a modding API so addons don't break on every update. All of this has to keep GeoFS's low-end/Chromebook reach, since that is its core audience (schools, kids, mobile).

### Gaps
- r/geofs threads could not be reached through search (no relevant results), so first-hand Reddit sentiment is missing. Discord announcements were not accessible.
- The fandom "Version 4.0 beta" page returned HTTP 402, so its "Current issues" list was only seen through a search snippet.
