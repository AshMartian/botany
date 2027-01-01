# Pioneer: surface flight to orbit

Status: the first compressed-planet physics, orbital map forecasts and coarse far-flight view are implemented. See [flight model/configuration](../../PIONEER_FLIGHT_PLANNING_2026-12-31.md) and [player-input acceptance](../../PIONEER_FLIGHT_ACCEPTANCE_2026-12-31.md). Detailed globe terrain LOD and globally seamless terrain projection remain planned. The baseline audit below records the earlier boarding release at a8fb80cf.

## Flight envelope before the orbital milestone

There is no explicit manual-flight height ceiling. PioneerFlightCamera.maxZ = 6000 limits viewing distance, not altitude. FlightDynamics.stepRocketFlight uses constant downward gravity of 3.71 m/s², up to 18 m/s² thrust and 0.003 tank per simulated second at full throttle. There is no central gravity, changing mass, atmosphere or orbital coordinate frame. Increasing altitude cannot establish a sustained orbit.

An ideal stationary upright 30%-fuel launch with uninterrupted thrust would burn for 100 simulated seconds, reach 1,429 m/s at 71.45 km, then coast to approximately 346.7 km in this simplified model. This is a calculation, not a tested flight or supported rendering envelope. Runtime prepaid fuel delivery can interrupt thrust.

TerrainManager.updateChunksMeasured selects by X/Z without using altitude. High quality normally loads 29 circularly selected 128 m chunks, with a 50-chunk resident/loading budget, two surrounding loads per batch, 200 ms spacing and at most four selection updates per second. Each ground mesh has a fixed 128×128 vertex grid: approximately 935,482 surface triangles across 29 chunks before skirts and other objects. There is no altitude-dependent ground mesh LOD. Current flight stops horizontal movement over unloaded fine terrain, which is a surface safety rule rather than a planetary travel solution.

## Scale and saved-world contract

The existing 18,432×9,216 wrapped map is an address raster. If its width were a physical circumference in metres, it would imply only a 2,933.54 m planetary radius. Existing chart coordinates, walking metres and geographical addresses therefore need an explicit conversion. The recovered height overview also records an unknown original datum/scale and a normalized 512 m range; do not silently interpret it as physical Mars elevation.

The player chose a compressed KSP-like planet, with configurable parameters for later true-Mars scaling. The implemented profile is 30 km in radius and is independent of atlas raster resolution. NASA gives a volumetric mean Mars radius of 3,389.5 km and GM of 0.042828×10⁶ km³/s². These imply roughly 3.45 km/s circular speed at 200 km altitude, calculated using sqrt(GM/r). Orbit requires sideways velocity and a safe periapsis, not merely reaching a height. [NASA Mars fact sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/marsfact.html)

Keep legacy saves and metre-scale construction intact. Add planet-centred double-precision positions and local east/north/up frames. Legacy regions need explicit geographical anchors with local metre offsets. Migration must define how separated legacy sites map; multiplying building coordinates by a planet-scale factor would break footprints and travel distances. Terrain edits, resource sampling and collision must use the same conversion.

## Rendering and streaming stages

1. **Altitude-aware surface view.** Retain authoritative edited terrain and collision near the ship and anticipated touchdown. Add a bounded coarse far-surface layer. Reduce rocks, surface detail and shadows as their projected size shrinks, rather than expanding a square of full-resolution chunks.
2. **Curved horizon and globe.** Render distant terrain in a scaled background scene sharing camera orientation, geographical addressing and sun direction with the local patch. Blend/mask overlapping coverage so no flat patch edge or duplicate surface appears. Keep valid parent coverage until refined children are ready; stitch edges or use controlled skirts.
3. **Space transition.** Fade fog and sky radiance by atmospheric depth/altitude to reveal stars. Keep the atmosphere limb, sun and exposure continuous during ascent and descent. Reuse the existing starfield rather than assuming the generic six-image skybox is suitable.
4. **Orbital flight.** After the scale/frame contract, add central gravity −μr/|r|³, inertial velocity, frame transforms and durable flight state. Derive apoapsis/periapsis and burn timing from real simulation state before adding orbital HUD values. Current teleportToVirtualPosition resets terrain/player state; it is not seamless flight rebasing.

Reuse PlanetRenderer's globe, relief sampling, overview texture pipeline and deterministic 2,400-point starfield. It already bounds GPU patches to nine and uses 64/128/256-pixel refinement, revision checks and cancellation. Reuse LiveMapTileAdapter's worker-backed cache/request machinery; avoid running a second complete atlas engine beside flight.

For the far surface, select refinement using screen-space geometric error, viewport height, distance and FOV. Use different refine/coarsen thresholds, horizon/frustum culling, parent retention and obsolete-generation cancellation. Proposed initial budgets are two geometry jobs in flight, one bounded upload per frame and a fixed tile pool; these need actual device measurement. Prioritize velocity-predicted landing coverage. At altitude, coarse coverage replaces the current unloaded-fine-ground stop; do not authorize touchdown until edited local collision and clearance are ready.

Babylon offers floating-origin/high-precision rendering and logarithmic depth options. These address rendering precision, not coordinate migration or orbital mechanics. Confirm support in the pinned engine and custom shaders before enabling them globally. Separate near/far depth ranges remain an option. [Large-world rendering](https://doc.babylonjs.com/features/featuresDeepDive/scene/large_world), [logarithmic depth](https://doc.babylonjs.com/features/featuresDeepDive/materials/advanced/logarithmicDepthBuffer/)

## Next milestone and acceptance

The initial milestone adds central-gravity flight and a bounded coarse reference sphere while retaining edited fine terrain for contact. Next replace that reference view with the altitude-aware detailed terrain pipeline and establish globally consistent surface projection. Visual transition heights should follow projected error, the chosen scale and hysteresis; they are not arbitrary flight ceilings.

Record bounded resident mesh/texture counts, queue depth and upload times on target hardware. Test fast camera turns, seam/pole travel, canceled and failed loads, stable exposure, and reload conservation of edits, colony, fuel and position. Separately test orbital coast conservation, closed-orbit stability, frame rebasing, time-warp convergence and re-entry. Emulated touch checks do not establish physical-device performance.
