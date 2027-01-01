# Pioneer flight acceptance · 31 December 2026

## Original surface autopilot

**Question.** Can the pilot complete a repeatable atlas transfer at 10%, 30%, 60% and 100% fuel, and does the displayed cost predict the debit? A distant quote above 3,750 chart metres should block 10% without spending. A 1,656 m transfer should charge 5.812 percentage points at every fill, arrive within 45 m of the waypoint and retain the actual landing and remaining fuel after reload.

**Fixture.** Private Chromium at 1280 × 800 on loopback ports 4262 and 4263. Isolated saves specified only the same starting address (16.875° N, 106.875° W) and a tank fraction saved before the runner’s setup reload. No buildings, goods or time overrides. The same single parked shuttle faces the same direction, so the comparison varies starting fuel and checks different waypoint distances. No resource supply, fresh progression, optimal strategy or device performance claim is made.

**Revision.** The original runtime was `0d5fd975`. The 10% and 30% trials ran in the worktree. The 60% and 100% trials used an isolated archive of that runtime with matching dependencies and the same runner changes while the new system was being implemented. Its provenance marks omitted non-runtime files as deleted in the archive only. Confirmed hash prefixes `5badaa84133a` for PersonalStarship, `d175c7501a49` for PlanetRenderer and `f7e7190c053b` for the baseline scenario. Each label under `playtest-results/colony/` contains source provenance, the actual scenario, actions, checks and, for gameplay runs, screenshots, video, trace and save exports.

```sh
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-range.mjs --fuel=10 --label=pioneer-range-10-01 --port=4262
```

**Pass · fixed route.** Mouse and keyboard drove the robot to the stairs. F boarded. T without a destination rejected the command without spending. The pilot rotated the actual atlas, selected a distant point, acknowledged any elevation warning, recorded the quote, then located the active body, selected the fixed point and pressed Fly. The distant points are sampled quotes only, with slight variation from globe rotation. No long trip to those points was attempted.

| Evidence label         | Start | Distant quote distance, chart m | Distant action |  Finish | Wall seconds |
| ---------------------- | ----: | ------------------------------: | -------------- | ------: | -----------: |
| `pioneer-range-10-01`  |   10% |                        9,274.22 | Blocked        |  4.188% |       16.763 |
| `pioneer-range-30-01`  |   30% |                        9,266.40 | Enabled        | 24.188% |       16.434 |
| `pioneer-range-60-01`  |   60% |                        9,269.51 | Enabled        | 54.188% |       16.854 |
| `pioneer-range-100-02` |  100% |                        9,280.26 | Enabled        | 94.188% |       16.987 |

All four requested 1,655.928 chart m and landed 1,642.612 chart m from launch, 14 m from the requested point. The origin X/Z 3758, 3744 had 0.178 m of surveyed relief. The selected landing X/Z 5395.695, 3871.002 had 0.807 m of relief. Both were dry. The destination was below the hypothetical planning level 256. The same 5.811856 points were debited by the departure sample and no further cost appeared through arrival. Reload retained the actual anchor and reserve. Wall times include the command through arrival capture. There was no independent flight clock in this path. Reviewed the aerial and oblique construction views in the 30% run, plus approach, atlas, touchdown, ground and reload images and sampled video in all four runs. Distant globe captures were dark and the terrain height could be unverified when the quote was taken.

**Limits.** The original distant transfer is a fixed debit of 2.5 percentage points plus 2 per wrapped chart kilometre, followed by a scripted rise, destination terrain load, descent and walk. The 10% price limit is 3.75 chart km. At 30% or more this formula permits any address on the original wrapped chart before terrain checks. These are price calculations, not measured maximum propulsion ranges or orbital distances. At 10%, the original system allowed a trip leaving less than 10% in the tank. The remote path did not demonstrate a protected landing reserve.

**Setup blocked · `pioneer-range-100-01`.** The earlier process had not freed port 4263. No game started. The replacement used a new label after the port was released.

## Original local autopilot

**Fail · `pioneer-local-02`.** The local path used actual thrust. On the same archived runtime, `scripts/qa/scenarios/pioneer-flight-local.mjs` prepared exactly 1.2% fuel at the same starting site. The pilot selected a point 93.633 m away. The atlas showed “Fuel 1%” by whole-number rounding but accepted the 1.2% minimum. The expected result was touchdown within 5 m of the autopilot’s selected support within 110 s. Instead the ship climbed to a sampled 33.284 m, emptied its tank, coasted and touched down 67.071 m from launch after 23.612 wall seconds. The actual X/Z 3824.709, 3750.951 missed the supported target 3846.119, 3736.475 by 25.844 m. The empty tank and actual landing persisted. The final marker check failed after reload. Reviewed the quote, flight, touchdown, reload and sampled recording. This is evidence that the old entry threshold was insufficient for that flight, not a maximum-range estimate.

