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

## Publication and actual-host validation

Ready c199a64 was integrated and served as
b3699ea94558bb2ab8a8521dd4dd9220ff87432c. The normal publisher passed TypeScript,
461 unit files / 3,229 tests with two existing skips, production build and its
Chromium touch install/worker/reload/Play/HUD/Perf checks. HTTPS entry
assets/index-CLuAJpun.js SHA-256
f0b58bc1d9752829d1ecb4e329f474dcd01fff8d9b6fb4c2501bba1d1935174a
matches the local published artifact. Excavation.worker-CkHUukAZ.js SHA-256
23bc1b5d02f5ab01301a9450206cf9016f3ac25bbccebd4fa1ac0a58c85a1918
is unchanged from the qualified worker-view release.

Eight actual HTTPS cases passed: first/repeat auger cuts, deep benches, unsupported
island settlement and notice expiry/Bore/reload, on both desktop and touch. The
before/after served identities were identical. All executed QA/config/fixture
module bytes were unchanged through the worktree's fast-forward to served main.
No personal browser profile or shared colony was used.

The shared-host performance samples remain imperfect:

| Public scenario | Main sync first / repeat ms | Main details first / repeat ms |
| --- | ---: | ---: |
| Balanced desktop | 32.9 / 12.8 | 1.0 / 1.3 |
| Low touch emulation | 176.7 / 20.8 | 2.0 / 2.7 |

Desktop windows retained 50–159 ms browser LongTasks; touch first retained a
392 ms task. These are not smoothness passes. In the touch first-cut CPU profile,
approximately 157.6 ms of getUniformLocation/getUniformBlockIndex samples are
under ExcavationService.sync → mesh.isReady → material.isReadyForSubMesh →
effect readiness → _fillEffectInformation. This identifies a remaining synchronous
shader-finalization boundary, rather than worker AO or falling-terrain computation.
The peak sync frame contains only 0.5 ms attachment / 4.6 ms mask upload / 0 ms
details. Driver-internal latency and other frame gaps remain unproven. Moving pure
AO to a worker does not move this WebGL context or its uniform queries off-thread.
The failed warmup experiment in BORING_AO.md is not included as a fix. Raw proof is
remaining-shader-boundary.json and public-zone-comparison.json beside the profiles.

## Visual integration correction

Inspection of the actual-host images found a blocker missed by the original
placement test: the newer Pioneer card overlapped the auger disclosure in portrait
and both disclosure and Bore in short landscape. Bore's landscape centre could
hit Refuel. No unintended debit was observed. A new public RED test preserved the
failure; earlier eight-case correctness results were not relabelled.

The coarse/narrow card now uses the existing guidance/field clearances in the left
lane, with bounded scroll height; Board/Refuel and their costs are unchanged.
Notices also reserve the ship panel through the existing coalesced obstacle list.
There is no additional setting, dismissal or confirmation.

The stronger test checks both orientations, actual disclosure taps, Bore centre
hit and accepted landscape removal, then portrait removal and exact reload.
Independent Astra review passes the default landed state in desktop, portrait and
landscape. Board is 97×46, Refuel 139×46 and touch tool/Bore targets are 44px high.
The notice stays 318×50 with a 44×44 close control. Text, three global navigation
peers and action counts are retained: disclosure one tap, Bore one tap, notice
zero inputs. A new layout system or extra modal would not help the player.
Long error/busy content combined with a full survey overlay was not newly
certified; that conditional limit is separate from the repaired default overlap.

The responsive correction passes TypeScript, all 22 notification-placement unit
cases and both source gameplay cases. It is included in the final served shader
release below; its final public desktop/touch cut-and-reload cases pass.

## Proven duplicate shader-key fix

Read-only effect/program instrumentation narrowed the first-cut cost further.
Native effects 37/57 and surface effects 55/58 had identical active macro sets;
only the insertion positions of LIGHT1 and POINTLIGHT1 differed around LIGHTCOUNT
and MAXLIGHTCOUNT. Babylon keys programs by the ordered define string. Initial
versus later lamp activation therefore produced redundant program identities.
Repeat cutting reused them; no per-cut material-lifetime eviction was demonstrated.

The TerrainBiome and SurfaceLighting plugins now declare the standard boolean
light-slot names before first preparation. False defaults emit no shader flags.
Babylon still selects the actual lights and counts. A public rebuild while dirty
includes dynamically prepared shadow/type fields. No global macro sorting,
serializer override, lamp/intensity change or additional light slot is involved.
Five slots cover existing four-to-five room-light growth; larger requested limits
are reserved up to sixteen. Later growth beyond the reserved schema and other
macro families are not universally canonicalized by this targeted fix.

| Structural diagnostic | Public b369 baseline | Candidate source |
| --- | ---: | ---: |
| New first-cut effect/program identities | 3 | 1 |
| Uniform-location lookups | 742 | 256 |
| Uniform-block lookups | 15 | 5 |
| Repeat new programs / lookups | 0 / 0 | 0 / 0 |

The remaining new program is the genuine volume variant. An unrelated generic
macro-order duplicate remains outside this fix. These counts come from the same
ordinary first/repeat engineering scenario; the public baseline is compiled and
the candidate diagnostic uses the source server. Instrumentation is not calibrated
timing. Both runs assert two accepted cuts, normal textures and exact reload.
The executed diagnostic and its hashes are archived outside Git; no API wrappers
are installed by the game.

