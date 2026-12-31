# Terr-C sloped quarry

Manage → Dig boundary opens the live terrain polygon editor. The outline limits the surface opening, not the underground footprint. A fixed arrow points away from the original deposit base. Terr-C clears a graded approach, then continues outward and down from each lower deployment. The saved base, opening and original surface datum stay fixed when driving. There is no cavern mode or autonomous chassis movement in this milestone.

The editor shows the actual next reachable depth below the original opening and approximate Regolith in reach. The amber floor grid uses the same ordered, arm-reachable strokes as production. Six metres is an internal planning horizon below the current deployment, not a permanent depth limit. Known saved air, ore, supports and exhausted reserves reduce the estimate. Actual output always requires four measured cubic metres of new regolith. Estimates are not guaranteed inventory awards.

Start quarry is one multi-field work-order command: it saves the outline, restarts the current powered cycle and enables a paused rig. Failure keeps the draft and old order. Cancel/Escape changes no order, terrain, stock or depletion. Corner drag, keyboard selection/arrows, local Undo/Redo and removal edit the draft only; they do not reverse excavation. Top view / View slope shares ConstructionView and DroneControls with existing world construction. The shared polygon draft also supplies pad precision and snapping.

## Terrain, continuation and saves

- Initial approach grade is 0.32; side slopes protect the original surface lip. Work orders run top-down and forward, with overlapping 0.85 m columns and 0.5 m layers. Below ground the original polygon imposes no lateral-distance stop. Outside it, a retained 1.25 m surface cover prevents a new surface opening.
- Underground candidates require 7.2 m working clearance. Planned cab driving samples the actual floor below retained roofs, rejects overhead obstruction, and deploys on a stable graded support plane. Chase and High view both remain below cover. The player drives down the approach and deploys to bring fresh rock within reach; the machine never teleports to it.
- Only compatible new quarry columns compact: same centre/radius/supports, overlapping vertical spans and a deeper containing graded floor. Legacy/manual cuts and fall replay ordering remain intact. Compaction awards no material. Sector native floors extend for deeper cuts without removing prior paid air. Legacy256-cut capacity remains; compact quarry columns have their own bounded256-column allowance per sector.
- Existing surface depletion keys and aliases remain authoritative. Deeper10 m strata use finite12×12 m reserves of360 units, matching1440 m³ at4 m³ per unit. Every completed item consumes its actual workface reserve. Replaying cuts, editing the boundary and reload cannot manufacture stock.
- Saved plans carry versioned geology registration; frame changes rotate headings and graded saved-air deductions, and raster seam copies stay near the machine. Ordinary legacy quarry/tunnel orders retain their previous behavior.

## Acceptance and evidence

Claim: a player can configure a predictable sloped quarry, recover safely from editor errors, and drive/deploy lower to resume real work outside the surface polygon while retaining the original order and measured-material accounting.

Prepared fixtures are explicitly engineering setups, not funded fresh-save progression or throughput comparisons. Flat Mars patches, seeded power/rigs and the finished CSG approach bypass construction costs. The approach consists of real graded CSG columns, with no inventory reward for setup. After setup, descent uses actual W/brake and Deploy controls; subsequent new cuts use real-time powered production. The editor test separately injects one failed save to exercise recovery. No live Ashbox player save is used.

Candidate: local-main integration443af9d, worktree `codex/sloped-quarry`. Evidence stays outside Git under `/tmp/sloped-quarry-final-r1`, with per-state PNG/DOM inventories, segmented input counts, exact saved-state comparisons and drive measurements. Earlier `/tmp/sloped-quarry-game-r3` and `-r4` retain the failed lip/continuation trials and are comparison evidence only.

The editor path covers paused → configure → enabled, invalid crossing → Undo/Redo, keyboard corner deletion/restoration, focus containment, Cancel, failed command → retry, exact reload, reopen and real terrain work. The cab path covers a36 m physical descent to roughly10 m below the starting surface, distinct covered camera views, stable lower deployment, unchanged plan/base and fresh measured cuts beyond the opening.

Measured editor pointer segments: entry1; optional Edit outline1; Undo/Redo correction3; Cancel1; reopen plus rejected Start2; successful retry1. Two terrain drags and Tab/Shift+Tab/Delete/Undo/Redo keys are recorded separately. From an already selected Manage tab, ordinary setup is Dig boundary → Start quarry (2 commands), then inspector Close to return to play. Polygon gestures vary with the player's outline. Repeat opens the saved outline; it does not require rebuilding the boundary. There was no boundary/depth/yield control before this change. Drive remains a separate deliberate action because each deployment must fit actual terrain.

Validation and independent UI verdict are recorded below once the final runs complete.