**Blocked · `pioneer-local-01`.** Initial aim at Z 4.91 did not expose the ship card. The runner now takes another ordinary step up the stairs when the first aim misses. The corrected attempt used a new save and label.

## Integrated diagnostics before source freeze

These two runs on the developing branch are diagnostic evidence. They use the same declared site, tank setup and input rules as the original trials. The browser runner records setup and excludes developer mutations during play and after reload. The extra `startingFuel` field is fixture-only and validated as a finite fraction from zero to one. It writes the parked ship once during setup and reloads the durable save before controls are used. Both runs passed the automated checks. Reviewed actual screenshots and video samples.

- `pioneer-orbit-reserve-01`, desktop, 10 checks. At 1.2%, a 93.514 m local route now displayed a 17.7% threshold with the actual 1.2% tank. The acknowledged waypoint remained disabled, and T also declined the flight. Reload retained the same tank and parked location. The cockpit incorrectly classified this live thrust route by the previous 1.2% price sentinel. This test establishes rejection at low fuel only.
- `pioneer-orbit-touch-01`, Chromium touch emulation at 844 × 390, 15 checks. At 30%, the launch estimate required 37.7% including reserve and disabled launch. Tapped the details and close controls, then Full, Cut, Autoland, Autopilot on to take control, Cut and Autoland again. Fuel went from 30% to 28.0068% by Cut and 26.58643% after landing. Reload confirmed the final tank and anchor. The large touch controls left limited clearance for the ship at close range.

## Flight controls and surface streaming

- `pioneer-orbit-touch-02` passed all 16 checks in the 844 × 390 touch emulator. The underfunded plan put the 37.7% minimum and disabled command together. Full, Cut, Autoland, manual takeover, Cut and a second Autoland delivered the ship about 5.08 m from the launch axis in 17.12 simulation seconds and 17.15 wall seconds after the Full command. The remainder was 26.40% and persisted on reload. The new camera kept the rocket visible in the cut, manual and guidance captures. The original open-details capture still required scrolling and landed altitude displayed a negative zero. Reviewed the images and recorded sequence.
- **Failed and interrupted** `pioneer-orbit-orbital-01`. At 108.135 flight seconds, the hidden robot’s inertial displacement passed a ground chart boundary. The normal terrain streamer attempted a polar chart switch while the shuttle was 7,210 m up and still matching velocity. The runner refused that traversal. The trace showed TerrainManager.updateChunksMeasured from the Game render callback. After the simulation stopped advancing I interrupted the run. Screens and video are retained. The trace archive is incomplete and the last report still says running. See INTERRUPTED.md in that run. The correction separates regular walking terrain updates from the ship’s tangent frame.

## Empty-tank aerodynamic comparison

**Feature test, 10% fixture.** Upright and tilted used the same launch location and identical dynamics, planning, environment/profile and service sources (hash prefixes f347ca271, 07c6f5497, fc2f5c5ff, 48f4f879f and d44b6353a). The HUD revisions differed. In both, the launch plan was disabled and the pilot closed planning, pressed Z once, let the ship burn straight up to an empty tank, then opened M during the coast. In the tilted flight only, the pilot held W after burnout until the nose tilted, releasing it before opening M. The resulting attitude was 1.14 radians (about 65°). The upright case remained at zero. The time interval starts immediately before Z and ends at first observed ground contact.

| Label                      | Peak altitude | Lateral arc at apex | Lateral arc at contact | Sim seconds | Wall seconds | Last airborne sample speed |
| -------------------------- | ------------: | ------------------: | ---------------------: | ----------: | -----------: | -------------------------: |
| `pioneer-orbit-upright-01` |    7,914.32 m |              0.00 m |                 0.00 m |      161.25 |       162.26 |                 206.02 m/s |
| `pioneer-orbit-tilted-01`  |    7,910.55 m |             90.84 m |               215.61 m |      161.14 |       162.24 |                 205.78 m/s |

**Pass for unpowered aerodynamic steering and drag.** The sampled specific mechanical energy fell from approximately −86.5 to −88.1 kJ/kg during the upward coast and to −88.8 kJ/kg near 1.2 km on descent in both cases. The empty tank stayed empty. The off-axis displacement emerged after pitching, as the new lift model predicts. These single trials show the effect on a vertical launch. They establish neither the best glide angle nor a maximum range. **No soft landing.** The game stopped both vehicles on contact without a crash penalty. At the tilted resting point, the HUD still showed about 30 m relative to the spherical datum over higher local terrain. This is not height above ground.

