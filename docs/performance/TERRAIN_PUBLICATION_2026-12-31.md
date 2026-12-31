# Terrain publication and boring follow-up

The shipped worker-view implementation prepares exposed triangles, native and
stitched normals, cut depth, AO, supported rim geometry, UV/native attributes and
native masks outside the rendering thread. A pending request retains the previous
scene; native masks remain until replacement shaders are ready. Babylon scene
creation, collision registration, shader compilation and GPU upload remain on the
main thread. See [the implementation report](BORING_AO.md).

This follow-up profiles that implementation independently, verifies its render
buffers, and coalesces redundant notification layout measurements. It does not
replace the worker/service with a second implementation. Experimental draft
3556f25 was not submitted or integrated.

## Source-bound observations

These are individual shared-host diagnostics, not calibrated FPS comparisons.
Browser Chromium 158 used AMD WebGL2. Desktop was balanced 1280×800; touch was
low 1024×768 emulation. Each engineering fixture supplies a flat source raster,
an auger and a four-sector workface. The first and overlapping repeat actions
use actual gameplay input, and each run verifies its own exact reload. Physical
aim and brush IDs vary slightly between runs. No physical iPad or earned
progression claim follows from these fixtures.

| Source / case | Peak main excavation.sync ms | Main details ms |
| --- | ---: | ---: |
| 37c1acee desktop first / repeat | 207.3 / 102.5 | 71.2 / 68.5 |
| f5e139ac touch first / repeat | 355.2 / 91.8 | 138.8 / 74.6 |
| f5c5fcff worker-view desktop first / repeat | 15.7 / 7.5 | 0.4 / 1.6 |
| f5c5fcff worker-view touch first / repeat | 13.6 / 5.8 | 0.5 / 1.4 |

Peaks are nested or occur on different frames; do not add them. The new snapshot,
attachment and mask peaks are separately recorded in live-zone-comparison.json.
The original desktop profile also sampled repeated getBoundingClientRect calls
inside GameNotifications.position: approximately 70.5 ms first and 42.6 ms repeat.
Those samples are CPU attribution, not the elapsed zone values above.

GameNotifications now combines ResizeObserver, MutationObserver, resize and
polling requests into one pending animation frame. It observes new targets once,
unobserves removed targets, and cancels work on disposal. Placement rules and
10-second visible-event timers remain unchanged. Initial activation still
measures once immediately; the 180 ms fallback still catches position-only moves.
The meaningful red regression measured 60 synchronous obstacle reads for 30
ResizeObserver/window-resize pairs before paint; the fix does none before paint
and one coalesced placement pass on the next frame. Mutation-only bursts are not
separately exercised by that unit test.

## Production-client geometry stress

The browser harness imports the actual ExcavationJobs.readView and worker. It
submits identical 16/64 contiguous rough-sector payloads with a 129×129 native
height/normal grid and native masks. Initialization, reference generation and
hashing are outside measured segments. Every output hash matches the synchronous
reference, inputs remain unchanged and each pending request snapshots once.
All eight cold/warm synchronous/worker rows passed.

| Sectors / run | Synchronous main ms | Worker CPU / round trip ms | Worker-window max callback / RAF gap ms |
| --- | ---: | ---: | ---: |
| 16 cold | 264.6 | 335.4 / 342.4 | 4.4 / 17.3 |
| 16 warm | 195.6 | 228.2 / 231.3 | 4.1 / 17.2 |
| 64 cold | 800.5 | 1003.1 / 1012.0 | 4.8 / 19.6 |
| 64 warm | 746.8 | 807.5 / 815.2 | 4.7 / 17.1 |

Worker CPU was not faster. The structural benefit is that rendering and interval
callbacks continue during computation. Each substantial worker job produced at
least three interval and two animation-frame callbacks. This separate harness
used HeadlessChrome 159.0.8154.6 rather than game Chromium 158, on the same shared
AMD host. It is not a throughput baseline or device performance certification.

## Regression and visual checks

Immutable compiled candidate 4f34822a, entry index-vw1nog84.js SHA-256
54b76699f2ef589ee179bf440001226eb81ef080589697abf556666932f2144e:

- Three first/repeat auger cases at Balanced desktop, Low touch and High desktop
  passed actual input, rough overlapping cuts, texture readiness/palette and exact
  two-cut save/reload checks.
- Twelve critical cases passed: deep overlapping benches, unsupported island
  settlement, actual powered Terr-C strokes, sector/chunk shading joins, and
  feedback placement/expiry/Bore/reload, each on desktop and touch.
- Independent Astra review passed the notification runtime delta at desktop
  1280×800 → 1100×760 and touch 390×844 → 844×390 → 390×844, including navigation
  target removal. All five touch placement records were in bounds with no
  conflicts; the 44×44 dismiss target remains clear. Touch dismissal/swipe and
  every possible earned-notice label were not newly tested.
- Pure buffer equivalence verifies exact native coordinates/UVs/indices, AO,
  nonempty supported rims, fractional origin rebasing, reuse, typed native masks,
  winding/source-face mapping and overlapping-footprint order invariance.

After merging current main, legacy terrain fixtures explicitly seed their
previous saved workface so they do not accidentally test the new Pioneer arrival
mission. This does not change gameplay or overwrite an existing saved location.
The current Pioneer, conveyor, quarry, map and polar features are retained.

Balanced and Low candidate profile windows recorded no LongTasks. High retained
126/131 ms LongTasks. Cold shader/GPU/layout gaps and the original reported
1365 ms event are not fully attributed or eliminated. The original transient red
checkerboard has not been reproduced: current checks require six ready textures,
no debug texture and normal terrain palette, including after reload. This is
positive coverage, not proof of the historical incident's cause.

## Evidence and reproduction

Raw profiles, source manifests, images, hashes and stress payload/harness are
outside Git under
/mnt/sammy/code/Terraform-Together-worktrees/.qa-evidence/terrain-publication/.
The candidate build and source manifest are immutable. The stress archive includes
its exact executed runner and fixture source. No screenshots/builds/caches are
release inputs.

```sh
TERRAIN_BOUNDARY_URL="$URL" TERRAIN_PUBLICATION_PROFILE=1 \
  node_modules/.bin/playwright test -c playwright.terrain-boundary.config.ts \
  auger-worker --project balanced-desktop --project low-tablet --output "$OUT"
TERRAIN_BOUNDARY_URL="$URL" node_modules/.bin/playwright test \
  -c playwright.terrain-boundary.config.ts terrain-notification-layout \
  --project balanced-desktop --project low-tablet --output "$OUT_NOTICES"
```

## Release status

Combined-main TypeScript and all 36 focused regressions pass. A latest-main
gameplay replay passed notice placement, expiry, actual Bore, terrain textures
and exact excavation/ore/ground-spent reload. Normal publisher integration and
final HTTPS verification are pending;
no manual preview is claimed as production. This section will be closed with the
merged/served revisions and actual-host results.
