# Shared factory and Replicator UX review

**Final scoped verdict: Pass.** Reviewed desktop and 390 × 844 touch crafting, pause/recovery, power/reservation diagnostics, shared Flow selection, the normal Edit line tap, locked installed readout, storage recovery and reload have no remaining demonstrated blocker.

No demonstrated blocker remains in the reviewed desktop Flow, storage, crafting, reservation, or pause/recovery paths. This was an independent, read-only review of rendered evidence followed by the relevant source. The reviewer did not run a game client, tests, or builds, or edit application source. Root remained the sole live gameplay QA owner.

The candidate is draft 6eb2c538 plus the tested minimal WorldBuild/WorldFlow and storage-status fixes. Evidence lives under /mnt/TeeBee/agent-sandboxes/shared-factory-4alxwhdu/playtest-results/colony.

## Evidence accounting

| Case | Actual result | Scope |
| --- | --- | --- |
| shared-desktop-02 | Pass, 18/18 checks | 36 structures, 19 junctions, 72 initial lines, eight shared consumers and an initially isolated ninth; a paid 73rd line; queue replacement, pause, full-storage recovery, material/fuel/payment ledgers and reload |
| reservation-desktop-01 | Pass, 11/11 checks | Exact-save continuation; visible power rows, active-batch reservation, exhaustion, repeat and reload |
| reservation-touch-01 | Pass, 11/11 checks | Same continuation at 390 × 844 |
| storage-flow-01 | Pass, 19/19 checks | Full header, real junction route, installed locked readout, one normal withdrawal, conservation and reload |
| power-diagnostic-02 | Pass, 6/6 checks | Live branch rate, physical parcel progress, inactive auxiliary versus supplied grid power, reload |
| solo-desktop-05 / solo-touch-02 | Pass, 16/16 checks each | Earlier complete crafting, repeat and reload evidence |
| solo-desktop-06 / solo-touch-03 | Partial evidence: 12 successful checks each, then driver failure | Updated guide, single Resume, Processing and real world movement; stopped on an ambiguous hidden Station power locator |
| factory-inspection-01 | Driver failure: 3/4 checks | Archived scenario selected Operate, where this generator intentionally uses custom fuel UI. Capture shows Generating and Grid output 12.0 kW. Do not call this case a pass; corrected by factory-inspection-02. |
| factory-inspection-02 | Pass, 11/11 checks | Corrected Manage inspection, actual 12 / 12 kW generation, custom Operate fuel controls, finite fuel-depot stock, whole-colony framing and reload |
| storage-flow-touch-01 | Partial evidence: 4 successful checks, then driver failure | Full header verified at 390 × 844; helper could not reach factory2's pin at the current framing. No Flow/edit tap was reached. |
| storage-flow-touch-02 | Partial evidence: 6 successful checks, then driver failure | Narrow Flow, route cause/remedy and 3-tap selection verified. Edit line was visibly present, but driver looked for it inside the wrong report child. |
| storage-flow-touch-03 | Pass, 19/19 checks | Normal Flow Edit line tap, locked installed readout, unchanged intent/stock, one withdrawal, full → ready, conservation and reload |

All listed completed passing cases have zero page errors. Source checks are 447 selected assertions across repaired runs, then 122 focused assertions and types on the final Flow/storage candidate. Those overlapping totals must not be added as unique tests.

The retained wind timeout is not classified as a routing jam: its parcel advances and its real branch rate matches limited generation. These are prepared fixtures and exact-save continuations, not funded fresh-save strategy or physical-device performance claims.

## Three whys

