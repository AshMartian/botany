# Visual and responsiveness audit · 31 December 2026

The audit starts from public/local main `0d5fd975`. One gameplay owner operates two retained prepared conveyor colonies; Astra independently reviews the images. This is not a fresh-save strategy trial. Raw reports, failures, exact continuations, source closures and media are retained under `playtest-results/visual-performance-20261231` and `playtest-results/colony/visual-performance-*`; player saves, screenshots and build outputs are not committed.

## Player decisions and repairs

| Decision and next outcome | Observed blocker | Repair and input tradeoff |
| --- | --- | --- |
| Locate the player before choosing a destination | Two differently named controls call the same recenter operation. | One **Locate player** control; one input before/after. **Return** still closes the atlas. No movement or waypoint replacement. |
| Plan hypothetical water while inspecting the colony | Permanently expanded settings and prose push the network below the fold. | Reuse **Planning water** disclosure; one extra input only when wanted. Keep risk outside, shorten the persistent hint, remove the slogan. No Save/Apply. |
| Find the correct machine for a component | `automationOnly` parts appear as portable crafts claiming pack output. | Exclude them from manual crafting, retain ingredient routes with station/bay and buffer advice; no manual Craft. Ingredient and Back inputs unchanged. |
| Browse crafts on touch | Recipe book is 422 × 19 px; tiles are 118 px tall. | Content-sized 44 px **Book** in the search row, 92 px tiles/40 px art/two-line captions, 44 px actions. No new row or input. |
| Connect occasional gas routes | Six gas commands join Power/Conveyor in four permanent rows. | **Gas pipes** disclosure adds one input per collapsed visit; commands stay direct while open. Power/Conveyor and specialists with only two gas ports remain direct. Browsing spends nothing. |

These controls serve destination selection, machine access and the next production step. None adds resource rules, spending, simulated time or confirmation dialogs.

The 92 px tile is a deliberate four-pixel exception to the 88 px density guide: two independent 44 px interaction regions and a small center-click boundary take priority. It remains 26 px shorter than the original. An initial 88 px candidate let the revealed Craft action intercept the details center; that failed artifact is retained.

The old compact ingredient card required fourteen native swipes. Long ingredient reading now uses the existing available-height clamp when it cannot fit beside the anchor; ordinary tooltips and desktop left docking retain their placement. The tested panel grows from 158 to 400 px and reaches the final prerequisite and Back in four swipes. Gesture length also changes from 61 to 110 px, so this is not a controlled percentage or performance result.

## Live observations

Desktop is 1280 × 820. Chromium touch uses 844 × 390, then ordinary 390 × 844 and 320 × 568 resizes. Graphics are explicitly **low**. The renderer is ANGLE AMD Ryzen 9 7900X integrated Radeon/radeonsi, HeadlessChrome 158—not SwiftShader, the previous RTX setup or a physical iPad.

Desktop lifecycle 03 passes 11 checks; touch 02 passes 12. These establish their control sequence and exact reload, not blanket visual/performance approval. No new material/mining/crafting, grants or clock/pose writes occur. Three inspector → Connections → Flow → Craft → ingredient → atlas → ground cycles produce 15 desktop and 17 touch/responsive passive phases. Each retains chronological RAF, Long Task start/duration, time origin, visibility and surface/DOM boundaries, with at least six seconds after input. Screenshots/exports occur outside those intervals.

Desktop textures stay 59 and before-render observers 32; touch textures stay 57 and observers 32 across the cycles. This is bounded surface-scene plateau evidence, not proof about every gallery/globe GPU allocation. Source review finds active preview scenes/RAF/observers and popover/map work cleaned up; one idle shared preview engine is intentional.

Action/cold intervals contain RAF gaps up to 366.7 ms desktop and 383.3 ms touch. None of the fixed post-input six-second windows contains a gap ≥250 ms. Raw samples remain retained. Other host builds/browsers/encoding workloads stay active, so this is **not** a calibrated regression, speedup, device FPS or stall-free claim.

Initial atlas smoothness is a premature capture; settled images show terrain/craters. `atlasMars.metadata.overviewState` is a legacy initializer never updated. Read `planet-canvas.liveMapDiagnostics.overview` (`pending`, `stale`, `error`, coverage and retained bytes/canvases) with the image. Mesh/shader `isReady()` alone cannot qualify map imagery.

## Confirmed CPU work

A separate ~10-second CDP trace includes main/GPU/worker tracks. A crafting-sequence main task lasts 287.282 ms, starting 2,817.170 ms after Craft input and 4,016.615 ms before atlas input. Disjoint sampled buckets include 138.757 ms under `canCraftRecipe`, 21.873 ms at `getBoundingClientRect`, 8.984 ms GC and 117.744 ms other work. These are sampled attribution, not nested timings to add or calibrated costs; the dispatch event alone does not identify the exact clicked element.

Material-name lookup called `productionItem()` for each candidate, rebuilding the entire recipe-derived ID list each time. The repair scans **one fresh ID snapshot** and constructs its already-validated candidates with the same factory. Public validation, candidate precedence, display names/case, unknown errors, registry replacement, direct edits, retirement and co-products are tested. There is no persistent cache or invalidation contract. Removing proven redundant work is not a measured FPS improvement.

