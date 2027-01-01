# Player animation and camera audit

The player needs the first-person view to travel with the animated head, including physical crouches and landing poses. The former view used a collision proxy and the gaze layer replaced the head track with bind-pose aim. This preserved a stable reticle but discarded authored head motion. The revised default reads the final head transform; an animation can separately own a temporary camera shot without changing the saved first/third-person preference.

This inventory concerns the local player actor. Resident work animations, machinery, the construction drone, atlas and starship cameras have different owners. They are not silently converted into player-head cameras.

## Evaluation order and coordinate contract

1. Before animation evaluation, `HeadLook.prepare` removes its own previous additive correction. A fresh authored write is preserved. This prevents gaze accumulating when a clip omits a head track.
2. The animation controller chooses/blends the source clips. Character rotation and the collision body establish the current root transform.
3. `Character.beforeRender` aligns the visual root, applies foot/pelvis IK, then evaluates Terr-A tool, fall, brace or roll overlays.
4. Additive gaze applies the current player aim over the authored head quaternion. The authored residual remains intact; the landing roll releases gaze so the full physical head pose survives.
5. `HeadPose.publish` records the final head origin, skinned eye mount, head orientation and camera orientation for this scene/player/frame. The camera consumes that result after character evaluation.

The eye is an actual animatable transform hierarchy beneath the Head bone: `Head → playerEyeMount_<playerId> → playerEye_<playerId>`. The calibration parent carries a named bind-space mount `(0, 1.605, 0.26)` metres, with the existing head/neck/depth fitting adjustments. Its forward clearance initially preserves the prior view calibration; it is not a claim that the point lies at the exact centre of every helmet visor. The exact Head inverse-bind matrix supplies the parent's calibrated pre-transform, without decomposing or guessing the mirrored rig's axes. Its translation supplies the fitted mount. Collision-proxy position does not supply the eye.

The child starts at local position zero and identity quaternion. `publish` updates the calibration parent only; it never resets the child's authored translation or rotation. Its absolute world transform is therefore the final camera attachment, inheriting Head/root motion while supporting a dedicated eye track. Child translation uses bind-space metres. `mountPlayerHeadPose` returns the exact `eyeMount` and `eye` nodes, and the published pose provides their IDs. Babylon `AnimationGroup` tracks can target the eye child's `position` and `rotationQuaternion` like other transform tracks. Camera orbits that deliberately leave the head use the separate animation-camera shot owner so its view/masking/return policy remains explicit.

Head orientation comes from the actual skinned bind forward/up axes, orthonormalized to remove scale and account for the mirrored imported rig. Eye orientation uses the actual eye child's world axes by the same method. A full-aim residual extends the camera beyond the head's anatomical gaze clamps to ±90° without applying look twice. `headRotation` describes the actual head, `eyeRotation` includes authored eye motion, and `cameraRotation` adds the aim residual to that eye orientation. Camera and animation overrides never write the published pose back into the skeleton.

`getPlayerHeadPose(scene, playerId)` is observation only. It returns reused vectors/quaternions plus `valid` and `frame`; callers copy values. Publication belongs to one active binding. Replacement retires only the old binding's two owned anchors. Disposing an old actor cannot delete a newer actor's pose/nodes, disposed roots invalidate their pose, and another scene/player cannot read it. Anchor disposal stops its own node animation and preserves unrelated attachments. Missing-head rigs return no binding and require an explicit camera fallback rather than a fabricated transform.

## Animation inventory

The default local player uses `SpaceGirl.glb` beneath the Terr-A shell. Direct inspection of its GLB channels found all nine source groups have Head translation, rotation and scale tracks. Counts below are authored rotation keys, not rendered frames or acceptance results.

| Motion                                                         | Implementation / authored Head rotation keys                                          | Head/camera policy                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Idle                                                           | Source clip, 201 keys                                                                 | Final animated eye and authored nod; additive player gaze                         |
| Walk                                                           | Source clip, 29 keys                                                                  | Final head follows gait and IK; additive player gaze                              |
| Run                                                            | Source clip, 18 keys                                                                  | Same default; no collision-anchor stabilization                                   |
| Sprint                                                         | Source clip, 14 keys                                                                  | Same default; retain authored head movement                                       |
| JumpStart                                                      | Source clip, 13 keys                                                                  | Track takeoff head translation and rotation                                       |
| JumpMiddle                                                     | Source clip, two keys                                                                 | Track source pose and procedural airborne overlay                                 |
| JumpFinish / planted brace                                     | Source clip, 20 keys; procedural arm/contact support                                  | Track the actual landing head and root correction                                 |
| Falling                                                        | `LandingPose` adds spine posture and a 12° Head contribution                          | Preserve that authored/procedural head contribution                               |
| Landing roll                                                   | `LandingPose` rotates pelvis through 360°, tucks spine/neck/head and resolves support | Release gaze; temporary animation-owned shot can pull back and return             |
| Collect                                                        | `ToolMotion` one-hand reach plus support arm                                          | Track final posture, head position and authored head residual                     |
| Scoop                                                          | `ToolMotion` two-hand near squat or far fold                                          | Same default through actual contact and recovery                                  |
| Pick                                                           | Timed tool stroke and grip                                                            | Same default; existing contact transaction unchanged                              |
| Dig                                                            | Timed shovel stroke and grip                                                          | Same default; existing contact transaction unchanged                              |
| Raise                                                          | Timed shovel stroke                                                                   | Same default                                                                      |
| Flatten                                                        | Timed shovel stroke                                                                   | Same default                                                                      |
| Smooth                                                         | Timed shovel stroke                                                                   | Same default                                                                      |
| Held scanner/clamp/auger/shovel/pickaxe and other carried gear | Terr-A held-arm/attachment layers; support during landing                             | Head publication follows the final shared rig; no parallel camera rig             |
| Dance                                                          | Source-only clip, 572 keys; not selected by the ordinary player controller            | Covered by generic head-track preservation; does not become a new gameplay action |
| JumpMiddle.001                                                 | Source-only variant, 15 keys; ordinary controller selects JumpMiddle                  | Covered by the same generic policy; no new selection path                         |