Both empty-tank runs passed the scripted contact and ship-reload checks. Video and screenshots showed a nearly upright return in the first run and a nose-down side profile above distinctly sloped ground in the second. **Separate robot persistence issue.** On the tilted pre-streamer build, reloading directly from the landed cockpit kept the empty shuttle at X/Z 3758, 3959.817 and put the robot back at X/Z 3758, 3745.100. The robot was 214.72 chart metres from the shuttle. No exit was requested before that reload. The ship's persistence alone does not verify proximity on foot.

## Orbital planning and the corrected flight build

The follow-up source included Game `fc07a0b6a`, FlightDynamics `f347ca271`, FlightPlanning `07c6f5497`, PlanetFlight `fc2f5c5ff`, PlanetFlightConfig `16fccdaa2`, PersonalStarship `a3fa6bfd2` and FlightPlan `bf8b9c1e0`. Each label retains its own full provenance. The profile was compressed Mars, 30 km radius and a 6 km atmosphere. All of these are prepared single-player fixtures. No funded progression or true-Mars evidence is implied. At the same dry site, the pilot aimed at the stairs, boarded via F or the touch equivalent, opened M or Atlas, inspected the four primary values and opened the detailed figures. Timings start before the initial command and end at the first observation of the stated outcome.

**Pass · `pioneer-orbit-touch-03`**. The final touch check passed 17 assertions, including the blocked 30% launch, short manual hop, takeover, Autoland and persistent result. The 844 × 390 screen kept the decision and shortfall in view. The disclosure scrolled detailed values into view. The ship landed 5.17 m from the initial axis with 26.504% fuel after 16.73 simulation seconds and 16.95 wall seconds. The corrected altitude read zero. Reviewed 05–14 and the video sequence. This browser emulation does not measure a physical mobile device.

**Pass · `pioneer-orbit-orbital-02`**. All 21 checks passed at 1280 × 800. The forecast offered launch at 100% with an ideal 507 m/s, 58.3 percentage points, 21.4 full-thrust seconds and a 10% starting reserve. The pilot launched, closed the atlas and let guidance continue. At insertion the vehicle had used 60.31955 points over 90.094 simulation seconds and 90.328 wall seconds, including alignment and coast. Remaining fuel was 39.68045% compared with a displayed 34.4% orbital landing margin. The measured great-circle displacement was 1,639.99 m by cutoff. The ship was then at altitude 7,160.43 m moving at 297.40 m/s. Its 0.015789 eccentricity gave an independently calculated apoapsis of 7,165.31 m and periapsis of 6,009.94 m. The low point cleared the modeled atmosphere by just 9.94 m. The M panel rounded these values to 7.17 and 6.01 km.

The pilot selected Circularize and Deorbit without executing either before reload. The mesh samples contained one each of the three markers and coast line. Refresh did not accumulate markers and the series stayed within the 513-point bound. The geographic heading agreed with the independent one-metre forward latitude and longitude difference. Energy remained within 1 J/kg and fuel remained unchanged on coast. Reload restored the same apsides and fuel in manual flight with the throttle at zero. The last observed pre-reload arc was 4,714.44 m and the first restored arc was 4,564.94 m. A periodic snapshot can be slightly behind the latest observed position. Screens and video showed the transition to a curved, uniformly shaded horizon and star field. The default map view looked nearly edge-on. The continuation below also inspected the orbit from the side.

### Continuation from the exact orbital checkpoint

```sh
prior=playtest-results/colony/pioneer-orbit-orbital-02
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-return.mjs --label=pioneer-orbit-return-01 --port=4263 --resume="$prior/17-reload-verified-save.json" --prior-report="$prior/report.json"
```

Only an opt-in, retained private fixture may observe the native descent terrain load as a separate authorized transfer. The diagnostic requires a trusted deorbit or Autoland click, active flight, the current service owner, a busy terrain handover, the native prepareSurface stack and an address matching the live subpoint. This allows the engine to load its own terrain. Scenarios cannot request a separate location. All 16 telemetry tests passed, including rejection of wrong-point, grounded, direct and synthetic calls. The diagnostic is not a security boundary.

The exact retained checkpoint resumed without grants or an injected location. Zooming out and dragging the globe three times revealed the orbital ellipse and the difference between the current cyan trajectory and the proposed amber one. See 05–09. The deorbit panel estimated 10 m/s, 0.8 points, 0.3 full-thrust seconds and 38.9% remaining. Actual retrograde guidance reduced fuel from 39.68045% to 38.81887%, a debit of 0.86158 points. The corresponding propulsive Δv from the mass ratio and the configured exhaust velocity was 10.477 m/s. Alignment and burn took 14.317 simulation seconds and 14.393 wall seconds. The new periapsis was 1,799.84 m.

