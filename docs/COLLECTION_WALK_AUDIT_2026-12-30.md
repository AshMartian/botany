# Collection and grounded robot travel

Terr-A is a bipedal utility robot: intent and path planning may be autonomous, while collision, gravity, foot support and actual physical contact remain authoritative. Its useful sequence is select → approach → face and plant → reach → durable result → rise and depart. The animation should express that sequence without delaying manual movement or manufacturing an inventory receipt.

## Observed live defects and repair

The compiled HTTPS baseline was `463db0c`, with report-only local main `48b38f4`. Fresh browser contexts used controlled RAW terrain and actual keyboard/touch input. Chassis widths 80/100/130, inverse hip and corresponding arm extremes, and Bare/Clamp/Auger wrists are sampled parameters, not new player presets. Existing saves are untouched.

Walking immediately after a Scoop could raise the rendered root relative to the collision foot by about 0.32–0.37 m in a short frame. Both the travel limit and transient fall/landing dispatch could remove the collection overlay before its recovery finished. Accepted recovery now follows the moving body. Actual nearby ground is checked from the physical foot anchor, not the visually crouched/IK-adjusted root. Explicit jumps, rolls, equipment changes, unsupported ground and actual landing braces retain priority. Pre-contact travel cancellation, rebases and exactly-once contact/grant authority remain.

Horizontal two-hand spread put the uphill hand too low on cross-slopes. Both palms now spread along the ground tangent. A separately instrumented downhill miss measured 72.6 mm actual palm/contact error at the original 0.5 m visual crouch cap. A target-dependent cap of 0.6 m permits the missing lower reach. The 50 mm contact tolerance, 675 ms cadence and horizontal reach bounds are unchanged.

## Evidence and limits

Evidence is retained outside Git at `/mnt/sammy/code/Terraform-Together-worktrees/.qa-evidence/collection-walk-live-20261230/`.

- `v2` / `v2-across`: corrected live contact and walking captures. Earlier black walking images were invalid framebuffer captures; earlier ore failures selected the terrain provider and are retained as fixture diagnostics.
- `live-navigation`: two real one-finger oblique/northwest ground taps arrived with unchanged inventory and terrain. Their measured path/chord ratios were approximately 1.059 and 1.082. That excess is evidence to investigate alongside heading quantization, not proof of a single cause.
- `candidate-v5`: all nine positive-slope Scoop cases grant one unit; sampled visible hand/attachment clearance was at least 16.7 mm. These precede the separately required deeper downhill reach.
- `final-positive` / `final-downhill`: final deeper-crouch contact/geometry observations, with local gradients stored per target. Count only visible Terr-A shell geometry, not the hidden imported source skin. RAW slope settings and distant hill appearance do not establish the local contact gradient.
- `light-downhill2` / `light-wide-downhill`: low-overhead frame histories and silent video, without per-vertex/raycast or synchronous image work during motion. All three widths grant one unit; the separate wide case begins on approximately -20% local grade. Root-offset changes at overlay completion were approximately 0.4–23 mm, rather than the baseline's 320–370 mm pop.
- `deep-rig.json`: 216 actual-rig width/slope/attachment/azimuth/gesture cases, zero failures. Unit regressions cover recovery while translating, native ground targets, actual Terr-A dispatch, support boundaries/voids, strong landing, jump/roll/equipment priority and rendered contact before inventory.

Heavy geometry probes and synchronous screenshots can stall a frame longer than the recovery. Their gaps cannot certify a transition. Use the light recording for timing/visual continuity and the geometry run for sampled clearance. No physical-device FPS, exhaustive accessory self-intersection, inventory-menu customization, or paid crafting progression claim is made.

Reproduce with matching dependencies:

```sh
COLLECTION_AUDIT_OUTPUT=/tmp/live-contact COLLECTION_AUDIT_RAMP=linear node scripts/qa/collection-walk-audit.mjs
COLLECTION_AUDIT_OUTPUT=/tmp/live-transition COLLECTION_AUDIT_LIGHT=1 COLLECTION_AUDIT_KIND=scoop COLLECTION_AUDIT_SLOPE=along COLLECTION_AUDIT_RAMP=linear COLLECTION_AUDIT_GRADE=-0.2 node scripts/qa/collection-walk-audit.mjs
ROBOT_WALK_OUTPUT=/tmp/live-walking node scripts/qa/robot-walk-audit.mjs
npm run animation:audit -- --all-attachments --all-targets --out /tmp/rig.json
```

Set `COLLECTION_AUDIT_URL` / `ROBOT_WALK_URL` for an isolated candidate. `COLLECTION_AUDIT_WIDTH=130` gives a fresh wide-body downhill sample without an earlier scoop changing the target slope.

## Organic click-to-walk direction — proposal

The current touch path works, but quantizes desired travel into eight boolean directions. Character facing also uses that lookup (including a 305° front-left entry versus its 315° movement vector) and ignores new headings during an existing turn. Desktop primary click still dispatches F/pointer lock; it is not desktop world navigation.

The next focused navigation change should feed continuous planar intent through the existing Move/collision/IK path, normalize diagonal speed, and turn the body toward actual travel with bounded yaw rate. Slow for sharp turns and arrival, leave the camera independent, and choose a body-clearance-aware approach stance rather than forcing the nearest radial stance. Plan only supported, loaded and collision-clear travel; a robot can be purposeful without gliding or teleporting.

Cursor-free world click/tap should select a destination or entity, then approach and open the intended interaction. Digging and other tool use remain explicit actions. Preserve camera drag/pinch and immediate W/joystick override. Test retargeting, obstacles, slopes, narrow approaches and cancellation before changing desktop gesture semantics. This navigation proposal is not implemented by the collection repair.

## Player-task and UI review

Why now: grounded collection visibly popped when movement began. The next useful outcome is feedstock followed by travel. Existing F/tap and movement already express both intents; no new button, confirmation, settings or forced wait is justified. Measured collection remains one F, then one roughly 650 ms W hold in the fixture; real touch navigation remains one world tap. Terrain/proportion/camera setup is engineering setup, not measured player customization.

The shared action/resource/receipt row is reused. Existing roughly 68 px desktop action height and five-peer quest row remain separate density debt. The repair adds no UI or obscures the actor, target, hotbar, joystick or Jump. Independent review passed the final deeper-reach candidate: contact, sampled clearance and low-overhead recovery evidence were inspected. The exact served revision is recorded in the release handoff. The final focused suite passes 98 tests; the final rig matrix passes 216 cases.
