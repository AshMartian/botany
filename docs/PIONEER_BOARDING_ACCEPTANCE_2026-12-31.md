# Pioneer boarding acceptance · 31 December 2026

## Scope and method

The hypothesis is that walking over the supported hatch starts piloting, while a side approach, a retreat partway up the stairs and an idle exit leave the robot on foot. The outward walk should be visible across the stair and ground ramp. The landing anchor, position and 30% fuel should survive a reload. The aimed target should offer the normal boarding and refuelling actions. Without methane the request should fail without spending anything. Cancelling a boarding request should return control and allow a retry.

One QA owner used the colony runner on private loopback ports 4262 and 4263 in isolated Chromium profiles. Both fixtures specify only a starting location. No equipment, goods or buildings were supplied. The parked ship has fixed yaw, so the layout comparison varies the robot’s approach to a single landing footprint. No construction, supply range or progression claim is made. All positions below are in metres on the local terrain chart, with positive Z toward the stairs. The boot height measurement subtracts 0.94 m from the collision pivot relative to the ship origin.

Run from the matching worktree with new evidence labels each time. Each scenario has a five-minute play budget plus setup and reload.

```sh
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-boarding.mjs --variant=flat --port=4262 --label=pioneer-board-flat-02
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-boarding.mjs --variant=slope --port=4263 --label=pioneer-board-slope-02
```

Each label under `playtest-results/colony/` contains the scenario snapshot, source provenance, report, checkpoint states and images, video and browser trace. The scenario reads poses and action availability from the live game. It uses keyboard and mouse, or native Chromium touch events for joystick movement, camera drags and button taps. It does not write simulation state or adjust clocks. Touch emulation does not establish hardware compatibility or frame rate on an iPad or Android device.

## First revision

Both first attempts passed 34/34 runner checks on working tree `a8fb80cf` with the uncommitted boarding and target changes. Source hash prefixes were `2e48a13d04c9` for the scenario, `3702b5575e22` for PersonalStarship, `8b8096d63026` for BoardingPath and `0cde831c7e33` for PioneerInteractionHandler. Full hashes are in each `provenance.json`. Neither run had page errors or detected developer mutations.

| Measurement                                  | `pioneer-board-flat-01` | `pioneer-board-slope-01` |
| -------------------------------------------- | ----------------------: | -----------------------: |
| Viewport and input                           |      1280 × 800 desktop |          844 × 390 touch |
| Start latitude, longitude                    |        16.875, −106.875 |    14.309752, −74.361955 |
| Landing X, Z                                 |              3758, 3744 |       5395.734, 3869.983 |
| Seven-point footprint relief                 |                   0.178 |                    0.808 |
| Anchor height relative to planning level 256 |                 +17.029 |                   −4.144 |
| Side miss X, Z relative to ship              |               −3.381, 0 |            +3.127, 5.358 |
| Partial ascent then retreat Z                |           3.514 → 7.619 |            3.356 → 7.781 |
| Last manual upper stair Z, boot height       |            2.427, 1.450 |             2.385, 1.473 |
| Automatic entry Z, boot height               |            1.100, 2.050 |             1.100, 2.050 |
| First exit sampled duration                  |                  6.74 s |                   6.94 s |
| Cancelled boarding Z                         |                   5.245 |                    4.921 |
| Second exit sampled duration                 |                  6.75 s |                   6.98 s |
| Final walking Z                              |                  10.347 |                   10.482 |

Both ships were 14 m horizontally from spawn, 0.03 m above the highest sampled ground, with no building obstacles. The lower site is exposed under the hypothetical flood level. Both actual routes were dry. The trials vary both terrain and input and do not isolate either factor statistically.