The six real-Babylon regressions verify exact late/initial keys, off/on reuse,
unchanged four-light semantics, shadows and spotlights, four-to-five growth and
separation of truly different light/volume features. All fourteen combined
material tests and TypeScript pass. The new read-only browser cache oracle fails
on production's duplicate terrain programs and passes on candidate desktop and
touch; it runs outside the performance capture. Four source gameplay cases pass,
including the Pioneer fix. Independent source/evidence review passes.

The clean compiled candidate 85606a9f0a0bbb7ae33e9eecff6d67875776a7a9 passed
all nine visual/gameplay cases: Balanced desktop and Low touch auger/cache checks,
deep bench, falling island, notice/Pioneer rotation, plus High desktop auger.
All first/repeat terrain-cache records have zero targeted duplicates. Six terrain
textures are ready and exact excavation/depletion reload passes. Independent
compiled visual review passes; it found no new checkerboard, rectangular material
border, isolated spike or seam at the reviewed joins. The straight bench edge is
intentional geometry, not a patch boundary.

Candidate entry assets/index-C2s6tBwO.js SHA-256
ba65c26191ee1e36e130c75017c490e3c46379969b3b23e7d596fc04e3def51a
and its complete source/asset manifest are archived. Newer main changes are retained
through the normal merge. After integrating the newer Terr-C controls, TypeScript,
all fourteen material tests and the two latest-main touch cut/control/reload cases
pass again. Cold driver finalization of genuinely new variants remains possible;
none of these observations certifies physical iPad performance.

## Final verified release

Ready 9b6305ca5ce80ad27ccb2665c6382c12052c225b was integrated and served as
15a9d20b21d239ee23d29dfb6f886efe57c491c9 through the normal publisher. The combined
source retains newer solar/weather, Terr-C controls, Pioneer, shared-colony, map,
polar, geology and persistence changes. The publisher passed TypeScript,
474 files / 3,292 tests with two existing skips, production build and its compiled
Chromium touch install/worker/reload/Play/HUD/Perf check.

HTTPS entry assets/index--oNwfiIx.js SHA-256
1a0503a2f3f41b5144bc7c97e13c08c4139af80f8d7a6c8fe47209ffab3f0dad
matches the published artifact. The excavation worker remains byte-identical to
the worker-view release (SHA-256 23bc1b5d02f5ab01301a9450206cf9016f3ac25bbccebd4fa1ac0a58c85a1918).
The reviewed helper and notification sources are retained exactly.

Ten final actual-host cases pass on that same before/after HTTPS revision:

- Balanced desktop and Low touch first/repeat auger cuts across a patch corner,
  with zero targeted duplicate shader keys, ready non-debug textures and exact reload.
- Both deep saved benches and unsupported cross-sector island settling, including
  preserved excavation/depletion and no additional resource credit.
- Actual powered Terr-C shallow strokes, pause and exact work restoration in both
  desktop and touch.
- Both notice/nearby-Pioneer cases, including portrait/landscape disclosure,
  accepted landscape and portrait Bore, normal expiry and exact reload.

Independent review of representative public overlap/reload and touch controls
passes. Desktop and touch reload palettes report zero suspicious-red samples;
all six textures are ready. No new rectangular border or control interception is
visible in those reviewed states. Longer ship errors, combined full survey layout
and universal cave geometry remain outside that bounded visual acceptance.

The public cache RED, compiled/source GREEN, both publisher journals, exact
identities, source manifests and final acceptance are retained under the evidence
root above. See shader-acceptance.json and shader-public-final/. No personal player
profile or deposit was reset to obtain a pass. Engineering fixtures and shared-host
timing limits still apply. This release reduces avoidable CPU/compilation work; it
does not claim elimination of all cold driver stalls or physical-device certification.

The reproduction command uses the updated cache oracle, which intentionally
rejects the old duplicate-key build. Use the baseline revision's own tests when
collecting its original timing; keep that diagnostic distinct from the RED check.

### Subsequent shared-HUD integration

The newer automation HUD is retained in served revision
d912ec5473c152f8b4325fe8b42699711bcae58c. Pioneer now participates in the shared
scrollable action dock rather than the earlier fixed left lane; the earlier layout
captures remain historical evidence. The shader helper, both plugin hooks,
excavation worker and coalesced notification implementation remain unchanged.

Four additional actual-HTTPS desktop/touch cases pass on that same before/after
revision: first/repeat corner cuts, zero targeted duplicate shader keys, ready
textures, exact excavation/depletion reload, and notice/Pioneer interaction through
portrait/landscape rotation with accepted Bore actions. This focused follow-up does
not relabel the earlier ten-case deep-cave/Terr-C/falling-island suite as a new run.
Lower ship actions require scrolling in short landscape; this boring test checks
non-interception, not their full scroll recovery. That path has its separate shared
dock regression. Entry assets/index-CAKCbUP1.js SHA-256
ca46003fd2524c096fe03425bedb729d83e87cc75a0af1becca0879639bf6423
matches the live artifact. Evidence is in shader-current-hud/ and
hud-public-before.json / hud-public-after.json under the same evidence root.
Independent review passes the bounded boring integration, retaining the explicit
landscape scroll requirement and separate ship-recovery coverage limit.
