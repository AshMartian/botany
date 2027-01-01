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

Desktop lifecycle 03 passes 11 checks; touch 02 passes 12. These establish their control sequence and exact reload, not blanket visual/performance approval. No new material/mining/crafting, grants or direct/developer clock/pose writes occur. Three inspector → Connections → Flow → Craft → ingredient → atlas → ground cycles produce 15 desktop and 17 touch/responsive passive phases. Each retains chronological RAF, Long Task start/duration, time origin, visibility and surface/DOM boundaries, with at least six seconds after input. Screenshots/exports occur outside those intervals.

Desktop textures stay 59 and before-render observers 32; touch textures stay 57 and observers 32 across the cycles. This is bounded surface-scene plateau evidence, not proof about every gallery/globe GPU allocation. Source review finds active preview scenes/RAF/observers and popover/map work cleaned up; one idle shared preview engine is intentional.

Action/cold intervals contain RAF gaps up to 366.7 ms desktop and 383.3 ms touch. None of the fixed post-input six-second windows contains a gap ≥250 ms. Raw samples remain retained. Other host builds/browsers/encoding workloads stay active, so this is **not** a calibrated regression, speedup, device FPS or stall-free claim.

Initial atlas smoothness is a premature capture; settled images show terrain/craters. `atlasMars.metadata.overviewState` is a legacy initializer never updated. Read `planet-canvas.liveMapDiagnostics.overview` (`pending`, `stale`, `error`, coverage and retained bytes/canvases) with the image. Mesh/shader `isReady()` alone cannot qualify map imagery.

## Confirmed CPU work

A separate ~10-second CDP trace includes main/GPU/worker tracks. A crafting-sequence main task lasts 287.282 ms, starting 2,817.170 ms after Craft input and 4,016.615 ms before atlas input. Disjoint sampled buckets include 138.757 ms under `canCraftRecipe`, 21.873 ms at `getBoundingClientRect`, 8.984 ms GC and 117.744 ms other work. These are sampled attribution, not nested timings to add or calibrated costs; the dispatch event alone does not identify the exact clicked element.

Material-name lookup called `productionItem()` for each candidate, rebuilding the entire recipe-derived ID list each time. The repair scans **one fresh ID snapshot** and constructs its already-validated candidates with the same factory. Public validation, candidate precedence, display names/case, unknown errors, registry replacement, direct edits, retirement and co-products are tested. There is no persistent cache or invalidation contract. Removing proven redundant work is not a measured FPS improvement.

A different 579.45 ms startup task contains ~550 ms of `V8.InvokeApiInterruptCallbacks`; it is unsuitable application-bottleneck evidence. Worker/GPU durations are not summed into the main click. The earlier 1,349.9 ms stall in `docs/performance/SAVE_PACING_2026-12-31.md` remains unattributed; this audit does not claim to eliminate it.

## Failure ledger and scope

- Initial desktop worker aiming reaches a conveyor instead. Its actual floating line card stays separate from the tool dock; worker-specific rich statistics remain unverified at that stage on desktop.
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


## Compiled public audit and recovery finding

The first audit milestone publishes through the official local publisher as `feb3a120ccddb80e3b7e1056ea45593d6bab5987`, from Ready tip `0a32136a821fc2acabb780313cf1b851c25e9500`. Its downloaded compiled entry is `index-vpC75Uuk.js`, SHA-256 `38b1f38974c55c77c81ce386f49b33cdf82c1a5f25891d0c4a55617db59ddc8c`. The publisher validates 503 test files / 3,742 tests with two existing skips, types, the production build and compiled touch/PWA checks. Later local-main releases remain separate qualified identities; this evidence is not silently relabeled as their validation.

| Public prepared-colony run | Result and exact scope |
| --- | --- |
| `visual-performance-public-desktop-01` | 33/33 checks: catalogs, ingredient navigation, Connections/Flow, atlas, world return and exact reload. |
| `visual-performance-public-touch-01` | 75/75 checks: 844 × 390, 390 × 844 and 320 × 568; real taps, ingredient paths, controls and exact reload. |
| `visual-performance-public-reading-compact-01` | 21/21 checks: four native swipes to the final Water prerequisite, Back and retained quantity. |
| `visual-performance-public-trace-01` | 11/11 functional checks, with a separate diagnostic Craft trace. Atlas opens after trace safety termination and has no captured marker. |