**Interrupted after entry · `pioneer-orbit-return-01`.** The ship crossed 6 km with 38.81887% remaining. Both concurrent QA processes received SIGTERM at 20:24 UTC. Their last periodic reports still say running. Each interruption has a note, partial trace, recording and checkpoint exports. The continuation used the exact `12-atmosphere-save.json` on its original loopback origin. No grants, location edits or fuel changes were made.

**Failed guided approach · `pioneer-orbit-return-02`.** From that checkpoint, the 4,000, 2,200, 1,200, 700 and 450 m Autoland attempts declined because of reserve. At 296.69 m, speed 290.57 m/s, guidance accepted the command. Four service-initiated handovers matched the measured subpoint and succeeded. The last airborne sample still showed 243.62 m/s, far over the 5 m/s check. Contact came 225.37 simulation seconds and 225.80 wall seconds after the retained entry observation. The ship stopped, allowed exit and restored X/Z 12975.771, 4705.094 and fuel 34.19549% on reload. Both restoration and terrain handover passed before the guided contact assertion failed. This is a hard impact, despite the game presenting it as a landing. The images and recording show a dark surface approaching quickly during re-entry.

### Intermediate launch budget

**Expected cutoff observed · `pioneer-orbit-limited-01`.** At 60% the plan displayed an ideal cost of 40.8 points, 10% initial reserve and 19.2% after burn. It allowed launch. After 80.984 simulation seconds and 81.301 wall seconds, the changing landing margin reached about 25.0% and guidance stopped. The tank held 24.92989%, slightly below the displayed margin. Arc displacement was 412.57 m at cutoff, altitude 7,188.70 m, speed 187.49 m/s and predicted periapsis −20,955.76 m. This is a ground-intersecting trajectory. The available tank was insufficient for automatic orbital insertion despite the enabled launch. The UI did warn that actual burns and atmospheric losses could prevent completion.

**Interrupted and continued.** The same SIGTERM interrupted the original reload. `pioneer-orbit-limited-02` loaded the exact before-reload export on the original port, verified the retained suborbital coast, then reloaded again with the same result. No propellant was added. The 60% run ends on a manual coast. It does not establish a safe landing. Reviewed both limited-run recordings and captures. A temporary red engine loading symbol appeared over some resumed flight frames.

## Revised map, touch input and touchdown recovery

- `pioneer-orbit-map-01` desktop and `pioneer-orbit-map-02` landscape and portrait touch continued the same 100% launch's retained orbit. Both passed. The initial view fit the orbit and both apsides. A manual drag changed the viewing angle and Fit trajectory recovered the side view. Selecting Deorbit showed a separate dashed plan while the cyan path remained. No fuel was spent by planning. The retained orbit survived another reload. The portrait view kept the controls in the lower panel.
- `pioneer-orbit-stick-01` used a declared 30% fixture, started in landscape, rotated to portrait and back, then used concurrent contacts in landscape. The throttle reached 92% while another contact held the center of the stick. Cut then stopped the burn. Holding up/right and Roll right together yielded pitch/yaw/roll rates 0.354, 0.270 and 0.568 rad/s. Down/left and Roll left reversed all three rates. Both regular release and native touch cancellation let SAS damp all rates below 0.02 rad/s. Autoland hid the stick, manual takeover restored it and the subsequent Autoland retained 23.43388% through reload. **Layout issue** despite the passing interactions, the center of the landscape throttle was at x235 in the left half. Portrait x272 was correctly on the right.
- `pioneer-orbit-interrupt-01` failed its blur test. M while steering did neutralize input, but Playwright forced the first tab to remain focused even with a second blank tab in front. Recorded document.hasFocus() remained true. The run therefore could not test genuine window focus loss.
- `pioneer-orbit-recovery-01` reloaded the exact tilted flight’s 10-entry export on port 4262 after the touchdown save correction. No controls or fuel were added to the falling ship. Reload immediately after contact, before exit, retained its new anchor and empty tank and restored the avatar 11.40 m from it on the slope. This verifies proximity only. The surface was steep and this run did not prove that the robot can walk up to the hatch there.

**Pass · `pioneer-orbit-interrupt-02`**. Playwright's forced focus was turned off for this browser interaction only. The game page lost actual focus when switching to a blank tab in the same isolated context. While the initial contact remained down, pitch and yaw rates dropped from 0.135 to 0.008 rad/s after focus loss. Opening M while holding the same diagonal pitch/yaw command reduced both rates from 0.134 to 0.011 rad/s. The engine remained off and no fuel was spent. Reload confirmed the coast.

