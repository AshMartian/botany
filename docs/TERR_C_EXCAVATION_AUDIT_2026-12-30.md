# Terr-C excavation audit — 30 December 2026

## Findings and scope

The current quarry revisits 12 positions in a roughly 3.85 × 4.2 m cutter envelope, descending through 18 layers to a maximum 6 m floor. It does not plan an access ramp, widening basin or player boundary. The arm's 9.75 m reach limits which cuts are possible. This explains the small, near-vertical rectangular pit.

The stationary flat-ground integration fixture recovers **16 Regolith from 65.310227 m³**, including fractional/ore accounting, over **1,075 powered seconds** (17 min 55 s): **0.893 Regolith per powered minute**. It starts with a finite 360-unit cell reserve, which remains 360 capacity; work stops with inaccessible stock still present. These are deterministic fixture measurements, not a representative survey of every slope, ore intersection or machine condition. CPU runtime is unrelated to production time.

A five-second work cycle is a terrain stroke, not a promise of one item. Four cubic metres produce one Regolith; shallow, overlapping cutters often remove much less. Increasing the reserve or granting one item per scoop would hide the geometry problem and break volume conservation. No balance multiplier, old depletion, old cut or reserve is changed by this milestone.

The animation previously aimed the wrist at the cutter's centre and spent the cycle approaching, lowering and pulling. There was no lift, carry, unload or visible soil. The automatic bucket now positions its lowest rigid steel edge at the cutter floor, curls independently of the two arm links, lifts before slewing, unloads into a visible rear processing hopper, returns, lowers and pulls. Manual arm IK remains on its existing wrist-target API.

Soil appears only from the preceding committed cut receipt. Its measured volume controls the visible load. Twelve bounded decorative grains provide unloading feedback. The receipt is saved in the same production transaction as the cut, validates on restore, and clears when a cycle only processes old rubble or a work order changes. Animation grants no stock. Existing power, condition, buffer, piloting, manual control and completed-work gates still apply. This is visual choreography around the existing five-second terrain transaction, not a new transport simulation.

## Recommended long-term digging design (proposal)

Use an **open, sloped quarry** for bulk regolith. Keep an **angled entrance and roofed cavern** as a distinct mode. A backhoe can work a quarry from a supported bench; a distant underground chamber needs machine access and an appropriate underground tool. The current tunnel order already uses the auger, not a bucket stretching through solid terrain.

1. **Manage → Dig boundary** opens the terrain view with the machine, saved outline, handles and reach overlay visible. Reuse the pad polygon's corner placement, dragging, closing and self-intersection checks (`PadPolygon.ts`, `WorldBuild.vue`), then extract the shared editor behavior where needed. Do not add a second independent polygon implementation.
2. The polygon is the **outer lip** in saved world coordinates. Preview a deterministic inward slope and floor, using distance from the polygon edge and a maximum depth. Show the access side/ramp, proposed depth, reachable volume estimate and unreachable areas before work begins. A chosen game slope is a design value, not a universal Martian soil property. A narrow boundary naturally limits depth.
3. Excavate top-down in predictable shallow passes. Constrain the complete cutter envelope to the boundary, respect existing supporting columns, and account for previously removed material. Mark work beyond the stationary arm's reach; stop with a clear **Drive to next bench** action. A large outline is not permission for unlimited reach. Automatic machine traversal is a separate feature needing path/support validation.
4. One **Start quarry** command commits the multi-field plan and restarts its partial cycle, with that consequence stated before the command. Closing or cancelling keeps the previous order, cuts, stock and draft. Editing the plan never restores mined terrain. Local polygon undo/redo must not imply world-terrain undo.
5. Preview estimated recoverable cubic metres and Regolith together, distinguish that estimate from shared cell stock, and keep four m³ per Regolith until a production-chain comparison establishes a different target. Measure early yield, sustained yield, workface lifetime, power cost and repositioning effort across flat ground, slopes, ore, interrupted work and reloads.
6. Version the new planner/cursor separately, preserving legacy paid cuts, depletion and loose credits. The present fixture reaches **214 cuts in one sector**, close to the bounded history limit. A larger quarry needs a verified bounded representation/compaction strategy before expanding the plan; simply raising stroke/cut limits is insufficient.

The quarry versus roofed-cavern preference was requested from the player and remains unresolved for this milestone. The polygon editor and changed excavation geometry are proposals, not shipped features.

## Gameplay rationale and input paths

- **Why now:** the player needs to tell whether Terr-C is removing soil and why production is slow. The visible bucket load and full cycle expose actual work.
- **Next outcome:** collect finite Regolith for production, then reposition when reachable rock is exhausted. Terrain and the arm need to stay visible.
- **Why a step:** animation adds zero inputs. Existing Manage → Pause/Resume is retained because stopping the powered machine is a useful command. No animation preference, Save or extra confirmation is introduced.

Before/after: once powered with a regolith target, observing the next cycle requires **0 new inputs** and up to 5 powered seconds per stroke. Pause from the already-open inspector uses Manage → Pause: **2 pointer activations**, then desktop Escape (one key) or touch Close (one tap) to return to the world. Opening the inspector was fixture setup and is not included in those measured counts. Repeat observation also costs 0 inputs. Recovery from pause uses the existing Resume command; geometry and inventories survive reload. Full construction, driving and a future boundary-edit workflow are outside this animation milestone.

