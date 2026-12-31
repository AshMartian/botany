# Pioneer follow-up UI audit — 2026-12-31

**Pass for the reviewed paths.** Independent Astra review found gameplay evidence for the corrected camera, planning-water preview, landing effects, rollout and physical stair traversal. The blocking overhead framing and reverse-approach hull obstruction are resolved.

Reviewed the working diff in pioneer-acceptance-gaps and artifacts under playtest-results/colony/. The sole QA owner operated the game. Desktop evidence is 1280×800 and touch evidence is Chromium emulation at 844×390. Dimensions below are screenshot estimates.

## Flight camera and HUD

| Inventory | Observed evidence | Keep or change | Proposed layout |
|---|---|---|---|
| Text | View: Chase, Orbit or Top. Missing-waypoint alert clears upon waypoint selection. | Keep short labels. | Current mode beside Atlas |
| Button size | Desktop about 112×44 px; touch Chase 100×44, Top 84×44; axes 44×44. | Keep. | Content-sized buttons |
| Stacks | Six landed commands, paired thrust presets, three steering pairs. | Keep frequent controls direct. | One touch command row |
| Navigation | One cycle replaces three separate mode choices. | Keep. | C or visible button |
| Space | Touch HUD occupies 179/390 px at y≈199; previously 216 px and overhead ship disappeared. | Keep corrected framing. | Ship above controls |
| Noise and reuse | Existing navball, target and telemetry; accessible name includes visible mode. | Keep. | No secondary toolbar |

**Three whys.** Players need to inspect orientation, terrain and landing clearance to steer and approach safely. Dragging and one cycling control serve different useful functions without obscuring flight.

**Counts.** Finger-02 04–11 measured Board, one drag, three mode taps, Full, Cut and Land: seven taps plus one drag, no confirmation. Remote-03 04–08 measured Board, mouse drag, C and two clicks to complete the cycle. Returning to Chase restored the dragged view. Repeating a mode switch costs one tap or key; reversing one cycle step takes two taps. Retain this tradeoff.

## Scripted flight and landing

| Inventory | Observed evidence | Keep or change | Proposed layout |
|---|---|---|---|
| Text | Phase title, short caption; paid flight says Skip to landing. | Keep. | Lower-left caption |
| Button size | Camera and Skip approximately 123–149×44 px. | Keep. | Opposite upper corners |
| Stacks | Two commands with separate effects. | Keep direct. | No menu |
| Navigation | Camera cycle and Skip only. | Keep. | Canvas between buttons clear |
| Space | Header about 76 px including padding; ship and stair visible during rollout. | Keep. | Hatch-facing default |
| Noise and reuse | Dust dissipates before walking; world waypoint no longer covers robot. | Keep shared camera and overlay. | One footprint and caption |

**Three whys.** Players need to see the ship reach selected ground and Terra A emerge to understand where control resumes. Optional camera input and Skip earn their space; dust needs no input or label.

**Counts.** Flight proceeds automatically after the paid command. Remote-03 used one Camera click and one drag to change the directed view. Skip remains one click. Directed-camera, dust, outward-facing rollout and restored-movement checks passed. Finger-02/rollout-seconds-77-87.png shows the robot descending and clearing the hull. Local landing consumed exactly 1.2 percentage points.

## Watching a summoned ship

| Inventory | Observed evidence | Keep or change | Proposed layout |
|---|---|---|---|
| Text | Return to robot and Camera: Orbit readable together. | Keep. | Status plus actions |
| Button size | Return about 164×50 px, Camera 82×50; Watch alone 144×44. | Optional compact Watch face. | Preserve 44 px targets |
| Stacks | Two related actions while watching. | Keep direct. | One row |
| Navigation | Robot HUD suppressed while watching and restored on return. | Keep. | No competing layer |
| Space | Panel about 275×96, upper right in landscape touch. | Keep. | Center and gesture area clear |
| Noise and reuse | Existing ShipPanel and flight-camera helper. | Keep. | No tracking dialog |

**Three whys.** Tracking allows inspection without forcing a camera change on every summon. Returning restores movement before touchdown. Watch and Return are separate intentional choices.

**Counts.** Watch-01 04–06 measured M, Summon, Watch, Camera, touch drag, Return and an 850 ms W hold: four taps, one drag, two keyboard inputs. Without tracking, summon remains M plus one tap. Original camera and actual robot movement returned.

## Ground handoff and stairs

