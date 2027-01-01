# Factory flow and adjoining floor sections

The player needs to see which product is blocked and which step to change, while keeping the physical machines visible. The former routing view showed every machine and belt callout at once, then repeated them as a machine strip and one card per belt. A six-assembler line could cover the worksite in labels.

The default factory layout view leads with produced items. Each item lists its upstream recipe steps and current state. Connection lists are disclosures. Hovering a machine, belt or corresponding list row reveals only that target and its immediate connections; moving away hides the callouts after a short crossing grace period. Keyboard focus and touch selection provide the same information. `IconSelect` provides the existing immediate-choice interaction for switching between production streams and machine/floor work.

The immediate decision is the blocked product, the useful outcome is restoring that stream, and separate detail inputs earn their place by keeping infrequent belt editing out of the default view. The nearest reused controls are the drone's hover callouts, `IconSelect`, `FactoryShares`, `FactoryFloor` and `FactoryBays`.

From an already selected factory, the old spatial path was Connections → Route belts in 3D (two pointer actions, inferred from the previous component). The toolbar factory-layout icon now opens it directly (one). A double-click on the world factory opens the same view. Escape returns to production; Done returns to play. Selecting a recipe step returns to the same bay. The factory-task picker applies immediately with open → choose; it has no Save step. Machine position remains a command with a saved-pose draft, Reset and Save position, with live-order and overlap checks.

Existing six-bay and eight-bay saves remain valid. `expanded: true` means the first widening. Numeric values 2–8 record successive floor sections, with 16–64 bays. Each additional section widens both sides by 2.5 metres and adds eight mounts; each costs 6 Iron, 3 Wire and 1 Power Core, plus any quoted Regolith fill. The buffer stays at 192 items. This is continuous ground-floor growth; it does not add stories or a second factory identity. The paid cost, retained section count and empty mounts survive packing and redeployment. The shell, ports, routes, occupancy boundaries and collision checks use the same width. Outer-lane belts use the rear service passage.

Expansion refuses occupied space, intersecting foreign utilities or roads, insufficient supporting foundations, uneven/unloaded ground and an operator in the moving wall strip. Failed commands leave stock and the floor unchanged. Moving a stopped machine retains its identity and reroutes its belts. Existing position editing has no undo/redo; Reset abandons an uncommitted pose, and another move corrects a committed one.

## Verification

Use `scripts/qa/scenarios/factory-flow-layout.mjs` with `--variant=compact`, `rotated` or `spread`. Each run declares fixture funding and location, uses normal controls for power, line installation, two paid sections, a new machine, invalid-move recovery, real-time production and collection, and checks the floor after reload. Evidence is retained under `playtest-results/colony/` and is intentionally excluded from commits. These prepared layouts are feature evidence, not funded fresh-save strategy or device-performance claims.

The final QA handoff records actual runs, input counts, reviewed views, independent UI verdict and release revisions.

Verified on 2026-12-31 with one QA owner at 16.875° N, 106.875° W. The compact and rotated factory/power pair was 20 m apart. The spread layout used two 17.205 m wire spans through a pylon, with 0.400 m and 0.365 m height differences. These are prepared fixtures with declared pack funding, not fresh-save affordability or strategy comparisons.

| Claim | Passing evidence under `/mnt/sammy/qa/factory-flow-layout/colony/` |
| --- | --- |
| Compact paid expansion, production, collection and reload | `factory-flow-compact-05` |
| Spread layout, real touch input, production and reload | `factory-flow-touch-spread-02` |
| Six assembly cells, eighteen belts, power/input recovery and reload | `factory-busy-recovery-01` |
| Whole status words, six physical bodies and one-hop callouts | `factory-busy-visual-01` |
| Selected-route task label, toolbar and actual taps at 390/320 px | `factory-touch-review-01` |
| Rotated expanded factory: invalid → valid preview → cancel, unchanged anchor/resources and reload | `factory-move-02` |
| Third paid section while editing, automatic reframing, visible Bay 17 and reload to 24 bays | `factory-expansion-view-01` |

The UI audit returned **Pass** after independently inspecting desktop, landscape, portrait and selected-route states. It confirmed a one-action layout entry from a selected factory, a two-action immediate task choice, visible exact expansion costs, preserved picker/cancel state, working Feed/Send and six production rows replacing eighteen permanently displayed belt cards. Fixed review findings included the hidden phone glyph, oversized header, squeezed selected-task label, split status words, buried expansion control and empty-bay navigation.

Earlier failed artifacts remain alongside the passing continuations. They include setup/inspection-script failures, an asynchronous assertion race, the old eight-bay power-meter validation limit, and the underpowered busy fixture. The busy recovery used its exact exported save, paused unused cells/belts and loaded missing inputs through ordinary controls, with no new grants or save edits. The corrected cutaway uses shell membership rather than a building-name substring, preserving actual machine geometry.

The largest supported floor has unit coverage for nonoverlapping mounts, valid saved power readings, equipment visibility from its outer wing and a usable placement reach beyond the operator-clearance boundary. Browser acceptance exercised up to 24 bays, not a funded 64-bay campaign. Machine-position undo/redo, committed whole-factory Move undo/redo, upper stories and physical-device performance are not claimed.

Validation included TypeScript, 121 tests on the combined main revision, the focused 11-test rendering/stream/reach suite, the colony-runner option checks and the independent UI review. The release publisher performs its full candidate validation before local-main integration and serving.

After merging the newer colony-lighting and active-hours release, TypeScript and 106 tests across eight focused suites passed. `factory-post-lighting-02` resumed the exact saved six-assembler colony, verified desktop/landscape/portrait statuses, six visible bodies, immediate connections and reload. `factory-post-lighting-01` records a loopback-host setup failure before gameplay; it did not change the colony.

