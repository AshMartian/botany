# Mars named features

The atlas catalog ports the user's existing Cybertruck Sim selection of **619** Mars named features. It does not add missing entries or imply that the selection is the complete present-day Gazetteer. In particular, the source layer identifies its crater selection as greater than 100 km; small craters such as Jezero are not invented to fill gaps.

| Provenance | Value |
| --- | --- |
| Local input | `/mnt/sammy/GameDev/Cybertruck Sim/Assets/Resources/patches/mapfeatures.json` |
| Original input SHA-256 | `3c8527c0d1cc46055b2efc31704297148b6994c30bc6e02355039758a436db3c` |
| Source identity | USGS Gazetteer feature permalinks and IAU-adopted names as identified in the supplied export |
| Legacy layers | Four `MARS_nomenclature_*_March2019` layer identifiers, retained in generated provenance |
| Material ported | Factual IDs, official names including Unicode, center coordinates, diameters, feature classifications and original reference links |
| License metadata | The local JSON has no separate license declaration. No etymological prose, imagery, Unity assets or other project content is imported. |

Use the **center fields**, not the polygon spatial-reference metadata. `center_lat` is north-positive degrees and `center_lon` is east-positive in `[0,360]`. The compact catalog normalizes east longitude to `[-180,180)`, copies diameter in kilometres, and retains each original USGS link verbatim. Latitude is never inverted to imitate Unity UI coordinates. The source's polygon `wkid:3857`, buffered extents and shape area are not used to reposition named features.

`landmarkPoint()` uses `PlanetTopology.fromGeographicDegrees()` to register these physical coordinates to the recovered raster. Its west edge is physical **180° longitude**, normalized to **−180°**, and Greenwich is at the middle column. Thus `x = wrap(longitude + 180, 360) / 360 × PLANET_WIDTH` and `z = (90 − latitude) / 180 × PLANET_HEIGHT`. The imported physical JSON coordinates remain unchanged. Saved raster/chart coordinates are not shifted; only degree-to-raster presentation is registered.

### Raster registration evidence

The original `/mnt/sammy/GameDev/Cybertruck Sim/Assets/Scripts/Terrain/LoadTerrain.cs:136–138` adds 180° to the longitude input in `latLongToMap()`. The corresponding `MapShipController.cs` supplies signed longitude and negates latitude for its Unity adapter; that UI sign is not copied into the new north-positive geographic API.

The parent QA probe also compared recovered RAW overview samples. “Raster angle” below means `360 × x / PLANET_WIDTH`, not physical longitude. These are source 16-bit values, **not metres or a calibrated sea-level datum**:

| Feature anchor | Incorrect zero-origin raster sample | Registered antimeridian-origin sample |
| --- | --- | --- |
| Olympus Mons, physical ≈226.2°E | Raster ≈226.2°: 33,328 | Raster ≈46.2°: 52,857 |
| Hellas Planitia, physical ≈70.5°E | Raster ≈70.5°: 35,173 | Raster ≈250.5°: 26,721 |

The overview's maximum sample, 53,913 near raster 46.875° and 17.5°N, corresponds to physical 226.875°E near Olympus Mons. This corroborates the original converter's half-turn registration rather than treating the raster seam as Greenwich. Named-feature tests now fix Olympus, Valles Marineris and Gale at the registered raster addresses, alongside seam and pole tests. The adapter does not assume a local terrain chart or alter terrain, saves, destinations or resource state.

Reproduce or verify the port from the task checkout:

```sh
node scripts/import-mars-landmarks.mjs
node scripts/import-mars-landmarks.mjs --check
node --test scripts/import-mars-landmarks.test.mjs
npx vitest run src/tests/navigation/MarsLandmarks.spec.ts
```

`--input PATH` and `--output PATH` override the defaults. The importer sorts by original ID and validates the entire input before atomic output replacement. Duplicate IDs, nonnumeric/out-of-range coordinates, invalid sizes or unsafe reference links fail rather than silently losing records. `--check` is read-only. The original source file remains untouched.

