# Production animation audit

The Replicator, Refinery and Water Extractor now show their timed production in the world. Previously all three mechanisms were stationary; Terr-B displayed a fixed, partially fabricated coupling regardless of its order.

Terr-B uses two rigid arm links, a swivelling shoulder and a compensated nozzle. The nozzle traces passes over the current layer, with twelve pooled spark streaks. The selected output's item-icon source supplies the miniature: existing GLBs, procedural building kits or studio props. A horizontal clipping plane reveals the true geometry as the twenty-second batch progresses. Items with only 2D art use a small billet. A completed finite order leaves its finished miniature on the bed; cancellation, recipe replacement and dismantling release previews. Instant manual crafting has no in-progress state and does not run this animation.

The production GLB preserves the joint hierarchy and embedded Terr-B markings. The loader binds imported quaternion joints to the live controller and applies the same parked pose used by the procedural fallback, including placement previews. The asset is about 226 KiB, down from 296 KiB. The Replicator's rigid parts use sixteen batches including its pooled sparks, within a 3,600-triangle ceiling; independent joint motion needs more batches than the old static case.

The Refinery turns a guarded feed agitator and varies the crucible/feed glow while processing. The Water Extractor reciprocates its crosshead and polished rod inside the existing guides and varies its sight-gauge glow. Standby, missing input, full output, loss of power and no water demand stop the appropriate mechanisms. Direct pump-to-refinery throughput uses the committed extraction credit between whole-litre deliveries. Refinery and Replicator bootstrap power follows the existing simulation power rules.

All animation is presentation-only. It does not produce, consume, reserve, repair or save resources. The existing machine activity service owns the observer and per-building lifetimes. Map view/background visibility suspends animation work. Effects and miniature meshes do not intercept picking or collisions; existing roof lights and inspectors retain the actionable explanations.

## Player task and inputs

Why now: a player looking at a machine needs to distinguish useful work from a blocked order. Why it matters: they can resume building while production runs, or correct supply/power instead of waiting for an idle machine. Why another step deserves space: none does; physical motion supplies the feedback without another control.

From an already visible, configured worksite, observing work takes zero additional clicks/taps, keys, drags or scrolls before and after. Repeat observation and observing a correction also add zero inputs. Fixture setup, camera framing and store-driven failure injection are test setup, not measured player interactions. Existing placement, order and power controls are unchanged; this audit does not claim a new end-to-end construction input count.

## Verification and limits

- TypeScript checks and focused model/activity tests cover reachable nozzle positions, real-model normalization, clipping in a rotated building frame, parked imported rigs, stopped effects, recipe replacement, completed previews and disposal during pending model loads.
- The gameplay scenario runs at 1280 × 800 and emulated touch 390 × 844. It loads the actual Replicator GLB, captures its placement preview and mid-print miniature, verifies moving joints and paid wire/iron output, and follows extracted water into storage. It exercises standby/resume, missing ingredients, power loss and a full tank.
- A separate scenario checks prefab, procedural and 2D fallback miniature sources and direct pump-to-refinery credit accumulation/delivery.
- Captures and DOM inventories stay outside commits. The independent game UI audit checks all six inventory categories and adjacent controls.

Physical device frame rates, every craftable item's artistic appearance and instant manual-craft sequences are outside this verification. Upstream main now consolidates quest notifications into one aggregate objective card. The touch hand control sits above the progression strip and all sampled control centers receive input. This change adds no HUD text, controls, navigation or overlays.

## Independent review

Verdict: **Pass** after fixing the imported GLB preview's parked pose. The independent game UI auditor reviewed desktop/touch captures and inventories, the combined local-main source and the passing gameplay results. Fifteen focused unit checks and three gameplay scenarios passed (the viewport-independent source/direct-water scenario runs once on desktop).

| Inventory | Observed evidence | Decision and first view |
| --- | --- | --- |
| Text | No added copy; longest visible task/notification is 7 words on 2 lines. | Keep physical feedback in the world. |
| Button size | No new controls; desktop ordinary controls ≤49 px high, touch 44–48 px. | Keep peripheral controls. |
| Stacks | One 50 px aggregate objective notice replaces the former three-card stack. | Keep the consolidated notification; the machine base is clearer. |
| Navigation | Existing desktop commands; touch Build/Map/Menu as three 44 px peers. | Keep navigation unchanged for this task. |
| Space | Header reaches about 163/800 px desktop and 113/844 px touch; bed/nozzle/reticle remain visible. | Keep effects on the worksite; add no panel. |
| Noise and reuse | Shared MachineParts, activity service, palette and item-model sources; sparks confined to nozzle. | Worksite → working mechanism/miniature → roof light → contextual remedy. |

The preview repair is verified with the actual GLB and a local nozzle-tip assertion at `(0.248, 1.17, 0)`. The direct supply check verifies sub-litre pumping followed by one litre delivered to the refinery. Physical-device performance limits remain as described above.

Rechecked after merging published local main `9684fb1`: TypeScript and all fifteen focused unit checks passed again; desktop gameplay passed in 42.2 s, touch in 38.4 s and model-source/direct-water checks in 24.3 s. Motion sampling waits for a rendered frame and verifies advancing phases for all three mechanisms and a moving nozzle, avoiding a fixed half-second timing assumption under host load. The independent auditor refreshed the verdict to **Pass** for this combined revision.

Rechecked again with published water-routing main `02b7e96`: TypeScript passed; the fifteen core animation/model checks and thirty water checks all passed. All three gameplay scenarios passed with the updated pipe network (desktop 38.0 s, direct refinery supply/model sources 16.7 s, touch 28.7 s). The animation implementation required no further change.

Release refresh against current main `48b38f4`: the refinery agitator now shares one steel batch, retaining the six-mesh ceiling. Its navigation envelope is 2.83 m high and covers the 2.82 m shaft top throughout the eight-angle rotated-geometry regression. TypeScript and 61 focused tests passed, including both original release-gate failures. Desktop (32.0 s), direct supply/model sources (13.7 s) and touch (26.4 s) gameplay checks all passed. Independent review returned **Pass** for merge `052d4cd` and these repairs; the previous hand/progression overlap is resolved upstream.