The subsequent autonomous-mine integration retained both versions of the shared inspection helper: bottom-panel targeting and uncovered-world pan gestures. TypeScript, the same 106 focused tests and all nine runner checks passed. `factory-post-mine-touch-01` resumed the exact 16-bay touch save, passed its 12 checks at 390/320 px and preserved it after reload.


## Terrain support correction

Structure earthworks now preserve a flat surrounding ring of heightmap vertices, including diagonal corners, before blending back into natural ground. Corrections smaller than the former 5 cm batching threshold remain part of the support plane. Factory placement, queued completion and recovered placement use the rectangular physical footprint; large footprint queries preserve saved dimensions beyond the foundation editor's 18 m configuration limit.

An adjoining factory section quotes the full new footprint using the same earthworks planner. Its displayed materials include any additional Regolith fill, and a changed fill quote rejects the command before spending. Cut yield follows the existing grant/overflow path. Supporting foundations and other structures remain protected. Expanding an existing factory grades its retained floor together with the new section.

The player still issues one expansion command after reviewing its cost. There is no new setting, confirmation or Save step. The immediate decision is whether the new section is affordable and clear; the next useful action is installing a machine on its level floor. The layout and physical worksite remain visible. The existing expansion cost row and status treatment are reused.

Prepared regression checks cover rotated expanded footprints, the surrounding grid border, sub-centimetre corrections, duplicate seam vertices, saved height overrides, changed-price refusal, fill shortage and one paid expansion. `scripts/qa/scenarios/structure-terrain-buffer.mjs` is prepared for paid placement of a factory and a second structure, two paid sections, machine installation, Move preview/cancel and reload on natural terrain. These are prepared funded fixtures, not fresh-save affordability or physical-device performance claims.

The buffered quote also waits for every intersecting terrain grid to become ready. Existing loading feedback refreshes automatically, and an incompatible protected foundation or excavation border rejects construction/expansion before payment. After merging local main `a9add49d`, TypeScript and all 146 focused tests passed. The compact paid trial and exact saved continuation verified placement of both structures, two paid expansions, installed equipment, an accepted whole-factory Move, four constrained views and reload. Evidence lives outside commits under `/mnt/sammy/qa/structure-terrain-buffer/`.

`terrain-buffer-compact-03` records two one-click section commands. Each charged 6 Iron, 3 Wire, 1 Power Core and the displayed 1 Regolith once. The moved 16-bay factory retained its installed press and charged the displayed 1 Regolith Move fee plus 6 fill. `terrain-buffer-compact-finish-01` resumed that exact save without grants and passed 20 checks, including both structures' support grids and nine floor-edge interpolation probes after reload. Maximum observed support error was below 0.001 m. The costs and 44 px expansion action remained visible at 1280×800, 844×390, 390×844 and 320×844.

Terrain-changing world Undo explicitly refused with “Terrain materials changed. Choose Move instead.” Both sites, factory configuration and resources remained unchanged. Preview cancel and accepted Move are verified; successful world Undo/Redo is not claimed. Positive cut-return overflow uses the existing grant/drop path and is verified separately in the declared cut fixture below. Failed harness attempts and their exact saves are retained beside the passing continuations.

`terrain-buffer-rotated-02` resumed the exact funded pre-placement touch save and passed 38 checks. Factory placement used eight real touch-end actions including three rotation steps; each section required one tap. The visible Move fee plus fill matched the 103→93 Regolith change, and the refused Undo left it at 93. Both graded structures, the 16-bay floor and the installed press survived reload. The same four viewport sizes retained readable costs/action. Initial failed catalog hover automation is preserved in `terrain-buffer-rotated-01`; the shared paid-placement adapter now uses tap-to-inspect on touch and the existing pointer path on desktop.

The declared flat-terrain cut fixture starts an existing factory 0.6 m below its surroundings to reproduce a support deficit. `terrain-cut-pack-01` passed 13 checks: the displayed 61 Regolith return added 61 once and survived reload. `terrain-cut-overflow-04` passed 15 checks from an 81/81-slot pack. Expansion returned 20 to the pack and a visible 41-unit world pile, matching the quoted 61. The player stored twelve iron stacks, used the normal Wield action for the declared shovel, aimed with two camera drags and tapped the actual pile once. All 81 Regolith then remained in the pack after reload; the expanded floor and its border stayed level. This verifies collected overflow recovery, not persistence of an uncollected scene pile or empty-hand pickup. Earlier overflow attempts stopped in QA targeting because the touch look layer was incorrectly treated as an obstruction; the corrected adapter observes the actual ray target and uses real input. Two additional queued/direct-session attempts ended with resource/session exit 143, not gameplay failure.

After the conveyor-main integration, the owned bounded user service ran the canonical host guard and passed TypeScript, the 146 focused tests and 15 runner checks before the passing full-pack trial. Its worker and port were stopped after completion.

Independent UI re-review returned **Pass** for the terrain change after the positive-return and recovered-overflow evidence. The return line, costs and paid action fit the existing inspector treatment. The full-pack recovery deliberately used twelve stack transfers (24 transfer taps) to create more space than needed; this is test setup, not a minimal recovery recommendation. Empty-hand pickup, uncollected transient-pile persistence and a funded fresh-save economy are not claimed. The earlier catalog rendering and adjacent oversized machine-position controls remain outside the terrain acceptance. The complete audit and raw inventories are retained in the external handoff.

The final solar-main merge (`921b7f73`) retained both fixture-clock and support-offset contracts. TypeScript, 16 runner checks and `terrain-buffer-post-solar-01` passed on the combined branch. That exact saved continuation used no new grants, preserved both graded structures and the installed press, inspected the four viewport sizes and verified the support grids again after reload.