**Failed placement check · `pioneer-orbit-stick-02`**. In landscape the centers of Roll left, Roll right, throttle, Full and Cut moved to x595, x643, x749, x750 and x699 respectively. All were in the right half and reachable. The stricter check failed in portrait because the Cut button’s center was x193.28, just left of the midpoint at x195. Its hit target was otherwise reachable.

**Blocked by camera integration · `pioneer-orbit-stick-03` and `pioneer-orbit-return-03`**. The portrait Cut target moved to x299.56 and all six targets in both layouts passed hit and position checks. The pilot tapped 92% throttle but the simulation stopped at 0.0173 seconds because the camera callback referenced an undefined `direction`. Separately, the retained atmospheric save did not load because `rocketThrustDirection` was undefined. The storage warning in the game did not identify the actual error. Both failures preceded the corrected camera integration and neither demonstrated flight.

## Combined build verification

The corrected source combined draft `cc787b8b` with pending local main `b16831df` and a FlightDynamics comment update. Verified source hash prefixes in the two corrected runs were FlightDynamics `d6653aa86`, LandingGuidance `9150147b3`, PersonalStarship `54ab0876a`, PioneerFlightCamera `f6a0a6ce1` and FlightHud `d525dad7c`. Full hashes and the exact scripts accompany each report. The 28 runner contract, browser and telemetry tests passed.

The retained atmospheric checkpoint is the same one that produced the failed guided approach. The acceptance threshold is an explicit controlled contact at up to 3 m/s, with some propellant remaining. It must include a native geographic handover, exit to the surface and restoration of the final anchor and fuel. The touch run separately uses a newly prepared 30% tank at the same original launch site. It tests directional input, roll, throttle, pilot takeover, landing and reload. The orbit view check uses the retained 17-reload-verified export from `pioneer-orbit-orbital-02`, with no added fuel or input to the engines.

```sh
prior=playtest-results/colony/pioneer-orbit-return-01
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-return.mjs --variant=atmosphere --label=pioneer-orbit-return-04 --port=4263 --resume="$prior/12-atmosphere-save.json" --prior-report="$prior/report.json"
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-stick.mjs --label=pioneer-orbit-stick-04 --port=4262
prior=playtest-results/colony/pioneer-orbit-orbital-02
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-camera.mjs --label=pioneer-orbit-camera-01 --port=4263 --resume="$prior/17-reload-verified-save.json" --prior-report="$prior/report.json"
```

**Pass · `pioneer-orbit-stick-04`**. All 20 checks passed. Both orientations and the rotation back kept the stick on the left and every roll, throttle and cutoff target in the right half. With the other thumb on the centered stick the pilot reached 92% throttle, then used Cut. Combined input produced pitch/yaw/roll rates of 0.366, 0.279, 0.595 rad/s in one direction and −0.180, −0.259, −0.607 in the other. Ordinary release and touch cancellation reduced all rates below 0.02 rad/s. Autoland hid the stick and manual takeover restored it. The second Autoland produced a controlled 0.653 m/s touchdown 32.516 simulation seconds and 33.167 wall seconds after the prelaunch sample. It retained 22.21579% fuel and X/Z 3763.307, 3745.382 on reload. Reviewed the held-touch captures, on-foot, piloting, atlas and reload frames and the recorded flight. The red-orange sky can occupy nearly the entire background at altitude. The ship stayed visible above the controls.

**Pass with an input caveat · `pioneer-orbit-return-04`**. All nine checks passed on the same retained 12-atmosphere checkpoint. At the first observed 5,978.18 m, the vehicle was coasting at 297.87 m/s with 38.81887% fuel. At 3,979.07 m the runner clicked the enabled Autoland button. Despite Playwright completing that click, guidance stayed manual with the prior restore message and no new feedback. The reason was not established. A second click at the same screen coordinates after the 2,200 m threshold engaged automatic braking. The ship was then at 2,185.33 m, moving at 312.90 m/s. This demonstrates recovery on retry. It does not confirm single-click activation at 4 km.

One native surface handover loaded the measured braked subpoint X/Z 12974, 6747.159. The first descent-phase sample showed altitude 1,935.63 m, speed 1.08 m/s and 16.16799% fuel. At contact the service reported a controlled 0.485 m/s, rounded to 0.5 m/s in the HUD. The tank held 8.79573%, a debit of 30.02314 percentage points from resumed atmospheric entry. The burn drew on the protected landing allowance. The vehicle touched down 214.930 simulation seconds and 216.254 wall seconds after the retained-entry observation. Time from the second pre-click observation was 58.363 simulation seconds and 58.855 wall seconds. Exit completed on the new terrain. Reload restored the parked ship at X/Z 12968.945, 6759.289 and preserved fuel. No page error or forbidden mutation was recorded.

