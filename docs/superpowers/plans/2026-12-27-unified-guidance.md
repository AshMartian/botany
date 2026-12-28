# Unified quest and navigation guidance

Baseline: the actual live `terra-articulation-20261227-r1` source, 875 files verified before copying to this isolated candidate. Its art, movement, terrain/chart, economy, construction and save contracts remain the starting point; unrelated shared-root WIP is excluded.

## Player behavior

- One compact guidance HUD owns the Terr-A status, tracked/suggested quest and saved waypoint. Show/hide quests, waypoints and important doors independently without deleting their data. Field survey retains scan/placement/essential-service information, positioned below that shared space.
- One quest journal replaces the duplicated guide/checklist presentation. It lists main, optional and completed milestone objectives; selects and tracks objectives; explains destinations, hints, build materials and recipe steps; exposes item descriptions and existing craft/inspect actions.
- Submit records an already-earned milestone acknowledgment. Existing colony/production criteria remain authoritative; submission cannot complete an unmet objective, award resources/XP or charge construction materials a second time.
- Return to player reads the current position, recenters the current atlas mode and preserves zoom/waypoints. Minimap arrows use actual door anchors and canonical waypoint coordinates, including seams and both polar charts; unknown door geometry is not replaced by a building center.

## Contracts and ownership

`guidanceStore` persists only `terraform-guidance-v1`: tracked quest, three visibility choices and submitted milestone IDs. Journal open/selection are transient. Existing `terraform-objectives-v1` and navigation coordinates remain compatible. `navigationStore.setWaypoint(point, label?, questId?)` adds optional presentation metadata while old callers retain their behavior.

Root owns stores, GuidanceHud, LevelPage, FieldSurvey, hub/menu entry points and modal input blocking. Journal lane owns QuestGuide/QuestJournal and their component checks. Map lane owns bounded marker geometry/registry, minimap/recenter integration and metadata-only anchors at actual entrances. QA lane owns guidance state/HUD/browser tests. No lane modifies shared-root runtime files.

## Validation and delivery

1. Store eligibility/persistence tests; projected marker seam/pole/bounds tests; real anchor rotation/rebase/disposal checks.
2. Journal selection, hint/material/item/recipe actions and modal focus/input blocking. Confirm no inventory, payment or progression grants from presentation controls.
3. Responsive normal-input browser cases at desktop, tablet, phone, compact and short landscape: one HUD, no control overlap/occlusion, 44 px targets, independent visibility/reload retention, journal focus and return-to-player without travel.
4. Preserve existing atlas drag/pinch, viewport, habitat entry and production/navigation gates. Build with production `VUE_APP_RESOURCES_PATH=resources/`, review actual screenshots and confirm the live release has not changed before promotion.
5. Retain the previous release and saves. If a newer live baseline appears, forward-port the narrow qualified changes rather than replacing it with this older snapshot. Performance checks are bounded workload diagnostics unless a separately coordinated calibrated protocol is run; no physical iPad certification is inferred from emulation.
