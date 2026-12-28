# Qualified drone earthworks draft

This feature is **not published** with the procedural map. The isolated `codex/drone-earthworks` branch is retained at `715876b4da317f9c5fa82147c53d9004f1530e93`; its tested runtime is `a32c02e4078ff4d60fe6fa35ed4ff4c567dc4bfb`.

The draft adds natural Regolith Flatten/Raise/Lower, reviewed cut/fill quantities, pack-first material access and eligible nearby storage. Natural outlines use the moving player work radius rather than the concrete pad's 18-unit rectangular limit. The drone follower uses normal movement, collision and gravity, with bounded route work and finite retries after transient CPU deadlines. Explicit worksite replan confirmation preserves prior deliveries and requests only additional fill.

Eight desktop/touch production cases passed on hardware Chromium: wide cut/raise and exact reload; full-pack rejection followed by complete storage delivery; physical follow and pause; and selected-worksite replan with unchanged paid deliveries and terrain. The recorded cut/fill residuals and paused drift are zero in these fixtures. Fixtures seed terrain, stock and worksites **before Play**; this is not an earned progression, real-device or calibrated performance claim.

Evidence is retained at `/mnt/sammy/code/.codex-terraform-qa-20261227/earthworks-validation-r2/qualification-summary.json`, with captures, traces and source/artifact manifests alongside it. The synthetic flat terrain includes its diagonal neighbors so normal seam reconciliation does not invalidate the reload comparison. Earlier failed cases remain retained separately.

At the integration audit against local main `f146759`, five canonical files contained other uncommitted construction work:

- `src/models/machines/Worksite.ts`
- `src/services/BuildingPlacementService.ts`
- `src/views/gui/ConstructionQueue.vue`
- `src/views/gui/SupplyTracker.vue`
- `src/views/gui/WorldBuild.vue`

That work introduces ground-change/repair authority, worksite actions, relocation, line dispatch and construction ice. It must be committed by its owner and consolidated before publication. Keep one authoritative ground-repair bill and one confirmation flow; do not combine `replanSite` and `reviseGround` as two independent charges. Preserve delivered and incoming cargo, relocation/input locks, finite backhoe rubble/cursors, the terrain material hard-bind fix and cave protection. The draft's fractional soil carry is a separate ledger.

After the construction work is committed, integrate in a clean worktree from current local main, resolve these APIs deliberately, and repeat types, conservation/recovery tests and all eight production cases. No ready release or manual deployment was requested for this draft, and other agents' canonical edits were left intact.
