# Live terrain maps

The user authorized implementation and parallel agent ownership after reviewing a layered heightfield proposal. This candidate starts from the current live terra-articulation source plus the unified guidance work and its browser-discovered corrections. Shared-root WIP is excluded.

## Data contract

The existing 1152×576 encoded elevation overview supplies a bounded global source. Close views refine from loaded terrain/native triangles or RAW data with saved height/paint overrides. Tile records retain their chart/frame and source/revision; missing data stays unknown. Never load all recovered RAW patches into mobile memory.

Terrain appearance is derived from height, slope and actual material/paint state. Stable data is baked into reusable multiresolution rasters; edits invalidate intersecting regions, slope-filter neighbors and ancestors. Moving objects never rebake terrain. One bounded worker queue, explicit byte limits, deduplication, stale-result rejection and cancellable consumers apply across all views. Workerless fallback is incremental; SharedArrayBuffer, WebGPU and worker canvas support are optional.

## Views and layers

Minimap, surface survey and globe share the same source/cache. Draw visible LOD first, retain valid coarse coverage during refinement, and bound speculative loading. Existing pan, zoom, transition scale and globe/surface coordinate contracts remain authoritative. Raster longitude wraps; both native polar charts remain registered explicitly.

Building footprints, actual entrances, player and waypoints stay crisp and independently selectable. Paint/terraform edits appear from authoritative saved/live records. Actual hydrology snapshots remain distinct from the labeled sea-level planning threshold. This map adapter does not add water or change a water ledger. Cave entrances/exposed cut footprints may be shown; a heightfield cannot reveal a roofed cave floor without an explicit depth view.

## Ownership and gates

- Core lane: new LiveMap data/source/worker/cache modules; native-triangle survey sampling; focused core tests.
- Integration lane: MiniMap, SurfaceSurvey, SurveyOverview and PlanetRenderer consumers; no terrain physics, economy, art or projection redesign.
- Independent QA lane: exact height/paint/revision/dirty/LOD and save reconstruction, seams/poles, missing data, water-layer separation, cache/work bounds and stale/cancel/disposal checks; normal-input browser cases.
- Root: guidance corrections, OrbitalMap glue, source preservation, serial production/browser/visual validation and release coordination.

Acceptance requires all views on one production artifact, explicit memory/work ceilings, source integrity, fresh/edit/reload checks, touch/mouse zoom and pan, journal/input layout regressions and visual review. Throttled functional diagnostics are not physical-iPad certification or a promoted calibrated benchmark. Verify the live baseline again before deployment; retain prior releases and hashed assets.