True drops select the roll only after the existing impact/descent/clearance checks; this camera work does not lower those gameplay thresholds. Ordinary jumps and shallow settling retain their existing motion choice. Tool reach, physical contact gates, provider durability, cancellation and inventory authority remain in their existing systems.

## Verification status

Written real-rig regressions seek all source clips at three phases, verify preserved authored head residuals, repeated evaluation without drift, anatomical gaze, gaze release and external writes. Head-pose tests compare the default child's actual world transform with the former skinned mount, root/rebase translation, full vertical aim, scene/player isolation, missing-head fallback and replacement/disposal ownership. A dedicated eye-only animation translates and rotates the real child while leaving the Head bone unchanged; repeated publication and frame-fit updates must preserve that authored eye transform and move the published camera pose. These tests have not been claimed passed before the shared guarded run.

Rendered acceptance must inspect idle/gaits, jump/fall/landing, near/far action contact and recovery in both views, plus temporary-shot entry/escape/return and interruption by another camera owner. Check actual eye/pose agreement, aim/input behavior, body/terrain clipping, visible hands/tools, readable targets and native action output. Numerical head attachment alone cannot certify comfort, framing or anatomy. Engineering seeks of a rare roll remain distinct from a normal-control playable drop and from funded progression.

## Authoring an eye track or a temporary camera shot

The hierarchy is an actual animated `Head` transform → calibrated `playerEyeMount_<playerId>` → animatable `playerEye_<playerId>`. The calibration parent retains the exact inverse-bind transform and fitting adjustment. The child starts at zero local position and identity quaternion; publication never resets its authored transform. An animator can add a Babylon targeted position/quaternion animation to that child without moving the head bone. The normal camera reads its final world pose; anatomical look residuals retain the player's full vertical control range. A camera effect must not write its result back into Head or player look input.

Use the eye child for head-local camera motion. Use an animation-camera lease for an external shot, orbit or other temporary view. `AnimationCamera.ts` scopes directors by scene and player; tracks provide a world position, normalized quaternion, obstruction pivot and weight. Higher priority wins, equal priority uses the newer lease, and ownership changes blend between shots. Every track requires a finite lifetime. Missing/invalid/throwing samples release safely. Explicit release and expiry blend out; an external-camera or workshop handoff clears ownership so an old shot cannot reappear.

```ts
const lease = animationCameraDirector(scene, playerId).play({
  owner: 'landing-roll',
  priority: 50,
  maxDurationMs: 2000,
  blendInMs: 0,
  blendOutMs: 160,
  sample: (context) => landingRollCamera(context, animation.rollPhase),
});
// Also release on interruption and actor disposal, not only natural completion.
lease.release();
```

The actual landing-roll controller owns this lease while the existing roll is active. Its phase-shaped weight pulls back before the full revolution, travels through a short external arc, and returns near recovery. This does not introduce a new roll trigger or change impact thresholds. Other source clips and actions use the animated eye by default. The ordinary camera obstruction rules constrain the external position, and head visibility follows the actual camera distance so a pulled-back shot shows the helmet.

Selected view and effective view are separate: an animation never saves or restores a preference. If the player chooses a different view during a shot, the return uses that current choice. Contextual actions and held repeats are suppressed while a shot owns aim; movement and view selection retain their existing rules. A menu does not stop the underlying physical animation, so its bounded shot can finish behind the menu. Another active camera or workshop takes ownership and cancels the shot. No new posture button, camera confirmation or persistent HUD element is added.

Frame order is explicit: animation evaluation → IK/action/gaze → eye publication → player-camera update on `onBeforeCameraRender` → reticle picking on the same phase → rendered-frame contact gate. The normal player initialization registers camera follow before reticle picking. `animationSnapshot`, `animationCameraSnapshot` and `getPlayerHeadPose` are observation APIs for audits; prepared engineering playback is kept separate from ordinary gameplay evidence.