- **Manual Craft and ingredient preparation.** Existing station stock should fund the component now; that component enables the player's next tool or build; selecting a recipe reveals its cost and one named Craft command intentionally spends materials. Keep that protection against accidental spending. The single-route button adds no choice and was removed. Back and Close remain distinct ancestor and escape actions.
- **Pause and recovery.** A player needs to stop or resume one machine without losing its queue or goods; the next outcome is actual Processing and return to movement; one whole-building Resume earns its place while duplicate Power on does not. Per-order Pause remains a distinct scope. No extra Apply or Save is justified.
- **Shared conveyors and storage.** A player must distinguish no queued work, a full physical receiver, and a finite old parcel after changing recipes; that determines whether to queue work, collect stock, or add capacity. Existing Flow selection → specific cause → remedy → Edit line is sufficient. Inspection must not retarget, reshape, or charge the installed belt.
- **Power.** Rated auxiliary capacity must be distinguished from current supply so that a slow belt is not mistaken for a demand jam. Inactive · grid, Grid · N% supplied, and the existing live branch rate explain the next decision without another setting or warning card.

## Input counts

Counts start from named states. Initial world-entry counters include the documentation camera tour and are not minimum player-path claims.

| Task | Before/current evidence | Reviewed result |
| --- | --- | --- |
| Direct Craft from visible Craft catalog | Own-buffer-only funding was blocked before the fix. After details are closed, Wire details → Craft is 2 clicks/taps. | One debit/output; visible footer; target bounds unchanged. Repeating the already-selected Craft is 1 action by source and geometry; a second consecutive direct click was not separately timed. |
| Ingredient guide from Craft catalog | Parent details → How to make Wire → Craft is 3 clicks/taps on both devices. Touch02 needed 1 scroll; touch03 needs 0. | Removing the redundant 44 px route row plus spacing removes the measured scroll. Back 1 then Close 1 preserves parent context. |
| Paused Queue → Processing | Desktop counter 49 → 50; touch 51 → 52. | Exactly 1 Resume, then a natural simulation wait. Two competing whole-building commands became one; required taps did not increase. |
| Paused Queue → normal world control | Desktop 49 → 52 plus 1 W key; touch 51 → 54 plus 1 joystick drag. | Resume → Close inspector → Done is 3 clicks/taps, with real movement observed. |
| Selected depot recovery | Inventory → stock → Take is 3 UI actions; the trial issued exactly 1 Take command. | 240 enriched goods conserved between pack and depot; unrelated Supply 20 untouched; header becomes Storage ready. This is not a separately isolated world-entry benchmark. |
| Flow and installed readout | Desktop used ordinary Flow route selection and keyboard Enter. Touch03 counter 5 → 8 proves Flow open → picker open → route selection is 3 taps; 8 → 9 opens the installed readout. | Exactly 4 recorded trusted taps from Manage open/inspector closed to the locked readout, with zero keys and no Save/Apply. Intent and stock unchanged; subsequent one-withdrawal recovery and reload pass. |

## Six-row inventory: Craft catalog and pinned details

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Cost/output and one visible Crafted 3x Wire; empty and 2-in-use states show current facts. | Keep; buried and stale feedback repaired. | Target → cost/free/in-use → Craft → one result. |
| Button size | Ordinary actions 44 px; recipe tiles 104–106 px exceed the 88 px review threshold. | Flag retained shared tile: 40 px art, caption and 44 px spending target occupy it. Avoid a local fork. | Further compacting should be a shared CatalogTile change preserving art recognition and hit area. |
| Stacks | Seven batch controls including bulk jumps; filters behind one trigger. | Retain shared QuantityControl for repeated bulk commands. | One stable count row; optional filters collapsed. |
| Navigation | Four inspector tabs plus current-task picker. | Keep; no Save/Apply added. | One tab row, one selected task. |
| Space | Desktop inspector 438 × 714; touch 372 × 630. Header/tab area about 113 px; selected world model remains left/above. | Keep; first useful Craft fits. | One content scroll region; details beside/below selected tile. |
| Noise/reuse | One existing status node moves into the shared CatalogPopover footer. | Keep; no duplicate live region. | Shared icons, BuildAction, QuantityControl and popover. |

