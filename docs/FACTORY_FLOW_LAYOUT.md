# Factory flow and adjoining floor sections

The player needs to see which product is blocked and which step to change, while keeping the physical machines visible. The former routing view showed every machine and belt callout at once, then repeated them as a machine strip and one card per belt. A six-assembler line could cover the worksite in labels.

The default factory layout view leads with produced items. Each item lists its upstream recipe steps and current state. Connection lists are disclosures. Hovering a machine, belt or corresponding list row reveals only that target and its immediate connections; moving away hides the callouts after a short crossing grace period. Keyboard focus and touch selection provide the same information. `IconSelect` provides the existing immediate-choice interaction for switching between production streams and machine/floor work.

The immediate decision is the blocked product, the useful outcome is restoring that stream, and separate detail inputs earn their place by keeping infrequent belt editing out of the default view. The nearest reused controls are the drone's hover callouts, `IconSelect`, `FactoryShares`, `FactoryFloor` and `FactoryBays`.

From an already selected factory, the old spatial path was Connections → Route belts in 3D (two pointer actions, inferred from the previous component). The toolbar factory-layout icon now opens it directly (one). A double-click on the world factory opens the same view. Escape returns to production; Done returns to play. Selecting a recipe step returns to the same bay. The factory-task picker applies immediately with open → choose; it has no Save step. Machine position remains a command with a saved-pose draft, Reset and Save position, with live-order and overlap checks.

Existing six-bay and eight-bay saves remain valid. `expanded: true` means the first widening. Numeric values 2–8 record successive floor sections, with 16–64 bays. Each additional section widens both sides by 2.5 metres and adds eight mounts; each costs 6 Iron, 3 Wire and 1 Power Core. The buffer stays at 192 items. This is continuous ground-floor growth; it does not add stories or a second factory identity. The paid cost, retained section count and empty mounts survive packing and redeployment. The shell, ports, routes, occupancy boundaries and collision checks use the same width. Outer-lane belts use the rear service passage.

Expansion refuses occupied space, intersecting foreign utilities or roads, insufficient supporting foundations, uneven/unloaded ground and an operator in the moving wall strip. Failed commands leave stock and the floor unchanged. Moving a stopped machine retains its identity and reroutes its belts. Existing position editing has no undo/redo; Reset abandons an uncommitted pose, and another move corrects a committed one.

## Verification

Use `scripts/qa/scenarios/factory-flow-layout.mjs` with `--variant=compact`, `rotated` or `spread`. Each run declares fixture funding and location, uses normal controls for power, line installation, two paid sections, a new machine, invalid-move recovery, real-time production and collection, and checks the floor after reload. Evidence is retained under `playtest-results/colony/` and is intentionally excluded from commits. These prepared layouts are feature evidence, not funded fresh-save strategy or device-performance claims.

The final QA handoff records actual runs, input counts, reviewed views, independent UI verdict and release revisions.