Counts overlap and must not be summed. Production records, pack contents, planetary anchors and the sampled saved position remain exact in these accepted reloads. The raw desktop note describing “Nighttime” is stale for its naturally bright capture; a correction sidecar retains the original report. No clock is forced.

The settled low-quality atlas has one fresh elevation-colored RGBA overview, coverage 663,552 and 2,654,208 retained height/RGBA bytes, with `pending=false`, `stale=false` and no error. Its `source='procedural-elevation'` is a constant implementation label, not proof of fallback. The low-quality global overview is 1,152 × 576; the separate 288 × 144 relief layer can appear before it. This establishes loaded elevation imagery, not satellite RGB, maximum-detail quality or a device performance result.

A supplemental worker-card test reaches the real Terr-C instrument and displays Buffer, This vein, Condition and Demand at portrait 390 × 844 and landscape 844 × 390. The card and its Hide/Show controls remain inside the viewport, separate from the Field Auger and hotbar, and open the same worker inspector. Two earlier desktop aiming failures remain failed: body hits can correctly show a basic card without station-only statistics. The corrected driver aims at a rendered station base/pole through ordinary camera and movement input; no targeting range or game access rule changes.

That supplemental touch run fails its final natural-save check. A real short walk of about 5.423 geographic world units leaves the durable checkpoint at the earlier location after 60 observations over 15 seconds. Resources, orders, buffers and building anchors remain unchanged. `setPlayerGlobalPosition` compares normalized planetary X/Z against `0.001`, which suppresses movement below approximately 18.432 X / 9.216 Z world units. The existing five-second sampler is running; the old threshold prevents its write. Reload cannot restore the unsaved movement. The failed export and observed live pose stay distinct, with no repaired save or forced checkpoint.

The repair measures combined X/Z displacement from the last successful committed pose in geographic world units, using a named 0.001-unit threshold. The five-second cadence, force behavior, validation/clamping, epoch/client fencing, schema and successful-commit cache update remain unchanged. Seven new native persistence cases cover the actual short walk and cold hydration, sub-threshold/diagonal accumulation, force, stale epoch, replaced client, invalid input and failed-write retry. Three fail before the fix; all seven plus six periodic-save cases pass afterward. Private and public walking/reload continuations are pending and must qualify recovery separately from the earlier UI passes; original failed attempts are never rewritten.

## Remaining performance gaps

Independent parsing of the post-fix Craft-only CDP trace finds main tasks of 772.900 ms (material/readiness sampled ancestry), 585.864 ms (including an actual 393.313 ms Major GC), and 474.684 ms (WebGL uniform-block lookup ancestry). These are diagnostic stalls still requiring causal isolation, not a proven regression or normal gameplay cost. A roughly 1,092 ms API-interrupt task is unattributed. Specific mesh, material and allocation causes remain unverified; no blind shader prewarming, material freezing or graphics downgrade is introduced.

Registry work still occurs in the later trace. The material-name repair proves a deterministic reduction from 51 full ID-list scans to one fresh snapshot for its tested lookup; it does not remove every catalog or registry cost. Sampled ancestry overlaps and is not added as invocation timing. The parser retains negative CPU-profile timestamp deltas and handles chronology explicitly; worker/GPU tracks are not summed into the main thread. Host workloads, lighting and capture context differ, so old and new tasks are not a matched speed comparison.

Accordingly, the bounded visual surfaces can pass while performance remains an open follow-up. This audit makes no stall-free, calibrated FPS, physical iPad/Safari, whole-engine leak or mature-colony stress certification.

## Publisher execution budget