| Inventory | Observed evidence | Keep or change | Proposed layout |
|---|---|---|---|
| Text | Board and priced Refuel remain available; no stair instructions. | Keep. | Existing contextual panel |
| Button size | Board about 96×44 px, Refuel 140×46. | Keep. | Price beside command |
| Stacks | Two contextual actions beside normal movement. | Keep. | No climb command |
| Navigation | Walking and boarding independently available. | Keep. | Walk directly or Board once |
| Space | Steps-01 obscured world at hatch; Steps-03 05/17 show terrain, horizon and shoulder. | Keep corrected clearance. | Preserve sightline |
| Noise and reuse | Existing follow-camera obstruction includes opaque ship panels. | Keep. | Camera clearance separate from walking collision |

**Three whys.** Players need a continuous route between uneven terrain and hatch to approach and leave without getting trapped. Existing movement achieves this without an extra climb prompt.

**Counts.** Failed Remote-03 stalled near 6.17 m after 11 backward holds and could not walk free. Steps-02 verified hatch-facing ascent/descent with 13/9 sampled W/S holds, then 14/10 after reload. Steps-03 verified reverse approach at the same site with 14/14 sampled S/W holds, then 14/11 after reload. These are QA sampling intervals, not mandatory repeated commands. Continuous walking needs no additional click. Both approaches reached 2.07 m above the ship origin. The corrected reverse route returned beyond 7.4 m before and after reload.

## Planning-water preview

| Inventory | Observed evidence | Keep or change | Proposed layout |
|---|---|---|---|
| Text | Numeric level, elevation and risk agree. | Keep. | Coordinates and risk above action |
| Button size | Land about 288×44 px; disclosure 44 px minimum. | Keep. | Slider under disclosure |
| Stacks | Two toggles and level slider. | Keep grouped. | Planning-water disclosure |
| Navigation | Safe landing directly available. | Keep. | No Save or Apply |
| Space | Expanded sidebar scrolls; globe stays visible. | Keep. | One scroll region |
| Noise and reuse | Current water mask over retained dry terrain. | Keep. | One preview |

**Three whys.** Players need to know whether a chosen site will flood. Globe and landing gate must agree before commitment. Each adjustment should apply immediately without confirmation.

**Counts.** Water-03 02–07 used one disclosure click, End, Home and two five-key bursts. Correction cost one key, no dismissal or reselection. Center changed to 99.91% blue at 512 and 0% blue at zero, including rapid sequences. Coordinates stayed fixed, risk and availability matched, and dry value survived reload. This establishes consistency without a frame-rate claim.

## Limitations and final view

- The original remote flight failed its later stair check. Corrected fixtures retested that exact site both ways, and the final combined-source remote-04 run passed all 22 checks end to end.
- Physical tablet hardware, portrait camera cycling, pinch zoom, controller operation and arbitrary approach angles remain unverified. Pinch has focused automated coverage, separate from live visual acceptance.
- Funded-10 passed fresh gathering, crafting, paid 30%→40% refuel, reload and rejection of spent-ingredient replay. Prepared flight/walking fixtures are distinct.
- No building command or history behavior was introduced; existing structure-persistence checks passed.
- Reverse-facing stair camera can frame the shoulder tightly; the corrected view remains clear of full-screen hull obstruction.

**First view.** Keep ship above instruments, current View beside Atlas, and Camera/Skip at scripted-flight edges. Keep tracking optional. On foot, restore ordinary movement and contextual ship panel. Keep planning-water details behind the existing disclosure. No additional controls or confirmation steps are warranted.

Reviewer: independent Astra game_ui_auditor; root recorded this report from the read-only review.

## Combined-source addendum

**Pass.** After merging local main a15875af, pioneer-remote-04 passed all 22 checks in one uninterrupted prepared solo run. Rendered captures confirm camera cycling, paid remote flight, visible rollout, restored walking, reload and stairs. Frames 27–28 retain terrain and horizon during reverse approach and descent; the robot reached 2.07 m above the ship origin and returned beyond 7.56 m. Close shoulder framing remains minor polish.

The merge review also found and corrected a save boundary: personal ship and navigation records now stay separate between solo and different rooms, without broadcasting either record. All five SharedPersistence tests passed within 37 combined tests. Live multiplayer behavior was not exercised by the solo run. Existing visual inventories, interaction counts and device-coverage limitations still apply. No new blockers.
