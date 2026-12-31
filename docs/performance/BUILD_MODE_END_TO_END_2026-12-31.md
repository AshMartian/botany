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
fixes. These are repeat-work measurements, not inferred device-speed claims.
The catalog test also checks that `Iron: 1` plus `iron: 1` requires two units,
rather than approving the aliases independently.

The gallery zones measure synchronous CPU submission and model-bound fitting.
They do not include asynchronous asset waits or GPU completion. Scene counters
in the report describe the world renderer; the gallery has its own context.
Nested zones overlap and must not be added together as frame time.

## Remaining work, ranked for investigation

| Priority | Path and observed implementation | Next falsifiable check |
| --- | --- | --- |
| 1 | `BuildingPlacementService.updatePlacement` revalidates the world each frame, including stationary previews. Validation reaches excavation, structures, road barriers and conveyor layouts. | Capture `build.placement` on the physical iPad with a stationary ghost, then with roads/conveyors nearby. Compare calls and maxima. If dominant, use world revisions or spatial indices with explicit invalidation; position-only caching would miss moving players, terrain edits and shared mutations. |
| 2 | `DroneControls.touchMove` applies pan, zoom and orbit for each contact update. Each operation updates the construction camera and can resample its terrain anchor. | Compare a two-finger pan/pinch/twist with ordinary dragging using `build.camera`. Investigate batching a complete gesture update while preserving anchor, pointer-crossing and cancellation semantics. |
| 3 | Catalog gallery startup creates a separate WebGL context. Model fitting scans vertices after asynchronous model creation. Baseline drone-entry CPU samples include substantial `getContext` work. The gallery already shares one context, limits visible cards and budgets rendering. | Compare cold and reopened catalogs on iPad, with `build.gallery` and `build.gallery.fit` alongside frame gaps. Any reuse must have a bounded memory budget and preserve disposal; an unbounded thumbnail cache could trade hitches for memory pressure. |
| 4 | `ConstructionView.showReach` disposes/rebuilds a line system and makes 192 terrain samples per invocation. Route `draw` disposes/rebuilds tube geometry. | Record allocations and terrain sampling while walking the operator and dragging long routes. Reuse geometry only after proving unchanged topology and terrain invalidation. |
| 5 | `WorldBuild.vue` combines many computed projections, quotes and callouts. Baseline captures show catalog funding work continuing while its panel is hidden. | After removing duplicate supply scans, profile remaining recomputations during a stationary preview. Suspend only demonstrably unnecessary hidden presentation work; the next opened view must immediately reflect current stock. |
| 6 | Existing QA's `qa.place` helper uses mouse input for ground placement even in touch contexts. Some source UI fixtures require dynamic source imports and cannot directly target a compiled artifact. | The audit scenario uses actual touchscreen taps for card selection, Build and ground placement, and CDP contact input for gestures. Keep source-fixture coverage distinct from compiled touch acceptance. |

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
was reproduced (exit 130 and 241); they are not validation passes. Final full-suite,
compiled candidate, independent UI review and publication results are recorded
below when complete. Raw captures, copied scenarios, provenance,
logs, failed trials and save exports live outside commits under
`/mnt/sammy/code/Terraform-Together-artifacts/build-mode-performance-audit-20261231`.
