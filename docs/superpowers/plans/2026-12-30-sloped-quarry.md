# Sloped quarry with a surface-opening polygon

The player chose an open sloped quarry first. Manage must offer Dig boundary, opening a terrain polygon editor with the actual planned depth and expected Regolith for the next reachable workface. Depth is a readout, not a permanent stop setting. The polygon limits ONLY the surface opening. Below original ground Terr-C may dig outward beyond it, progressing down and away from the original base. Do not add a cavern mode. Preserve real arm reach, protected structures, old paid cuts, depletion and four m³ per Regolith.

The original base, heading and surface datum remain fixed when the player drives/redeploys Terr-C down the approach. A workface is bounded by physical reach, not by a permanent six-metre depth limit. Each lower deployment plans the next stage below its current elevation. Drive remains the existing deliberate player action; this feature does not add autonomous vehicle routing or teleport the chassis. Saved quarry floors must be drivable/deployable when stable.

## Interfaces and implementation

1. Add a versioned QuarryPlan with registered chart coordinates, opening polygon, fixed base/datum, heading and stage depth. Share polygon draft operations with pad drawing; keep its existing inputs intact. Reuse ConstructionView and DroneControls in the terrain editor, not a second camera/input implementation.
2. Add a pure sloped profile, away-from-base work ordering, arm-reachable strokes, stage depth and geometric yield estimate. Show the actual next reachable depth and yield; estimates account for existing air/known ore and finite stock. The outer opening and underground widening must be visible before Start quarry.
3. Use short column cuts with graded bottoms for smooth approach/walls. Compact only exact compatible column unions, retaining legacy cuts and settlement ordering. Extend saved native sector floors as deeper work requires; no depth is awarded without measuring actual removal. Avoid the 256-cut workface dead end without increasing unbounded history.
4. Keep surface depletion keys; new deeper ten-metre strata have finite spatial budgets. A completed item carries the actual workface's reserve key. No repeat reward from replaying air, editing a boundary, relocation or reload.
5. Integrate saved plan and real cut receipts with production and the bucket animation. Planned work supersedes the old twelve-cell bench only for explicitly configured quarries. Support driving/deploying on stable quarry ramps, including below a retained surface roof; retain legacy deployment safety for unplanned rigs.
6. Manage shows one Dig boundary entry and a compact saved summary. Editor supports place/drag/remove corners, close, undo/redo local draft, depth/yield readouts, one Start quarry command, Cancel/Escape and focus return. Cancelling changes no plan/terrain/stock. A changed plan restarts the current powered cycle, announced before Start. No redundant Save/Apply.
7. Verify types, pure profile/geometry/credit/migration tests, real Manifold conservation/compaction stress, production resume/reload, desktop/touch input paths and visual evidence. Obtain independent game_ui_auditor review, repair blockers, merge latest local main, submit ready and verify merged/served revisions.

## Three whys and paths

The player is blocked by an unpredictable small vertical pit. A visible opening, slope, depth and yield let them plan Regolith supply and the next lower workface. Polygon editing earns an explicit terrain mode because it changes a spatial, multi-field work order; one Start command is sufficient. Keep the machine, workface and boundary visible; management and unrelated HUD must recede.

Current: inspect → Operate → quarry/tunnel/heading → Restart; no boundary/depth/yield control. Proposed: inspect → Manage → Dig boundary → edit terrain outline and compare depth/yield → Start quarry → return to inspector/world. Repeat opens the saved outline. Correction uses draft undo/redo or Cancel, which never rewinds terrain. Counts and six-row inventory will be measured in gameplay; opening via fixture is not counted as player inspection.
