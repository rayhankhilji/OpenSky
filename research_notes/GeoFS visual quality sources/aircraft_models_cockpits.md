# GeoFS aircraft 3D models, cockpits and instruments, and reusable free aircraft model sources

Method note: most GeoFS facts below come from **direct inspection of the live site on 2026-12-08**. I fetched `https://www.geo-fs.com/geofs.php` (v3.9, `geofs.js?kc=3910`), the 4.0 beta engine (`https://beta.geo-fs.com/geofs.php`, `geofs.js?kc=55`), the aircraft definition endpoint `https://www.geo-fs.com/models/aircraft/load.php?id=N` (returns JSON with a base64 `definition`; add `&cockpit=true` for the cockpit definition), and the model and texture files it references. I parsed the model files' glTF headers with a script. "Verified (inspection)" means I read the file myself. The rest is cited to web sources.

---

## 1. What format are GeoFS aircraft models, and what are their technical specs?

### Takeaway
GeoFS aircraft are **glTF 2.0 (mostly .glb, often Draco-compressed)**. Each one is driven by a JSON definition (`aircraft.json`) that names mesh nodes as animated "parts". Official models are small (roughly 0.25–2.3 MB of geometry, 17k–56k triangles for the exterior) and use plain metal/rough PBR materials with very few textures. Most of the visual quality comes from one large livery texture (often 4096×4096 JPEG) plus the CesiumJS lighting and environment, not from dense geometry.