Reviewed captures 01–13 and recorded braking, surface transition, descent, exit and reload. A loading emblem briefly overlaid the initial restored frame. The distant planet could appear nearly black during this approach before detailed terrain became visible. The test verifies a local terrain handover. It does not establish visually continuous planet-scale detail.

**Pass · `pioneer-orbit-camera-01`**. All 14 checks passed. The six flight captures 04–09 and recording show the entire vehicle above the controls in Chase, Orbit and Top views at both 844 × 390 and 390 × 844. The ship appeared small and dark against the stars in landscape. The engine stayed off, the tank retained 39.68045% and periapsis remained 6,009.94 m. Reload resumed the same manual coast. These are emulated touch tests. No physical iPad or Android device was tested.

**Scope.** The controlled result spans the original assisted launch and retained continuations across successive builds. It establishes one orbital round trip with an actual deorbit and controlled surface recovery from the retained state. It does not prove a single uninterrupted launch-to-exit run on the final revision, an absolute fuel range, a 60% round trip, a funded fresh-save strategy or real-scale Mars flight.

### First-click investigation

The closest retained pre-threshold state was the periodic flight snapshot in `pioneer-orbit-return-02/04-autoland-4000-save.json`. The export was taken after an earlier refusal, but the actual persisted snapshot was still coasting above the test threshold at 4,099.875 m, with 38.81887% fuel. Each diagnostic used a new isolated context, that unchanged snapshot, a single real mouse click and a reload. A temporary observer captured the trusted pointer events, service ownership, busy state and native `land()` entry and result. It passed the call to the original service exactly once and restored the method before reload. No game data, command result, clock or save duration was changed.

- `pioneer-orbit-click-01` accepted a normal trusted click at 3,990.64 m. The active owner was piloting, airborne and free at entry. One click, one call and one true result led to braking.
- `pioneer-orbit-click-02` pressed at 3,997.23 m and requested a native release on observing the next busy interval. By delivery at 3,974.17 m, flight time 5.0035 seconds, the busy flag had cleared. That single trusted command was also accepted. These two runs had the original service hash in their initial provenance. Neither establishes the cause of the earlier missed click.
- **Pass during the actual checkpoint · `pioneer-orbit-click-03`**. All eight checks passed with corrected service hash `2fb751e26`. A read-only subscription observed the busy transition and signalled the runner to release the already-held mouse button. The periodic save started at flight time 5.0004 s and altitude 3,974.244 m. The browser delivered one trusted click to Autoland 24.6 ms later. At service entry the owner was current, piloting, airborne and still busy. The busy flag cleared 40.6 ms after entry. The call resolved true 2.9 ms later with no error, and braking engaged. The reload resumed manual coast with thrust off and 36.99154% fuel. This directly verifies the corrected behavior during a naturally occurring save. The test stopped after reload and did not repeat the descent. Reviewed screenshots and recordings for all three diagnostic runs.

```sh
prior=playtest-results/colony/pioneer-orbit-return-02
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-first-click.mjs --variant=checkpoint --label=pioneer-orbit-click-03 --port=4263 --resume="$prior/04-autoland-4000-save.json" --prior-report="$prior/report.json"
```

### Chase camera through vertical

**Pass · `pioneer-orbit-camera-02`**. All 16 checks passed with PioneerFlightCamera hash `020a52c89`. The same retained orbital state showed the whole hull in all three views in both mobile orientations. Returning to landscape, the pilot held the touch stick down until pitch approached zero and then released. The measured camera position relative to the hull changed by 0.0564 m between the two frames on opposite sides of zero. The largest frame change through the maneuver was 0.0863 m. No camera reversal occurred. Angular speed fell below 0.001 rad/s and the tank retained 39.68045%. Reviewed 04–10, the reload and the video. Immediate reload restored the stable orbit with zero thrust and the preceding periodic snapshot's 1.415 rad pitch. The latest −0.152 rad pitch was sampled at 14.44 seconds before the next automatic save. This verifies the coast and fuel but does not imply every attitude change is saved instantly.

### Atlas landmarks integration

Retained `pioneer-orbit-orbital-02/17-reload-verified-save.json` on port 4263. Draft `f1a9c977` with pending merge `c2cc9e5f`. The pilot opened the atlas, dragged the globe, fitted the orbit, selected the Deorbit preview, closed the atlas and steered in yaw without executing a burn.