The generated static catalog is approximately 124 kB instead of the original 692 kB export. It is bundled static data, with no runtime download or repeated decoding during map movement. The catalog alone is 23,430 bytes with gzip in the local size check; this is a payload measurement, not a device-speed claim. The JSON module's declaration is scoped to this one generated file; importing it does not relax TypeScript checking for unrelated JSON files.

## Annotation design

The player needs to recognize the terrain they are surveying, relate that location to an actual Mars feature, and choose a useful waypoint. Names therefore appear automatically in the existing atlas. The input sequence stays **open atlas → pan/zoom → select → Set waypoint → return**. There are no added menus, confirmations, clicks or persistent settings.

During piloted flight, the globe prioritizes coast/planned paths and Ship/Ap/Pe markers. Automatic place labels remain visible in surface survey and the ordinary ground/arrival atlas; they are omitted from the piloted globe so names cannot cover orbital markers. No landmark data or saved coordinate is changed.

One pointer-transparent Canvas2D layer reads the existing globe camera matrix or the active surface view. It projects geographical centres through the same registered raster coordinates, hides back-side names and fades near the horizon. Feature diameters set their screen-space hierarchy: a smooth scale fade admits readable features, then removes region-sized names at close range. A 180 ms temporal fade handles camera movement and handoffs; reduced-motion users get immediate updates. Text may move vertically by at most 36 CSS px to clear a player/destination marker; the exact geographical anchor remains unchanged.

Collision filtering protects controls, player/destination markers and nearby site/entrance anchors. At most **24 desktop / 12 touch** labels exist, including fading labels. The fixed readable font does not shrink with the feature. The canvas backing store is capped below 8 MB with profile-aware pixel density and a 4096-pixel dimension limit. Static coordinates and text measurements are cached. At rest, the layer polls for a changed camera without continuously rebuilding or repainting. Hidden documents suspend it; closing the atlas removes observers, listeners and timers. No extra 3D meshes, terrain requests or texture tiles are created for labels.

The physical footprint uses a spherical mean radius of 3389.5 km from the [NASA/NSSDC Mars Fact Sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html). This controls label scale only; it does not calibrate source elevations or water levels. Names mark the supplied feature centres, not surveyed boundaries or every local summit. Surface edits remain visible beneath this annotation layer.

### Touch recovery discovered during validation

A full reverse pinch followed by Set waypoint exposed a pre-existing Babylon input edge: the viewport consumes the pinch's pointer-up events, but the scene may retain the first finger. Focusing a DOM button can synthesize a stale tap from that finger, changing selection immediately before the waypoint command. Gesture cancellation and view freezing now mark the sequence consumed and blur the canvas to drain the old finger through Babylon's public input handler; its synthetic tap/double-tap is ignored until a fresh canvas pointer-down. A guard alone prevented the stale save but swallowed the first subsequent tap before blur, so an actual browser case covers that immediate recovery too. No private pointer bookkeeping is modified. The real scene-observer regression fails before the guard and passes afterward, including an ordinary fresh selection and double-tap after cancellation. Browser recovery also checks the actual saved waypoint, waits for the existing saved feedback, reloads it exactly, and makes a fresh selection without changing the saved waypoint.

## Validation — 2026-12-31

One QA owner selected Olympus Mons and Gale and inspected their live 3D terrain, then played the atlas through normal controls. These were **engineering saved-location fixtures installed before Play**, not earned travel, funded construction or strategy experiments. Heightmaps were not intercepted with artificial terrain. The regional captures visibly place Olympus Mons over its massif and Gale inside its crater. Numerical tests additionally cover Valles Marineris, hemispheres, antimeridian wrapping, poles, relief offsets and independent Babylon camera projection.

Final runtime source: `ee86d1872d2ed5e7a379eb6d8d5151c35bc15e2c`. The compiled artifact records that revision with `dirty: false`. Types pass; all **357 navigation tests** and **21 importer tests** pass. Scoped lint has zero errors and six test-only non-null assertion warnings. The generated catalog's read-only `--check` reproduces all 619 entries exactly.