### Cited Findings
**Format and pipeline (official docs)**
- Official aircraft documentation: "Aircraft in GeoFS are made of one or more 3d models .glb or .gltf and a main JSON definition file. May also be required texture files and sounds." It also says "3D models must be of GLTF type." It recommends Cesium ion conversion, Blender, the BabylonJS 3ds Max exporter, and the "outdated" COLLADA2GLTF converter. — [GeoFS Aircraft Creation doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- Docs on history: "The legacy of the Google Earth plug-in use to make it mandatory to split aircraft in several model for animation. With the new capabilities of Cesium, a single exported GLTF model is enough: parts are animated based on node names (separate meshes in the model)." — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- Best practice from the docs: "use one single texture file that can be down-sampled easily for the multiplayer model". Models should be optimized "to a minimum weight." — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- Multiplayer level-of-detail (LOD) rules: `multiplayer.glb` is the "close range" version ("target is less than 500KB"). `multiplayer-low.glb` is the "far range" version ("target is around 1000 polygons, no texture, 100KB"). The shadow is a separate 1×1 quad glb with a 256×256 PNG. — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- The 2017 blog post announced the aircraft editor at `geo-fs.com/backend/aircraft` and said the new model "makes adding aircraft easier because animated parts no longer need to be separated." — [GeoFS Blog, Jun 2017](https://blog.geo-fs.com/2017/06/geofs-aircraft-editor.html)

**Definition structure (verified by inspection, Cessna 172 id=2, A350 id=24)**
- The engine loads `/models/aircraft/load.php?id=N`. The response is JSON `{id, name, fullPath, isPremium, isCommunity, definition:<base64>}`. Local aircraft use `path + "aircraft.json"` instead. — [geofs.js v3.9](https://www.geo-fs.com/js/geofs.js?kc=3910); example [load.php?id=2](https://www.geo-fs.com/models/aircraft/load.php?id=2)
- The decoded definition is a JSON array containing physics values (mass, dragFactor, RPM, Vspeeds) and an `instruments` map. It also holds a `parts` array where each part has a `type`: root, airfoil, wheel, engine, or none. Parts carry `animations` such as rotate, translate, show/hide/justhide, and frame, each bound to sim values. The Cessna 172 root part has `"model": "cessna172.gltf"` plus `"gltf2model": {"url": "cessna172.glb"}`, which is a legacy glTF 1 model with a glTF 2 replacement. Animated parts reference glb node names such as `rudder`, `leftAileron`, and `prop`. A shared `../../parts/propblur.gltf` provides the propeller blur. — [C172 definition](https://www.geo-fs.com/models/aircraft/load.php?id=2) (decoded)
- Counts in the A350 definition: 72 rotate animations, 6 translate, 15 airfoil parts, and 3 wheels. The definition also sets `"cockpitModel": true`, `shadowFile: "shadow.gltf"`, and `shadowBox [38,38]`. — [A350 definition](https://www.geo-fs.com/models/aircraft/load.php?id=24)

**Measured file specs (verified by inspection)**

| Asset | Size | Triangles | Materials / textures | Generator / compression |
|---|---|---|---|---|
| Cessna 172 exterior `premium/cessna_172/cessna172.glb` | 462 KB | ~16.7k | 4 materials (exteriorMaterial with baseColor + **normal map**, glass, interior, pilot); 4 embedded JPEGs: 1024², 1024², 2048², 512² | babylon.js exporter for 3ds Max 2024; **KHR_draco_mesh_compression** |
| A350 exterior `premium/a350/a350.glb` | 239 KB | ~27.5k | 1 material, **no embedded textures** (the livery is loaded at runtime) | babylon.js / 3ds Max 2022; Draco |
| A350 livery `premium/a350/texture_0.jpg`, `texture_1.jpg` | 0.87 MB, 1.09 MB | — | **4096×4096 JPEG** | — |
| A350 cockpit `premium/a350/cockpit/cockpit.glb` | 2.9 MB | ~48k | 6 materials, one with an **emissiveTexture**; JPEGs at 1024² and 3× 2048² | babylon.js / 3ds Max 2022; Draco |
| Boeing 737-700 `premium/737_700/737.glb` | 1.16 MB | ~21.3k | 2 materials, no embedded textures; livery `texture_0.jpg` is 4096×4096 progressive JPEG (1.08 MB) | babylon.js / 3ds Max 2024; no Draco |
| Boeing 777-300ER `777_300.glb` | 397 KB | ~53k | 1 material, livery external | babylon.js / 3ds Max 2022; Draco |
| 777 cockpit `cockpit/cockpit.glb` | 794 KB | ~56k | 17 materials, 9 JPEGs (1024² and 512²) | Draco |
| DC-10 `dc10.glb` (new in 4.0) | 2.33 MB | ~44.7k | 2 materials, 4 JPEGs, three of them 4096² | babylon.js / 3ds Max 2024; Draco |
| Piper Cub livery `cub/texture_0.jpg` | 335 KB | — | 1024×1024 JPEG | — |
| A350 `multiplayer-low.gltf` | 26 KB | — | glTF **1.0** (generator `collada2gltf`) | legacy LOD |

Source for every row: files fetched from `https://www.geo-fs.com/models/aircraft/...`, e.g. [cessna172.glb](https://www.geo-fs.com/models/aircraft/premium/cessna_172/cessna172.glb), [a350.glb](https://www.geo-fs.com/models/aircraft/premium/a350/a350.glb), [a350 texture_0.jpg](https://www.geo-fs.com/models/aircraft/premium/a350/texture_0.jpg), [a350 cockpit.glb](https://www.geo-fs.com/models/aircraft/premium/a350/cockpit/cockpit.glb), [dc10.glb](https://www.geo-fs.com/models/aircraft/premium/dc10/dc10.glb).

- Materials in the inspected official models are core glTF `pbrMetallicRoughness` with constant metallic and roughness factors. I found **no metallicRoughness textures** and no KHR material extensions in them. The only extras are one normal map (C172) and one emissive map (A350 cockpit). — inspection of files above
- Nodes are named after their function, such as `DoorL1`, `slatRight1`–`5`, `spoilerRight1`–`7`, `gearRightBogie`, `reverseRight`, `spinningFanRight`. The A350 has 99 nodes and 99 meshes, with one mesh per animated part. No glTF animations are stored in any file (animations = 0); all motion is driven by the JSON. — inspection of [a350.glb](https://www.geo-fs.com/models/aircraft/premium/a350/a350.glb)
- Community models (sampled) are bigger and more varied:
  - A220-300 (Air Tanzania): 3.8 MB, ~56k tris, 53 materials.
  - AW609: 2.1 MB, ~45k tris, uses `KHR_materials_emissive_strength`, `KHR_materials_specular`, `KHR_materials_ior`.
  - XB-70: 1.0 MB, ~27k tris, uses `KHR_materials_clearcoat`.
  - A-10C: ~60k tris, glTF JSON plus external buffers.
  - All are exported with the Khronos Blender glTF I/O (v1.3–v3.6). The A-10C asset header reads `"copyright": "Not to be used without permision from Eco - 2021"`.
  - — inspection of `/backend/aircraft/repository/...` files, e.g. [load.php?id=2310](https://www.geo-fs.com/models/aircraft/load.php?id=2310), [load.php?id=2843](https://www.geo-fs.com/models/aircraft/load.php?id=2843)

**Rendering changes in GeoFS 4.0 beta**
- In 4.0 beta, the model-loading code creates `new Cesium.ImageBasedLighting(...)` and passes `environmentMapOptions` (mipmapLevels 7, atmosphereScatteringIntensity 2, groundAlbedo 0.31). This is Cesium's dynamic environment map, which supplies image-based lighting (IBL) and reflections for models. The beta also adds `geofs.api.setEmissiveFactor`, which is gated on `geofs.version >= 4`. `changeTexture` can target the baseColor, metallicRoughness, or emissive texture. — [beta geofs.js](https://beta.geo-fs.com/js/geofs.js?kc=55) (inspection)
- Xavier Tassin's FSExpo 2026 recap says the 4.0 beta adds "the new aircraft shading and night lighting... water reflection, extra sound effects and the addition of the Cessna 152 and DC-10", and that the beta "runs on the Pi 5". — [GeoFS blog](https://blog.geo-fs.com/)

### Inferences
- GeoFS looks good on small assets for four reasons. Geometry is modest (≤60k tris). One 4096² livery texture carries all the detail, including baked shading, panel lines and decals. Draco keeps downloads under about 1 MB. Cesium's PBR pipeline adds sun lighting, shadows and (in 4.0) IBL environment reflections. A new sim can copy this recipe directly: one glb per aircraft, nodes named by function, a JSON part/animation table, and a runtime-swappable baseColor texture.
- Official models are authored in 3ds Max and exported with the Babylon exporter. Community models come from Blender.
- The 26 ids numbered 1000–1026 (e.g. "Boeing 73x", "Airbus A32x", "Ground Vehicle") under `models/aircraft/generics/` are probably generic models for live ADS-B traffic. The credits page lists "ADS-B Data". This is unverified.

### Gaps
- I did not measure every model. Triangle counts are the sum of indexed triangles across meshes, computed from accessor counts and not from rendering.
- I could not inspect the 4.0-specific "v4" asset variants named in some definitions (e.g. `b55-v4.glb`); those URLs returned 404 on production.

---

## 2. Who makes GeoFS aircraft and where do the models come from? Licensing terms

### Takeaway
GeoFS has a small official ("premium"/core) fleet that Xavier Tassin integrates, built from third-party models he credits by name. Several came from Sketchfab, one from Microsoft, and others from independent modelers. A larger community fleet is made by users through the official Aircraft Editor, which requires approval. The only licensing rule GeoFS publishes is that CC BY models are allowed and that contributors must check copyright. I found no evidence that GeoFS uses FlightGear (GPL) models.

### Cited Findings
- **Fleet size (verified by inspection, 2026-12-08):** `geofs.php` defines 190 `aircraftList` entries: 70 with `'community': 0` and 120 with `'community': 1`. Official entries live under `/models/aircraft/premium|generics|...`. Community entries live under `/backend/aircraft/repository/<name>_<userId>_<aircraftId>/`. Menu labels credit authors, e.g. "A-10C Thunderbolt II (by Eco())", "AgustaWestland AW609 (by JAaMDG)", "Airbus A220-300 (Air Tanzania) (by GT[VRA])". — [geofs.php](https://www.geo-fs.com/geofs.php)
- **Official model credits**, quoted from the credits page:
  - Cri-cri: "Original model by 'Pixel' on sketchfab.com"
  - DHC-2: "Pete @ Soul Made Simulations"
  - Twin Otter: "Eric Dantes - Copyright France VFR"
  - Cessna 172: "David Moratilla"
  - Piper Cub: "Monte Cristo"
  - Douglas DC3: "Original model from Microsoft"
  - MD-11: "Aakash Kalaria"
  - Su-35: "siregar3d"
  - A380: "Dust", with the A380 cockpit by "Paul Aherton"
  - Concorde: "mach 3 graphics"
  - Cessna 152, Zlin 50, An-140, Hughes 269: "Serge Desmet"
  - also Phenom 100 (Dust), PC-7 (Tivsol), Pitts (Sibsky), EC135 (Tapsiful), Silent 2 (silentstudios), Alphajet (Laurent Correia)
  - [GeoFS Credits](https://www.geo-fs.com/pages/credits.php)
- Xavier built the Aerobility PA-28 himself: "I was building the Piper PA-28 used for Aerobility's real world training, down to the exact cockpit layout reproduced from pictures, and wrapping it in their own livery." — [GeoFS blog](https://blog.geo-fs.com/)
- **Contributor process:** The aircraft editor lives at `https://www.geo-fs.com/backend/aircraft` (page title "GeoFS Aircraft Designer", with links to "Aircraft List" and "Documentation"). To get an account, email contact@geo-fs.com "with a description of your project and your user ID". The developer warns the process "is not easy!" and says he lacks time to help. — [GeoFS Blog 2017](https://blog.geo-fs.com/2017/06/geofs-aircraft-editor.html); [backend page](https://www.geo-fs.com/backend/aircraft/)
- The fan wiki says contributions are "approved by Xavier and added to the game by his discretion". This is secondary and was seen only as a search snippet. — [Flight Sim Wiki (fandom)](https://flight.fandom.com/wiki/GeoFS)
- **Licensing rule (official, verbatim):** "note: Models licensed under Creative Common (CC BY - https://creativecommons.org/licenses/by/2.0/deed.en) are allowed in GeoFS. Always be very careful to double check license and copyright with file creator/owner. When in doubt, just refrain from using content." — [GeoFS Aircraft Creation doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- Community authors sometimes embed copyright notices, e.g. A-10C glb asset.copyright "Not to be used without permision from Eco - 2021". — inspection of the A-10C model via [load.php?id=2310](https://www.geo-fs.com/models/aircraft/load.php?id=2310)
- A community repo, `geofs-plugins/aircraft-warehouse`, "is used to develop planes for the GeoFS flight simulator". It says "All materials here will be public", but it marks the CRJ-900 "Not open-sourced" and shows no license. — [GitHub aircraft-warehouse](https://github.com/geofs-plugins/aircraft-warehouse)

### Inferences
- GeoFS is not open source. Its aircraft are a mix of licensed and credited third-party models plus community uploads that their authors keep rights to. **None of it is reusable by a new project** without per-model permission.
- I found no credit or statement tying GeoFS models to FlightGear. Given GeoFS's proprietary license, a GPL source would be awkward. This absence is evidence, not proof.

### Gaps
- I found no published terms of service for contributed aircraft, such as a license grant to GeoFS or whether contributors can withdraw models. The 2017 post and the aircraft doc are silent on this.
- Whether any official models were purchased (e.g. "mach 3 graphics", "Soul Made Simulations") is not stated.
- The fandom article "The Art of Community Contributing" returned HTTP 402, so I could not read it.

---

## 3. 3D cockpits and instrument rendering (2D overlay vs 3D gauges vs canvas; glass; HUD)

### Takeaway
GeoFS uses **three instrument layers**:
- **2D HTML/CSS overlay gauges** for outside views. These are sprite images rotated and translated by animation bindings.
- **Reusable 3D gauge models** (`3d-altimeter`, `3d-attitude`, ...) that are placed inside a separate cockpit glb. Their needles are glTF nodes rotated by sim values.
- **Glass displays (PFD, G1000, HUD, EICAS)** drawn each frame onto a **2D canvas (512×512)** and applied as a texture to a small `glassPanel` glTF quad.

About 26 of 44 non-generic official aircraft and about 94 of 120 community aircraft have a 3D virtual cockpit.

### Cited Findings
- The docs list overlay instruments shown in the outside view: airspeed, airspeedJet, altitude, vario, compass, turncoordinator, attitude(Jet), rpm(3000/Jet), adf, rmi, cdi, hsi, plus control pads. Definitions hide them in cockpit view with `{"value":"view","type":"show","notEq":"cockpit"}`. — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html); [C172 definition](https://www.geo-fs.com/models/aircraft/load.php?id=2)
- Overlay instruments are layered PNG sprites, e.g. `images/instruments/a380pfd/a380pfd.png`, `attitude-jet-hand.png`, `kias.png`, `digits.png`, `compass.png`, each with size and position. — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html). The engine builds them with `new Indicator({container:..., overlay:{url:"images/instruments/radioknob.png", ...}})`. — [geofs.js](https://www.geo-fs.com/js/geofs.js?kc=3910) (inspection)
- The docs' list of 3D instruments for the virtual cockpit: 3d-altimeter, 3d-ias (arcs, high, supersonic), 3d-compass, 3d-vario(-high), 3d-attitude(-jet, -jet2), 3d-rpm(-3000), 3d-jet-rpm, 3d-turn-coordinator, 3d-gmeter, 3d-compassball, 3d-manifold, 3d-oil, 3d-cdi, 3d-hsi, 3d-rmi, **3d-BoeingPFD, 3d-AirbusPFD, 3d-HUD, 3d-G1000**. "Note: glass panels (PFDs) are instanciated and can be duplicated without much performance overhead. These instruments are 3D models included in the cockpit and have to be positioned as such." — [GeoFS doc](https://www.geo-fs.com/backend/aircraft/doc.html)
- **How a 3D analog gauge works:** `"3d-altimeter":[{model:"models/gauges/altimeter/altimeter.gltf"},{name:"hundreds",node:"hundreds",animations:[{type:"rotate",axis:"Y",value:"altitude",ratio:-.36}]}, ...]`. — [geofs.js](https://www.geo-fs.com/js/geofs.js?kc=3910) (inspection)
- **How a glass PFD works:** `"3d-AirbusPFD":[{model:{url:"models/gauges/glassPanel/glassPanel.gltf",shader:{name:"glassPanel",...}},shadows:"SHADOWS_NONE",renderer:{name:"PFDAirbus",width:512,height:512,images:{background:"images/instruments/airbusPFD/background.png",attitude:".../attitude.png",overlays:".../overlays.png"}},animations:[{type:"render",value:"geofsTime"}]}]`. The `PFDAirbus` renderer draws into `canvasAPI.context` (2D canvas) using `drawRotatedSprite` and smoothed values such as `exponentialSmoothing("smoothKias", ...)`. Boeing, G1000 and EICAS renderers follow the same pattern. — [geofs.js](https://www.geo-fs.com/js/geofs.js?kc=3910) (inspection)
- **Placement:** The A350 cockpit definition instantiates `3d-AirbusPFD` twice (captain and F/O) and `3d-HUD` under node `hudLeft`. The HUD is hidden when `accessoriesPosition < 0.2`, i.e. when it is stowed. The Cessna 172 cockpit places 3d-altimeter, 3d-attitude, 3d-ias-arcs, 3d-compass, 3d-vario and 3d-rpm-3000 at explicit positions on the panel. — [A350 cockpit def](https://www.geo-fs.com/models/aircraft/load.php?id=24&cockpit=true); [C172 cockpit def](https://www.geo-fs.com/models/aircraft/load.php?id=2&cockpit=true)
- **Cockpit as separate model:** If `definition.cockpitModel` is true, the engine loads a second definition (`cockpit/cockpit.json`, or `load.php?...&cockpit=true`). The A350 cockpit glb has 28 animated nodes, including sticks, pedals, gear/flaps/speedbrake/reverse levers, tray, keyboard and HUD. The exterior root is `justhide` when `view == cockpit`. — [geofs.js](https://www.geo-fs.com/js/geofs.js?kc=3910); [A350 cockpit glb](https://www.geo-fs.com/models/aircraft/premium/a350/cockpit/cockpit.glb) (inspection)
- **Survey of official aircraft (inspection, 70 entries):** 26 set `cockpitModel: true`.
  - Glass: 3d-BoeingPFD (737-700, 777-300ER), 3d-AirbusPFD (A380, A350), 3d-G1000 (Phenom 100, EC135), 3d-HUD (Alphajet, F-16, Su-35, A350, F/A-18F, Rafale, T-38).
  - No 3D cockpit: Silent 2, Cri-cri, Zlin, C152, PA-28, An-140, Sportstar, Hughes, balloon, paraglider, 2CV, wingsuit, and all 27 "generics".
  - [load.php survey](https://www.geo-fs.com/models/aircraft/load.php?id=1)
- **Community survey (inspection, 120 entries):** 94 declare `cockpitModel: true`. The most used includes: 3d-altimeter (38), 3d-attitude (33), **3d-BoeingPFD (24)**, 3d-compass (24), **3d-AirbusPFD (16)**, **3d-G1000 (9)**, 3d-HUD (7). Community authors therefore reuse GeoFS's built-in glass renderers rather than building their own. — [load.php](https://www.geo-fs.com/models/aircraft/load.php?id=2310)
- Planned feature per the blog: the PFD and map "will be exportable to an external window in the next GeoFS version". — [GeoFS blog](https://blog.geo-fs.com/)

### Inferences
- The canvas-to-texture approach is cheap: a 512² canvas updated per frame and shared by many instances. It is well suited to a web sim. Analog gauges as small glTF models with named needle nodes are equally simple. Both patterns are easy to reproduce in three.js or Babylon (CanvasTexture / DynamicTexture).
- Glass cockpits are stylized (sprite-based PFDs at 512²) and are not functional avionics simulations.

### Gaps
- I did not measure the gauge glTFs (`models/gauges/*`) or confirm whether the HUD is rendered with additive blending.

---

## 4. Liveries: how texture swapping works; community livery add-ons

### Takeaway
Official liveries are just alternative JPEG textures named `texture_<liveryId>.jpg` in the aircraft folder. The engine swaps the baseColor texture of a configured material index at runtime. A large community add-on, **LiverySelector** (MIT), extends this to about 9,900 liveries across 155 aircraft, hosted on GitHub/jsDelivr. Non-whitelisted custom liveries are not shown in multiplayer.

### Cited Findings
- Engine code: `loadLivery(e)` takes the active part ("cockpit" or "root"). For each entry in `parts[t].textures` it calls `model.changeTexture(this.aircraftRecord.fullPath + t.filename + e + ".jpg", t)`. — [geofs.js](https://www.geo-fs.com/js/geofs.js?kc=3910) (inspection)
- Definitions declare which texture slot is swappable: the C172 has `"textures": [{"index": 1, "filename": "texture_", "node": "body"}]`, the A350 has `[{"index": 3, "filename": "texture_"}]`, and the C172 cockpit has `index 0`. — [C172 def](https://www.geo-fs.com/models/aircraft/load.php?id=2), [A350 def](https://www.geo-fs.com/models/aircraft/load.php?id=24)
- In 4.0 beta, `changeTexture` can target `baseColor`, `metallicRoughness` or `emissive` textures, which allows livery-specific night lighting. — [beta geofs.js](https://beta.geo-fs.com/js/geofs.js?kc=55) (inspection)
- The LiverySelector database `livery.json` (version 3.6.3, 4.6 MB) holds 155 aircraft entries and 9,910 liveries. Each entry has `index`, `parts`, and `mp` (multiplayer model/texture index) fields. Each livery has `texture` URLs (official `/models/aircraft/premium/cub/texture_0.jpg` or `https://cdn.jsdelivr.net/gh/kolos26/GEOFS-LiverySelector@main/liveries/...webp`), `credits`, and a `thumb`. — [livery.json](https://raw.githubusercontent.com/kolos26/GEOFS-LiverySelector/main/livery.json) (inspection)
- LiverySelector README:
  - It is a "unified livery handler addon", installed via the console or Tampermonkey, and aggregates Spice9's Multiliveries, LiveryChanger and others.
  - Virtual-airline `airline.json` liveries are "not visible in multiplayer mode by default" "Due to security reasons" and require whitelisting via Discord.
  - "This project only accepts real-life liveries."
  - License: MIT. The repo has 146 stars and was updated 2026-11-21.
  - [GitHub kolos26/GEOFS-LiverySelector](https://github.com/kolos26/GEOFS-LiverySelector)
- Other livery repos include tomngominh/LiveryChanger, GeofsExplorer/GeoFS-Livery-Materials (MIT, paint kits), and several VA repos. — GitHub search results ([LiveryChanger](https://github.com/tomngominh/LiveryChanger), [GeoFS-Livery-Materials](https://github.com/GeofsExplorer/GeoFS-Livery-Materials))

### Inferences
- The MIT license on LiverySelector covers its code. Livery images depict airline trademarks and are painted over GeoFS-owned UV layouts, so **they are not safe for a new project to reuse**, whatever the repo license says.
- For an open sim, a design of one UV-unwrapped baseColor texture per aircraft, swapped by URL, with liveries also synced over multiplayer by ID, is proven at scale.

### Gaps
- I did not inspect how LiverySelector syncs liveries over multiplayer (whitelisting mechanism) at code level, because GitHub API access was blocked in this session.

---

## 5. Free and legally reusable aircraft model sources for an open-source browser flight sim

### Takeaway
For a permissively licensed web sim, the safest sources are:
- **CC0**: Smithsonian Open Access 3D (ships glTF), Kenney, and the CC0 subset of Quaternius and Poly Pizza.
- **CC BY**: Sketchfab and Poly Pizza models with a CC BY license, which need attribution.
- **NASA 3D Resources**: public domain in the US in general, but NASA insignia and endorsement are restricted.

**FlightGear aircraft are GPL v2+**. They can be used only if the project accepts distributing those assets under the GPL with their editable source. Their AC3D/XML format and quality vary.

### Cited Findings
**FlightGear (GPL)**
- Policy: "Aircraft released under the GPL2+ may be hosted on the fgaddon repository". "All contributions to fgaddon repository must be compatible with the GPL, and should include an AUTHORS file" listing copyright holders, plus a COPYING file with the GPL 2.0 text. — [FlightGear policy](https://www.flightgear.org/about/policy)
- Third-party hangars "are free to license their content as they wish". FlightGear removed B767 files in 2020 over a possible license violation involving a commercial product. — search summary of [FlightGear wiki: Hangars](https://wiki.flightgear.org/Hangars) / [FGAddon](https://wiki.flightgear.org/FGAddon) (secondary; pages not opened directly, and the wiki returned 403 to WebFetch)
- GNU GPL FAQ: "You can apply the GPL to any kind of work, as long as it is clear what constitutes the 'source code' for the work." Source code is "the preferred form of the work for making changes in it." An "aggregate" consists of separate programs distributed together, but "If the modules are included in the same executable file, they are definitely combined in one program." The FAQ also notes that "some programs, particularly video games, can have artwork/audio that is licensed separately." — [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html)

**Sketchfab**
- The Sketchfab Store is closed: "Models can no longer be bought or sold on Sketchfab". Free downloadable models are still available. — [Sketchfab Help](https://help.sketchfab.com/en/articles/16152221-choosing-your-model-s-license)
- Sketchfab's Standard license page says assets may not be made available "as a stand-alone file", and a derivative too similar to the original cannot be distributed. — [Sketchfab Licenses](https://sketchfab.com/licenses)
- Free models can carry a "Free Standard" license with a contractually enforceable NoAI tag. CC-licensed models are governed only by the CC license once downloaded. — [Sketchfab blog: Restricting Generative AI Use of Free Models](https://sketchfab.com/blogs/community/restricting-generative-ai-use-of-free-models) (via search summary)
- Sketchfab Standard licenses map to Fab's Standard license. — [Epic Fab docs](https://dev.epicgames.com/documentation/fab/migrating-assets-to-fab) (via search summary)
- CC BY 4.0 lets you "copy and redistribute the material in any medium or format for any purpose, even commercially" and adapt it. You must give credit (creator, copyright notice, license notice, disclaimer, link), link the license, and "indicate if you modified the material". You may not apply "technological measures" (DRM) that restrict others. — [CC BY 4.0 deed](https://creativecommons.org/licenses/by/4.0/)
- A 1903 Wright Flyer scan from the Smithsonian (inventory A19610048000) is on Sketchfab labeled CC0. — [Sketchfab 1903 Wright Flyer](https://sketchfab.com/3d-models/1903-wright-flyer-c91467735c6743af872e65107a79beda) (via search summary)

**NASA 3D Resources**
- Now at science.nasa.gov/3d-resources and mirrored on GitHub. The site says "All of these assets are free to download and use". Formats include glb, stl, 3ds, blender, fbx, max, maya, lwo, and openvsp. There is an "Aircraft" collection. — [NASA 3D Resources](https://science.nasa.gov/3d-resources)
- NASA guidelines: NASA content is "generally not subject to copyright in the United States". However, "The NASA Insignia, Logotype, identifiers, and imagery are not in the public domain". NASA will not "promote or endorse or appear to promote or endorse a commercial product". Third-party copyrighted material requires contacting the holder. — [NASA Images and Media Usage Guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/)

**Smithsonian**
- Smithsonian Open Access: objects marked "CC0" are free to reuse. The Smithsonian added glTF downloads for its 3D models. Wright-related scale models (e.g. the 1905 Wright Flyer static model) are listed as CC0. — [si.edu Open Access](https://www.si.edu/openaccess); [3d.si.edu CC0](https://3d.si.edu/cc0); [Wright Flyer 1905 model record](https://si.edu/object/model-static-1905-flyer-wright%3Anasm_A19540014000) (via search summary; 3d.si.edu returned 403 to WebFetch)

**Quaternius / Kenney / Poly Pizza**
- Quaternius FAQ: "each kit uses either CC0 or the QAL License". "The only difference is that QAL does not allow direct reselling". Assets can be used in commercial projects; "attribution is not necessary". Modification is allowed. — [Quaternius FAQ](https://quaternius.com/faq.html)
- Kenney: "all game assets ... are public domain licensed (CC0)". "You're free to use them, even in commercial projects". "Attribution is not required". Don't use the Kenney logo separately. — [Kenney support](https://kenney.nl/support)
- Poly Pizza models are mostly CC BY with some CC0. The archived Google Poly models were published under CC BY 3.0 when remixing was allowed. — [Google Poly help: Remixing and CC](https://support.google.com/poly/answer/7418679?hl=en); [Cinevva guide (secondary)](https://app.cinevva.com/guides/free-3d-model-sites); poly.pizza itself returned 403 to WebFetch.

**Comparison table** (license facts from the citations above; quality and format notes are partly inference)

| Source | License | Web-game redistribution | Attribution | Formats | Quality for a flight sim |
|---|---|---|---|---|---|
| FlightGear FGAddon | GPL v2+ ([policy](https://www.flightgear.org/about/policy)) | Yes, but redistributed models (and derivatives) must stay GPL, ship with "source" (editable model/textures), and keep AUTHORS/COPYING | Keep copyright/AUTHORS | AC3D `.ac` + XML animation/3D-cockpit files (inference, not verified this session) → would need conversion to glTF | Ranges from hobby to very detailed, with full 3D cockpits on many |
| Sketchfab CC0 / CC BY | CC0 or CC BY (per model) | Yes | CC BY: TASL credit, indicate changes, no DRM | glTF/GLB auto-converted download plus originals | Highly variable, from scans to game-ready aircraft |
| Sketchfab CC BY-NC / ND / SA, Free Standard | per model | NC bars commercial use. ND bars adapting (meaning no retexturing/rigging). SA forces same license. Standard bars "stand-alone file" redistribution, which fits poorly with a web game whose files are fetchable | — | — | Avoid for an open-source project |
| NASA 3D Resources | US public domain in general, with logo and endorsement restrictions | Generally yes; strip or avoid NASA insignia | Courtesy credit | glb, stl, fbx, blend, ... | Few aircraft (X-planes, research aircraft); scientific accuracy over game optimization |
| Smithsonian Open Access 3D | CC0 for objects marked CC0 | Yes | None required | glTF download | Museum scans: heavy meshes, baked photo textures, need decimation; historic aircraft |
| Kenney | CC0 | Yes | None | glb/fbx/obj (inference) | Low-poly stylized |
| Quaternius | CC0 or QAL (no direct resale) | Yes | None | glTF/fbx/obj (inference) | Low-poly stylized |
| Poly Pizza | mostly CC BY, some CC0 | Yes | CC BY credit | glb | Low-poly; ex-Google Poly |

### Inferences
- **GPL implications for an open web sim:**
  - If the project is GPL-compatible open source (e.g. GPL-3.0 itself, or code under MIT with assets under GPL), FlightGear models can be shipped as a separately licensed asset pack. Their converted glTF plus the editable originals (.ac/.blend, textures) must be published under GPL v2+, with AUTHORS/COPYING retained.
  - Mixing GPL assets into a project that wants permissive licensing (MIT/CC0 assets) creates obligations for every downstream fork. Treating assets as an "aggregate" separate from the JS engine is a common position, but the GPL FAQ does not settle it for game art.
  - This is not legal advice. Per-aircraft AUTHORS files sometimes reveal third-party textures that are not GPL-clean; FlightGear has itself removed infringing content.
- The most practical approach is to commission or self-model a small core fleet in Blender under CC0 or CC BY. Supplement it with carefully vetted CC BY Sketchfab models, keeping an attribution manifest and storing license metadata in each glTF's `asset.copyright`, as some GeoFS authors do. Use Smithsonian CC0 scans for historic or showcase aircraft after decimation.
- GeoFS's own docs allow CC BY 2.0 models. GeoFS itself therefore relies on Sketchfab-style CC BY content, which supports CC BY Sketchfab as a viable route for a new sim's fleet.

### Gaps
- I could not open the FlightGear wiki's aircraft licensing pages (HTTP 403), so the claims about third-party hangars and the B767 removal rest on a search-engine summary.
- I did not verify specific aircraft packs from Kenney or Quaternius (whether an airplane kit exists, poly counts, formats), or the exact list in NASA's Aircraft collection (e.g. X-57, X-59).
- The CC BY-NC/ND/SA descriptions are standard CC semantics. I did not quote them from Sketchfab because its license-choice help page now only says the store is closed.
- I found no authoritative statement on whether Sketchfab's auto-converted glTF downloads keep the original license; it is per-model, and the license shown on the model page applies.