- **Pass · physical entry.** Captures 04–09 cover overhead, oblique, ground, side approach, partial ascent and upper stair. Both off-centre robots stayed outside below the hatch floor, and backing away worked. Forward input alone then crossed the hatch. The first recorded inbound samples were at Z 1.334 and 1.316. The visible robot entered the bay and gave way to the landed flight HUD at 30% fuel in capture 10. Neither run used a boarding command for this entry.
- **Pass · visible exit and control.** Captures 11–13 and 23–25 and the recorded videos show outward movement through the open hatch and down the ramp. Reviewed the desktop recording around 38–43 s and touch around 54–59 s in close view. The robot is small in the wide camera, especially on touch, but visible against the steps. The first exits each sampled 26 outward-facing visible poses between Z 1.4 and 5. Both continued over the deployed extension to Z 9. The robot stayed out during the 1.3 s idle check, then walked on command after the second exit.
- **Pass · reload.** Captures 14–16 show the same horizontal position at the landing X and Z + 9, the identical ship anchor, and 30% fuel. Robot height differed by less than 0.001 m on desktop and rose by 0.084 m on the slope. Looking away yielded no ship actions.
- **Pass · aimed controls and recovery.** Captures 17–22 show the common Pioneer reading and Board shuttle / Refuel +10% actions. E and the touch refuel action both showed Missing Methane and preserved the tank. The touch panel displayed 1 Methane · 4 Oxygen. The collapsed desktop card displayed the gain without the ingredient quantities. Escape and the visible touch Cancel boarding button each stopped the inbound walk before pilot mode. Retargeting and pressing F or tapping Board shuttle repeated the visible inbound walk and reached pilot mode. No thrust was commanded. Fuel stayed at 30% throughout.
- **Limits.** A true under-hull spawn and a rejected storage write were not forced in browser play. The service suite separately covers below-hull rejection and a failed boarding checkpoint in `src/tests/features/PersonalStarship.spec.ts`. The gameplay runs cover real off-axis ground approaches and missing-input rejection. These boarding scenarios used solo rooms only. Separate shared-room integration checks follow below. Physical devices were untested.

## Revised card and post-cancel re-entry

The second pair used the same working tree and fixtures, with scenario hash prefix `2621a660a5ae`, PersonalStarship `5badaa84133a`, PioneerInteractionHandler `98ba0523269c` and MachineGlance `3ab9e40e16e0`.

- **Side targeting.** At X −3.184, Z 0 on desktop and X +3.103, Z +5.358 on touch, capture 08 shows disabled Board shuttle and the explanation “Approach front stairs”. Desktop suppressed the F hint and pressing F did not board. Touch showed a disabled button. Both visible controls now give the price of 1 Methane · 4 Oxygen without expansion. The details control opened “Walk through the hatch to board” in 09 and closed normally.
- **Walk, exit and reload.** Captures 10–18 repeat the approach, walk-only entry, outward stair descent and reload. Both horizontal robot positions, both landing anchors and 30% reserve returned unchanged. The same small change in vertical support after slope reload remained.
- **Cancellation and recovery.** Captures 19–25 show enabled actions, Missing Methane, cancellation and renewed physical entry. Escape stopped boarding at Z 5.212 on desktop. The robot turned sideways during a short centring step and needed to turn back toward the hatch. Retreat to Z 6.059 then forward walking alone boarded again. Touch Cancel stopped boarding at Z 4.958. Joystick retreat to Z 6.082 and a second forward walk achieved the same outcome.
- **Pass · explicit commands and final movement.** Captures 26–31 and sampled recordings show the subsequent aimed F and touch Board shuttle commands, the visible Cancel boarding control, pilot HUD, exit and walking. Across all three entries per device the robot reached Z 1.10 and exited to Z 9.00. It then walked to Z 10.417 on desktop and Z 10.265 on touch. No immediate reboarding, charge, page error or developer mutation was observed.

**Final verdict.** Both `pioneer-board-flat-02` and `pioneer-board-slope-02` passed 45/45 checks. The revised desktop price resolved the earlier omission. The same scope limits apply as in the first runs.

## Spending under sustained input

```sh
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-boarding.mjs --variant=paid --port=4263 --label=pioneer-board-paid-02
```

This separate fixture at 16.875° N, 106.875° W granted four methane and sixteen oxygen before play. It checks repeated spending, without claiming the player sourced the ingredients. The 844 × 390 touch context used joystick movement and camera drag, then a real browser keyboard E hold followed by a touch hold over Refuel +10%. Each should spend one batch despite multiple 500 ms cooldown periods. Samples during each hold and a 1.2 s wait after each release distinguish a repeated debit from a single purchase. The scenario hash prefix is `f8d0ccfdb30b`, CrosshairService `89cc74d22db0`, and the handler matches the revised card run.

**Setup blocked · `pioneer-board-paid-01`.** The runner tried the ordinary inventory constructor for crafted gas. It returned null and the add operation failed before gameplay. That isolated failed run is retained. The private runner now creates declared methane and oxygen through the crafting registry during fixture setup, leaves other items with the inventory constructor, and rejects unknown items before attempting to add them. The revised runner hash starts with `f735ae7f20c7`. The browser and runner contract suites passed all 11 tests.