## Six-row inventory: Ingredient guide

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Ten-word recipe description, aligned Need/Have/Missing and eight-word source summary; 2 in use is local to Have. | Keep concise reference data. | Breadcrumb/target → cost table → paid action. |
| Button size | Back, Close and Craft 44 px; empty single-route row removed. | Fixed unnecessary full-width choice. | Stable primary Craft target for varied recipe names and amounts. |
| Stacks | Wire now has no route-choice stack; alternatives render only when there is a choice. | Fixed; same-route selection preserves the draft in regression. | Existing choices only for real alternatives. |
| Navigation | Back returns one ingredient level; Close exits details. | Keep both scopes; actual Back/Close exercised. | No additional confirmation. |
| Space | Touch03 shows full Craft button without the prior scroll. | Improvement verified. | Cost and action together in the reader. |
| Noise/reuse | Existing ResourceRecipeGuide, QuantityControl and BuildAction reused. | Keep; no station-specific copied guide. | One source quote/payment context throughout nesting. |

## Six-row inventory: Queue and power reference

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Paused/Processing, ETA and finite work are short; auxiliary capacity and supplied grid power are distinct. Existing RTG subtitle wraps to three touch lines. | New readouts pass; subtitle is existing reference copy, not a new instruction block. | Live state first; longer description below production, with future folding into Info if this surface is thinned. |
| Button size | Resume/pause/order controls 44 px; recipe picker 58.6 px contains two lines and an icon. | Keep content-based two-line picker. | Stable control sizes. |
| Stacks | Duplicate whole-building Power on removed only in embedded inspector; order controls retain distinct batch, priority, pause and cancel purposes. | Fixed duplicated recovery. | One Resume in footer; retain standalone default. |
| Navigation | Orders/Queue/Craft use existing task picker; four peer tabs. | Keep; settings remain immediate. | No extra Save/Apply. |
| Space | Single Queue row fits touch; power details require ordinary reference scrolling, with source rows fully visible in captured state. | Keep; no result hidden by new copy. | Footer recovery stays available. |
| Noise/reuse | Same reservation helper drives availability and in-use hint; same SDK data drives power percentages. | Keep generic implementation. | No blueprint-specific UI calculation or new warning card. |

## Six-row inventory: Storage inspector

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Full 240/240 depot says Storage full on Connections; one withdrawal changes it to Storage ready. | Fixed contradictory ready state. | Site → capacity state before port commands. |
| Button size | Existing tabs, connection and transfer actions 44 px. | Keep. | No additional recovery control. |
| Stacks | In/out paired commands; gas options collapsed. | Keep distinct connection directions. | Existing Inventory for stock movement. |
| Navigation | Four tabs; no tab change spends goods. | Keep. | Full status visible on every task. |
| Space | Header remains visible across existing scroll region. | Improvement: no Inventory trip just to learn that storage is full. | Capacity state stays in header. |
| Noise/reuse | Existing usedCapacity/bufferCapacity; no duplicate alert card. | Keep. | Existing stock grids and transfer feedback. |

## Six-row inventory: Shared Flow

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Actual Junction → depot route shows Destination full plus Collect receiver stock or add an output route. | Keep specific cause/remedy. | Selected target → state → one remedy → Edit line. |
| Button size | Edit line and close 44 px; route picker contains identity and endpoints. | Keep. | One clear route action. |
| Stacks | Twenty live lines selectable through one picker plus spatial cards. | Keep picker for focused selection. | Do not stack twenty sidebar buttons. |
| Navigation | One Flow layer, one route picker, Edit line and escape. Normal touch Edit line opens the correct installed belt. | Keep; desktop and touch paths pass. | Close returns to existing management context. |
| Space | Desktop overlay leaves selected world route visible; camera framing includes physical plant. Touch03 shows a readable 390 px drawer with selected route/depot above it and a fully visible Edit line. | Keep both reviewed layouts. | One overlay, not another inspector layer. |
| Noise/reuse | Generic conveyorTransit endpoints join graph without fictitious machine cards. | Fixed omission while avoiding added node-card noise. | Model statuses and existing Flow cards. |

## Six-row inventory: Installed conveyor readout

