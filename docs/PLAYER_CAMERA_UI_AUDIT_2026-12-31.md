# Player camera and ground actions: independent UI review

## Camera verdict

Independent `game_ui_auditor` review passed the camera and preference-feedback scope after inspecting the final rendered evidence. The final ground-action review also passes for the intended field controls, as recorded below. The separate pre-existing Inventory embedded-hotbar alternative remains Revise.

The immediate task is changing viewpoint, inspecting overhead/underfoot space and returning to walking or collecting. A single toggle expresses that decision. Existing look gestures cover the full vertical range, and immediate settings need no Save or Apply. Failed preference writes need one visible explanation and a direct retry. No persistent extra camera HUD is needed.

| Path | Observed input count | Repeat or correction |
| --- | --- | --- |
| Desktop world → changed view | One V key | One V, including retry after failure |
| Touch world → changed view | Two taps: Menu → View | Two taps; visible failure Retry is one tap |
| Open Settings → choose view | Two inputs: picker → choice | Two inputs, no confirmation |
| World → Settings → resumed play | Code-traced estimate: six desktop clicks / seven mobile taps | Direct toggle is the shorter repeat path |

Look drags, held movement, waits and reload are separate from these counts. Four touch toggles were measured at two taps each, with the navigation closing afterward. Settings cancel and unchanged selection made zero writes; changed selection made one. Rejection rolled back to the confirmed mode, and retry/reload restored the expected value.

## Visual inventory

Measurements are retained DOM evidence unless described as approximate. Keep decisions and exceptions are the independent reviewer's findings.

### Settings and adjacent quality controls

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Two-word choices; five-token V hint; seven-word error | Keep | Label, chosen value, local error |
| Button size | Picker 494×52 desktop/landscape, 332×52 phone; Back 182×48 | Keep with density exception | Shared setting alignment; narrowing saves no row |
| Stacks | One collapsed two-choice picker; four existing quality radios below | Keep camera; quality stack is separate debt | No new choice stack |
| Navigation | Back, no new tabs or competing primary action | Keep | Existing Settings route |
| Space | Header 48px; landscape camera field y145–197; later quality content scrolls | Keep | Camera above fold |
| Noise and reuse | Existing IconSelect, icons and selected state | Keep | No camera-specific replacement picker |

The full-width short field exceeds the empty-face density threshold. Retaining the shared width preserves alignment and a predictable hit target without adding a row.

### Touch navigation

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Short View label and explicit accessible camera name | Keep | Current value on tile |
| Button size | Approximately 71×44 portrait / 96×44 landscape; centre-hit checks pass | Keep | Preserve 44px height |
| Stacks | Nine commands, five portrait rows / three landscape rows | Keep behind Menu | No second camera submenu |
| Navigation | One Menu trigger; View choice closes it | Keep | Two taps to usable result |
| Space | Panels 156×246 portrait / 405×150 landscape | Keep with exception | Temporary disclosure; reticle, joystick and Jump remain available |
| Noise and reuse | Existing dock glyph and selected treatment | Keep | No duplicate persistent camera button |

The portrait panel exceeds a quarter of the screen height. Its temporary, player-opened nature and two-tap result justify that space; another submenu would add repeat work.

### World and adjacent HUD

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | No new persistent camera prose | Keep | World remains primary |
| Button size | No new persistent camera button; existing Jump thumb target | Keep | Existing movement controls |
| Stacks | No new action stack | Keep | View choice behind Menu/Settings |
| Navigation | Drone/atlas returns and reload restore expected player view | Keep | Preserve context |
| Space | Ordinary sprint reticle clear; exact-down sprint shows exterior torso; brakes/landing restore boots | Keep for camera scope | Ground targeting requires separate action evidence |
| Noise and reuse | Same animated body, not a duplicate first-person model | Keep | Recognizable own body |

The sampled final motion has no former internal neck-bearing disk or aim takeover. At a deliberate exact-down sprint, the exterior chest can cross the reticle. This is natural self-body framing; it does not establish that ground actions are unobstructed, which is tested separately.

### Failure and pending feedback

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Desktop nine words over two lines; mobile seven-word error plus Retry/Saving… | Keep | One cause and recovery |
| Button size | Retry 51.95×44; Saving… 67.75×44 | Keep | Preserve target while disabled |
| Stacks | One retry; queued quest retained | Keep | No new command stack |
| Navigation | Desktop V retries; mobile Retry is one tap | Keep | No mandatory dismissal or Settings detour |
| Space | Mobile approximately 238×95; desktop bottom-left | Keep | Reticle, movement and Jump clear |
| Noise and reuse | Existing notification and inline mobile recovery | Keep | Error priority without discarding quests |