**Pass · `pioneer-board-paid-02`, 14/14 checks.** Captures 04–08 and the recording show 30% → 40% → 50%. The 2.517 s keyboard hold left 3 methane and 12 oxygen. The 2.550 s touch hold left 2 methane and 8 oxygen. Five samples per hold showed no extra gain and neither release spent another batch. Transactions had finished by the first samples at 187 and 185 ms, so a long pending indicator was not observed. Capture 11 and the reload check retained 50%, 2 methane, 8 oxygen and a null pending receipt. The joystick moved the robot another 2.257 m. This payment-only trial did not checkpoint a boarding or exit. Reload returned the robot to its original position at X/Z 3744, 3744 rather than the refuelling position 3757.987, 3749.047. The spending result does not establish persistence of ordinary unsaved walking.

## Shared-room persistence and retry

These are two separate integration fixtures in `tests/e2e/shared-colony.spec.ts`, on the same modified `a8fb80cf` base. Each used one private SQLite room server on loopback 4262 and two isolated Chromium contexts. Terrain patch requests to ashmartian.com received constant-height QA data. No personal save was opened. The first player used real mouse look, WASD, the common target card, and E for each refuel. The runner inspected relative foot and ship positions without steering through game APIs. Only the two named cases ran. Neither test establishes fresh-save affordability, host migration, real network timing or physical-device performance.

```sh
SHARED_COLONY_QA_PORT=4262 npm run test:shared:e2e -- --grep "private Pioneer flight" --trace=on --output=playtest-results/colony/pioneer-shared-01/playwright
SHARED_COLONY_QA_PORT=4262 npm run test:shared:e2e -- --grep "delayed legacy models" --trace=on --output=playtest-results/colony/pioneer-shared-legacy-01/playwright
```

**Pass · `pioneer-shared-01`, 1/1.** Prepared 2 methane and 8 oxygen before movement, enough for both purchases. At Z +5.250 the first E left 40%, 1 methane and 4 oxygen. F visibly boarded and Full requested thrust. While the server response was held, local and stored reserve remained 40% and the ship stayed landed. Releasing it allowed ascent beyond 3 m. The existing checkpoint harness invoked the mission save path directly and settled both reserves at 39.79651%. Reload returned the first player to a landed ship without changing the peer’s landing, position or 30% reserve.

At Z +5.093 the second E exercised a deliberately lost response after the SQL commit. The harness dropped both replies. The pending checkpoint failed, another checkpoint was refused and the uncertain client still showed 39.79651% and 1 methane / 4 oxygen. Reconnect recovered 49.79651% and zero ingredients, exactly one charge. The peer retained 30%. Returning to solo showed no stored shared position or ship. Reviewed the retained trace screencasts and `pioneer-target.png`, `held-fuel.png`, `pioneer-recovered-target.png` and `unconfirmed-refill.png`. This tested a controlled loss of replies, not a database write failure.

**Pass · `pioneer-shared-legacy-01`, 1/1.** Prepared a legacy storage depot 10 m east of the host with zero yaw, 1 methane and 4 oxygen for the host and 1 iron for the peer. The existing integration harness paused periodic writes, delayed the depot model and counted anchor repairs. The host reached X −0.298, Z +5.264 relative to the ship and pressed E. The harness ran the peer’s normal storage transfer command directly after the first SQL commit, then discarded the host’s response. The retry reused the same request ID. Two attempts yielded one refuel, 40% live and stored reserve, no remaining ingredients, and 1 iron in the depot on both clients. The model began loading once and made no anchor repair writes. No page errors occurred in either shared case.

Reviewed both screencasts and `legacy-pioneer-target.png` / `replayed-after-deposit.png`. The depot was visible beside the steps in the first frame but absent in the immediate post-replay frame. The stock and write assertions establish data consistency. Continuous depot rendering and later model visibility were not established. This test did not reload, use the deposit UI or repeat the first case’s checkpoint recovery. Both sets of evidence are in `playtest-results/colony/<label>/result.log` and `playwright/` under the same label, including the browser traces.

## Rendered action dock

**Pass · `pioneer-board-dock-01`, 2/2.** Ran `playwright.ship-tool-dock.config.ts` with one worker and only the desktop (1280 × 820) and touch (390 × 844) projects on the configuration’s private port 4876. Reviewed each project’s four screenshots and `reachability.json` in the isolated evidence directory. The parked panel stayed absent, the auger radius changed on input, and the scanner expanded after the fixture switched out of tracking. The tracking buttons were visible, hit-testable and 44 px tall. The fuel warning wrapped inside the dock. This is component coverage using scripted fixture states. It does not test an actual summon, purchase or camera transition. No compact, landscape, WebKit or full conveyor campaign was run in this check.
