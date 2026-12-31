# Build-mode CPU audit, 31 December 2026

The reported symptom is occasional build-mode lag on iPad after the save-worker
changes. This audit follows walking → drone entry → catalog → preview creation →
stationary preview → rotation → dragging → camera gestures → paid construction →
inspection → walking → reload. It identifies repeated CPU work independently of
autosave. It does not establish that every iPad hitch has the same cause.

## Confirmed and corrected

| Finding | Evidence before | Change and correctness boundary |
| --- | --- | --- |
| Catalog rediscovers local supplies for individual cards | A real-store component test observed 39 supply discoveries in one render. The existing snapshot already held the available stock. | Share the live snapshot across cards and normalize each cost against it. The regression bounds discovery to at most five calls, including adjacent catalog consumers. Changing stock and disabling storage still update funding. Payment retains its authoritative transaction path. |
| Display-name lookup repeatedly expands the recipe registry | Resolving `Power Core` expanded current recipe outputs 33 times. Compiled CPU samples also put recipe-output discovery among the busiest build functions. | Resolve against one current item-ID list. A request-local name map shares lookups within one catalog recomputation. No cross-update cache: retirement and re-registration remain visible. Case-insensitive IDs/display names, aliases and invalid cost validation retain their semantics. |
| Spatial stock can outlive the operator position | Two additional RED checks reproduced stale funding after nonreactive position changes and catalog reopen. Independent review identified the same failure route. | Take the snapshot inside each cards recomputation. Reopen and the existing WorldBuild operator-position signal refresh visible budgets; hidden cards do not subscribe to movement. No new poller is added. |
| Build-specific CPU attribution is absent | The baseline capture reports movement, camera occlusion, terrain and simulation timings, without distinguishing build work. | Existing Perf captures now include `build.catalog`, `build.gallery`, `build.gallery.fit`, `build.placement`, `build.camera` and `build.earthworks`. Recording is opt-in through the existing service. |

The isolated RED tests failed on operation counts, before their corresponding
fixes. During validation, local main integrated an independent audit with the
same lookup repair. The combined candidate retains main’s single
`resolveProductionMaterial` implementation; this branch adds catalog batching,
spatial freshness, timing attribution and supporting regressions. These are
repeat-work measurements, not inferred device-speed claims.
The catalog test also checks that `Iron: 1` plus `iron: 1` requires two units,
rather than approving the aliases independently.

The gallery zones measure synchronous CPU submission and model-bound fitting.
They do not include asynchronous asset waits or GPU completion. Scene counters
in the report describe the world renderer; the gallery has its own context.
Nested zones overlap and must not be added together as frame time.

## What the new timings show

The clean compiled candidate is `1b1d07a63c22d77d228df661a00a7f1b86a75fc3`.
The complete extended baseline `build-perf-baseline-compiled-touch-16-05` and
candidate `build-perf-candidate-compiled-touch-16-01` both passed their paid
construction, correction and reload checks. The candidate also proved positive
call counts for all five required build timing categories.

| Candidate phase / zone | Mean synchronous time | Maximum | Calls |
| --- | ---: | ---: | ---: |
| Drone entry / gallery | 25.11 ms | 137.10 ms | 63 |
| Open catalog / gallery | 15.07 ms | 99.90 ms | 106 |
| Open catalog / catalog computation | 6.18 ms | 8.60 ms | 11 |
| Still preview / placement | 0.23 ms | 0.70 ms | 112 |
| Two-contact gesture / camera | 0.028 ms | 0.30 ms | 126 |
| Create preview / earthworks | 2.20 ms | 2.20 ms | 1 |

Gallery rendering is the strongest remaining build-entry candidate in this
fixture. Placement validation did not dominate these 16 storage sites; the
road/conveyor scaling concern still needs a representative mature-colony trial.
Catalog recomputation also remains visible while the catalog is hidden. These
are elapsed synchronous zones, including scheduling/driver effects, on a busy
lab host. Other host jobs and this task’s verification ran concurrently. They
are diagnostic attribution, not an iPad FPS or calibrated speedup result.

Root reviewed candidate catalog, valid preview, shortage/out-of-range preview,
paid oblique, ground return and reloaded inspector images. The shortage preview
has both missing Wire and an out-of-range point, so its disabled Build button
does not independently prove a geometry-valid funding-only rejection. The
compiled desktop trial also passed and shows a geometry-valid
Pylon preview labelled “Need 3 Wire,” with Plan available and Build disabled.
Stock normalization and live funding have separate real-store regression coverage.

## Remaining work, ranked for investigation

