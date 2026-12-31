# Boring responsiveness

The excavation worker now computes visible triangles, native and stitched normals,
cut depth, ambient visibility, supported rim geometry, UVs and native terrain masks.
It returns typed buffers with transferable ownership. Babylon still owns scene
objects, materials, shader readiness, collision registration and GPU uploads.
The worker snapshot uses the visible sectors plus adjacent height grids within
four metres of a sector. An unchanged sector reuses its geometry. Mask generation
runs only when the native footprint changes. The previous mask remains during
shader warmup. The view key includes the origin, chart, loaded mesh identities,
normal revisions, prior cavity IDs, patch and foreign void content. A pending
request keeps the prior scene intact. The in-process path is for NullEngine tests.

## Compiled game observations

One capture per case on the same Ashbox Chromium 158 AMD WebGL2 host.
Before was HTTPS release 37c1acee, after was a production preview from local
main cc0242e8 plus this change. Desktop used balanced 1280×800, touch used
low 1024×768 emulation. The engineering fixture uses a flat source raster,
a supplied auger, radius 1.5, gameplay input at a four-sector junction and
a second overlapping cut. Physical aim and generated brush IDs vary slightly
between runs. These are diagnostic samples on a shared host, without CPU
calibration or a physical iPad. Each run independently checks its exact reload.

| Scenario | Peak excavation.sync ms before → after | Peak main details ms | Largest frame gap ms |
| --- | ---: | ---: | ---: |
| Desktop first | 94.9 → 19.9 | 24.1 → 0.8 | 166.7 → 150.0 |
| Desktop repeat | 40.8 → 5.9 | 31.0 → 0.5 | 50.0 → 33.4 |
| Touch first | 145.4 → 17.7 | 48.1 → 0.7 | 183.3 → 150.0 |
| Touch repeat | 59.2 → 4.9 | 42.5 → 0.7 | 66.6 → 33.4 |
| Desktop saved fall | 64.3 → 17.7 | 41.1 → 1.0 | 616.5 → 566.7 |
| Touch saved fall | 116.1 → 14.3 | 81.2 → 1.0 | 766.7 → 483.3 |

Saved-fall windows include camera changes, screenshots and terrain readbacks.
Use those rows for excavation CPU and correctness only. On the first touch cut,
worker AO, rim and mask peaks were 21.7, 27.7 and 9.9 ms. Main snapshot,
attachment and mask upload peaked at 5.8, 15.5 and 1.9 ms on separate frames.
Peaks are nested or on different frames and must not be added. Worker peaks
accumulate over the lifetime of the scene. Neither repeat cut recorded a
browser long task. Desktop first cut still recorded two, peaking at 65 ms.
The touch first-cut 150 ms interval had no reported long task. Its cause and
the original 1365 ms report remain unresolved. A separate temporary hidden
mesh forceCompilationAsync experiment before or after tool equip added 224–575 ms
of preparation and still left 133–150 ms desktop gaps. It is excluded.

## Reproduction

Run against two compiled builds in separate output directories. Use the baseline
revision's own browser test for the first run because the new test also asserts
worker phase counters. Keep the same browser and settings.

```sh
TERRAIN_BOUNDARY_URL="$URL" node_modules/.bin/playwright test -c playwright.terrain-boundary.config.ts auger-worker excavator-gravity --project=balanced-desktop --project=low-tablet --output="$OUT"
node scripts/qa/boring-profile.mjs "$BEFORE" "$AFTER"
```

Raw captures and hashes are retained for this measurement under
`/mnt/sammy/code/Terraform-Together-worktrees/.qa-evidence/boring-ao/`.
These observations depend on host scheduling and cannot be regenerated exactly.