## Evidence and limits

Ignored artifacts remain in the task worktree under `playtest-results/colony/player-camera-touch-07/` (96 gameplay checks), `player-camera-feedback-ui-01/` (15 injected appearance checks) and `playtest-results/camera-review-preserved/` (Settings evidence). The reviewer inspected all six feedback images and representative immutable raw video samples. The feedback fixture explicitly injects preference-save failures; it is not a real storage-outage claim.

Coverage includes desktop 1280×800, portrait 390×844 and landscape 844×390. Final full camera dynamics were exercised in portrait touch; landscape covered navigation and feedback. It does not certify physical iPad/Safari performance, every body preset, multiplayer animation or funded strategy. See [the acceptance report](PLAYER_CAMERA_ACCEPTANCE_2026-12-31.md) for commands, chronology and provenance.

The first view remains world and existing HUD; mobile View is behind Menu, desktop V switches directly, and Settings reads title/Back → Player camera → quality controls. Failure recovery appears only when needed.

## Ground-reach extension

**Pre-fix action verdict: Revise**, independently reviewed against desktop-06. Camera-only Pass remains valid. At the exact-down 0.260 m terrain target, Collect is enabled and one F press starts an animation, but the shoulders/chassis cross the target corridor, the hands mostly disappear, contact never occurs and Regolith stays at six. The same enabled action returns without a useful correction. Twenty-two trace frames show anticipation/reach only, stable camera/aim and a terrain target rather than an own-body hit. Before, active and after captures are retained in `playtest-results/colony/player-camera-reach-desktop-06/first-person-scoop-near-foot-*`.

The immediate blocker is a visible ground target that requires tiny positioning or angle corrections. Its next useful outcome is usable feedstock or a physical dig. Existing aim + F / the contextual touch action already expresses intent; no added posture control or confirmation earns a place. The demonstrated count is one F → animation/wait → no resource result. Repeat/correction and completed touch counts are not yet accepted.

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Collect/Dig, Move closer, short shovel instructions | Keep copy; repair misleading enabled behavior | Existing label with accurate availability |
| Button size | Desktop action container approximately 220×68 including frame; shovel buttons approximately 95×34 | Existing layout; new touch evidence pending | No added button |
| Stacks | Four existing shovel choices in a 2×2 group | Retain direct mode comparison | Reach stays automatic |
| Navigation | Equip/mode choice, then native action | Keep | No posture or reach menu |
| Space | Active close reach covers the central target corridor with exterior chassis; hands barely visible | Change | Lower through knees/hips, move pelvis back, limit close-target torso pitch/translation |
| Noise and reuse | Existing dock/progress, no new duplicate component | Keep components; repair action truthfulness | Prompt → visible contact → actual output |

The smallest recommended repair is a close-target squat with rearward hips and more upright torso, preserving planted boots, far-target forward lean, collision origin, stable camera and visible body. Hiding the body or moving the camera would conceal the posture problem. Offered reach must match feasible contact; preserve strict gates and stop offering a silently failing action.

Retest the exact slope/yaw/height, then near/comfortable/far in both modes on desktop and touch. Review active contact, hand/tool trajectory, planted boots, target corridor, actual inventory/terrain changes, repeat, interruption and recovery. Real ore selection provides foreground-object targeting evidence; live wall occlusion is not tested, although direct reticle/tap wall regressions pass. Move and undo/redo are outside this change. A fresh independent verdict is required after the repair.

## Close-pose re-review

The independent reviewer inspected the repaired first-person sequence and the oblique repeat in `player-camera-near-recheck-09/`, including raw side frames 04 and 07–12. The central torso obstruction is repaired: the torso stays below centre, recognizable hands work at the target and terrain remains visible around them. The side view reads as knee flexion with rearward hips and supported boots, then standing recovery. No visible torso-ground penetration or obvious foot skating was found in the inspected contact/recovery sequence.

The same captured-slope action now completes within the unchanged 50 mm contact gate: first-person Regolith 6→7, then the same-target oblique repeat 7→8. The side inspection deliberately uses F → V → trusted drag, followed by V/aim restoration; those extra inspection inputs are not the ordinary collection path or an eye-stability trial. The successful contact traces and rendered sequence close the original near-pose blocker. A prior 07 candidate had improved visibility but still missed contact by 53.95 mm; that failed evidence remains retained.