The final first-milestone publisher succeeds under a new owned Ashbox-only systemd drop-in, `80-visual-performance-audit-budget.conf`, setting `TimeoutStartSec=45min`. It is loaded without restarting or killing an active publication; identity checks preserve the active PID/invocation/start time and existing storage settings. The installed source release scripts and their default budget remain unchanged. This administrative validation budget is not a gameplay latency relaxation. The isolated release harness passes in an owner-correct `/dev/shm` temporary root; earlier mapped-filesystem ownership refusals remain retained and no safety checks are removed.

## Resource incident and current validation status

The private recovery run `visual-performance-pose-source-desktop-01` is interrupted during cold setup, before player-ready: zero gameplay checks, no resource action and no new checkpoint. It is neither a product failure nor a recovery pass. Its report/trace/video and original durable inputs are preserved. The owner cooperatively stops only its runner, process group and private port; no unrelated previews or live games are stopped.

The shared-host incident is recorded in [QA resource admission](../QA_RESOURCE_INCIDENT_2026-12-31.md). Canonical main now supplies a FIFO admission lane with bounded CPU/memory and cleanup for browsers, compilers, tests, builds and installs. Subsequent checks use that launcher one job at a time; resource-blocked or interrupted setup is kept distinct from gameplay failure. Large unique evidence stays on disk. Only this owner's already-empty temporary directories are removed; shared dependencies, saves, profiles and other worktrees remain intact.

After the guarded publisher is integrated and installed, the owner backs up and retires the earlier 45-minute host-only override at an inactive service boundary. The effective canonical deadline becomes 60 minutes, with the same service invocation, no restart and unchanged CPU/memory limits. Current publication must use the canonical guarded tools; it must not reinstall the old worktree's publisher.

At this checkpoint the autosave repair remains unpublished. The guarded combined checks pass 13 native persistence cases, 20 QA-driver contracts and TypeScript. Desktop recovery passes; the touch visual/reload continuation below is pending. Existing visual passes retain their original compiled identities. A future successful continuation will be recorded with its own source/entry, report and durable-save hashes rather than rewriting the failed short-walk result.


## Fixed-source recovery evidence

`visual-performance-pose-source-desktop-03` passes 20/20 checks on clean source `6f2062ea34ac6c4feadd9fc58b6f45d075e68940`. Three ordinary 550 ms W holds move the player 4.8723517279 geographic world units, with normalized axis changes 0.000145995844 / 0.000440735323: both below the old 0.001 threshold. The natural five-second sampler reaches zero committed-position gap, and strict reload preserves horizontal position, production, pack and anchors. Astra independently reads the report and rendered card/inspector; its bounded private-desktop verdict is Pass. This is private Vite source evidence, not a compiled public identity.

Private touch source01 reaches the actual Terr-C station and its four statistics, then fails an immediate geometry query after Show: card bottom 454.28125 versus dock top 453.625, a 0.65625 px intersection. The failure screenshot 143 ms later is already clear, with the card relocated from top 276 to 144. Source review identifies the intended Vue post-effect → animation-frame placement → next-tick sequence. The raw failure remains a failure; it is not rewritten as a visual pass. Its actual 10.2624527335-unit walk has normalized changes 0.000434146804 / 0.000697175730, below both old thresholds, and the authoritative IndexedDB position already matches the live failure position exactly. The old localStorage backup is not treated as current authority.

The QA observer now samples geometry and the actual station identity on animation-frame boundaries, with three stable samples over at least 250 ms and a two-second ceiling. All initial and settled samples remain recorded. Only geometric stability uses a 0.1 px comparison; exact viewport, overlap, target, near/station and connection predicates remain unchanged. Every accepted stable sample must be clear. A persistent 0.65625 px overlap fails; changing obstacles/targets reset stability, and oscillation fails the deadline. Ten focused observer/identity contracts pass; these overlap the earlier QA contract count and must not be added to it. Astra independently passes the QA-only change. It introduces no game control, confirmation or runtime layout change, and its sample times are not paint-latency measurements.

The next touch continuation must restore the untouched source01 failure save, compare its initial horizontal position and complete custody to that authoritative checkpoint, then complete the ordinary card/inspector, natural-save and reload sequence. If it makes no additional walk, it must be reported as a cross-run recovery of the preceding real walk, not a newly measured movement. Compiled public trials remain separately required after publication.
