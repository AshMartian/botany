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

One pointer-transparent Canvas2D layer reads the existing globe camera matrix or the active surface view. It projects geographical centres through the same registered raster coordinates, hides back-side names and fades near the horizon. Feature diameters set their screen-space hierarchy: a smooth scale fade admits readable features, then removes region-sized names at close range. A 180 ms temporal fade handles camera movement and handoffs; reduced-motion users get immediate updates. Text may move vertically by at most 36 CSS px to clear a player/destination marker; the exact geographical anchor remains unchanged.

Collision filtering protects controls, player/destination markers and nearby site/entrance anchors. At most **24 desktop / 12 touch** labels exist, including fading labels. The fixed readable font does not shrink with the feature. The canvas backing store is capped below 8 MB with profile-aware pixel density and a 4096-pixel dimension limit. Static coordinates and text measurements are cached. At rest, the layer polls for a changed camera without continuously rebuilding or repainting. Hidden documents suspend it; closing the atlas removes observers, listeners and timers. No extra 3D meshes, terrain requests or texture tiles are created for labels.

The physical footprint uses a spherical mean radius of 3389.5 km from the [NASA/NSSDC Mars Fact Sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html). This controls label scale only; it does not calibrate source elevations or water levels. Names mark the supplied feature centres, not surveyed boundaries or every local summit. Surface edits remain visible beneath this annotation layer.

### Touch recovery discovered during validation

A full reverse pinch followed by Set waypoint exposed a pre-existing Babylon input edge: the viewport consumes the pinch's pointer-up events, but the scene may retain the first finger. Focusing a DOM button can synthesize a stale tap from that finger, changing selection immediately before the waypoint command. Gesture cancellation and view freezing now mark the sequence consumed and blur the canvas to drain the old finger through Babylon's public input handler; its synthetic tap/double-tap is ignored until a fresh canvas pointer-down. A guard alone prevented the stale save but swallowed the first subsequent tap before blur, so an actual browser case covers that immediate recovery too. No private pointer bookkeeping is modified. The real scene-observer regression fails before the guard and passes afterward, including an ordinary fresh selection and double-tap after cancellation. Browser recovery also checks the actual saved waypoint, waits for the existing saved feedback, reloads it exactly, and makes a fresh selection without changing the saved waypoint.