The measured rig suite passes 165 tests, including exact captured cross-slope cases, skin terrain clearance and planted-foot checks. This is bounded evidence, not exhaustive anatomy or terrain certification. Full desktop/touch reach and their contact clips remain pending before the broader action verdict can pass.

The later independently lowered-target recheck11 passed with the final reach-aware collar refinement: first-person Regolith 6→7 at 34.03 mm observed palm error, then the deeper oblique repeat 7→8. The reviewer inspected the final raw first-person and side frames and found no renewed torso obstruction, visible ground penetration or obvious foot skating. The final measured suite passes 169 tests; its captured-pose regression ceiling remains stricter than the unchanged production contact gate. Desktop12 subsequently passed all 269 checks, including near/far Scoop and Dig, actual loose pickup, saved results and repeated action after reload. Complete touch13 and both profiles' actual-contact clips remain pending.

## Existing Inventory alternative: Revise

Touch12 exposed a separate pre-existing Inventory problem. Its embedded hotbar slot measured 29.05 px, while the transparent top-right Remove button occupies 16×16 px and remains interactive. Those bounds overlap the slot centre, so a normal centre tap can move the shovel to the pack instead of selecting it. Source and QA hit measurements establish the cause; the retained failure image shows the resulting world state, not the open Inventory layout. The item was not lost.

The independent reviewer accepts using the existing visible field hotbar for repeat equipment selection in the ground-action trial: coarse-pointer slots are 44 px, have no Remove overlay, and directly express the intended decision in one tap. Desktop uses the corresponding number key. Initial backpack Wield still follows the ordinary Inventory route. This removes a redundant Menu → Inventory detour; it does not repair or accept the broken Inventory alternative. A corner tap inside the small embedded slot is not an accepted workaround.

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Hidden × has a Remove title; touch cannot rely on hover | Change | Explicit Remove in selected-item actions |
| Button size | 29 px embedded slot and overlapping 16 px Remove | Change | Preserve 44 px selection; separate removal |
| Stacks | Ten embedded hotbar positions | Review constrained layout | Separate assignment controls from item actions |
| Navigation | Repeat selection can stay in the field | Keep the one-tap field path | Inventory for assignment/removal |
| Space | Remove overlaps the centre-selection region | Change | Disjoint selection and removal targets |
| Noise and reuse | Shared item variant exposes a hidden interactive control | Change variant behavior | Reuse explicit selected-item actions |

The smallest later repair is to eliminate the invisible interactive overlay and expose removal separately. Retest the actual open Inventory at constrained touch size: centre-select, verify equipment; explicit removal, verify pack relocation; Wield recovery, resume play. This remains standalone Inventory **Revise** debt. It need not block the camera/reach change if initial Wield, direct field repetition, actual Dig output and reload all pass. The desired first view remains world target, current tool and native action.

## Final ground-action verdict: Pass

The independent reviewer passed the reviewed camera/reach diff and intended field gameplay path after inspecting desktop12 and touch13 reports, rendered stills and actual-contact raw video frames. The previous close-target contact failure and central torso obstruction are resolved. Working hands and tools leave readable terrain around the target; the body remains recognizable below the work area. The close squat shows knee flexion, rearward hips, supported boots and standing recovery. No demonstrated torso penetration or obvious foot-skating blocker remains in the inspected sequence. Source review confirms the original contact gates are preserved.

The immediate task is collecting visible feedstock or changing nearby terrain. Existing aim plus the native action expresses that decision; automatic posture handles the physical reach. Boundary feedback earns its space when the target is outside the supported envelope. No added reach menu, posture command or confirmation is needed. After successful digging lowers the ground beyond reach, Move closer accurately describes the next step.

| Starting state → result | Desktop | Touch |
| --- | --- | --- |
| Equipped and aimed → Scoop/Dig/pickup | One F key | One native action tap |
| Repeat equipped action | One F key | One tap |
| Select assigned shovel or empty hands | One measured digit binding in desktop16; Digit0 also exercised after reload | One measured 44×44 field-hotbar centre tap; repeated in touch16 |
| Backpack shovel → equipped and back in world | I plus three clicks: select, Wield, close | Five taps: Menu, Inventory, select, Wield, close |

Aiming drags, movement and animation/save waits are separate. Desktop12 used Inventory for repeat shovel selection; desktop16 exercises the shorter existing digit path. Boundary correction distance varies. Prepared grants and deliberate oblique inspection inputs are excluded from ordinary action counts.

