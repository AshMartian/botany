# Terr-C mechanical animation repair

Status: implementation under verification. This milestone is not ready to ship until the gameplay, visual and release gates below pass. The [earlier critique](TERR_C_ANIMATION_CRITIQUE_2026-12-31.md) remains the historical failure baseline.

The autonomous cut already travelled from the far edge toward the chassis. Its bucket mouth and teeth faced outward, so the heel led that pull. The repair turns the bucket anatomy inward and reverses curl while preserving the authoritative planner and resource receipts. Manual operation now borrows the same world boom, stick, bucket and hydraulics instead of rendering a second arm. Its contact path draws inward at the requested floor and lifts clear before an outward return. The bearing sits 20 cm farther outboard; an outboard clearance arc and a full-shell compact endpoint avoid the fixed drill mast and housing. Whole moving triangles and hydraulic instances are tested against those housings.

The contact solve evaluates real steel, including track pitch/roll, with gravity-aware support. Direction checks identify fixed tooth vertices, compare their orientation and travel, and deliberately reverse the stroke or flip the geometry. A reachable wrist or minimum-height test alone cannot approve the direction.

## Mechanism and material lifecycle

- Tool requests follow the current ore/tunnel order or explicit manual choice. They retract and secure the current attachment before exchanging hardware and deploying. Manual input remains unavailable while the machine completes its carried load or a safe handoff. A power interruption freezes motion; emergency exit cancels only unfinished progress and preserves accepted cuts and cargo.
- Three powered seconds secure attachments before autonomous travel or a new mine bench. A three-second docking alignment is added when the receiving heading differs. Chassis turns are bounded; 44 pooled tread shoes follow actual distance and differential turn instead of a timer.
- Accepted cut receipts drive gradual bucket load, bounded cut fragments and a short gravity-based lip-to-hopper shower. Previewed, rejected and empty cuts cannot create carried material. Manual receipts are exposed only after the transaction saves.
- A persisted three-second unload batch keeps cargo aboard until an atomic home/lift transfer. Full receivers wait, partial batches retain their remainder, recall clears only uncommitted presentation, and zero power cannot discharge. Optional new save fields preserve legacy compatibility.
- Actual home and landing trays receive the stream. Home geometry remains at the original built location; a landing remains fixed as the robot departs. The renderer aims at the actual tray through the moving chassis transform. A separate shared rear gate appears in previews as well as placed models.

The native ore rig withdraws its actual cutter along the bore axis before folding its carriage and returning the crawler. It reaches the raised dock transform before reparenting. New deployments blend from the displayed compact pose; the first unmodified observation still reconstructs an existing saved trip. A closed or disposed control handle cannot trap Drive or resurrect a parking lease.

Each bucket uses one load mesh, 12 pouring-grain instances and 24 cut-fragment instances. Hopper presentation uses one fill, the shared gate, 24 grain instances and one merged tray per receiver. Effects have no collision, excavation, inventory or credit authority. Root/chunk replacement and scene disposal retire or replace presentation objects.

The added handling times affect mobile throughput; stroke yields, construction costs and paid resource rules remain unchanged. Stationary local extraction retains its existing production cycle. Reload restores persisted unload custody/elapsed time and reconstructs safe presentation, rather than promising continuous sub-frame poses.

## Repository skill and references

The [machine-animation skill](../.agents/skills/machine-animation/SKILL.md) is embedded in the repository and indexed for future machine work. Its [reference report](research/MACHINE_ANIMATION_REFERENCES.md) records the live Notion Game Development page and relevant primary resources, including directional material-point contact, articulated interaction, state ownership, effects and profiling. No rig, generator or runtime dependency was imported.

## Acceptance gates

Root is the sole gameplay QA owner; implementation workers do not run competing browser trials. Use the canonical host admission launcher, matching dependencies and owned disk scratch. Retain failures and exact source/evidence identities.

| Gate | State |
| --- | --- |
| Direction, steel contact and deliberate negative controls | Passed R7c: actual bucket/manual rig checks, pitched/rolled tracks and reversed geometry/stroke controls. |
| Fixed mast/head clearance, handling, custody and mine envelope | R7c: 134 tests passed, two existing skips across 11 files; full moving-triangle and hydraulic-instance gates cover seven fold cases. |
| TypeScript and changed-file lint | Passed R7c. R8 rechecks camera, aim retention and immediate attachment readiness repairs. |
| Continuous simultaneous side/cutaway and three-quarter mechanical fixture | R7c: 315 samples, 19 healthy captures and retained video show actual deep ore withdrawal/fold/dock, inward scoop, carry, bucket pour, compact travel and hopper discharge. Measured stow slew 2.103 rad/s; reversed directional controls fail as intended. |
| Normal-input desktop custody and recovery | R7c: 52 checks passed, no page errors or hidden mutations. Two scoops, exchanges, driving, stow, interrupted unloading, power loss/reload, exact transfers and a subsequent open-Dig haul/return completed. |
| Independent surface visual/UI audit | R7c Revise: open-Dig camera hid the unload receiver, and automatic remount reset the selected heading. Camera follow and aim retention repairs await R8 rendered re-review. Mechanical synthetic direction/withdrawal is supported separately. |
| Constrained touch completion | R7c manual cuts and exchanges worked; redundant QA navigation after Drive returned to the inspector failed. R8 waits on the returned inspector and verifies actual attachment readiness before capture. |
| Underground ramp/landing/receiver and next cut | R8 queued with a declared prepared corridor and eight seeded hopper units. Diagnostic observation is separate from normal command/custody checks; no funded deep-mine campaign claim. |
| Combined local-main validation and public compiled smoke | Pending final acceptance; no Ready commit. |

Verification artifacts are retained under the evidence root, including R4's outdated hidden-arm assertion and R5's new geometry-test precision/feed-reference failures. R6 corrects those test references and includes the model-disposal escape case. R6a source checkpoint was `113ebd9b`; each admitted attempt records its exact commit and binary diff. The complete matching dependency target is recorded in `dependency-link-r5.json`.

Evidence root: `/mnt/sammy/qa/terr-c-motion/`. The synthetic fixture declares authored cuts and receipts and cannot establish paid colony progression. Normal-input feature trials declare their flat terrain, prepared structures and inventory funding separately. Full endgame campaigns, untested natural sites and physical-device FPS require their own evidence.
