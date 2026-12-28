# Excavator support and fine-cut release — December 28, 2026

Work started from local main `66b6509` in `/mnt/sammy/code/Terraform-Together-worktrees/excavator-supported-cuts`. The canonical checkout and `/home/ash/Terraform-Together` symlink resolve to `/mnt/sammy/code/Terraform-Together`. Publication uses the ready-commit local-main pipeline on HTTPS 4175; 4174 and independent previews are not deployment targets.

## Workface and existing implementation

The linked-worktree audit is retained in `test-results/excavator-supported-cuts/worktree-audit.json`. The ten linked trees present at audit time have the same committed quarry controller, except this candidate. Main already contains the earlier articulated bucket, overlapping benches and per-draw terrain material binding. This release builds on those fixes instead of bringing back the older sphere-grid quarry.

The new `bucket-v2` profile uses a 0.65 m radius and a 1.1 m drag. Centers are 0.85 m apart across the workface and 0.9 m along the drag. The first pass cuts 0.15 m; later benches descend in 0.35 m steps, reaching at most 6 m subject to the complete 9.75 m tool envelope. The transverse/vertical corner distance is `hypot(0.425, 0.175)`, below the radius. Each powered five-second cycle accepts at most one new stroke. The 216-candidate profile fits below the existing 256-cut sector limit. No cut/save limits were raised to accommodate the finer work.

Old `bucket-v1` cursors and cut IDs remain intact. The v2 cursor distinguishes workface, heading and chart; it does not refill finite reserves. Fractional loose material retains the original four cubic metres per regolith item. Existing hand/shovel collection, ore drilling, saved native topography and polar/map transforms retain their own contracts.

## Gravity and save migration

The solid kernel detects disconnected positive-volume bodies after a cut. Enclosed air shells are not treated as rocks. A cheap topology gate avoids assembling a neighborhood for an ordinary connected cut. When needed, adjoining edited sectors in the same chart are joined before checking support: an artificial sector partition cannot hold up a floating island. Bedrock floors and the boundary with intact, unedited ground remain support.

Detached bodies drop vertically to first contact with the actual triangle surface. The contact calculation clips projected triangle pairs and evaluates their planes; it does not use bilinear terrain heights. Spatial bins limit candidate pairs. Bodies are processed from low to high so later falling pieces can land on earlier ones. Protected foundation columns remain part of the solid.

A fall is persisted as a closed local mesh, chart-local origin, drop and cut ordinal. Replay subtracts the original body and adds the landed shape, clipped into the original terrain sectors. Original cut records and topography are retained. The operation checks mass conservation before commit. Falling grants no resource, XP, output, or removed-volume credit. Subsequent mining removes the actual landed solid. Mineral attribution follows the carried material while finite ore capacities and spent counters retain their existing authority.

Old visible caves receive the same stabilization through the normal production/inventory save transaction. A stale signature cannot overwrite a newer cut; a failed save retains the old ledger and reports a retryable status. The migration changes no ground capacities, spent reserves, items, output counters, or fractional credit. Reload reconstructs the settled collision surface directly.

The solver models a rigid vertical fall, not fracture strength, angular tumbling or a general rigid-body simulation. Attached cantilevers are still connected rock. Support neighborhoods are bounded at 128 sectors; one operation allows at most 32 detached bodies, with additional bounded geometry and save-history limits. An operation exceeding those limits refuses before publishing a cut or reward, rather than discarding old excavation records.

## Motion, cave joins and rendering cost

Detached bodies have a bounded Mars-gravity render animation and are released at impact, rebase or scene disposal. Initial load and chart travel do not replay historical falls. At most 32 transient meshes exist at once. Settled CSG is the collision/save authority from commit; visual bodies cannot be mined for a second reward. This keeps the geometry transaction atomic while the brief fall is shown. Boolean topology is not morphed between incompatible meshes.

The CSG kernel continues to use closed sector columns. Their artificial side and bottom partitions are excluded from visible/pickable/shadow geometry. Actual cavity surfaces and the native top-normal interpolant remain. This removes rectangular internal walls from the shadow pass without hiding joins with fog or changing terrain material coordinates.

## Verification and evidence

Evidence is retained under `test-results/excavator-supported-cuts/` in the worktree. `acceptance.json` binds checks to source bytes. The focused tests cover cross-sector collapse, mass conservation, mineral identity after falling, no duplicate removal after reload, legacy IDs/balances, all three chart frames, foundation/roof support, malformed fall records, real IndexedDB migration, gravity cadence and scene cleanup. The full-depth engineering stress fixture completed 216 candidates with at most 214 cuts in one sector, 65.310227 m³ of measured removal and 16 regolith; the original 360-item reserve capacity remained unchanged.

Desktop and touch-emulated browser fixtures exercise powered strokes, actual arm motion, the current inspector's pause action and exact reload. Rendering fixtures inspect sector/chunk joins with fog disabled and a long streaming horizon at close and drone heights against original native triangles. A separate real-WASM source fixture undercuts a cross-sector island, observes its fall and settled mesh, then reloads the exact ledger. These are seeded engineering fixtures, not a paid progression run. Their geometry, save and resource assertions remain separate from visual review.

Browser cut timings and RAF samples are explicitly uncalibrated and may overlap other host jobs. Unit stress timings are CPU diagnostics, not game frame-rate guarantees. No physical iPad or Safari performance result is inferred from Chromium touch emulation. Failed preliminary runs, including the obsolete Power Off test selector, atmospheric concealment in the old visual fixture and initial cold-reload timeouts, are retained separately from final checks. Publication identity and final gate counts are recorded in the evidence acceptance/publication files and reported with the served revision.

### Performance observations

The final unit stress pass completed its 216-candidate workface in about 1.06 seconds on this host (including ordinary bookkeeping), rather than running geometry on every render frame. This is not an in-game FPS measurement. The instrumented touch-emulated cross-sector island cut returned in 125.4 ms during concurrent browser, unit and publisher work. Its observation recorded a 563.3 ms maximum RAF interval and 249.5 ms p95; those are retained as uncalibrated stalls, not reclassified as smooth performance. The cost of large topology changes remains synchronous, and a worker-based preview/commit queue is a future performance improvement. The bounded fall animation avoids per-frame Boolean rebuilding but does not eliminate that initial cost. No calibrated speedup or iPad performance acceptance is claimed.

### Gate closure

The broad local suite passed 2,101 tests with two existing opt-in skips. After the idle-loop correction, all 76 focused tests pass with the same two skips, and types/scoped lint pass (lint retains warnings). The idle regression failed with 60 serializations over 60 unchanged frames before the correction and passes with zero afterward. All ten desktop/touch browser scenarios are verified: eight primary passes plus two serial desktop cold-reload rechecks with the larger functional budget. The initial timeouts remain failed in their original report. The final local-main publisher runs the combined commit's full validation again before promotion.

The last render optimization moves restoration behind existing ledger/chunk/origin change detection and avoids empty animation-array work. It changes no geometry, accounting or persisted fields. The recorded 123–125 ms cut observations and long concurrent RAF gaps precede that optimization; they are not an accepted before/after performance comparison.