| Priority | Path and observed implementation | Next falsifiable check |
| --- | --- | --- |
| 1 | Catalog gallery startup creates a separate WebGL context. Model fitting scans vertices after asynchronous model creation. Baseline drone-entry CPU samples include substantial `getContext` work. The gallery already shares one context, limits visible cards and budgets rendering. | Compare cold and reopened catalogs on iPad, with `build.gallery` and `build.gallery.fit` alongside frame gaps. Any reuse must have a bounded memory budget and preserve disposal; an unbounded thumbnail cache could trade hitches for memory pressure. |
| 2 | `WorldBuild.vue` combines many computed projections, quotes and callouts. Baseline captures show catalog funding work continuing while its panel is hidden. | After removing duplicate supply scans, profile remaining recomputations during a stationary preview. Suspend only demonstrably unnecessary hidden presentation work; the next opened view must immediately reflect current stock. |
| 3 | `BuildingPlacementService.updatePlacement` revalidates the world each frame, including stationary previews. Validation reaches excavation, structures, road barriers and conveyor layouts. | Capture `build.placement` on the physical iPad with a stationary ghost, then with roads/conveyors nearby. Compare calls and maxima. If dominant, use world revisions or spatial indices with explicit invalidation; position-only caching would miss moving players, terrain edits and shared mutations. |
| 4 | `ConstructionView.showReach` disposes/rebuilds a line system and makes 192 terrain samples per invocation. Route `draw` disposes/rebuilds tube geometry. | Record allocations and terrain sampling while walking the operator and dragging long routes. Reuse geometry only after proving unchanged topology and terrain invalidation. |
| 5 | `DroneControls.touchMove` applies pan, zoom and orbit for each contact update. Each operation updates the construction camera and can resample its terrain anchor. | Compare a two-finger pan/pinch/twist with ordinary dragging using `build.camera`. Investigate batching a complete gesture update while preserving anchor, pointer-crossing and cancellation semantics. |
| 6 | Existing QA's `qa.place` helper uses mouse input for ground placement even in touch contexts. Some source UI fixtures require dynamic source imports and cannot directly target a compiled artifact. | The audit scenario uses actual touchscreen taps for card selection, Build and ground placement, and CDP contact input for gestures. Keep source-fixture coverage distinct from compiled touch acceptance. |
| 7 | The baseline debug fixture helper builds IDs from milliseconds plus only 1,000 random suffixes. Compiled trial `touch-16-04` failed during rapid fixture setup with a duplicate-save-key rejection. | Replace this fixture-only ID scheme with a collision-resistant unique ID in a separate focused repair. Keep the failed setup excluded from gameplay/performance results; the persistence layer correctly rejected the duplicate. |

These are code-supported candidates, not established physical-device bottlenecks.
No validity cache, world-geometry shortcut or simulation timing change is included.

## Reproduction and evidence limits

Baseline source is local main `9e20d763be497bc416a10071e5a21d985c478ba4`.
The immutable clean compiled baseline identifies itself as
`01dd41083b1498f55e4ea7b289eb0db355c682ca`; all production inputs were checked
equal to the baseline source. The attestation is retained with the evidence.

The prepared fixture is at 16.875° N, 106.875° W, with 16 empty Storage Zones,
8 m grid spacing and varied 45° rotations, plus 20 Iron and 1,000 Regolith in the
pack. Fixture setup bypasses funding and layout validation. Subsequent paid
construction, rotation, input, inspection and reload use normal game controls.
This is a feature/performance investigation, not a fresh-save strategy result.

Root owns gameplay QA. The baseline `build-perf-baseline-compiled-touch-16-02`
completed paid placement, real touch input, oblique inspection, ground return and
reload, with the same durable building and payment receipt. Reviewed images show
the new Storage Zone grounded and separated from its neighbours; the inspector
and ground view remain usable. The overview frames part of the prepared grid,
not all 16 structures simultaneously.

`build-perf-baseline-compiled-touch-16-03` additionally captured a real two-contact
gesture, but its later unfunded-preview check incorrectly waited for valid
geometry at the post-gesture cursor and timed out. It remains a failed trial;
its completed phase measurements are diagnostic only. Earlier setup failures
(temporary-cache quota/permissions, Chromium socket path, source-host startup)
and a hidden-card-action failure are also retained, not counted as passes.

Hardware Chromium here reports an AMD integrated GPU, with other host workloads
active. The touch viewport is resized to 1194 × 834 CSS pixels for the tablet
workflow; this is emulation, not iPad Safari. CPU samples, inclusive method times,
long tasks and thread-clock deltas are retained. Neither wall time nor FPS from
this host establishes an iPad speedup. Use the new Perf zones in an on-device
capture to attribute the remaining lag.

## Player task and interaction review

The immediate decision is which affordable structure to place. The next outcome
is a valid, oriented, paid site in the visible world. Card selection earns its
step by revealing cost on touch; Build arms a reversible preview; ground input
chooses the site; Place commits the spend. Rotation is optional. These inputs and
all layouts are unchanged by the optimization. There is no additional setting,
Save or Apply step.

From an open touch catalog, the measured baseline sequence is card tap → Build
tap → ground tap → optional Rotate tap → Place tap. Opening construction and
returning with Done are separate navigation. The audit also performs one-finger
dragging and an eight-move, two-contact gesture; waits and screenshots are
diagnostic overhead. A new paid Storage Zone records 2 Iron and 2 Regolith once.
Headless relocation/durability tests are separate evidence from played controls.

## Validation record