**Visual failure despite passing interactions.** In `pioneer-orbit-map-03` all nine automated checks passed. The desktop preview still showed the Ship, Ap and Pe markers, but the Hesperia Planum label touched the Pe marker. Both cyan and dashed amber paths disappeared in 07-desktop-preview even though both mesh entries were present. The trace shows both at 50,880 ms and neither at 50,979 and 52,544 ms. In `pioneer-orbit-map-04` all 12 interaction checks passed. Both paths were visible in the two touch previews. Some faint place names overlapped the trajectory and markers. Reviewed stills, trace and sampled video. On closing the map, landscape and portrait stick input produced 0.313 and 0.269 rad/s yaw, respectively. Release reduced both below 0.001 rad/s. Both runs retained the same orbit and fuel on reload.

**Corrected atlas on desktop.** The corrected `pioneer-orbit-map-05` run used `f1a9c977` with the pending landmark merge and edits. The follow-up touch run `pioneer-orbit-map-06` used `a2241672` with pending `9e20d763`. Both recorded the same source hashes for OrbitalMap (`1a2666814b81`) and FlightTrajectoryLayer (`8786f42cba62`). The new test checks the actual preview screenshot and five further screenshots spaced by at least 380 ms. It counts cyan and amber pixels in the central 38% of the globe canvas, away from the marker clusters, and requires at least 50 cyan and 15 amber pixels in each frame. It also checks that the three marker meshes remain enabled and that the piloted globe has no place-name canvas. This test does not check the surface survey or ground label layer.

Desktop passed 11 checks. The six frames had 1,195–1,219 cyan and 245–279 amber pixels. Both paths were continuously present in these samples. The former Pe overlap was gone. After Close, D produced yaw 0.430 rad/s and release reduced yaw below 0.001 rad/s. Review included 04–08, all five follow-up frames, reload and recorded video.

**Pass · corrected touch atlas.** All 15 checks passed. Across six landscape previews the cyan count was 773–799 and the amber count 94–119. Across six portrait previews those ranges were 439–447 and 76–90. The pilot's globe displayed both paths without the Hesperia Planum overlay. After closing, the stick produced 0.308 and 0.296 rad/s yaw in landscape and portrait, respectively, both falling below 0.001 rad/s on release. Both corrected map runs retained the stable coast, zero throttle and 39.68045% fuel after reload. No burn was executed in the map-only trials.

### Circularization

The actual retained orbit was already within the eccentricity and initial radial-speed tolerances. To test a correction, the pilot let the inward radial speed grow naturally past 2.6 m/s on the unpowered ellipse. No new orbit, propellant or time change was supplied. Acceptance requires a real propellant debit, reduced eccentricity, a periapsis above 6 km, radial speed magnitude below 2 m/s, manual zero-throttle completion and unchanged apsides within one metre after reload.

**Missed input · `pioneer-orbit-circularize-01`**. The coast from the 17-reload-verified export carried inward speed to 2.605 m/s by flight time 45.415 s. The pilot opened M, inspected the circularization forecast and clicked the enabled button. The pre-click observation was at 54.847 s. The first post-click sample was at 55.736 s with the ship busy. Guidance stayed manual for the nine-second observation window. There was no burn and the prior restore message remained. Screens 04–06 and the recording show the preview and unchanged action. This run had no event probe to identify the precise point where the click was lost.

The correction run used the first attempt's unmodified `05-estimate-save.json` snapshot. Its radial speed was −2.768 m/s. The button was pressed normally and a read-only subscription asked the browser to release the mouse on the next naturally occurring busy interval. The observer recorded the trusted event and the native command result, passing through the original call. No artificial delay or forced save was used.

**Corrected busy-window command · `pioneer-orbit-circularize-02`**. The ship was moving inward at 3.359 m/s in the pre-command observation. The pilot pressed Circularize orbit at flight time 22.169 s. At 25.132 s the periodic checkpoint began. The browser delivered one trusted click to the enabled button while busy. The service was called once. It returned true 636 ms later after the save cleared. Automatic guidance matched orbital velocity and stopped thrust. From service entry to first observed manual cutoff took 5.008 simulation seconds and 6.789 wall seconds.

| Measurement  |     Before |      After |
| ------------ | ---------: | ---------: |
| Apoapsis     | 7,165.31 m | 7,054.21 m |
| Periapsis    | 6,009.94 m | 6,563.45 m |
| Eccentricity |   0.015789 |   0.006666 |
| Radial speed | −3.359 m/s | −1.545 m/s |
| Fuel         |  39.68045% |  39.49577% |