A different 579.45 ms startup task contains ~550 ms of `V8.InvokeApiInterruptCallbacks`; it is unsuitable application-bottleneck evidence. Worker/GPU durations are not summed into the main click. The earlier 1,349.9 ms stall in `docs/performance/SAVE_PACING_2026-12-31.md` remains unattributed; this audit does not claim to eliminate it.

## Failure ledger and scope

- Initial desktop worker aiming reaches a conveyor instead. Its actual floating line card stays separate from the tool dock; current worker-specific rich statistics remain unverified.
- Lifecycle 01 queries Connections as a button instead of a tab; 02 tries Done while Craft stays open. Corrected runs use native tab/Close build menu. Failed artifacts remain failed.
- Touch 01 is interrupted in setup after detecting prior cleanup still active. No paid work occurs; accepted fixed samples precede that brief overlap. Later accepted runs are sequential.
- Private-preview setup failures (unmapped origin and a `/tmp` user quota) and a stale building selector are retained separately from product findings. Origin-only mapping preserves all inventory/database payloads.
- Three 404s are QA telemetry probes for source `PersonalStarship.ts`, `WorldManager.ts` and `playerStore.ts`, not missing game textures.
- Initial connection unit assertions assume jsdom hides closed-details descendants and use an unsupported query option. Corrected tests assert disclosure state/emissions; browser QA owns geometry.

Near-ship/Pioneer coexistence, physical devices, calibrated performance, mature-colony stress and exhaustive map detail are outside this bounded pass unless separately evidenced.
## Source qualification and independent review

Astra passes the bounded source review on `6bc40ee`: Desktop06 passes 32 checks; Touch01 passes 74 at landscape, portrait and compact sizes; lower-gas reach03 passes 14; final reading-compact01 passes 21. These scopes overlap and must not be summed. Exact production, pack, anchors and settled pose survive reload without new material spending.

| Inventory | Observed evidence | Keep / first view |
| --- | --- | --- |
| Text | One station/output-buffer instruction; duplicate prose removed. | Route, amount and ingredients together. |
| Targets | Book about 66 × 44; clear details height 46 px; actions at least 44 × 44. | Keep justified 92 px tiles. |
| Stacks | Single batch row; occasional gas commands disclosed. | Frequent power/conveyor stay direct. |
| Navigation | Back preserves recipe/quantity or returns to the same machine without charge. | No new Save/Apply or dialog. |
| Space | Compact reading panel about 304 × 400; ordinary tooltip unchanged. | Focused reading gets available height. Catalog chrome remains a short-screen density limitation. |
| Noise / reuse | Shared catalog/popover/route editor; one recenter. | No duplicate manager or new control. |

From an open catalog, tile → ingredient → Back takes three activations; Book → Back takes two. From Connections, Gas pipes → port → Back takes three, one more than direct routing; returning collapses the disclosure, so repeats pay that extra input again. Planning water adds one disclosure activation and a native drag; reopening/reload retain it. Counts derive from executed sequences, not a whole-path click counter; fixture/camera setup is separate.

The lookup regression fails on the original resolver (51 scans) and passes with one fresh registry scan, with all IDs/names, unknowns and dynamic recipe changes covered. Integration preserves latest-main daylight/shared-colony and Mars-landmark/pinch fixes. Release checks, compiled public smoke and merged/served identities are recorded in `playtest-results/visual-performance-20261231/validation-summary.json`.

## Release harness qualification

The first combined publisher attempt rejects the branch: 3,729 tests pass, two skip and the long `ForestColony` durability trial exceeds its 120-second deadline. Isolated and instrumented follow-ups retain that failure; progress reaches tick 900 rather than establishing a deadlock. The preferred-lock run also exceeds the original budget. These are not passing performance results.

That trial executes 2,150 simulation steps, each with two staged durable commands. In jsdom, absent Web Locks select the connection-lifetime IndexedDB ownership fallback: at least six ownership acquisitions per step, or 12,900 across the trial before setup/reload. Its elapsed-time share is not measured. The fixture now explicitly selects the preferred HTTPS ownership path through a scoped named FIFO adapter. Twelve adapter contracts cover contention, independent names, results/errors, release and the actual save acquire/release wrapper; unsupported overloads reject. Production locking, save transport, native game-database commits and dedicated fallback tests are unchanged. The original navigator property is restored after each test.

A diagnostic with the original gameplay assertions finishes all 2,150 steps, mid-tour reload, depletion and recovery in 330.692 seconds for the long case under heavy shared-host load. All four cases pass. Collection takes a further 163.22 seconds; neither duration is a controlled benchmark. Temporary progress instrumentation is removed and `ForestColony.ts` returns to its exact preimage. Only this whole-trial integration deadline broadens to 600 seconds. Its clock-stall guard, acknowledgment deadlines, numerical assertions, ordering and native commits remain intact. This is a test execution budget, not a performance repair or relaxed player-facing latency requirement. Independent read-only review accepts that distinction; final exact-code publisher validation remains required.