### Desktop action surface

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Collect, Pick up, Dig; short Move closer/Aim farther ahead remedies | Keep | Existing concise action feedback |
| Button size | Existing approximately 220×68 framed panel includes icon/progress | Keep compound display | Add no reach control |
| Stacks | Four shovel modes in the existing 2×2 group | Keep | Automatic posture underneath |
| Navigation | Native action; equipment has an existing hotbar path | Keep | Avoid Inventory detour for repetition |
| Space | Hands/tool in work area; torso below target in inspected contact frames | Keep repaired pose | Preserve surrounding terrain visibility |
| Noise and reuse | Existing dock, tool panel and notifications | Keep | No duplicate first-person action UI |

### Touch action surface

| Row | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Short action/remedy; collapsed Survey Shovel label | Keep | Optional modes behind disclosure |
| Button size | Field equipment measured 44×44; action face approximately 154×48 in captures | Keep | Preserve centre taps |
| Stacks | Tool modes collapsed; direct action stays visible | Keep | One frequent action, optional detail |
| Navigation | Repeat equip/empty hands each confirmed by one field-hotbar tap | Keep | No repeated menu reopening |
| Space | Contact/recovery/rewards leave reticle, joystick, Jump and hotbar usable | Keep | Existing action placement |
| Noise and reuse | Shared action treatment and recognizable selected tool | Keep | No extra posture/status badge |

Desktop12 passed 269 checks and touch13 passed 274, with no reported page errors. Both modes exercised offered/rejected reach boundaries, actual loose pickup and Scoop/Dig output. Inventory, modified terrain, first-person preference and all three depot identities/anchors/orientations survived reload; repeated Scoop increased Regolith 11→12. Final near11 first-person/oblique repeat increased Regolith 6→7→8. The reviewer inspected desktop contact samples and completed touch samples for far Scoop, pickup and Dig, supplementing the near11 squat/boot review.

Each final contact export contains 56 raw frames. Desktop evidence is under `playtest-results/colony/player-camera-reach-desktop-12/video-review-reach/manifest.json`; the completed touch export is `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/touch13-video-completion/manifest.json`. The original touch export hit evidence-volume ENOSPC after gameplay passed. Its immutable recording and partial frames were preserved; a separately admitted video-only export completed without rerunning gameplay. The QA owner records the checksum-verified evidence relocation and unchanged logical worktree paths in the acceptance report.

This Pass is bounded to prepared fixtures and the reviewed views/actions. Chromium touch emulation does not certify a physical iPad, Safari performance, multiplayer, every body preset or attachment. Browser-only pointer-lock release assistance was disclosed; native Escape unlock remains unverified. Foreground ore and predicate/unit wall regressions support depth handling, but live wall-specific occlusion was not exercised. Move and world undo/redo were unchanged. The separate Inventory alternative remains Revise and is not concealed by the field path.

The first-view priority remains world target → current tool/action → visible contact → actual resource or terrain result. Camera choice stays behind mobile Menu or desktop V, and optional settings/tool details remain disclosed on demand.

## Combined-main input verification

The completed feature draft `bb2fc8de` merged cleanly with local main `80d60a52` (gamepad controls), producing `e4320451`. The merge retains own-body exclusion and the camera/pose code unchanged. Gamepad ownership moves to one global handler; TouchDock and the field hotbar use the shared world-UI blocker, and Inventory receives keyboard/controller semantics without a layout change. Independent source review found no demonstrated camera/reach conflict.

Combined TypeScript and 62 tests in nine camera/body/pinch/keyboard/gamepad/Inventory suites passed. Desktop16 passed 259 checks and touch16 passed 271, with no reported errors. Both profiles repeat native equipment selection, all action outcomes and range rejection, exact vertical views, saved inventory/terrain/preference/depot checks and collection 11→12 after reload. Counts differ from earlier runs because the shorter equipment path removes redundant Inventory/gesture checks; outcome gates remain unchanged. The shorter desktop digit path is now measured rather than only code-traced. Native merged stills supplement the retained raw pose clips; no unchanged anatomy suite or video export was repeated.

The independent reviewer read both completed reports and inspected new first-person near-Scoop/Dig, third-person touch Scoop and reload stills. Final merged-input confirmation is **Pass**: no demonstrated framing, HUD or action regression. Both profiles record three one-input repeat equipment selections. Prior raw-contact approval remains applicable to unchanged pose code; the separate Inventory alternative remains Revise. This review does not establish physical-gamepad, physical-device, Safari or performance behavior.