| Row | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Destination full visible; long route instructions are on-demand Info help, not required base copy. | Keep optional reference hidden outside hover/focus. | Endpoints → cargo/rate → live cause. |
| Button size | Edit route, Back, pause/delete 44 px; no new editor geometry. | Keep. | Existing shared controls. |
| Stacks | No new command stack; shape editing requires explicit Edit route. | Keep protective lock. | Inspect first; enter shape editing deliberately. |
| Navigation | Back leaves installed inspection; no confirmation just to inspect. | Keep. | No Save/Apply for readout. |
| Space | Cause remains visible below optional desktop help; touch shows full endpoint names, Back, live cause and 44 px controls, with A/B world endpoints above the panel. | Keep both reviewed layouts. | One route panel. |
| Noise/reuse | Route intent and material stock unchanged by inspection. | Verified; no copied editor. | Existing route editor only. |

## Fixes and limits

The reviewed repairs make station funding consistent between quotes and payment; expose one visible craft result; preserve drafts and parent ingredient context; protect a running batch with a local in-use value; remove duplicate machine recovery; distinguish rated auxiliary power from current grid supply; include shared transit endpoints in Flow without machine-card noise; and report full depot capacity truthfully.

The finished recipe replacement leaves exactly one old Iron in the receiver and completes four new Wafers. No continuing obsolete Iron intake or material loss was observed. Seven peers progress while one machine is paused. The initially isolated machine does not use nearby storage or the player pack for automation; a physical paid belt resumes its existing order.

All demonstrated in-scope blockers are closed. The narrow Flow tap path and corrected generator Manage case now pass. Multi-route guide layouts were not broadly re-audited; the same-selection regression covers draft preservation. Shared CatalogTile height and the existing long description remain broader shared-interface density work, not new controls introduced here. Physical-device performance and fresh-save economics were not tested.

Move and world undo/redo were not changed or accepted by this milestone. The installed-route lock, Back and no-spend path were exercised; that does not establish world history behavior.

## Proposed first view

Site and current state, one selected task, relevant cost/capacity and one action with immediate feedback should remain in reading order, keeping the world target visible. Ingredient trees and long descriptions stay behind details/Info; alternate tasks stay in the existing picker/tabs; transport causes stay in Flow with a direct Edit line route.

## Touch extension and final verdict

storage-flow-touch-01 verified the full header, then stopped because the helper could not reach factory2's pin behind the current overview/framing. That is its documented pan-needed condition. It does not establish a Flow tap failure. Preserve the failed evidence; use normal panning or skip the redundant factory UI visit before the narrow Flow acceptance path.

storage-flow-touch-02 then reached the real narrow Flow route. Capture 04 visibly shows Destination full, the collection/output-route remedy, the selected receiver, and a fully visible 44 px Edit line button. Counter 5 → 8 establishes 3 taps for Flow open → picker open → route selection. The driver subsequently searched inside the report child although Edit line is a sibling in the Flow dock. Preserve that failed result; it is not an absent-button or tap failure.

storage-flow-touch-03 is finalized as Pass, all 19 checks successful, zero page errors, no recorded interruption or cleanup error. The reviewer inspected:

- Capture 04: selected physical receiver/route remain visible, the narrow Flow drawer states Destination full and its collection/output-route remedy, and Edit line is fully visible.
- Capture 05: the normal Edit line tap opens the actual Junction → Storage Zone-002 conveyor. Edit route is unpressed/locked; source/destination names, Back and Destination full remain readable and accessible.
- Capture 06: the same depot says Storage ready after one ordinary withdrawal. Goods, unrelated supply stock and installed-route intent are preserved, including reload checks.

The isolated trusted input interval starts with Manage open and inspector closed: counter 5 → 8 for Flow open, picker open and route choice; counter 8 → 9 for the Edit line tap. That is four taps and zero keys to the locked readout. The graph framing follows the normal UI choice; there is no forced click or extra Save/Apply. This closes the pending 390 × 844 Flow/tap coverage and extends the scoped approval to touch.

## Generator inspection extension

factory-inspection-02 passes all 11 checks with zero page errors. Capture 04 shows Manage selected and Generation 12 / 12 kW, with Grid output 12.0 kW retained in the footer. Capture 08 shows the other generator's custom Operate fuel controls and finite stored Methane/Oxygen. A generator is not presented as a positive-demand consumer receiving a supplied percentage. This closes the corrected generator inspection coverage without treating factory-inspection-01 as a pass.