The compiled `playwright.mars-landmarks.config.ts` run passes **five cases**, with one desktop skip for the touch-only case. Both 1280×800 mouse and 393×744 touch/DPR2 run the same Olympus and Gale roundtrip: actual name admission, zoom to local terrain, reverse zoom, Set waypoint, saved feedback, close, reload, Play, reopen, exact waypoint readback, and a fresh selection that leaves the saved waypoint unchanged. A separate real-touch case verifies the first single tap immediately after pinch, before focusing another control. No page errors occur. Screen bounds, label/exclusion collisions, memory/count budgets, idle layout/repaint cessation and body-position retention are asserted.

Measured main traversal loops are 10 inward wheel gestures, 12 local wheels and 11 outward wheels on desktop; touch uses 2 inward pinches, 12 local pinches and 3 outward pinches. Gale additionally needs a closer size-admission view before its regional capture. Set waypoint → return consumes one trusted click plus Escape on desktop, or two trusted clicks on touch. The names add **zero** clicks. Reopening the atlas and correction remain ordinary existing controls. Inputs, setup and saved-state checks are recorded separately; there is no new setting or Apply step.

### Performance scope

These are **host-concurrent diagnostics**, not a calibrated baseline or a physical iPad/Safari claim. The clean production artifact uses Low quality and actual Chromium ANGLE AMD EGL hardware. CDP throttles only the page CPU by 4.2×; dedicated workers and the GPU are unthrottled. Layout includes projection, text measurement/caching, collision selection and protected DOM bounds. Canvas text submission is measured separately; GPU completion is not measured. The p95 column uses the final returned-view rolling buffer of at most 128 layouts; captured maxima additionally include earlier views, so they need not match that buffer's maximum.

| Site/input | Returned layout p95 | Maximum captured layout | Maximum captured paint | Canvas bytes |
| --- | ---: | ---: | ---: | ---: |
| Olympus / mouse | 9.4 ms | 34.5 ms | 11.1 ms | 2,538,400 |
| Gale / mouse | 9.2 ms | 14.4 ms | 1.8 ms | 2,538,400 |
| Olympus / touch | 6.2 ms | 21.5 ms | 6.8 ms | 696,672 |
| Gale / touch | 6.4 ms | 12.4 ms | 7.6 ms | 696,672 |

First recorded layout calls cost 0.4–1.5 ms and can occur before the globe supplies an active frame; they are not a populated-catalog cold-start measurement. The maximum captured layout column includes later populated layouts. Neither measures total atlas opening time. At rest the test allows at most one layout and two paints over 900 ms to accommodate final settling; it rejects continuous rebuilding/repainting. Maximum observed names are 24 desktop and five touch in these locations; unit tests separately exercise the hard 24/12 cap, retiring labels, resizing and a huge viewport's memory budget. No planet-wide FPS, GPU throttling, device certification or before/after baseline promotion is inferred from these numbers.

Evidence is external to Git under `/home/ash/.codex/visualizations/2026/12/21/01a299b7-c263-76b3-9ba8-8293a8f9a589/map-validation-mars-landmarks-20261231/`. `compiled-r3-cpu4` holds images, DOM inventories, canvas diagnostics, exact waypoint saves and action counters; `label-performance-summary.json` holds the scoped metrics. Original failed runs and the unit red/green logs are retained rather than relabeled as passes. The original unguarded touch run proves the shifted waypoint; `immediate-touch-source` proves the guard-only first-tap failure; `immediate-touch-source-r3` proves recovery after public blur drainage.

The older `atlas-zoom.spec.ts` run passes its desktop navigation case, but its two touch cases stop **before opening the atlas**, because the historical benchmark starter asserts four inventory stacks and the current mobile game restores six. Its benchmark fixture and inventory assertion are deliberately unchanged; no benchmark acceptance is claimed from that failed precondition. A new permanent held-pinch case in `mars-landmarks.spec.ts` instead uses the normal saved-location fixture and real terrain: **one uninterrupted gesture crosses globe → surface → globe → surface, continues changing span while fingers stay down, and retains exact destination/body position**. That compiled case passes separately (`held-pinch-r3`, native page CPU). Together the focused final compiled checks have six passes plus the earlier intentional desktop touch skip.

