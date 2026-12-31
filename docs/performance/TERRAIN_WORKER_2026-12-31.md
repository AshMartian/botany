# Excavation responsiveness and irregular cuts

The supplied report records a 1,349.9 ms frame gap and a 1,365 ms browser LongTask.
The same frame reports 10.2 ms scene CPU, 9.1 ms GPU and no pending terrain chunks.
It contains no excavation phase timings, call stack or build identity. It proves a
main-thread stall; it does not identify the exact callback in that player session.

## Five whys and controlled reproduction

1. Augering froze because a main-thread task prevented another visible frame.
2. Auger and Terr-C cut callbacks ran subtraction, support and material accounting
   synchronously inside the inventory transaction. A Promise around the transaction
   did not move its callback to another thread.
3. Every accepted cut checked connected components. Detached candidates expanded
   to the connected edited neighborhood, then unioned and decomposed its solids.
4. Landing calculation and mass-conservation replay added more work. Scene restore
   could repeat support analysis for already-settled geometry, including after a save.
5. The old report timed scene terrain updates but not these between-frame phases.
   The previous tests established mass and replay behavior, not browser responsiveness.

Astra independently ran matching Node/WASM and compiled Chromium fixtures. For a
16-sector island, the initial browser comparison measured approximately 127 ms
synchronous calculation and a 134 ms heartbeat gap. The same input on a worker
used approximately 141 ms CPU while main-thread intervals stayed around 4 ms and
RAF gaps around 17 ms. All paired outputs matched. A separate 64-sector supplement
measured 639–668 ms synchronous work versus 646–706 ms worker CPU, with main-thread
interval gaps at most 4.2 ms and RAF gaps at most 16.9 ms during the worker request.

These are shared-host structural responsiveness diagnostics, not calibrated
throughput, gameplay FPS or physical iPad results. The 64-sector run explicitly
occurred alongside build/unit work. Its inputs are synthetic saved workfaces,
not the player's unavailable save. Legacy radius-1.5 fixtures isolate support;
new rough-profile measurements are recorded separately.

## Implementation

One bounded module worker owns solid subtraction, mineral/root measurement,
connected support settlement, legacy support repair and CSG mesh reconstruction.
At most four jobs can be active/queued and twelve prepared results retained.
Failures/timeouts retain existing geometry and stock; there is no browser fallback
that repeats expensive WASM on the interaction thread. Scene disposal terminates
its worker and rejects pending work. Retry after transient failure is bounded.

Only the relevant connected component, at most 128 sectors, is serialized. Distant
cave histories and machine ledgers stay out of the payload. Geometry, native-height
snapshots, protected supports, mineral/root regions and registered foreign voids
identify a prepared cut. Manual remainder also participates in manual-cut identity;
unrelated remote counters do not invalidate local support work.

A synchronous inventory transaction consumes only a matching prepared result,
rechecks equipment/chart/cooldown, validates the fully merged excavation and
commits terrain, finite depletion and grants together. Global ordinals, rubble,
remote patches and counters retain their authoritative current values. Prepared
cut results are consumed once so a failed save cannot reuse a mutated award.
Terr-C and ore drills retain completed cycle progress during worker preparation.
TBM guidance treats preparation as transient terrain unavailability.

Existing geometry/colliders remain until the complete replacement batch is ready.
Native masks, cavity meshes and collision change together. GPU attachment,
normal stitching and AO/rim presentation still execute on the main thread after
geometry arrives; `excavation.sync` and `excavation.details` expose those remaining
costs. This is not per-vertex terrain morphing or general rigid-body fracture.
The existing conserved falls and their ballistic presentation are retained.

New auger/Terr-C cuts persist `rough-v1`: smooth inward radial variation with a
minimum 82% core and the original outer bound. The backhoe overlap proof uses
that minimum core. Geometry derives from explicit saved numeric coordinates,
axis and radius, independent of object key order, engine origin or wall time.
Legacy cuts without the field remain exact original spheres/cylinders. Reload
never retroactively roughens an old cave or refills a deposit.

## Bugs found by validation

The compiled cross-sector gravity case exposed a genuine reload defect: selecting
a different sector seed changed the union's local origin/operand order, causing
an already-settled fragment to fall another approximately one metre. A canonical
numeric sector order now fixes the union basis. The exact fractional-grid fixture
is retained in the unit suite, including cold caches, all seeds and reversed save
key order. No reload or support tolerance was loosened.

The user also reported a red/black ground checkerboard. All six live Mars JPEGs
returned matching bytes; decoded assets contain no such pattern. Fresh live
Play → atlas → return and candidate desktop/touch cuts did not reproduce it.
The cause therefore remains unverified, not attributed to a network miss.
New daylight visual checks combine actual terrain-ray pixel sampling, material
plugin/debug state and texture readiness. The palette oracle rejects the supplied
screenshot (29.4% strongly red samples) and accepts the normal candidate capture
(0%). It is scoped to daylight Mars fixtures, not a universal night/biome color rule.
Performance exports now retain worker phase totals separately from main-thread
CPU and report terrain asset readiness/failures.

