# Free map/3D data sources for a zero-budget, open-source CesiumJS flight sim on Cloudflare: cost and licensing

Researched 2026-12-08. Primary sources were used where reachable (vendor pricing pages, terms, docs, licence PDFs). Where a page could not be fetched (some Esri, NASA Earthdata and Google pages returned 403s or were rendered client-side), this is stated and the finding is moved to Gaps or marked as coming from search-engine summaries.

Context assumed throughout: a free, open-source, non-monetized browser game; no budget; no credit card on file is the safe default.

---

## Q1. Google Photorealistic 3D Tiles (Map Tiles API), direct and via Cesium ion

### Takeaway
Direct use requires a Google Cloud project **with billing enabled** (so a card on file). The free cap is only **1,000 root-tileset requests per month** (one root request is one session of up to 3 hours). After that, usage is **billed at $6 per 1,000** unless you lower the quotas yourself. The terms prohibit caching and scraping, require attribution and a Google Maps logo, and prohibit "use with or near a non-Google map". That last rule makes it legally risky to mix these tiles with Esri, EOX, OSM or Bing imagery, terrain or labels in the same scene. Through Cesium ion Community the same 1,000 root tiles per month apply, plus ion's non-commercial rule, a Cesium-imposed ban on "aviation" as a High Risk Activity, and the same no-mixing rule. **Verdict: not genuinely free at scale and carries real terms risk. Fine only as an optional, user-supplied-key feature.**