Focused material/catalog tests passed (56 tests across eight files). After adding
timings, nine relevant files passed (33 tests), covering gallery lifecycle,
placement durability/relocation/rotation and performance capture. TypeScript
caught a nullable chunk-ID capture in the timing callback; capturing the narrowed
ID before the callback corrected it, and the subsequent type check passed.

A spatial-freshness correction then passed 32 tests across eight files. The
first full-suite and compiled build were stopped as superseded when that issue
was reproduced (exit 130 and 241); they are not validation passes. A subsequent
validation was superseded by integration of the visual audit. The default-temp
full-suite attempt hit quota before executing tests; a mounted-path retry hit a
five-second test deadline on this busy host. These logs remain failures or
interruptions. The final suite uses the exact committed candidate export and a
private temporary directory, with 45-second test and 60-second hook deadlines.
Final full-suite,
compiled candidate, independent UI review and publication results are recorded
below when complete. Raw captures, copied scenarios, provenance,
logs, failed trials and save exports live outside commits under
`/mnt/sammy/code/Terraform-Together-artifacts/build-mode-performance-audit-20261231`.

The source construction-loop fixture initially remained on the Pioneer landing
atlas while waiting for a catalog card. Its setup now calls the existing
`seedLegacyTerrainLocation` helper, matching the catalog fixtures, and explicitly
labels the saved-location assistance. Its desktop run completed paid construction,
undo/redo, Move/cancel, repeat placement and use of the Replicator. This is
prepared-fixture acceptance, not a fresh Pioneer mission result.

All five source UI projects completed after the explicit saved-location setup:
desktop and 390 × 844 touch construction loops, and catalog journeys at
1280 × 820, 344 × 740 touch and 844 × 390 touch. Root reviewed preview, receipt,
management, portrait/landscape history and catalog images with their DOM inventory
files. The loops assert paid construction, undo/redo, Move/cancel, repeat,
production and input counts. These are source-fixture results; compiled reload
and timing evidence is separate.

The compiled desktop trial `build-perf-candidate-compiled-desktop-16-01` passed
at 1280 × 800 against the same clean candidate. Root reviewed its overview,
catalog, funding-only rejection, paid oblique and reloaded inspector. Both
compiled candidate runs retain payment/history/cancel/repeat assertions and
positive Perf-zone checks. No page errors or developer mutations occurred.
The production build passed; its 19-minute packaging duration is a tooling/host
measurement, not client frame time. A short build CPU profile was dominated by
Vite pattern matching and is retained separately from the gameplay profiles.

The full-suite run encountered three failures while this host was contended:
a 90-second excavation-test deadline and two asynchronous MachineSDK UI waits.
Without changing production code or test assertions, the entire MachineSDK file
passed all 10 tests in isolation, and the excavation case passed in 62.8 seconds
within its original 90-second bound. The full-suite failure record is retained;
these retries do not turn the original run into a pass. Final publisher
validation is reported separately.

Latest local main `3ebc8cd0` was merged before submission. Its incoming local
player tooling/docs do not change the tested production inputs; an explicit Git
diff against the compiled candidate was empty for the game, public assets,
package manifests and build configuration.

Independent UI review by `audit_build_performance` returned **Pass** for the
reviewed candidate. The reviewer verified the corrected spatial freshness,
unchanged interaction counts, source/compiled payment and recovery evidence,
and visual inventories for catalog, preview/receipt and inspector/history.
Pre-existing category/Build & Craft Hub density is separate debt. Physical
Safari, dense-road/conveyor performance, and the expanded Perf table’s rendered
layout remain unverified; the timing data itself is verified in the reports.

The completed local full-suite run collected 505 files / 3,750 tests: 503 files
passed; three tests failed across two files; 3,745 tests passed and two were
already skipped. All three failed cases passed the unchanged isolated retries
noted above. The local run’s original exit status remains failure. Publisher
validation, integration and served identity are the final release gate.


After the first submission, local main published lighting/crafting changes and
autonomous mine support. Both were merged without conflicts, retaining the
common BuildAction component, Floodlight catalog entry, mine preview/return
handling and this audit’s live-budget and timing changes. The combined source
candidate is `75845f38dcd2218c0c0bdf05eeeea48176d22623` (main `fa8152e3`).
Its TypeScript check and 48 focused tests across 11 files passed.

The lighting integration exposed an outdated catalog fixture: its exact first
seven entries omitted the new Floodlight. The fixture now checks the exact first
eight entries including Floodlight between Power Pylon and Powerpack, retaining
all other ordering and duplicate checks. The three original expectation failures
are retained separately. Earlier compiled timing results remain tied to the
explicitly identified `1b1d07a6` build; final served-revision gameplay is verified
separately after publication.


All five source UI projects passed again on the integrated `75845f38` candidate
(5.1 minutes), including the corrected catalog order. Independent follow-up
review returned **Pass** for that integrated UI diff. The reviewer checked native
button forwarding and actual commands, measured 44 px action heights with no
center-hit misses, and confirmed unchanged input counts and visible placement
feedback. No acceptance of unrelated mine/lighting strategies is implied.

The final publisher outcome and actual served-revision replay are retained in
`release-verification.json` beside the other archived evidence. Earlier failures,
retries and source identities remain separate records.