The estimate was 4 m/s and 0.3 percentage points. The actual correction used 0.18468 percentage points. The mass ratio and configured exhaust velocity imply 2.235 m/s of propulsive Δv. Guidance finished within tolerance and left a slightly elliptical orbit. The engine stayed off in manual flight. After reload both apsides were within 0.001 m of cutoff and the tank retained 39.49577%. Captures 04–09 show the plan, matching phase, cutoff and new apsides. Captures 11–13 show the restored manual coast.

**Source timing.** Startup recorded PersonalStarship `15de744ff18d`, FlightPlan `35f6f804bcc7` and usePioneerFlightPlan `cce647e49ed1`. The latter two UI files changed during the slow startup. The browser requested both modules at 21:55:40 UTC, after the hook revision `8f07eeab03b6` and before the final FlightPlan revision `2d161b07a6e6`. The maneuver selection was unchanged throughout. The checks cover accepting and executing a correction. They do not verify the final pending-command cancellation label or a selection change during the queue.

```sh
prior=playtest-results/colony/pioneer-orbit-circularize-01
npm run qa:colony -- --scenario=scripts/qa/scenarios/pioneer-flight-circularize.mjs --label=pioneer-orbit-circularize-02 --port=4263 --resume="$prior/05-estimate-save.json" --prior-report="$prior/report.json"
```

## Combined map check after atlas integration

On merged draft `91da93ce`, the retained orbital fixture tested whether coast and selected deorbit paths remained visible through repeated updates, with one shuttle locator and usable flight controls after Close. Source SHA-256 prefixes were `5c172bb694bb` for OrbitalMap, `8786f42cba62` for FlightTrajectoryLayer and `2d1d6a4fc7ef` for the map scenario. No burn was requested.

- `pioneer-orbit-map-07` timed out on initial navigation at 300 seconds before gameplay. The failed setup remains in the evidence directory.
- `pioneer-orbit-map-08` passed 15/15 checks. An isolated runner copy allowed 600 seconds for initial navigation with a matching overall allowance. Setup took 27.9 seconds. Gameplay and reload deadlines were unchanged. The runner diff is in `playtest-results/colony/pioneer-public-prep/navigation-only.diff`.
- Six frames in each emulated touch layout showed both traces. Cyan/amber pixel counts ranged from 788–797/98–105 in landscape and 437–445/78–97 in portrait. Captures 04–08 and 10–14 and the recording show clear Ship, Ap and Pe markers and a single Locate shuttle control. After Close, joystick yaw rates reached 0.253 and 0.332 rad/s and fell below 0.0003 rad/s after release. Reload restored the manual coast and retained the fuel. No page errors or developer mutations were recorded.

## Continuous mission recording

**Gameplay 27/27, visual failure · `pioneer-demo-01`**. The private 1280 × 800 preview on `a69f6091` tested whether a robot could walk aboard, reach orbit and save a second destination in one continuous session. The pre-Play fixture created a disposable guest with 7 methane and 28 oxygen. Terrain, position and initial fuel were natural. This demonstrates spending prepared materials. It makes no claim about earning them through progression. The runner used ordinary controls from Play onward, without skipping the opening, overriding clocks, moving the player through diagnostics or adding supplies.

The first selection was X 800, Z 6304. After touchdown and robot rollout at 30%, seven separate E purchases consumed all supplied gases. Capture 15 shows a **presentation failure**. The tank read 0.9999999999999999 internally, while the world card showed 99% and still offered “Refuel +0%” at the normal price. The pilot walked up the supported stairs, crossed the hatch without a Board command and launched through M. Ignition to first observed stable coast took 90.000 wall seconds and 89.996 simulation seconds. Apoapsis reached 7,164.55 m, periapsis 6,017.67 m and remaining propellant 39.73382%.

The pilot selected and saved X 15524.91, Z 4144.21. The deorbit panel was a preview only. This run ended at a second waypoint without commanding another landing. Reload retained manual coast, fuel, depleted inventory and waypoint. The first reload screenshots still showed the loading graphic, so they establish no claim of unobstructed cockpit presentation.

The retained directory `playtest-results/colony/pioneer-demo-01/` includes the uninterrupted raw `video/page@f6e615e816ee75840ebc5b354101ea38.webm`, trimmed silent `Pioneer.mp4` (193.8 s), `chapters.txt`, sampled recording `review.jpg`, screenshots 01–33, pre-Play and checkpoint saves, source hashes, action trace and `report.json`. The shared resource guard admitted a single browser job and the two-thread encoder ran after browser closure in the same scope.