## Reproduce and validation

Run `node scripts/qa/terrain-worker-benchmark.mjs --root=<task> --out=<new-folder>`.
Use `--counts=64 --samples=1` for the declared large-component supplement, and
`--rough=true` for the separate rough-v1 radius-1.8 undercut fixture. Each pair
uses identical payloads, verifies mass/save/legacy balances and records source,
WASM, compiled artifact, renderer and raw heartbeat identity. No existing evidence
folder is overwritten.

Desktop/touch gameplay uses `playwright.terrain-boundary.config.ts`; high-quality
DPR-2/supersampled auger validation uses its `high-desktop` project. Seeded RAW,
tools and legacy cave fixtures are engineering setup; actual input, worker,
terrain picking/collision, depletion, travel and reload are compiled gameplay.
The final combined source merges local main `6a2455bd` (including current recovery,
refining and playtesting changes). Type checking and 119 focused unit regressions
pass; two pre-existing skips remain. The earlier full diagnostic run retained two
OrePersistence failures because its mock lacked the new preparation API; that
mock is corrected and all five persistence cases subsequently pass. The ordinary
local publisher subsequently passed the fresh full combined archive suite: **447 files / 3,114 tests passed**, with the same two existing skips.

Desktop keyboard testing exposed a QA-only race: opening Performance clears the
world target, and its DOM closure can precede the next rendered ray. Programmatic
radius adjustment can also retain text/slider focus. The harness now restores an
always-enabled keyboard-eligible trigger and waits two actual render frames before
sending F. Both first/repeat F must produce exactly two cut IDs; click success is
not substituted for keyboard acceptance. Earlier failed attempts remain retained.

The final rendered evidence is stored outside Git under
`Terraform-Together-worktrees/.qa-evidence/terrain-async-cuts-r2/`:
`critical-final-r2-07` covers desktop/touch deep caves, actual powered backhoe
strokes, falling-terrain migration, normal material and exact reload;
`auger-keyboard-r2-08` covers balanced and high/DPR-2 first/repeat F, overlapping
rough cuts and exact save/finite-ledger reload. Low-quality touch auger acceptance
is recorded in the former run. That run retains its earlier desktop input failure;
the separate corrected keyboard replay is the acceptance record.

Nine unique current-runtime browser cases now pass across balanced desktop,
low-quality touch and high-quality DPR-2 desktop. These comprise three auger
first/repeat and reload cases, two deep-cave cases, two powered backhoe cases and
two gravity/reload cases. The eight-case R2-07 run retains its one pre-fix desktop
QA failure; R2-08 supplies the two clean keyboard replays, rather than rewriting
that failed run. Runtime source is frozen `3e5462ff`; the combined-main preparation
checks above are recorded separately.

Independent Astra review found no additional runtime blocker in the frozen
terrain source. Final bounded review is **Pass** after the corrected first/repeat
keyboard replay. The publication record below identifies the actual served
artifact. No physical iPad performance claim is made.

## Remaining cost and incident limits

The cold compiled-game captures still contain approximately 98–119 ms auger
publication and 94–155 ms gravity publication, including 33–94 ms AO/rim work.
Warm touch publication was approximately 49 ms. Shared-host cold captures also
retain much larger frame gaps; these are not removed or used as calibrated
performance acceptance. Off-thread solid computation is a bounded improvement,
not evidence that all visible stalls are eliminated. First-use shader compilation,
GPU upload, normal stitching and detail generation still require profiling.
Worker phase totals in Perf are scene-lifetime diagnostics, not render CPU or a
capture-only latency total. The original 1,365 ms task and transient checkerboard
remain unattributed without their affected browser context or stack trace.

## Published milestone

The ordinary publisher integrated and served `37c1acee752e45e016103f017832786a50c45fb1`
at [the 4175 play URL](https://ashbox.tailb01c12.ts.net:4175/). Type checking, the
full archive suite, production compilation and compiled Chromium touch/install/
reload/HUD/Perf smoke all passed. HTTPS build-info reports that revision with
`dirty:false`. Downloaded `assets/index-Bh8kCvoZ.js` matches the qualified local
release exactly: SHA-256
`1f847cf0f6edc84af1f400f0ee66036d7166d1ac5b61311636583d9cf9254c33`.

Post-promotion public-host checks passed **4/4**: first/repeat auger cuts and
exact reload on desktop and touch, plus conserved falling-terrain repair/reload
on both. The visible-ground palette, six texture readiness checks, saved cuts,
finite ledgers and settled geometry passed. Evidence is retained in the external
`live-critical-r3-01` directory and final acceptance JSON. These remain isolated
engineering fixtures, not a physical iPad or paid progression claim. The served
worker is byte-identical to the reviewed R2 worker (SHA-256
`d01db4e70facdedfcf71d144ef7e4ff2b591da63b5f743cfbe815ce0c25a578a`).
No personal browser save was accessed or modified. The
4174 game, lake and unrelated previews were preserved. Existing open sessions
need an update/reload to execute the worker build.
