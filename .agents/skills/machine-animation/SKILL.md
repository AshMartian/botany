---
name: machine-animation
description: Author, repair or independently audit Terraform Together articulated machines, including Terr-C scooping direction, drill and arm switching, stowing, tracks, soil effects, hopper fill and unloading. Use for visible machine motion, contact, phase continuity, pause or reload changes; require evaluated rig measurements and normal-input visual evidence before release.
---

# Machine animation

Make the mechanism perform the work it claims. Preserve gameplay authority and inspect the actual moving steel, contact and material path. A numerically reachable endpoint or attractive still image cannot approve an action.

Read the relevant row of [RESOURCE_INDEX](../../../RESOURCE_INDEX.md) and only the one to three files needed next. Consult [reference provenance and tool selection](../../../docs/research/MACHINE_ANIMATION_REFERENCES.md) when choosing an approach. Use existing rig, motion and receipt systems before proposing a new dependency. Follow [one-agent playtesting](../../../docs/AGENT_PLAYTESTING.md); appoint one gameplay QA owner. Read the [game UI audit skill](../game-ui-audit/SKILL.md) for player-visible changes.

## Establish the failing action

1. Retain the source revision, save, input path, camera and uninterrupted failing stroke. Name the player's intended result and the authoritative work/transfer receipt. Separate observed defects from suspected causes.
2. Label chassis, slew pivot, boom, stick, wrist, bucket cavity, cutting lip, tooth tips, drill axis, hopper and receiving port on the actual model. Record units, engine handedness, up/forward axes, parent transforms, clock and saved-world/rebased/chassis spaces. Convert a target once into its declared frame.
3. Specify the permitted motion: a backhoe pulls through material toward its pivot while curling; a loader or front shovel can push. Do not infer direction from a variable called forward or from screen left/right. Quarry advance away from home is a different direction from an individual backhoe stroke.

## Prove scoop direction before adding effects

- Define the intended cutting interval, near/far endpoints and cutting direction in chassis space. Distinguish lowering, cutting, retaining, lifting and dumping attitudes.
- Track fixed local tooth vertices through evaluated world matrices. Record tooth velocity along the intended cut and distance toward the pivot; compare the mouth, heel and shell with the direction of incoming soil. A bucket dragging its back through soil fails even if its target path is correct.
- Check the actual rendered terrain and cut surface, including slopes and existing holes. Check tooth engagement, bucket underside, boom/chassis and return-path clearance. A joint origin or native heightmap alone cannot establish contact.
- Include an intentionally reversed stroke or flipped bucket as a negative control. It must fail the directional/geometry test. Repeat at different chassis yaws and translated work positions so world/chassis sign errors cannot hide.
- Check the full moving steel against fixed machine housings as well as terrain. Endpoint or vertex-only clearance can miss a long beam crossing a casing; use triangle/obstacle intersection or a justified surface/sweep bound, including hydraulic instances. Keep the compact endpoint clear after changing a pivot.
- Derive reach, joint limits, contact tolerances and sampling density from this rig. Sample between phase boundaries and refine around close passes. Keep rigid links rigid; reject or replan an unreachable cut instead of disguising reach failure with a floating target.

## Give each phase one owner

Keep requested tool, active tool and transition phase distinct. Derive an automatic tool choice from the actual work target and material, respecting explicit supported player modes. Handle a new request at a safe boundary; preserve accepted payload while clearing contact, stowing the outgoing tool and deploying the incoming tool. Show pending or blocked feedback through existing controls. Do not conceal an extended loaded tool by toggling visibility.

Use a small explicit phase controller with entry, update and exit responsibilities. Record what permits each transition and what an interruption preserves. Do not turn every animation frame into a saved gameplay transaction.

Distinguish readiness to work from acknowledgement that an attachment is compact enough for travel. Acquire a shared rig only after its previous owner finishes stowing; keep that ownership until a real compact acknowledgement. Back-navigation may release camera/input while a powered-down mechanism retains its lease. Capture newly committed receipts before destroying a UI callback, and use fresh simulation time/power when recovering from an invalid target. Test immediate exit before the first frame and a haul → return while controls remain open. Only one owner may draw carried soil at a time.

Separate the camera lease from attachment ownership. Controls left open during hauling must keep the actual crawler, gate and receiver visible after the manual actor parks. Automatic remount must retain heading, attachment, reach, pitch and view choice; initialize defaults only for a deliberate initial entry or new site. Invalidate the old attachment readiness immediately when the player selects another tool, then wait for the evaluated hardware acknowledgement.