### Cited Findings
- Pricing: "Map Tiles API: Photorealistic 3D Tiles" is an **Enterprise SKU** with a **free usage cap of 1,000 events/month**, then $6.00 per 1,000 (up to 100k), $5.10 (100k–500k), $4.20, $3.30, and $2.40 (5M+). 2D Map Tiles is an Essentials SKU: 100,000 free per month, then $0.60 per 1,000. — [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing)
- On March 1, 2025, Google replaced the $200 monthly credit with per-SKU free caps: 10,000 for Essentials, 5,000 for Pro, and 1,000 for Enterprise. — [Google: March 2025 changes](https://developers.google.com/maps/billing-and-pricing/march-2025); [Billing FAQ](https://developers.google.com/maps/billing-and-pricing/faq)
- Billing: "you must enable billing on each of your projects". Requests need an API key or OAuth token. Root tileset requests count against the daily quota. "Timed session tokens allow for up to three hours of renderer tile requests" from one root request, and renderer tile requests "don't impact your daily quota". Quotas: "Maximum 10,000 root tileset queries per day" and "12,000 queries per minute for the tile renderer". At the quota limit, "your service stops responding to requests". — [Map Tiles API usage and billing](https://developers.google.com/maps/documentation/tile/usage-and-billing)
- The new "Maps Demo Key" needs no billing account or card but allows only "100 requests a day to each supported API". The listed APIs are the Maps JavaScript API and some web services. **Map Tiles API / Photorealistic 3D Tiles is not listed**, and the key "is not designed for production use". — [Maps Demo Key docs](https://developers.google.com/maps/demo-key)
- Attribution policy: "You must aggregate, sort, and display in a line, all attributions for displayed tiles". You must not "overlap or obscure the Google data attribution … with the data attribution of the third-party data". In hybrid scenes, you must state in your UI which content comes from Google Maps data. You may overlay your own 3D objects only if they aren't "extracted, traced, or otherwise derived by hand or machine from Photorealistic 3D Tiles". New implementations should use the attribution text "Google Maps". — [Map Tiles API Policies](https://developers.google.com/maps/documentation/tile/policies)
- Google Maps Platform ToS (current version last modified **August 26, 2026**):
  - "(a) No Scraping … Customer will not: (i) pre-fetch, index, store, reshare, or rehost Google Maps Content outside the services; (ii) bulk download Google Maps tiles…"
  - "(b) No Caching. Customer will not cache Google Maps Content except as expressly permitted under the Maps Service Specific Terms."
  - "(c) No Creating Content From Google Maps Content … (iii) build terrain models based on elevation values from the Elevation API"
  - "(e) No Use With Non-Google Maps. To avoid quality issues and/or brand confusion, Customer will not use the Google Maps Core Services with or near a non-Google Map in a Customer Application."
  - "2.1 Free Quota. Certain Services are provided to Customer without charge up to the Fee Threshold."
  - Also bars apps "directed to children" under COPPA.
  — [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) (text retrieved 2026-12-08)
- The Service Specific Terms (last modified Nov 24, 2026) contain **no Map Tiles API section** in the version retrieved. The only caching permissions found were for place_id, pano_ID and video_ID, so no caching exception for 3D tiles was found. — [Maps Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms)
- EEA: "if your billing address is in the European Economic Area, certain content from the Map Tiles API will no longer be returned." — [Photorealistic 3D Tiles overview](https://developers.google.com/maps/documentation/tile/3d-tiles-overview)
- Via Cesium ion Community: "Google Photorealistic 3D Tiles: 1,000 root tiles per month". The Global Imagery quota (Bing + Google 2D) is a separate 1,000 sessions per month. — [Cesium ion pricing](https://cesium.com/platform/cesium-ion/pricing/)
- Cesium's "Terms for Google" (major update **Aug 20, 2025**):
  - "You will not use the Google Maps Content with or near a non-Google map in a Your Application." (Sched. I ¶3(e))
  - No caching (¶3(b)); no scraping (¶3(a)); you will "not modify, obscure, or delete such attribution" (¶2).
  - Bars use "for High Risk Activities", defined as "activities where the use or failure of the Google Maps Content would reasonably be expected to result in death, serious personal injury… and include: … (4) aviation".
  - Bars use "in a manner intended to avoid incurring fees" and use in COPPA child-directed apps.
  — [Cesium Terms for Google](https://cesium.com/legal/terms-for-google/)
- Cesium's ion guide also says "You may not combine Google Maps Platform data with a non-Google map", "Your software or content must display the Google Maps logo", and "Do not combine use of Google Maps map data such as Photorealistic 3D Tiles with the Bing geocoder." — [Cesium ion Content Usage and Attribution Guide](https://cesium.com/learn/ion/content-usage-and-attribution-guide/)
- Over the ion quota, Google tiles return HTTP 429. Forum posts note that the quota is the ion account's, not a Google Maps Platform account's. — [Cesium forum: 429 errors](https://community.cesium.com/t/lots-of-received-status-code-429-for-tile-content-errors/28851); [Cesium forum: Google tiles API limit](https://community.cesium.com/t/cesium-ion-google-3d-tiles-api-limit/29307) (forum, not policy)

### Inferences
- 1,000 sessions per month is roughly 33 player sessions per day across the entire player base. A public game would exhaust that quickly. With a direct key and billing enabled, every further 1,000 sessions costs about $6, so a single project key embedded in a public game is an open-ended liability. The safe pattern is a "bring your own Google key / ion token" setting, off by default.
- The quota-stop behaviour ("service stops responding") suggests the owner can cap spend by lowering the per-day root-tile quota in Cloud Console. That still requires billing to be enabled, so it is not risk-free for a no-card project.
- The "no use with or near a non-Google map" rule means Google 3D tiles should not be shown in the same view as Esri, EOX, Bing or OSM-based imagery or labels. A Google mode would need to be Google-only.
- The "aviation" High Risk Activity is defined by risk of death or injury, so it targets real aviation and navigation. A game is very likely outside it. Avoid any marketing as a training or navigation aid.
- Any self-hosting, proxy-caching through Cloudflare, or pre-fetching of tiles breaches the caching and scraping clauses.

### Gaps
- I could not find a current Map Tiles API section in the Service Specific Terms. It may have moved to the Policies page or been removed. I could not confirm whether any caching period, such as the earlier "30 days" convention, applies to 3D tiles today.
- I could not confirm whether "Google Maps Core Services" (the class the non-Google-map ban applies to) formally includes the Map Tiles API. Cesium's terms apply the ban to all Google Maps Content regardless.

---

## Q2. Cesium ion Community (free) plan

### Takeaway
Free, account and token required. It is restricted to "personal and non-commercial use", with organisations over $50K in revenue or funding required to pay. Monthly quotas: 15 GB streaming, 10 GB storage, 1,000 Global Imagery sessions (Bing + Google 2D combined), 1,000 Google 3D root tiles, and 50,000 geocodes. Over-cap behaviour is "we will contact you" or account blocking, not automatic billing, since there is no card on file. Bing via ion is officially guaranteed only "at least through September 2026", while Cesium's enterprise Bing contract runs to June 30, 2028. **Verdict: usable for a genuinely non-commercial hobby project, but the caps are low for a public multiplayer game. Treat it as optional, not the default data path.**

### Cited Findings
- Community plan: "Personal and non-commercial use"; "For individual projects and evaluation". A paid account is required if "your company currently makes more than $50K in annual gross revenues or has raised funds in excess of $50K", for government projects or funded education, or when you "exceed the usage limits of the free community account". — [Cesium ion pricing](https://cesium.com/platform/cesium-ion/pricing/)
- Quotas: Storage 10 GB; Streaming 15 GB/month; Global Imagery (Bing Maps, Google Maps; Azure Maps as Technology Preview) 1,000 sessions/month, with "the sessions for all sources … combined"; Google Photorealistic 3D Tiles 1,000 root tiles/month; Geocodes 50,000/month; individual account only; no limit on apps or end users, but "All of the usage generated by your apps and end users just needs to fit into the usage limits". Azure Maps preview "should not be used for production". — [Cesium ion pricing](https://cesium.com/platform/cesium-ion/pricing/)
- Over the cap, the pricing FAQ says "No worries, it happens. We will contact you." Search summaries report this text; the fetched page did not describe throttling or billing. — [Cesium ion pricing](https://cesium.com/platform/cesium-ion/pricing/)
- In one forum case, staff said an account "has been blocked due to excessive quota overages beyond your community account plan". This is an anecdote, not policy. — [Cesium forum](https://community.cesium.com/t/help-am-i-getting-banned/19047)
- Streaming counts the bytes of ion assets streamed, excluding Bing Maps data. Sentinel-2 via ion counts toward streaming. — [Cesium: Optimizing quotas](https://cesium.com/learn/ion/optimizing-quotas/); [Cesium forum: Sentinel-2 usage](https://community.cesium.com/t/sentinel-2-imagery-usage-limits/30830)
- Bing via ion: may be used "only to access and display maps and related information". "You may not combine Bing Maps assets provided by Cesium ion with non-Bing maps or with non-Bing imagery". "Bing Maps is being retired, but Cesium ion will provide access to it at least through September 2026." — [Cesium ion Content Usage and Attribution Guide](https://cesium.com/learn/ion/content-usage-and-attribution-guide/)
- Cesium Product Manager (Apr 15, 2025): Cesium is an Enterprise Bing customer with a latest end date of **June 30, 2028**, and will "likely remove Bing assets from ion before 2028" with a transition period. — [Cesium forum: Bing EOL timeline](https://community.cesium.com/t/bing-maps-end-of-life-timeline-in-cesium-ion/40002)
- Oct 2, 2025: Google Maps 2D Tiles were added to ion and folded into the same Global Imagery quota: "Google Maps 2D Tiles have been added to the Bing Maps monthly quota". — [Cesium blog](https://cesium.com/blog/2025/10/02/introducing-google-maps-2d-tiles/)
- General ion rules: "Do not cache Cesium or third-party assets … for a period longer than is specified by those assets". "If you include Cesium or third-party data assets in your software or content, you must have an active Cesium ion account." — [Cesium ion guide](https://cesium.com/learn/ion/content-usage-and-attribution-guide/)

### Inferences
- An open-source, non-monetized, donation-free game by an individual fits "personal and non-commercial". Adding ads, paid tiers, or sponsorship would move it toward commercial.
- 15 GB per month of Cesium World Terrain or OSM Buildings streaming is shared across all players. A few hundred active players could exceed it, leading to a "we will contact you" email and possible blocking. A token in public open-source code can also be abused by others.
- CesiumJS's default base layer is Bing Aerial via ion. Because of the Bing no-mixing rule, combining it with EOX, Esri or OSM layers breaches Cesium's terms.

### Gaps
- No official statement was found on whether over-quota Community streaming is throttled, cut off, or only flagged.
- No official 2026 announcement was found of the final Bing removal date from ion or of the replacement default imagery. The guide's "at least through September 2026" date has passed.
- Cesium World Terrain and Cesium OSM Buildings attribution text was not found on the pages fetched. CesiumJS shows ion credits automatically (unverified in this research).

---

## Q3. Esri World Imagery (keyless `server.arcgisonline.com` tiles)

### Takeaway
Keyless tile URLs still return imagery (verified HTTP 200 on 2026-12-08), but this is a terms risk. Esri's terms say its basemaps are for use "with Esri software". If you do not have Esri software, "you must purchase an ArcGIS Online subscription". Harvesting, redistributing and self-hosting tiles are banned. The supported free route is the ArcGIS Location Platform: an API key, **2M basemap tiles per month free**, and a payment method needed only to enable pay-as-you-go beyond that. With PAYG disabled, service stops at the cap rather than billing. **Verdict: keyless use is technically working but legally grey-to-noncompliant. Location Platform with a key and PAYG off is free and capped.**

### Cited Findings
- World Imagery item metadata: "This work is licensed under the Esri Master License Agreement." Export: "This layer is not intended to be used to export tiles for offline." Credits (accessInformation): "Esri, Vantor, Earthstar Geographics, and the GIS User Community" (Vantor is formerly Maxar). — [ArcGIS item 10df2279… JSON](https://www.arcgis.com/sharing/rest/content/items/10df2279f9684e4a9f6a7f08febac2a9?f=json)
- Esri ToU summary (last updated **April 21, 2025**):
  - Items owned by Esri may be used "in conjunction with Esri software or an ArcGIS Online subscription".
  - "UNDER THE FOLLOWING CONDITIONS Provide attribution to Esri and its data providers. Use with Esri software and comply with its terms of use. If you do not have Esri software, you must purchase an ArcGIS Online subscription."
  - "YOU MAY NOT Systematically harvest basemap tiles through any method other than using Esri Content Packages; Redistribute basemap tiles; Download, redistribute or self-host any content hosted by Esri; Use content from ArcGIS Living Atlas for commercial use…"
  — [Esri ToU summary PDF](https://www.esri.com/content/dam/arcgisonline/docs/tou_summary.pdf)
- Esri's newer basemap services require a token (an API key or OAuth). — [Esri blog: new basemap layer service](https://www.esri.com/arcgis-blog/?p=1401712) (via search summary)
- ArcGIS Location Platform pricing: Basemap tiles "2M free then $0.15 per 1,000 tiles" (basemaps-api.arcgis.com, ibasemaps-api, static-map-tiles-api); Basemap sessions "1K free then $4 per 1,000 sessions"; Static maps 1,000 free. — [ArcGIS Location Platform pricing](https://location.arcgis.com/pricing/)
- Billing: "A payment method is required to enable pay-as-you-go (PAYG) to continue using services beyond the free tier." "When you disable pay-as-you-go, your account will no longer have privileges to services that do not include a free tier or services in which you have exceeded the free tier." — [Location Platform billing help](https://location.arcgis.com/help/billing/)
- Applications using Esri basemap services must display both "Powered by Esri" and data-source attribution. — [ArcGIS basemap attribution docs](https://developers.arcgis.com/documentation/mapping-apis-and-services/deployment/basemap-attribution/) (via search summary; the page returned 404 when fetched directly)
- Live check: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/3/2/1` returned `200 image/jpeg` without a token (tested 2026-12-08).

### Inferences
- An open-source CesiumJS app is not "Esri software", so keyless use of World Imagery likely does not comply with the ToU summary. Esri may block or throttle it at any time with no notice.
- The free, compliant path is a Location Platform account with an API key (referrer-restricted) and PAYG left disabled. That gives about 2M tiles per month, after which tiles stop with no charge. It is unclear whether this needs a card at sign-up (see Gaps).
- Proxying or caching Esri tiles on Cloudflare would breach "self-host" and "redistribute".

### Gaps
- I could not fetch the full Esri Master Agreement or Product-Specific Terms to quote the exact keyless-access and commercial clauses. The esri.com blog "ArcGIS hosted services terms of use & pricing differences" (Oct 2025) returned 403.
- Not confirmed whether Location Platform sign-up requires a card. The billing page implies a card is needed only for PAYG.

---

## Q4. Bing Maps imagery (retirement) and Azure Maps

### Takeaway
Bing Maps for Enterprise free (Basic) keys **stopped working June 30, 2025**. New licences ended June 30, 2024, and Enterprise customers continue to June 30, 2028. For this project Bing is effectively only available via Cesium ion's enterprise contract, with the no-mixing rule. Azure Maps, the replacement, needs an Azure subscription. Its Gen2 free tier is about 5,000 base-map tile transactions per month (each transaction is 15 tiles) plus a small imagery allowance. **Verdict: no direct free Bing path. Azure Maps is too small and needs an Azure account, so it is not suitable.**

### Cited Findings
- "Enterprise account customers can continue to use Bing Maps for Enterprise services until June 30th, 2028"; free and Basic accounts retired June 30, 2025; no new customers from June 30, 2024. — [Microsoft: Bing Maps for Enterprise licensing](https://microsoft.com/en-us/maps/bing-maps/licensing/bing-maps-for-enterprise); [Bing Maps blog Jan 2025](https://blogs.bing.com/maps/2025-01/What-are-my-options-regarding-Bing-Maps-for-Enterprise-Retirement) (via search summary)
- Azure Maps Gen2 has a free monthly tier; 15 tiles = 1 transaction; the Base Map Tiles and Imagery Tiles meters are billable. Gen1 is "deprecated and will be retired on 9/15/26". — [Understanding Azure Maps transactions](https://learn.microsoft.com/en-US/Azure/azure-maps/understanding-azure-maps-transactions); [Azure Maps pricing](https://azure.microsoft.com/en-us/pricing/details/azure-maps/) (free amounts via search summary: 5,000 base map tile transactions/month, about 75,000 tiles)
- Cesium ion lists Azure Maps as a "Technology Preview" that "should not be used for production". — [Cesium ion pricing](https://cesium.com/platform/cesium-ion/pricing/)

### Inferences
- Satellite imagery from Azure Maps has a much smaller free allowance than Esri's 2M tiles and needs an Azure subscription, which normally needs a card.

### Gaps
- The exact free amount for Azure Maps "Imagery Tiles" was not confirmed on an English primary page. One regional page summary gave 1,000 per month; treat this as unverified.

---

## Q5. Mapbox Satellite

### Takeaway
Satellite is served via the Raster Tiles API: **750,000 free tile requests per month**, then billed. A card-free "demo access" account loses access to all APIs at its cap, with no charge. A pay-as-you-go account with a card is **auto-charged** for overage. **Verdict: free only if run as a card-free demo account, which is meant for trials, or with strict usage control. Overage on a card is billed automatically.**

### Cited Findings
- "Raster Tiles API: 750,000 free tile requests", where a request is "A single tile request from a raster tileset like Mapbox Satellite". Other free tiers: Vector Tiles API 200,000, Static Tiles API 200,000, GL JS map loads 50,000. — [Mapbox pricing](https://www.mapbox.com/pricing)
- Demo access: an account without a payment method "starts on a demo trial with usage limits". When it hits its cap, it loses access to all Mapbox APIs until upgraded, and Mapbox never upgrades automatically. Pay-as-you-go: usage beyond the free tier is billed, and "the card will be automatically charged". — [Mapbox demo access](https://docs.mapbox.com/accounts/guides/demo-access/); [Mapbox: How pay-as-you-go billing works](https://docs.mapbox.com/accounts/faq/how-does-pay-as-you-go-billing-work/) (via search summary)
- Conflict: an older Mapbox FAQ says a valid card must be added to each account. The newer demo-access docs say a card is not needed. — [Mapbox docs](https://docs.mapbox.com/accounts/guides/signup/)

### Inferences
- The demo tier's limits are not published as numbers here and are aimed at evaluation, so it is not suitable as a production default.

### Gaps
- I did not retrieve the Mapbox ToS clauses on caching, use with non-Mapbox renderers such as CesiumJS, or open-source token exposure.

---

## Q6. OpenFreeMap (tiles.openfreemap.org)

### Takeaway
Free, no key, no registration, commercial use allowed, and "no limits on the number of map views or requests". Attribution to OpenStreetMap is required. There is no SLA, it is donation-funded, and it "may discontinue … at any time without notice". **Verdict: genuinely free and legally clean (ODbL attribution). The main risk is availability, so keep a fallback or self-host the same open stack.**

### Cited Findings
- "Using our public instance is completely free: there are no limits on the number of map views or requests. There's no registration, no user database, no API keys, and no cookies." "Is commercial usage allowed? Yes." "Attribution is required." Data "comes from OpenStreetMap". The project is MIT-licensed. "I don't offer SLA guarantees". Funding is "through donations", and a Pro plan may come later. — [OpenFreeMap](https://openfreemap.org/)
- ToS: offline downloads are limited to "at most 3,000 tiles and at most 50 MB", at most 4 parallel requests, with a unique User-Agent. Automated data collection is prohibited except for those downloads. The service is provided "as-is". The company "may discontinue it at any time without notice". — [OpenFreeMap ToS](https://openfreemap.org/tos/)

### Inferences
- Bulk pre-fetching to build your own building or label dataset breaches the ToS. Self-hosting OpenFreeMap's open-source stack, or OSM-derived data generally, is the legal alternative.

### Gaps
- The ToS do not define rate limiting or blocking thresholds.

---

## Q7. AWS Terrain Tiles (Terrarium / Mapzen Joerd)

### Takeaway
Free on the AWS Open Data registry with no AWS account needed. Use is governed by source-dataset licences that are mostly public domain (SRTM, GMTED, ETOPO1, 3DEP) plus some CC BY / OGL regional sources, and each source **requires attribution**. **Verdict: free and legally usable with a multi-line attribution. Good as a default terrain source.**

### Cited Findings
- Buckets `elevation-tiles-prod` (us-east-1) and `elevation-tiles-prod-eu`; "No AWS account required" (`--no-sign-request`); managed by Mapzen, a Linux Foundation project. — [AWS Registry: Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
- Attribution: "Attribution is required for many terrain tile data providers". Required lines include "© Commonwealth of Australia (Geoscience Australia) 2017", "© Kartverket" (CC BY 4.0), "Produced using Copernicus data and information funded by the European Union - EU-DEM layers", Environment Agency (OGL v3) for the UK, LINZ (CC BY 3.0 NZ), Austria DGM (CC BY 3.0 AT), Canada CDEM (OGL-Canada), and INEGI Mexico. SRTM, 3DEP, GMTED2010 and ETOPO1 are public domain, with credit requested. — [Joerd attribution.md](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

### Inferences
- Serving tiles directly from S3 public HTTPS costs the game nothing. Re-hosting or caching through Cloudflare is permitted by these licences, but it would count against Cloudflare limits (see Q12).

### Gaps
- The registry does not state a rate limit or a long-term availability commitment.

---

## Q8. NASA GIBS (e.g., VIIRS Black Marble night lights)

### Takeaway
Free, keyless public WMTS. NASA promotes "full and open sharing". GIBS requests, but does not legally require, a specific acknowledgment. NASA material must not imply NASA endorsement. **Verdict: free and legally clean. Include the acknowledgment.**

### Cited Findings
- "NASA promotes full and open sharing of data. We ask that users who make use of GIBS in their clients or when referencing it in written or oral presentations to add the following acknowledgment: We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS)." — [GIBS API docs](https://nasa-gibs.github.io/gibs-api-docs/)
- ESDIS data use policy: non-copyrighted NASA material may be reproduced without permission; restricted content "shall be labeled as such"; no implied endorsement. — [Earthdata data use policy](https://www.earthdata.nasa.gov/earth-observation-data/data-use-policy) (via search summary; direct fetch returned 403)

### Gaps
- No GIBS-specific rate limit or Black Marble layer-specific licence text was retrieved.

---

## Q9. EOX Sentinel-2 cloudless (s2maps, now "EOxCloudless")

### Takeaway
Only the **2016 vintage is CC BY 4.0** and usable commercially. **2018–2025 vintages are CC BY-NC-SA 4.0**. The public WMTS is free for non-commercial use with mandatory attribution, but is rate-limited with no SLA. Using public endpoints for commercial production apps with 2018+ layers is "strictly prohibited". A commercial licence is €5,000–6,000 per vintage. **Verdict: 2018+ layers are acceptable for a strictly non-commercial open-source game, but ShareAlike carries over to user screenshots and videos. 2016 is the only commercially safe free layer.**

### Cited Findings
- "For the years 2018 to 2025, EOxCloudless WM(T)S layers is licensed under the Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License." "For the year 2016, EOxCloudless is licensed under the Creative Commons Attribution 4.0 International License." Required attribution example: "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)". For 2016 the text reads "…Copernicus Sentinel data 2016 & 2017". "Feel free to use the provided service endpoints (WMTS or WMS) directly in your application", with a maximum request size of 4096 px. — [EOxCloudless non-commercial licence](https://cloudless.eox.at/license-non-commercial)
- FAQ:
  - "Commercial apps may access the free 2016 endpoint under CC BY 4.0, provided traffic is reasonable."
  - "2018+ Layers: No. Using the public WMS/WMTS endpoints for commercial production apps is strictly prohibited."
  - "We do not publish any specific numeric limits, but our servers will automatically slow down or temporarily block sudden traffic spikes … cache tiles on your own CDN or device."
  - "Personal tools supported only by voluntary donation links … may qualify for non-commercial status upon review, but any exported derivative videos or media will remain subject to the ShareAlike (SA) clause."
  - "freemium/paid apps do NOT qualify".
  - Pricing: Viewing Ready 2025 €6,000; prior years €5,000 each; hosted endpoint €6,000 per year.
  - "Any static screenshot, video export … must have the attribution visibly embedded directly on the media."
  — [EOxCloudless FAQ](https://cloudless.eox.at/documentation/faq)
- Licence summary: "As of June 2026 unified attribution is valid for both Data and Viewing products". Commercial use requires the "EOX Commercial Attribution-RestrictedUse 1.2 License". — [EOxCloudless licence summary](https://cloudless.eox.at/documentation/license)
- tiles.maps.eox.at: "we had to start applying rate limiting. This is why you might end up getting HTTP errors and redirects to this page." — [EOX::Maps](https://tiles.maps.eox.at/)

### Inferences
- Taking donations could put the project in "upon review" territory. The 2016 CC BY layer avoids both the NC and SA issues. EOX explicitly encourages caching tiles on your own CDN, which is compatible with Cloudflare caching within the CC licence.

---

## Q10. OpenStreetMap data (ODbL) for 3D buildings

### Takeaway
Rendering OSM buildings in the game is a **Produced Work**, which requires public attribution ("OpenStreetMap", linked to /copyright, making clear the data is ODbL). Games may attribute on a splash screen or credits, and the attribution may collapse but must stay findable. If the project publishes its own derived building dataset (for example pre-built 3D tiles or vector tiles intended for extraction), that is a **Derivative Database** and must be ODbL share-alike. **Verdict: free. Obligations are attribution, plus share-alike only for published derived databases.**

### Cited Findings
- Credit must name "OpenStreetMap" ("© OpenStreetMap contributors" also acceptable), link to openstreetmap.org/copyright, and "make it clear that the data is available under the Open Database License". For games, "attribution can be provided either by a splash screen on application startup", in view, credits or a menu. "You may use a mechanism to fade/collapse the attribution under certain conditions" (dismissal, map interaction, or after 5 seconds), but "the user must still be able to find the licence information". Adopted by the OSMF Board 2021-06-25; page last edited 10 Sep 2026. — [OSMF Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)
- Produced Work versus Derivative Database: a result is a database if "intended for the extraction of the original data"; otherwise it is a Produced Work. A Produced Work map "you can release … under any license that you like", but under ODbL §4.6 the underlying derivative database must be made available. Endorsed 2014-06-06. — [OSMF Produced Work Guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline)

### Inferences
- If the project generates building tiles from OSM and serves them publicly from Cloudflare, they are likely a Derivative Database and should be offered under ODbL. Since the project is open source, publishing them under ODbL is low-cost compliance.

### Gaps
- The OSMF guidelines do not explicitly classify 3D Tiles or vector tiles. The classification above is an inference from the "intended for extraction" test.

---

## Q11. Copernicus DEM and other free DEMs

### Takeaway
Copernicus DEM GLO-30 is **free of charge, worldwide, for any use** (reproduction, distribution, adaptation, combination). It requires specific notices and a liability disclaimer. **Verdict: free and legally clean with the exact notices.**

### Cited Findings
- "The rights granted under this Licence are worldwide and without limitation in time." Rights granted: "(a) reproduction; (b) distribution; (c) communication to the General Public; (d) adaptation, modification and combination with other data". "The use rights granted under this licence are free of charge to the User."
- Notices: unmodified: "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved". Modified: "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved".
- Required disclaimer: "The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30".
- Sources: [Copernicus WorldDEM-30 licence PDF](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf)
- Some catalogues (OpenTopography / data.gov) label GLO-30 as CC BY 4.0, which conflicts with the licence above. The Copernicus licence PDF should govern. — [data.gov catalog entry](https://catalog.data.gov/dataset/copernicus-glo-30-digital-elevation-model)
- Other free DEMs: SRTM, 3DEP and GMTED2010 (USGS) are public domain; ETOPO1 (NOAA) is public domain in the US; EU-DEM is Copernicus with attribution. — [Joerd attribution.md](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

### Gaps
- Not researched: GLO-90 licence differences, or free hosted quantized-mesh services for Copernicus DEM. Self-hosted conversion and hosting would count against Cloudflare limits.

---

## Q12. Cloudflare Workers Free vs Paid (hosting + Durable Object WebSocket relay)

### Takeaway
Workers Free can host the game. Static asset requests are "free and unlimited". Worker invocations are limited to **100,000 requests per day** (Error 1027 beyond that). Durable Objects are on Free since Apr 7, 2025, SQLite-backed only, with 100k requests per day and 13,000 GB-s per day. When a free limit is exceeded, "further operations … fail with an error". There is no overage billing because the free plan has no billable meter, though no single page says "never charged". Incoming WebSocket messages count at 20:1 toward DO requests. The $5 Paid plan removes the daily request cap and adds monthly allowances with metered overage. **Verdict: the free plan fails closed instead of billing. It is suitable for small-scale multiplayer if Hibernation is used.**

### Cited Findings
- Workers Free limits: 100,000 requests/day ("resetting at midnight UTC"); 10 ms CPU per request; 50 subrequests; 20,000 static asset files per Worker version (100,000 on Paid); 25 MiB per asset file; 128 MB memory; 64 MiB Worker size. Exceeding the daily limit returns **Error 1027**. In "fail open" mode the Worker is bypassed; in "fail closed" mode an error page is shown. — [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- "Requests to static assets are free and unlimited." Paid plan: "minimum charge of $5 USD per month". "If you exceed any one of these limits, further operations of that type will fail with an error" (stated for KV and Hyperdrive on Free). — [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
- Durable Objects Free: 100,000 requests/day; 13,000 GB-s/day duration; SQLite 5M rows read/day, 100k rows written/day, 5 GB total. "Workers Free plan can only create and access SQLite-backed Durable Objects." "If you exceed any one of the free tier limits, further operations of that type will fail with an error. Daily free limits reset at 00:00 UTC." Paid: 1M requests/month then $0.15/M; 400,000 GB-s/month then $12.50/M GB-s. WebSocket: "a 20:1 ratio is applied to incoming WebSocket messages" (100 messages = 5 requests); outgoing messages are not charged; opening a connection counts as a request. With the WebSocket Hibernation API, idle objects are not billed for duration. — [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
- DO on Free announced April 7, 2025, explicitly naming "multiplayer games" as a use case. — [Cloudflare changelog 2025-04-07](https://developers.cloudflare.com/changelog/2025-04-07-durable-objects-free-tier)
- SQLite storage billing (Jan 2026) applies to Paid; "developers on the Workers Free plan will not be charged". — [Cloudflare changelog: SQLite storage billing](https://developers.cloudflare.com/changelog/2026-01-07-durable-objects-sqlite-storage-billing) (via search summary)

### Inferences
- Budget math: 100k DO requests per day at 20:1 is about 2M inbound WebSocket messages per day, minus connection opens and Worker invocations. Example: 50 concurrent players each sending 5 position updates per second is 250 messages per second, or 21.6M per day. That is about 1.08M billed requests per day, roughly 10x the free cap. On Free, the relay would start failing partway through the day; it would not bill. Lower send rates (1–2 Hz) and server-side batching are needed.
- Duration: 13,000 GB-s per day at the 128 MB isolate allocation is about 101,600 DO-seconds, or about 28 hours of one non-hibernating DO per day. A single always-awake relay fits; many rooms need Hibernation.
- Proxying third-party tiles through a Worker consumes the 100k/day Worker request budget quickly, and for Google and Esri it is also prohibited. Prefer direct client-to-provider tile fetches. Static assets in Workers Static Assets are unmetered.

### Gaps
- No Cloudflare page states in one sentence that "a Free account can never be charged". The conclusion rests on per-product "fail with an error" wording and the SQLite changelog.
- It was not confirmed whether the 100k/day Worker limit and the 100k/day DO limit are counted separately or whether a Worker-to-DO call counts against both. They are listed separately, suggesting both are consumed.

---

## Summary verdict table (for the report writer)

| Source | Free? | Key/account | Cap | Over cap | Attribution | Commercial | Caching/redistribution | Risk level |
|---|---|---|---|---|---|---|---|---|
| Google 3D Tiles (direct) | 1,000 root req/mo | API key + billing enabled (card) | 1k/mo free; 10k root/day quota | **Billed** $6/1k (or stops at a self-set quota) | Google Maps logo + aggregated credits | allowed (paid) | No caching or scraping; no use near non-Google maps | **High** |
| Google 3D via ion Community | 1,000 root tiles/mo | ion token | 1k/mo | 429 / contact / possible block | Google logo | non-commercial only | same + Cesium's "aviation" HRA clause | High |
| Cesium ion Community | yes | ion token | 15 GB stream, 1k imagery sessions | contact / possible block (no card) | ion credits | non-commercial, <$50K revenue | no caching beyond asset terms; Bing no-mix | Medium |
| Esri World Imagery keyless | technically works | none | none stated | could be blocked anytime | Esri + Vantor etc. | ToU requires Esri software or subscription | no harvesting, redistribution or self-hosting | **High (terms)** |
| Esri via Location Platform | 2M tiles/mo | API key | 2M tiles | stops if PAYG off; billed if on | Powered by Esri + sources | per ToS | no self-hosting | Low–Medium |
| Bing direct | no (Basic retired 6/30/2025) | — | — | — | — | — | — | N/A |
| Azure Maps | ~5k transactions/mo | Azure subscription | small | billed | yes | yes | — | Medium |
| Mapbox Satellite | 750k tiles/mo | token; card for PAYG | 750k | **billed** (PAYG) or cut off (demo) | yes | yes | ToS not reviewed | Medium |
| OpenFreeMap | yes | none | none stated | as-is, may vanish | OSM required | yes | no bulk scraping | Low (availability) |
| AWS Terrain Tiles | yes | none | none stated | — | multi-source lines | yes | free | Low |
| NASA GIBS | yes | none | none stated | — | requested acknowledgment | yes | free | Low |
| EOX S2 cloudless 2016 | yes | none | rate-limited | throttled or blocked | EOX + Copernicus text | yes (CC BY) | CDN caching OK | Low |
| EOX S2 cloudless 2018–2025 | non-commercial only | none | rate-limited | throttled or blocked | EOX text, embedded in exports | **NC; SA on exports** | — | Medium |
| OSM data | yes | — | — | — | "OpenStreetMap" + ODbL | yes | derived DBs must be ODbL | Low |
| Copernicus DEM GLO-30 | yes | download | — | — | DLR/Airbus notice + disclaimer | yes | redistribution allowed | Low |
| Cloudflare Workers Free | yes | account | 100k req/day; DO 100k req + 13k GB-s/day | **errors (1027 / op failures), not billed** | — | yes | — | Low |