## Validation and evidence

Evidence is kept outside Git under `/tmp/terr-c-before-verified` (immutable baseline export of 7d4e949b) and `/tmp/terr-c-reviewed-final`. Engineering rigs are seeded; powered runtime strokes, cut cadence, finite ledgers, paused motion and exact reload use the real game. Viewports: 1280 × 800 balanced desktop and 1024 × 768 low-quality touch emulation, accelerated Chromium. This does not establish physical iPad performance.

Type checking, focused terrain/transaction/component tests, existing procedural model budgets and desktop/touch gameplay checks are required before release. The stress fixture logs powered time separately from CPU time. New tests cover contact-floor alignment at depth and slew, continuous cycle boundaries, no invented loads, malformed receipts, and receipt/terrain restore together.

Independent review requested closer loaded-bucket/hopper evidence, smooth real-wrist motion and correct paused receipt visibility. The implementation now includes those captures and checks. The former support-edge switch produced a 0.6713 m wrist discontinuity at curl increments of 0.002; blended support reduces that maximum to 0.001825 m while retaining exact minimum steel height. Unload-path wrist motion has a separate bound. The rear hopper fits inside the existing 2 m placement radius, checked against all stationary body vertices. The soil mound has a seated base and uses the existing rough stone finish; a ballistic discharge aims grains inside the hopper rather than outside its rear wall.

Paused reload reconstructs the cosmetic pose from saved powered progress. Frame interpolation is not persisted and can differ by less than one powered second; terrain, output, depletion and the scoop receipt restore exactly. A paused order-change probe uses the real transaction and verifies that the old receipt/load clears without changing terrain or stock. The following Resume uses real desktop/touch inputs and waits for a fresh physical cut. That engineering probe is separate from player input counts.

Independent `game_ui_auditor` verdict: **Pass for the scoop-animation milestone**. Reviewed final balanced desktop 1280 × 800 and low-quality touch 1024 × 768 captures and runtime records. No page errors; visible seated load and discharge into the hopper. Shape, polygon editing and balance remain proposals.

| World inventory | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | No new instructions; existing quest/notice groups about 7 words over two lines. Glance repeats status. | Keep animation; shorten duplicate glance separately. | State/capacity once; details in inspector. |
| Button size | Ordinary desktop controls ≤49 px. Touch minimap 72 px and Jump 64 px are exceptions. | Keep spatial preview and thumb target; no new buttons. | Existing peripheral controls. |
| Stacks | One 50 px objective notice; no new action stack. | Keep. | One notice; journal history. |
| Navigation | Three global commands; touch Build/Map/Menu in one row. | Keep existing controls for this milestone. | No animation menu/preference. |
| Space | Workface, bucket and hopper visible in overview. Existing contextual glance can overlap close observation. | Keep animation placement; card occlusion is pre-existing debt. | World task first; Console for details. |
| Noise/reuse | Two bounded soil meshes, existing rough stone finish, no badge/panel/input layer. | Keep. | Physical feedback beside work. |

| Paused inspector inventory | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Clear Paused, demand and condition; no new prose. | Keep. | State near name; command at footer. |
| Button size | Tabs, Close and Resume approximately 44 px targets; no oversized ordinary button. | Keep shared controls. | Existing inspector. |
| Stacks | Recovery behind one closed disclosure; no added secondary stack. | Keep. | Recovery details on demand. |
| Navigation | Four peer tabs, one row; header plus tabs about 120 px. | Keep. | One navigation row. |
| Space | Inspector about 34% of desktop width / 43% of tablet width; temporarily covers chassis, with bucket/terrain visible. Close/Escape returns immediately. | Keep for focused management. | Close/collapse to observe. |
| Noise/reuse | One primary Resume action; no added Save/Apply or animation setting. | Keep. | Existing shared inspector. |

First/repeat observation adds zero inputs. Pause and Resume each measured 2 clicks + Escape on desktop, or 3 touch taps including Close, from the already-open inspector. Opening was fixture setup. Terrain, credit and stock survive pause/reload and subsequent work. Retain workface → loaded bucket → receiving hopper → resource progress.

Validation: TypeScript passed; 71 focused tests passed with one separate opt-in benchmark skipped (the quarry stress **was run**). Final two-device gameplay passed; the final merge of current local main also receives a desktop gameplay check and the publisher's full suite/build/PWA checks. Physical iPad performance, mature-colony performance, full construction/driving, world-terrain undo and future polygon interaction remain unverified.

Realism references used for the design recommendation: [Cat digging and trenching guidance](https://www.cat.com/en_US/articles/for-owners/tips-for-digging-and-trenching-with-your-excavator.html) supports working within effective reach and repositioning between passes; [Cat bench-loading guidance](https://www.cat.com/en_US/articles/for-owners/tips-for-truck-loading-from-a-bench.html) informs top-down layers and the visible unload destination. These inform the game choreography, not a claim of engineering accuracy for Martian soil.
