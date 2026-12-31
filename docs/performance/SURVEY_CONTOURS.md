# Survey contours in build mode

## Why a stationary map hitched

The one-second refresh mixed two jobs. Remaining ore and water can change while the player stands still. The shape of the ground under each patch usually stays the same. Every refresh paid for both.

- `8a034a09` already rebuilt water geometry at one-second intervals. In the parent of `fa576113` the overlay ran for the scanner, extractor placement and water inspection.
- `fa576113` added the shared water and ore contour renderer. It enabled it for ordinary drone construction even with empty hands. The change shipped through `cfe594ca` in `67ef24ed`. The later HUD change in `4f860c0a` adjusted copy and layout. At baseline `a20e98a7` the contour service still matched the earlier release.
- In `WaterSurveyOverlay.vue`, the mode watcher calls `update` immediately and at 1 Hz. It projects saved signals in the active chart, filters against a 180 m camera radius and computes current readings. Previously, each nonempty layer called `sampleHeightAtEngine` for every grid vertex in `SurveyOverlay.ts`, rebuilt arrays and called `VertexData.applyToMesh`. Keeping the mesh object alive did not avoid those uploads.
- A single scan here gave nine water cells and four ore veins. The dense fixture gave 709 nearby water cells × 16 vertices and four veins × 49. With four ore projection samples that meant **11,544 height calls per second** during a stationary preview. This synchronous work alone can exceed the 16.7 ms frame budget at 60 Hz.

### What earlier checks covered

The retained `67ef24ed` colony-survey review reports 153 focused cases and 14 desktop and touch gameplay cases after integration. The historical `tests/e2e/survey-contours.spec.ts` exercises scanning, overlap, tooltip stock (48 → 7), depletion, placement, and clicks. Those checks still pass if correct geometry is rebuilt every second. The separate local *Ice survey HUD and pointer audit* (2026-12-22) measured a 5 × 5 field survey, pointer alignment and hidden work. Its `FieldSurvey.vue` and `SurveyMarkerCache` path hides behind construction. It does not exercise these meshes.

I found no dense stationary mesh-work assertion in those checks. That explains how the behavior could pass them. It does not establish that nobody noticed a hitch or that every stall has the same cause.

## Changed behavior

The overlay still refreshes readings, hover targets and remaining quantities. A layer reuses geometry when the ordered item types, centers, radii and loaded terrain signature match. The signature includes ready chunks, mesh identity, edit revision and position. A change to the visible set or terrain rebuilds the affected geometry. Turning the camera without changing those inputs needs no rebuild. A reserve change updates the strength attribute, and scanner heat is a uniform. Intake lines are retained until the footprint, frame or surface changes. Polling reads raw snapshots and computes the chart reference once per pass.

## Measurements

Chromium 159 on Ashbox, AMD Ryzen 9 7900X integrated Radeon, WebGL 2 via ANGLE EGL, Low, 1280 × 720. The profile uses a disposable player with a prepared scanner, scans once, stows it and opens drone construction. It expands a recorded water signal into a synthetic 41 × 41 grid spaced 12 m apart, waits at least 1.6 s, and measures 6.5 s of stationary build mode. Earlier instrumentation counted vertex writes only.

| Dense stationary run | Refreshes | Median / max callback ms | Height calls per refresh | Vertex writes across window |
| --- | ---: | ---: | ---: | ---: |
| Served `d267533b` | 7 | 27.3 / 32.7 | 11,544 | 42 |
| Vite `a20e98a7` | 7 | 35.4 / 42.8 | 11,544 | 42 |
| Same source with cache | 6 | 4.9 / 7.2 | 4 | 0 |
| Cache rerun with index monitoring | 6 | 3.0 / 4.5 | 4 | 0 |

In the served sample, median scene observer time was 6.05 ms and the maximum synchronous IndexedDB write call was 1.4 ms. These observations exclude GPU completion and asynchronous storage latency. Other long frame intervals occurred outside survey callbacks. Concurrent jobs, short samples and a synthetic save limit timing comparisons. This isolates repeated contour work without claiming a calibrated FPS improvement, a complete explanation of freezes or a physical iPad measurement.

## Prevention and replay

1. Run `node_modules/.bin/vitest run src/tests/terrain/SurveyOverlay.spec.ts`. The local publisher includes this file automatically in its ready-branch Vitest run over `src/tests`. The deterministic guard mounts the real build overlay with Pinia, a Babylon camera and simulated terrain. It checks the initial 709 × 16 samples, ten stationary updates with fresh reading objects and zero drape work, one strength-buffer update after pumping, changed visible membership at the same cell count after a 12 m camera move and subsequent reuse. Smaller cases cover ore, water, terrain edits and streaming. Keep this guard independent of wall time.
2. Run `node scripts/qa/survey-overlay-profile.mjs candidate http://127.0.0.1:4695 --check` against a running Vite instance, substituting its port. A second run can use the Ashbox HTTPS origin. To compare old source, use the same driver against a clean baseline server without `--check`. Captures and raw timing arrays are under `.benchmark-work/survey-profile/<label>/`. The dense check requires at least four measured contour callbacks, at most 32 total height calls per refresh and zero layer buffer writes, including indices. This leaves headroom for small projection changes while excluding a full redrape. The camera orbit phase is diagnostic because movement can legitimately change visible membership.
3. Repeat `tests/e2e/survey-contours.spec.ts` and `tests/e2e/water-survey-overlay.spec.ts` on the development game. Check scanner and drone visibility, changed reserves, tooltip targeting, reload and placement input with mouse and emulated touch. These browser scenarios and the profiling driver are separate from ordinary publishing. Recheck on device before drawing device-specific performance conclusions.

## Visibility is independent of the refresh timer

Survey stakes were generated by a second scene service even when the contour layer had closed. The flags and underground contours now follow the same active scanner or drone state. Putting the scanner away removes pickable flags, contours, tooltips and the legend without waiting for the next polling tick. Actual exposed minerals and cargo remain visible. Water inspection and extractor placement retain their dedicated view. A remembered tank selection alone no longer authorizes a field overlay after the drone closes.