| Phase              | Visible requirement                                                              | Authority and interruption check                                                                                       |
| ------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Approach/deploy    | Grounded chassis; tool clears storage mount and reaches the workface             | A valid target permits approach, not an inventory award. Cancel keeps unaccepted stock.                                |
| Cut/drill          | Teeth enter and pull/curl, or auger aligns, rotates and feeds along its axis     | Accepted work controls removed material and output. Never multiply condition or powered cadence again in presentation. |
| Lift/carry         | Loaded bucket retains soil and clears intact terrain before slewing              | Retain accepted payload through power loss, pause and retargeting.                                                     |
| Bucket to hopper   | Lip faces hopper; soil falls into its actual opening; bucket load diminishes     | Distinguish this internal transfer from hopper-to-depot unloading. Match each to its own custody record.               |
| Stow/travel        | Compact boom/bucket and retracted drill before departure; bounded heading change | Coordinate departure with a safe stow gate. Drive tracks from actual displacement and preserve ground support.         |
| Hopper to receiver | Quantitative fill, gate/chute motion and a stream toward the receiving port      | Remove only accepted units. Partial/full/absent receivers preserve the remainder; no empty or blocked phantom spill.   |
| Recover/idle       | Return to a useful safe pose without snapping or cycling forever                 | Reconstruct from saved task, progress and custody. Do not replay a completed grant after reload.                       |

Use simulation time/progress for work and effects. Stop new contact dust, drill spin and pouring when work stops; retain held material. Bound smoothing and angular velocity, including heading wraparound. Define whether reload restores a persisted phase or a safe reconstructed pose and test that actual contract. Never claim sub-frame continuity from a static reload screenshot.

## Make soil follow the work

Anchor cut fragments to the real contact region and material; constrain payload and discharge to the accepted volume/quantity. Keep effect randomness deterministic or bounded so a screenshot can be reproduced. Use an explicit particle/instance cap and lifetime; reuse pooled geometry and materials. Decorative soil must not collide, become collectible, remove terrain or award resources. Do not use sparks as generic regolith dust.

Keep streams in the correct moving frame. Test bucket lip to hopper and hopper outlet to receiver separately. Check empty, partial and full fill silhouettes from the side, including when the machine rotates. Retire emitters and buffers on disposal; do not leave stationary clouds behind a moving root.

## Measure and review the continuous action

1. Run relevant rig, phase, conservation and persistence checks. Cover tool switches both ways, rejected targets, loaded retargeting, return travel, partial/full receivers, low condition, power loss, pause and reload in each affected phase. Exercise reduced frame rates and a large frame gap without duplicate cuts or transfers.
   Directional negative controls must reverse actual steel geometry or measured movement; force all parent/world matrices before sampling. A passing label or stale transform cannot demonstrate that a backwards scoop would fail.
2. Have the single QA owner play through ordinary controls with declared fixture funding or a clearly separate fresh-save claim. Show at least two uninterrupted strokes and a complete stow → travel → unload → return sequence. For underground changes, include the actual ramp/landing and receiving route, not just an isolated surface rig.
3. Capture matched before/after side and front/three-quarter views, plus a revealing second angle of the same continuous timeline. Keep model selection outlines and diagnostic arrows out of the final visual judgment. Inspect contact, loaded lift, reversals, switch boundaries and unloading frame by frame; retain the full-speed video too.
4. Record source/served revision, save/scenario, cameras, renderer/device, inputs, sampled intervals, receipt identities and quantities, contact/direction/clearance measurements, failures and reload outcomes. Keep traces, videos and measurements outside commits. Distinguish authored poses, measured observations and untested cases.
5. Compare active, idle, paused and disposed cases at realistic machine counts. Report measured meshes/instances, source geometry, draw calls, effect caps and CPU/GPU timing scope. Mesh count is not draw-call count; a fixed isolated scene is not animated-colony or physical-device performance.
6. Before Ready, send the worktree, complete diff/new files, normal-input footage, sampled measurements and check outcomes to an independent `game_ui_auditor`. Ask it to inspect rendered motion before source and issue Pass, Revise or Unverified. Fix blockers and repeat affected evidence after material changes. Numerical tests cannot waive a reversed scoop, hidden collision, instant tool pop or missing unload.

Run browser/build/types/test/install work only through guarded npm scripts or the canonical host launcher. Keep one bounded job and one pending admission per QA owner; wait in place when queued or blocked. Use owned disk scratch, preserve profiles/saves/unique evidence and stop only owned helpers. Follow the current [resource runbook](../../../docs/QA_RESOURCE_INCIDENT_2026-12-31.md) and local release procedure; do not copy an old command that bypasses admission.

## Terr-C starting points

- Rig and contact: `src/models/building/BackhoeRig.ts`, `src/models/terrain/BackhoeMotion.ts`, `BackhoeWorkPlan.ts`.
- Work and custody: `src/services/ExcavationService.ts`, `src/models/machines/TerrCLocal.ts`, `TerrCMine.ts`.
- Presentation: `src/services/MachineActivityService.ts`, `BackhoeSoilView.ts`, `MineLiftView.ts`, `src/models/building/OreRig.ts`.
- Known failure baseline: [Terr-C animation critique](../../../docs/TERR_C_ANIMATION_CRITIQUE_2026-12-31.md). Treat it as a repair list, not proof that a later implementation passed.
