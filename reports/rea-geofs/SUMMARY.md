# GeoFS analysis via REA (rea-agents 7.0.0)

Method: `rea inspect-web-page` (passive CDP, script sources included) and `rea analyze-web-bundle` against
https://www.geo-fs.com/geofs.php in headless Chrome. Raw Evidence: `inspect-web-page.evidence.json` (5.9 MB, includes
script sources and a user session id - do not publish) and `analyze-web-bundle.evidence.json` (static analysis summary;
the JS analyser hit a resource limit on the big bundle, so findings below come from reading the captured sources directly).
Keys (Cesium Ion token, Google Maps API key) exist in the client; they are NOT copied here. Do not reuse them.

## Findings
- Engine: stock CesiumJS self-hosted at /js/Cesium/build/Cesium.js; game code /js/geofs.js, plus Leaflet (minimap), jQuery, Hammer, Material Design Lite.
- Terrain: Cesium quantized-mesh server at https://data.geo-fs.com/srtm/ (SRTM-derived, CesiumTerrainProvider.fromUrl, maxLevel 12), wrapped in a custom FlatRunwayTerrainProvider (flattens terrain at runways). Zero-cost equivalent: self-host quantized-mesh from SRTM/Copernicus DEM via Cesium Terrain Builder/ctb-tile, or use free Cesium Ion World Terrain (free tier).
- Default imagery: Cesium NaturalEarthII (bundled) as base; selectable providers include ArcGIS World_Imagery / World_Street_Map / NatGeo (services.arcgisonline.com), OSM raster (a.tile.openstreetmap.org and own data.geo-fs.com/osm/{z}/{x}/{y}.png), Mapbox styles, Stamen. Black marble night tiles: data.geo-fs.com/bm/. Landuse/water-mask raster: data.geo-fs.com/landuse/{z}/{x}/{y}.png (used as a faint water-mask imagery layer).
- Photogrammetry "Google tiles" mode: Cesium.GoogleMaps.defaultApiKey + Cesium Google Photorealistic 3D Tiles (globe hidden, terrain null). Paid/quota-bound API key; not zero-cost at scale. Free alternatives: Cesium Ion World Imagery/Bing (free tier) or ArcGIS imagery.
- 3D buildings: NOT Google/OSM live. Custom tiled GLB layer from https://data.geo-fs.com/buildings/{z/x/y id}.glb (geofs.buildings, tile2coords, qualityLevels, custom shader, geographic tiling scheme). Trees likewise: https://data.geo-fs.com/trees/{id}.glbz (compressed glb, .glbz). Landmarks/objects: https://data.geo-fs.com/landmarks/. Zero-cost equivalent: generate building extrusions from OSM (osm2world / OSM Buildings data / Overture) into glTF or 3D Tiles, or use Cesium Ion OSM Buildings (free tier).
- Model format: glTF/GLB via Cesium.Model.fromGltfAsync (upAxis Y, forwardAxis X for geofs.version >= 4; older ModelExperimental). Aircraft are defined as JSON-like definitions under /models/aircraft/<group>/<type>/ (aircraftList entries: name, dir, multiplayerFiles "multiplayer.gltf,multiplayer-low.gltf" = LOD models, shadow.glb per aircraft). Cockpit instruments are separate gltf gauges (models/gauges/<name>/<name>.gltf) animated by node name via declarative rules: {node, type:"rotate", axis:"Y", value:"kias"|"altitude"|"rpm"|"climbrate"|"heading"|"aroll"|"atilt", ratio, offset, min, max}. Good pattern to copy.
- FX models are also gltf: clouds (models/clouds/*.gltf, cover.jpg), rain/snow (models/precipitations), wake, plus post-process shaders for atmosphere/clouds with a real-time cloud coverage texture (weather.realTimeCloudTexture, refreshed hourly via ?t=hourStamp).
- Backends: multiplayer https://mps.geo-fs.com; weather https://weather.geo-fs.com/ (and /backend/weather/); airport data shipped as static JS (/data/airports.js mainAirportList: ICAO -> [lat,lon]; /data/runwaygrid.js). Public equivalents: OurAirports CSV, aviationweather.gov METAR, Open-Meteo.
- Other: Bing Locations geocode (dev.virtualearth.net), SimBrief integration, Google sign-in. 

## Zero-cost recipe for a CesiumJS sim
Cesium OSS + free Ion tier or self-hosted SRTM quantized-mesh + ArcGIS/OSM imagery + OSM-derived building GLBs + GLB aircraft with
declarative node-animation gauges + static airport JSON. Avoid copying GeoFS data.geo-fs.com assets (their data/models are proprietary).