### Independent UI review

The independent `game_ui_auditor` reviewed rendered desktop/phone states, paired DOM/canvas inventories, saved-waypoint readbacks and the final source; it ran no browsers or tests, preserving one gameplay QA owner. Verdict: **Pass for the bounded landmark UI and pinch recovery**, with no unresolved in-scope visual blocker. Three whys: passive names unblock geographic recognition, their scale hierarchy supports selecting a useful destination, and correct cancellation prevents a waypoint from being saved at the wrong point. A separate name menu would add no useful decision and was rejected.

| Inventory | Reviewed outcome / proposed layout |
| --- | --- |
| Text | Short 12/13 px names remain readable over bright terrain; keep a single treatment. Existing caption/toolbar prose is separate density debt. |
| Button size | No new buttons; existing zoom and return controls retain 44 px hit height. |
| Stacks | No label-action stack or new disclosure; retain passive annotation. |
| Navigation | No new tabs or confirmations. Existing duplicate locate-body actions are separate cleanup work. |
| Space | The overlay consumes zero layout height; protect toolbar, status, body and destination instead of moving controls. |
| Visual noise / reuse | One shared globe/surface label treatment, bounded decluttering and no per-name cards or glyphs. |

Recommended reading order remains map/names → destination coordinates → Set waypoint → optional planning controls. Existing atlas copy/duplicate controls were not expanded in this feature. The zoom counters are traversal **subtotals**: the adaptive size-admission loop can add up to four gestures and is not included in those counters. Physical-device, Safari, full-GPU and funded-gameplay certification remain outside this bounded review.

### Integration-gate repair

The first normal publisher run rejected the combined tree: 3,679 tests passed, four failed and two existing opt-in cases skipped, with two additional unhandled cleanup errors. The failures were in resident/save-feedback test lifetimes, not the map suites. The prior live game was retained.

The long resident simulation now uses its existing memory adapter while retaining every simulation assertion and adding a real durable final checkpoint/reload. Other resident cases keep durable ticks. Workshop persistence tests scope the same accessible role/name queries to their actual control regions and await the real save-client flush after releasing their held transaction. Shared-feedback download tests await the actual URL-revoke callback and assert its URL and single invocation before restoring mocks. No production behavior, assertions or 5,000 ms case budgets are relaxed. Focused Residents/ResidentDaylight 12/12 and SaveFeedback/RoomGameplay 48/48 pass; save-feedback test time falls from 15.98 s to 7.05 s. The integration repairs change tests only. Original failure and repaired-run logs remain in the external evidence folder.

### Published verification

The normal publisher integrated and served `c2cc9e5f7125e053605e63277f2bc06b16415ab9` at **https://ashbox.tailb01c12.ts.net:4175/** with `dirty: false`. Its full gate passes **3,683 tests across 498 files**, with two existing opt-in skips and no unhandled errors. Types, production build and the publisher's tablet/PWA/reload/touch smoke also pass. The validated map modules remain byte-identical to the earlier clean compiled artifact; the combined release preserves the other agents' daylight and shared-colony work.

A separate normal-input run against the actual HTTPS hostname passes **six cases**, with two intentional desktop skips for touch-only paths. It repeats Olympus and Gale on mouse/touch, verifies exact waypoint persistence and independent new selection, and proves both immediate post-pinch selection and a single held pinch across all handoffs. These checks use native page CPU; the earlier compiled run supplies the explicitly scoped 4.2× page-CPU diagnostics. Actual renderer metadata remains AMD hardware ANGLE EGL, not a physical iPad. Live images, DOM/canvas inventories, action counts and save readbacks are under `live-host/` in the external evidence folder.
