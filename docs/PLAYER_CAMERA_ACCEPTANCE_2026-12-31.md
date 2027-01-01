# Player camera acceptance

**Current verdict: prepared-fixture camera/reach gameplay and independent UI review passed, including the latest-main input integration; publication remains a separate release gate.** Combined revision `e4320451` passed types, 62 focused tests, 259 desktop checks and 271 touch checks, including exact vertical aim, native action/range rejection, inventory/terrain/camera/three-depot reload persistence and repeat collection. Earlier desktop12/touch13 contact clips remain accepted for the unchanged pose. Revised motion passed 169 measured tests and 15 live failed-pose/repeat checks. Camera baseline96 and isolated feedback UI15 passes remain retained for their original scope. The embedded29px Inventory Remove overlap is separate unresolved UI debt; accepted field hotbar controls measured44px. No funded strategy or physical-device performance claim is made.

The camera trial is a **prepared fixture**, not a funded progression or strategy claim. One QA owner runs the scenario, inspects the live scene and artifacts, checks the resulting inventory and repeats play after reload. The working tree is `codex/player-first-person`. Earlier trials were based on local main `9d2fe53c`; the admitted resume starts from `60bef19a`, which merges canonical main `bd2e2727`, plus the recorded dirty source. Each run's `provenance.json` records the exact source hashes and copied scenario.

## Hypothesis and setup

Both player views can aim exactly vertically up and down without roll or a singular camera view, then return to ordinary movement and interaction. First person stays mounted to the collision body while the rendered head follows aim after animation; looking down shows the player's body against the terrain. Camera choices survive reload and returning from the construction drone and atlas.

The selected natural site is latitude 16.875°, longitude −106.875°. Setup seeds three storage depots at local offsets `(10,12)`, `(18,12)` and `(−24,14)` metres, rotated 0°, 90° and 180°. Their centre distances are 8.00, 34.06 and 42.05 m; elevation differences are approximately 0.19, 0.64 and 0.83 m. The 8 m compact pair and separated rotated depot are visual anchors, not a placement/payment or range-boundary claim. No inventory grants, flat terrain, teleports, simulation ticks or clock overrides are used. The site is dry, gently sloped natural regolith with the normal starting inventory. Depots are inspected from construction overview, an oblique orbit and the player's ground view.

Success requires the collision proxy pitch to reach ±π/2 and the actual camera forward vector to have vertical magnitude above 0.99999 and horizontal magnitude below 0.003, plus recognizable body framing, successful movement/jump/collection and reload assertions. A five- to seven-minute real play budget bounds each scenario. A blocked near-foot collection at a straight-down view is recovered by tilting the view to an actionable ground target; the ordinary collection must increase packed Regolith.

## Reproduction

Use this worktree's matching npm dependencies and the canonical shared admission launcher. All new temporary optimizer/browser scratch belongs on the private disk directory below. The earlier `/dev/shm` runs are retained historical evidence; do not repeat that RAM-backed scratch workaround. Keep only one admitted job for this owner and use a new result label for a genuine rerun.

```sh
mkdir -p /mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser --wait-ms=3600000 --timeout-ms=600000 -- env TMPDIR=/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp node scripts/playtest-colony.mjs --scenario=scripts/qa/scenarios/player-camera.mjs --label=player-camera-touch-07 --profile=touch --port=4249 --renderer=hardware
```

The scenario records motion using direct PNG/pose samples while input is held, with full save exports performed at rest. Braking frames record actual page timestamps and screenshot intervals; the nominal waits are not presented as elapsed-frame times. First-person motion assertions compare eye offsets, pitch and roll through walk, sprint, braking and jump. This is still prepared-fixture feature evidence, not a funded strategy claim.

Desktop is 1280×800. Touch is 390×844 with trusted touch drags and joystick input; the same touch run also captures the expanded navigation at 844×390. Desktop uses V, right-button drag, W, Shift and Space. Touch switches via Menu → current camera, uses the joystick and Jump, and opens the atlas through the menu. The explicit V conflict probe while the construction drone is open is a keyboard check even in the touch run; it is recorded separately from touch play.

The default scenario checks all four vertical poles, left/right views, movement while looking down, ordinary movement/jump, Regolith collection, protected construction input, return from drone/atlas and reload. `--variant=gait` supplements the full desktop trial with checkpoints taken **during held movement and sprint**, rather than treating a post-move still as animation evidence. Navigation captures include DOM hit targets and trusted touch counts.

## Evidence and outcomes

Artifacts remain outside commits under `playtest-results/colony/` and include screenshots, pose JSON, full saved checkpoints, report, source provenance, trace and video.

- `player-camera-desktop-01` is the retained failed attempt: fully down produced a full-frame unrecognizable dark chassis surface. It also encountered the host's `/tmp` quota during trace cleanup. It is not acceptance evidence for body framing.
- `player-camera-touch-nav-01` verified the earlier navigation-only layout; it does not establish camera dynamics.
- `player-camera-desktop-02` exercises the corrected mount and true vertical range. Its final report is **pass: 31 checks, no page or cleanup errors**. This is evidence for the first corrected eye calibration, before the later gait/neck-bearing fix. Camera-up forward was `(0,1,3.3e−15)` in third person and approximately `(1.1e−19,1,1.1e−16)` in first person. Downward forward vectors were `(0,−1,≈0)`; roll stayed zero. `15-first-person-body-down.png` shows the torso, arms/hands and two legs against the ground; `16-first-person-looking-down-walking.png` shows the post-move body framing. Those two stills alone do not prove active gait.
- The first full desktop trial collected **1 Regolith from 0** through the normal action. It walked approximately 1.83 m in third person, 2.27 m looking down in first person and 2.40 m in ordinary first person. Jump checkpoints were airborne in both modes. Returning from drone and atlas restored the selected player camera. The full browser reload preserved first person, repeated the vertical-down view and movement/jump, and allowed switching back to third person. All three depot identities, anchors and rotations survived reload.
- Actual desktop video review found a remaining gait/deceleration intrusion: `player-camera-desktop-02/video-review/down-gait-07.png` shows the circular neck-bearing surface crossing the central down-view and hiding the legs; `down-gait-02.png` shows the preceding readable stance. These frames were extracted from the recorded video around 99.2–100.1 seconds; the report records W held at 100.148 seconds, relative to report start, with video creation approximately 0.84 seconds later. The artifact review does not claim an active-gait pass.
- Astra then raised the stable eye mount and moved it forward to 26 cm, with a maximum 28 cm across frame depth, and assigned the neck bearing to the own-player eye-hidden head region. This preserves the camera from animation feedback and retains the full model in third person/shadows. The later touch-07 evidence below tests that final calibration.
- `player-camera-touch-02` failed during setup: `page.goto` exceeded 300000 ms waiting for `domcontentloaded`, with a blank screenshot and no page errors. No camera play occurred. `player-camera-touch-03` is a retained partial cold-start attempt without a final report; it exited 143 before camera evidence. `player-camera-desktop-gait-03` was stopped before gameplay to reduce host load; it exited 130 and supplies no acceptance.
- `player-camera-touch-04` reused the warm matching-worktree development server at `http://127.0.0.1:4250/` (`--dev-url`, HMR disabled), with its own disposable browser/save. That server reuse was explicit setup assistance. The stopped runner buffered progress through setup, portrait/landscape navigation captures, colony overview/oblique views and early third-person vertical checks. Those partial artifacts remain unreviewed and the run has no final pass. The QA node and all identified browser descendants were stopped immediately without trace/video cleanup compression. No final first-person gait, braking, toggle/reload or complete touch camera-layout pass is claimed.

## Limits

These are Chromium hardware-renderer feature trials under concurrent host load, not physical-phone/iPad performance measurements. The trial does not establish ship-flight acceptance, every equipment/body-size combination, a funded colony layout, terrain obstruction behavior at every planetary site or a multiplayer animation result. No claim of fresh-save strategy success is made. The existing starship camera is covered separately by focused camera/input regression tests.

## Resource incident stop

On the coordinated stop request, no further browser retries, builds, validators or cleanup compression ran. The last active owned QA command was the touch-04 command above. Its node PID 829611 and descendants 829674, 829782, 829789, 829790, 829809, 829810, 829936, 829947 and 832426 were stopped with SIGKILL to avoid the runner starting expensive trace compression during shutdown. This included the isolated Chromium/browser subprocesses and esbuild service. The QA owner had no standalone Vite listener remaining; the root owner was stopping the shared review server on port 4250. Earlier private runner ports were 4248, 4249 and 4251. Existing source edits and all partial evidence were preserved. Host pressure reached 59/61 GiB used RAM with full swap; these attempts provide no performance conclusion.

## UI review and remaining release gates

The independent UI reviewer verified the Settings picker on desktop, portrait phone and landscape phone: cancel and same-choice make zero writes, a changed choice makes one write, reload preserves the preference, and rejected writes roll back with a successful retry. The mobile navigation layout keeps 44 px targets and closes on choice. The final gameplay loop is covered by touch-07 below. Settings evidence is retained under `/tmp/player-camera-ux/`; menu layout evidence is in `player-camera-touch-nav-01`.

Review also identified silent save rejection through desktop V. A lightweight follow-up reuses the existing notification store to explain failure, ignores in-flight/stale requests, deduplicates the notice and dismisses it after a successful V retry. The root owner subsequently ran all 32 focused tests in eight suites and the final typecheck successfully. Astra also passed 17 focused tests covering the portrait boom, player camera and shoulder behavior, plus types. Rendered desktop failure/retry and mobile Saving…/Retry appearance are tested separately from gameplay below; fault injection is not an actual backend-outage claim.

The core resource, tests/types, full touch gameplay and portrait framing gates have now completed. The release owner must retain the complete evidence, review the separate feedback appearance result, merge current local main, verify the combined game and use the normal local publisher. This QA owner does not commit or publish.

## Admitted resume after GO

The final touch trial `player-camera-touch-05` was queued through the canonical host-wide browser guard with a one-hour FIFO wait budget and a ten-minute admitted runtime. It uses the matching worktree dependencies, private ext4 scratch at `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp`, and no concurrent heavy job from this owner. Its durable launcher log is `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/logs/touch-05.log`; the sibling `.exit` file records the completed launcher status. The camera/UI source was frozen for each trial. Queued or resource-blocked startup is not a camera gameplay failure; the completed attempt outcomes follow.

### Touch-05: completed harness failure, not acceptance

The admitted touch-05 trial began at `2027-01-01T04:27:20.027Z` and recorded failure at `04:28:22.917Z` (62.89 seconds of scenario/setup time). The launcher exited **1**, with six prior passing checks: both navigation target inventories, actual orbit movement, default third person, and the two declared third-person vertical-direction checks. No page or cleanup errors were recorded; trace/video/failure checkpoints were retained. The guard scope `terraform-qa-9a45a641-a37e-491c-9848-74283c0a1969.scope` was confirmed inactive/dead with an empty control group after return. No overlapping retry was started.

The failure occurred in the QA look helper before first-person play. A target pitch of 0.1 radians stalled at 0.1308804 radians: the remaining correction was smaller than the touch drag threshold, so repeated short gestures became terrain taps and started tap-to-walk. This movement is invalid harness interaction, not intended walking evidence. The helper now crosses the drag threshold once, keeps the finger held for fine corrections, and asserts that looking alone does not start movement. Navigation capture now waits for its reveal animation to settle.

Rendered touch-05 evidence also exposed a real portrait framing issue: `08-third-person-up.png` puts the avatar glove over the central reticle during an idle upward view. A camera boom repair and a fresh full trial are required before acceptance. First-person gait, braking, collection and reload were not reached in touch-05. The prepared follow-up includes a running jump while looking vertically down: desktop uses W + Space, while touch retains the joystick finger and adds a second Jump finger. These inputs and the post-release landing are separately observed.

### Touch-06: portrait repair verified; sprint sampled too early

The admitted touch-06 trial ran from `2027-01-01T04:48:00.536Z` to `04:48:38.242Z` and exited **1**. It recorded 22 checks: 21 passed and the early `third-person-sprint-active` assertion failed. There were no page or cleanup errors, and its scope `terraform-qa-cf9dd829-1bab-4b6d-bf65-65303c9e18db.scope` was confirmed inactive/dead with an empty control group. Trace, video, snapshots and the exact failed source remain retained.

The portrait upward screenshot `08-third-person-up.png` now leaves the reticle on clear sky; the glove appears only at the frame edge. The reviewer independently confirmed this repair, the preserved vertical direction, settled portrait/landscape navigation, and the no-movement look corrections. Left/right idle poses retain torso yaw zero while the head quaternion changes with the requested heading, supporting visible head tracking.

The sprint frame was taken during real acceleration: raw stored speed was 0.0799924 with gait `Run`, before reaching the 0.09 sprint threshold. The QA helper now verifies the Sprint input flag, waits at most two seconds for the real `Sprint` state while the thumb remains held, and gives the animation 180 ms to settle. The same rule precedes the sprinting jump. No game speed, simulation tick or clock is overwritten. First-person motion and reload remain unverified until a complete follow-up.

Touch-07 completed with the same canonical guard, ext4 scratch and port. Its log and exit receipt use `touch-07.log` and `touch-07.exit` under the existing durable log directory.


### Touch-07: full final gameplay fixture passed

The final trial ran from `2027-01-01T04:56:35.580Z` to `04:58:11.088Z` (95.508 seconds of setup/scenario time; December 31, 2026, 20:56:35–20:58:11 PST). The canonical guard admitted the browser after FIFO waiting; the launcher exited **0**. The report records **96 passing checks, zero failures, no page errors and no cleanup errors**. This count includes repeated no-movement checks for look gestures, rather than 96 distinct features. Browser scope `terraform-qa-68ec88db-f30b-4046-b418-fd65844d0ae3.scope` was confirmed inactive/dead with an empty control group after completion. No browser/Vite helper remains owned by this trial.

Evidence: `playtest-results/colony/player-camera-touch-07/` contains the report, exact scenario, provenance, raw PNG/pose samples, full saved checkpoints, trace and video. Its baseline revision is `60bef19a4974b399e16e69fa02eebcaed45264e8` plus the declared dirty candidate; source hashes, not the commit alone, identify this trial. Scenario SHA-256 is `5f47ec0debc1d040692ec1e8c549ef5bca21b917976133b6672e7d8d2f20f948`; Camera.ts is `833635d5098bba5bf424ce37507d2a5f21216baa4baacba71b74bf054189c561`. Provenance records the additional Controller, TouchDock, test and documentation edits. No source was edited during play.

| Claim | Observed outcome |
| --- | --- |
| Exact vertical look in both modes | Proxy pitch reached ±π/2; camera forward Y was exactly ±1. Largest horizontal residue was approximately 2.26e−9. Roll remained zero. |
| Portrait upward third-person framing | `08-third-person-up.png` leaves the central reticle on clear sky, with the glove at the edge after the smooth boom standoff. The independent reviewer confirmed the repair. |
| Trusted look and mobile camera choice | Looking alone never started movement. Four mode changes, including after reload, each recorded exactly two trusted taps and no keyboard input. All nine menu targets were visible, hit-testable and 44 px high at 390×844 and 844×390. |
| Third-person head tracking | Idle left/right PNGs and poses show camera yaw −1.000/+0.99993 radians with torso yaw 0 and no movement; the animated head quaternion changes with aim. The post-animation head follows view without moving the body. |
| Active gait and movement | Walk/ordinary joystick input measured speed 0.06 and gait Run; Sprint was captured only after real speed reached 0.09 and gait Sprint. Third-person walking moved 2.640 m; straight-down first person 2.700 m; normal first person 2.580 m. |
| Stable eye through animation | In 14 down-motion samples (walk, sprint, braking, idle/running jumps and landing), maximum camera−eye offset variation was 0.0000187 m; in 11 normal-angle samples 0.0000330 m; after reload 0.0000441 m. Sampled pitch/roll drift was zero. This supports a collision-body mount independent of animation, not an every-frame numerical proof. |
| Straight-down running jump | Before takeoff: real Sprint. Airborne: speed 0.09, moving true, grounded false and jumpRunning true, while pitch stayed π/2. After releasing both fingers, the landing sample was grounded, stationary and Idle. |
| Gameplay failure and recovery | The straight-down body pose reports disabled “Step back”; the normal forward pose reports disabled “Move closer.” Tilting via trusted look to pitch 1.35012 made “Collect Regolith” actionable; ordinary collection increased packed Regolith from 0 to 1. |
| Other camera ownership | The construction drone owned `construction-view`; the disclosed keyboard V probe did not replace it. Done and atlas close each restored first person. |
| Reload | All three depot IDs, blueprints, planetary anchors and rotations persisted; first person and Regolith 1 persisted. The reloaded body view reached true down, walking moved 2.580 m, real Sprint/jump still worked, and two-tap switching returned to third person. |

Braking uses recorded times, not assumed 0/80/160 ms frames. Straight-down walk poses were sampled 33.8, 279.5 and 599.9 ms after release, with screenshot intervals 39.0–170.6, 286.3–406.6 and 605.8–735.8 ms. Sprint poses were 32.5, 249.2 and 551.3 ms after release; screenshot intervals 37.6–149.1, 255.4–366.4 and 555.9–671.9 ms. All sampled release poses were stationary/Idle. Video supplements these sparse stills.

Raw visual review includes colony overview/oblique, ground views, collection, return views, body-after-reload and restored third person. The compact and separated depot models remain readable against the natural terrain, though these distant views are not a close building-placement audit. First-person normal-angle sprint leaves the world and reticle clear. At exact down, exterior chest armor and arms cross the center during Sprint, then braking/landing exposes both boots and legs. The shape is recognizable exterior body framing, rather than the old dark internal neck-bearing disk; the independent reviewer accepts this distinction. The report does not promise an unobstructed reticle when aiming at one's own torso.

The only keyboard supplement within touch gameplay is the declared V conflict probe in the drone. Landscape evidence covers the menu layout; exact-pole gameplay and motion are portrait. The final geometry was not rerun through a separate full desktop gameplay trial: desktop-02 covers the earlier calibration, final desktop V feedback is covered by the isolated fixture, and focused input tests cover the unchanged desktop bindings. These limits must remain explicit. There is no fresh funded-strategy or physical-device performance claim.


### Recorded motion review after touch-07

A separate canonical-guard **build-kind** payload decoded only the immutable touch-07 WebM, with one ffmpeg thread and a 60-second runtime bound after FIFO admission. It exited **0**; scope `terraform-qa-dfe6d4d7-2def-4bb3-a566-8009008f75ba.scope` was confirmed inactive/dead with an empty control group. Durable receipts are `logs/video-review-07.log` and `.exit` in the ext4 QA directory. No browser or game simulation was started by this analysis.

`video-review-final/manifest.json` records the input WebM, extraction command and timing: video creation `2027-01-01T04:56:36.153Z`, 0.573 seconds after the report origin; clip 47.045–58.181 seconds, sampled at 6 fps into 67 raw PNGs. I visually reviewed representative frames 005, 008, 011, 019, 022, 025, 029, 034, 040, 045, 048, 052, 054, 062 and 067. They cover the down-view walk, gait release, sprint plate, idle jump, running jump and landing, followed by a clear recovered horizon. Frame 022 is the closest exterior chest/arm framing; 025/040/062 restore two legs. No old internal neck-bearing disk appears in these reviewed samples. This is explicit sampled-video review, not an assertion that every rendered frame was examined.

### Separate feedback appearance fixture

The reusable source is `scripts/qa/scenarios/player-camera-feedback.mjs`. It requires a disposable cloned checkpoint, touch-capable context and matching prior report. It inserts a session-only quest announcement and temporarily intercepts only camera preference writes to reject them or hold one retry before the transaction starts. Responsive `app.isMobile` is declared fixture assistance for desktop V and portrait/landscape touch appearance. It never moves the player, grants resources or changes clocks; original methods are restored in `finally`. This is isolated UI fault injection, not a real backend failure or additional gameplay acceptance.

The admitted command uses the final touch-07 checkpoint without changing the retained original:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser --wait-ms=3600000 --timeout-ms=180000 -- env TMPDIR=/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp node scripts/playtest-colony.mjs --scenario=scripts/qa/scenarios/player-camera-feedback.mjs --label=player-camera-feedback-ui-01 --profile=touch --port=4249 --renderer=hardware --resume=playtest-results/colony/player-camera-touch-07/30-before-reload-save.json --prior-report=playtest-results/colony/player-camera-touch-07/report.json
```

The appearance fixture completed separately after the decode job, with no simultaneous job from this owner. It ran from `2027-01-01T05:10:57.156Z` to `05:11:16.488Z` (19.332 seconds; December 31, 2026, 21:10:57–21:11:16 PST), recorded **15 passing checks**, no page or cleanup errors, and launcher exit **0**. Durable receipts are `logs/feedback-ui-01.log` and `.exit` under the ext4 QA directory. Scope `terraform-qa-ed7ab4ab-5b63-4eb2-8955-f99f56860de0.scope` was confirmed inactive/dead with an empty control group. No owned browser, Vite or decode job remains.

Source provenance identifies scenario SHA-256 `121971dc9f55284e31076d1aecb7ef69d634d12e9ff4eea7cce4bc962cb7750f`. The copied checkpoint hash is `5d1ab3fd2c8b5662e39bb9ddc5d9c9276dda612794fd0b3b63568296af8f8c24`; continuation declares zero new structures and zero resource grants. The original touch-07 checkpoint remains unchanged.

I inspected all six UI captures in `playtest-results/colony/player-camera-feedback-ui-01/`: desktop failure/recovered, portrait Retry/Saving…, and landscape Saving…/recovered. Desktop failure reverts to confirmed first person and places “Camera view not saved / Press V to try again” before the queued quest; a second V failure keeps one camera notice. A successful V retry clears only that error and leaves the original quest visible. Mobile failure restores the confirmed third-person choice and presents an enabled 44 px Retry target. While the delayed real retry is pending, Saving… is disabled and 44 px high, with its message inside both portrait and landscape viewports. Completion clears the alert. The fixture verifies original save-method restoration and finishes a normal runner reload with all depot identities/anchors/rotations preserved. These injected outcomes close the appearance/recovery gap without asserting that a real storage outage occurred.

The main gameplay verdict and this isolated appearance verdict are **pass**. The retained failed touch-05/06 attempts remain failed artifacts. Remaining untested scope is physical-device performance, every suit/frame/equipment combination, landscape camera dynamics beyond menu layout, every terrain/obstruction configuration, multiplayer head animation and a fresh funded strategy. The root owner retains release responsibility and must report the actually merged/served revision separately.

## Ground reach extension — prepared, not yet accepted

The user expanded acceptance after the camera and feedback passes: ground actions should work at a comfortable distance and should not force standing over a target. The new `--variant=reach` in the camera scenario is a separate prepared feature trial. The retained camera-07 and feedback-01 results are unchanged; they do not establish the new reach policy.

One QA owner queued a fail-fast sequence under a single canonical browser admission: eight measured/regression suites (Vitest minimum 1 / maximum 2 workers), final types, desktop reach and touch reach. The admitted runtime budget is 20 minutes with a one-hour FIFO wait. The proposed written profile is collection 0.18–1.0 m with 0.85 m approach, shovel 0.28–1.55 m with its original vertical reach ball/contact gate, and unchanged pick reach. These remain provisional until measured contact and live play pass. The scenario explicitly requests collection 1.0 m, tool 1.55 m and comfortable 0.8 m; first-person near-tool is expected blocked, third-person vertical-offset tool is enabled. No reach browser has been launched yet. Intended distances are explicit rather than inferred from the implementation constants.

Setup uses the same natural site and three depot anchors, plus one disclosed setup-only shovel in inventory and two one-unit Iron Ore overflow piles at sampled natural ground ±2 m from arrival. The pile call uses the existing `WorldDropService.spawnOreDrop` adapter before any trusted controls. No further spawns, resources, movement mutation, target relocation or clock changes are permitted. The shovel is wielded and removed through ordinary Inventory controls. This is not evidence that the player funded the shovel or ore from a fresh save.

The extension tests exact up/down in each mode, bare-hand Scoop at its real downward target and a comfortable distance, measured points inside/outside final collection reach, actual loose pickup after normal walking if needed, and shovel Dig with the same boundary comparisons. First-person exact-down is near the feet (about 0.26 m with the present eye offset); third-person exact-down lands beside the actor because of the shoulder boom (about 0.8 m, viewport-dependent). The third-person target is labelled vertical-offset, measured as rendered, and is not altered to manufacture a near-foot case. The first-person near-tool policy is separately declared; an in-range third-person vertical-offset tool target is expected to work.

Actual gameplay selection comes from read-only `CrosshairService.currentHit`, including target mesh, ancestry, distance from the foot, height, reason and action. Rendered motion traces observe the existing action snapshot, contact frames, enabled body, selected mesh, camera/eye offset and aim. Raw PNGs capture anticipatory/reach/recovery poses. Successful ground actions must produce inventory and lower the rendered terrain at the selected point; rejected beyond-reach input must do neither. Final terrain heights are re-sampled after all strokes to account for overlapping edits, then checked after reload alongside inventory, camera choice and a repeated ordinary collection.

The rendered-terrain probes only measure previously selected points. They never supply or replace a gameplay target. All output and animation claims remain **untested** until the admitted runs and actual screenshots/video are reviewed.


The actual unified launcher is:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser --wait-ms=3600000 --timeout-ms=1200000 -- env TMPDIR=/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp python3 /mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/logs/reach-validation-01.py
```

The retained wrapper records source hashes on admission, checks the frozen candidate before every stage, logs exact commands/start/end/exit in `reach-validation-01-events.jsonl`, and stops before later stages on failure. The combined log and wrapper exit are `reach-validation-01.log` and `.exit` in the same durable directory. Browser labels are `player-camera-reach-desktop-01` and `player-camera-reach-touch-01`, using the same port 4249 sequentially. A queued admission is resource waiting, not a gameplay failure or acceptance pass.

### Reach validation-01: measured contact failure, no browser acceptance

The canonical guard admitted the single sequence after FIFO waiting. The tests stage ran from `2027-01-01T05:34:11.940449Z` to `05:34:28.678385Z` (16.738 seconds; December 31, 2026, 21:34 PST) and exited **1**. Across eight suites, **151 tests passed and six failed**. The fail-fast wrapper correctly skipped types, desktop reach and touch reach. These are measured rig tests, not live gameplay or rendered-screen acceptance.

All six failures exposed the same policy/pose mismatch: collection was offered at **1.0 m**, but the real rig failed its existing contact gate. Five failures were ground collection (grades −0.2, 0 and +0.2 at width 100, plus flat widths 80 and 130); the sixth was a flat loose pickup at width 100. Ground collection at 0.18 and 0.26 m passed across the tested grades; loose pickup at 0.18, 0.26 and 0.85 m passed. The tested shovel targets passed when offered, while the uphill 1.55 m case was correctly rejected by the unchanged vertical reach ball. Planted-foot drift remained below one micrometre in these measured cases; clearance/contact records are retained in the combined log. No contact tolerance was relaxed to turn a miss into success.

The source identity is preserved in `reach-validation-01-source.json`, and exact commands/timestamps are in the stage events file. Scope `terraform-qa-13cc61af-9ffb-4a43-a2e6-b9e0dfcd5f21.scope` was confirmed inactive/dead with an empty control group after launcher exit 1. No browser/Vite helper was launched and no owned job remains queued. Astra received the measured failures for a bounded posture/envelope correction. The reach extension remains **failed / not accepted** pending correction and a new separately labelled full sequence; the earlier camera and feedback passes remain retained for their original scope.


### Reach validation-02: measured correction passed; types stopped play

Astra retained the close posture through 0.72 m and added adaptive visual forward shift for farther collection, up to an extra 0.28 m at 1.0 m, with existing planted-leg translation compensation. Contact tolerances stayed 50 mm for collection and 25 mm for tools; no resource award was changed to use elapsed time.

The guarded retry ran tests from `2027-01-01T05:39:44.662522Z` to `05:40:04.262637Z`: **157 tests passed across all eight suites**, including all 21 measured boundary cases. Types then ran until `05:40:18.203239Z` and exited **2**, reporting optional player-ID arguments at `CrosshairService.ts:284` and `TapNavigation.ts:193`. The fail-fast wrapper stopped before either browser or video analysis. Total admitted stage time was 33.542 seconds. This is a contact-test pass and a types failure, not live reach acceptance.

Receipts use `reach-validation-02.log`, `.exit`, `-events.jsonl` and `-source.json` under the ext4 log directory. Scope `terraform-qa-93ad309d-5694-40ac-8751-0343064f3bf3.scope` was confirmed inactive/dead with an empty control group. The source owner corrected the helper's optional-ID signature and added an undefined-ID regression assertion. No runtime/rig behavior changed. Root then merged canonical main `d81645e4` cleanly into task HEAD `9cd61010`; the colony runner now includes updated inspector panning/touch utilities. Validation03 will repeat only the affected body-target tests, combined types and the still-untested desktop/touch reach/video stages. Live review of the farther lean, first-person torso/reticle framing and natural planted legs remains required.

### Reach validation-03: combined gates passed; QA setup import failed

After the clean merge, the focused three PlayerBodyTarget tests and combined `check:types` passed. Types finished at `2027-01-01T05:44:47.200853Z`. The desktop browser trial started immediately afterward, then failed in pre-control fixture setup because QA imported `WorldDropService` as a named export instead of its default export. It recorded zero gameplay checks and no page/cleanup errors; touch and video stages were skipped. The desktop report spans `05:44:47.499Z`–`05:45:06.390Z`; the wrapper returned exit **1** at `05:45:07.802678Z`. No gameplay or appearance pass is inferred.

The helper now uses the verified default export and looks up the pile's real TransformNode hierarchy and checks normal gameplay consumption rather than treating the root as a Mesh. These are QA-only corrections; runtime game source is unchanged. Failed03 report, screenshots, trace/video, source provenance and launcher receipts remain retained. Scope `terraform-qa-aabbece7-e0ef-4376-89c3-8b48ac7574cc.scope` was confirmed inactive/dead with an empty control group. A new browser-only desktop04→touch04→sampled-video sequence is prepared, preserving the already-passed runtime tests/types.

### Reach validation-04/05: normal pointer-lock transition exposed QA limits

Desktop04 ran `2027-01-01T05:53:21.250Z`–`05:55:06.263Z`, retaining **127 passing checks** before a look-helper exception at first-person upward aim. Third-person exact poles, native Scoop, real loose pickup, ordinary Wield/Dig/Unequip, inside/outside action policy, contact traces, inventory and terrain outcomes completed. Exact-down third person targeted natural terrain 0.81531 m from the foot; an inside collection target measured 0.91879 m and increased Regolith 2→3. The partial trial reached Regolith 6 and Iron Ore 1. Later “motion-1/2” stills may already be post-contact Idle after ground lowering; only measured active phases and recorded frames support animation claims.

The failure was in the QA input method. Inventory's normal Close control reacquires pointer lock; retained trace snapshots show `data-look-mode="locked"`. The helper tried free-cursor absolute right drags while locked. All 127 explicit checks passed; the subsequent exception still makes the run **failed**, and first-person/touch/reload/video acceptance was not reached. Scope `terraform-qa-bd39c9b9-d26b-481d-bcd4-e6d7f558be1b.scope` closed inactive/dead/empty after exit 1.

Desktop05 tried automated Escape followed by a lock-null assertion. It ran `06:00:00.429Z`–`06:01:06.076Z` with **69 passing checks**, then timed out waiting for headless Chromium to release pointer capture after ordinary Inventory Wield. No drag followed the failed wait. No page/cleanup errors were recorded, and scope `terraform-qa-605a63e8-a7ae-4ba2-b7d6-f019e0d7f0d9.scope` closed inactive/dead/empty. This retained failure does not prove native browser Escape behavior or an app gameplay defect; touch/video were skipped.

For06, the root owner explicitly authorized **browser-only assistance**: call `document.exitPointerLock()`, await a null lock element, record keys:0/assistance, and verify no game menu is open before trusted right drag. It changes browser capture state only; it does not set player, game-store, camera transforms, resources or clock. Native Escape remains unverified. All actual movement, aim gestures, mode changes, inventory equipment and actions remain trusted controls. This assistance and limitation are part of the scenario notes and reviewer handoff.

Before06, root cleanly merged canonical main `921b7f73` into task HEAD `0cf13102`; updated playtest rules allow an optional setup clock, but this fixture keeps the normal clock untouched.06 is a single guarded sequence of final combined types, desktop06, touch06 and contact-centered raw-video sampling. The unchanged unit suites are not repeated. Its actual launcher substitutes `reach-validation-06.py` in the previously shown canonical command; receipts use the06 log/events/source/exit names.


### Reach validation-06 and near diagnostic-01

Final combined types passed at `2027-01-01T06:12:52.880854Z`. Desktop06 ran `06:12:53.163Z`–`06:14:31.741Z` with **126 passing checks and one genuine contact failure**; wrapper exit1 after130.637s, touch/video skipped. Scope `terraform-qa-a0d61eed-ec77-483f-b949-ad891c54bf98.scope` closed inactive/dead/empty. Browser-only pointer release worked, permitting trusted FP exact up/down. The native near target measured0.26000006m, reason empty/no own-body hit. F started Scoop, then22 rendered frames ended at load0.9887 before contactDue; Regolith stayed6. Camera-eye drift was zero and actor grounded/stationary. Foot/target height difference was−1.02477467m, body/yaw2.72873887, live width/hips/arms100 with Bare hands. Actual before/active/after PNGs show close torso crossing the central reticle; root/UX require a more upright close squat/backward hips while retaining far lean/contact gates.

Astra added read-only contactPose telemetry before source freeze, without changing outcomes. The short diagnostic restores a disposable clone of06 `09-first-person-reach-down-save.json`; normal look/W recovers the saved geo vicinity and F attempts one Scoop. It reads root/foot/body, collision half-height, IK pelvis/debug, chassis.frame, active animation weights, skinned palms and contactPose. No grants, teleport, game/camera/clock writes occur. A known reproduced miss is diagnostic evidence, not acceptance. A short raw-video extraction is retained even if the expected contact fails.

Diagnostic01 ran `06:30:09.595Z`–`06:30:30.185Z` and stopped beforeF: the clone restored Shovel in hand, so the0.26m target correctly said disabled Aim farther ahead. Foot was within4.6mm of original and yaw/mode matched, but no contact trace or video measurement was produced. Scope `terraform-qa-1c72cb6e-157f-4184-9b3b-92c6be11b10a.scope` closed inactive/dead/empty after exit1. The retry02 adds trusted Digit0 to restore original Bare hands and is otherwise the same bounded probe. Logs/wrappers are `near-diagnostic-01/02` in the ext4 log directory; the original checkpoint is preserved.

### Near diagnostic-02: known miss measured, not acceptance

The corrected clone probe selected Bare hands with trusted Digit0, then matched the saved geographical vicinity using normal controls. It ran `2027-01-01T06:39:31.341Z`–`06:40:02.415Z`, completed14 diagnostic checks with no page/cleanup errors, and launcher exit0 after35.656s including extraction. This pass denotes successful reproduction/data capture of the known gameplay failure, not a reach-feature pass. Scope `terraform-qa-a29a6124-70fb-433c-85eb-7c54033bfcdf.scope` closed inactive/dead/empty.

At observed load0.9995493, actual right palm `(1.520316762,272.448850699,0.152796156)` missed solved target `(1.514304475,272.394127798,0.195303672)` by69.553mm: approximately+6.012mm lateral,+54.723mm vertical,−42.508mm fore/aft. ContactDue stayed false; no Regolith was awarded. The live collision foot half-height was0.89m, IK pelvis offset−0.10m, frame width/hips/arms100, and active Idle weight1/masterFrame71.296. Ground normal was `(−0.220844447,0.971781683,−0.082873939)`. Exact observations are in `diagnostic-peak.json` and `diagnostic-rendered-geometry.json`.

The recorded video was sampled into14 raw frames at12fps around the actual maximum-load timestamp, with page/report/video alignment in `video-review-diagnostic/manifest.json`. I reviewed frames04/07/08/10:07 confirms folded exterior torso over the reticle, followed by recovery to visible legs/body. These files and numerical errors were sent to Astra and the independent reviewer before changing the pose.

Astra's next candidate keeps far reach unchanged and blends a close low-target squat: rearward hips, up to0.16m extra drop and0.65rad upright chest through0.3m, fading by0.6m/high targets. Contact gates remain unchanged. Validation07 is one bounded canonical sequence of the eight relevant suites (including six live-profile/yaw/idle/root cases), final types, a cloned near recheck requiring real contact+inventory gain, then full desktop/touch reach and recorded-video review. The near video is extracted even on failed recheck; full trials are skipped if that gate fails. Receipts use `reach-validation-07` and `near-recheck-07`; acceptance remains pending.

Final reload checks retain all inventory quantities, tool presence, terrain and camera preference. They explicitly select Bare with trusted Digit0 on desktop or the native Empty hands(0) touch button before repeating Scoop. The existing default hotbar selection on reload is an equipment precondition, not a persistence claim or inventory product change.


### Validation07 and next captured-regression candidate

The eight suites passed163 tests at `2027-01-01T06:51:07.365313Z`, then types passed at `06:51:20.949075Z`. Required-contact near recheck07 failed: Regolith6→6/no contact. At load0.9999005, error improved69.55→53.949mm but remained outside50mm; palm minus target `(−11.514,+52.040,+8.351)`mm. Peak JSON/14 recorded frames are retained. I reviewed raw frames04/06/07/08: torso stays below center and hands cover the target during reach, with boots visible behind. Visual improvement does not authorize acceptance. Full desktop/touch were skipped. Scope `terraform-qa-38d0d7b1-0b93-42c0-a7dd-c1c43b56203e.scope` closed inactive/dead/empty after exit1,62.949s.

Astra retained pelvis/chest shape and added near-only collar depression without changing lengths or the production contact gate. Exact captured cross-slope regressions now use the measured normal/yaw, Idle39.256/71.296 and root basis; they require contact error<35mm, boots<6mm and signed support-plane Hips/Spine clearance>5mm.08 will run165 expected tests/types/required-contact near gate before full desktop/touch, plus recorded clips. Root cleanly merged canonical81a25c18 into task HEADf816a42f; geometry/target/camera logic did not overlap. Source is frozen for this candidate; no08 outcome is inferred.


### Validation08: signed torso-clearance gate stopped play

The guarded tests ran `2027-01-01T06:58:48.150539Z`–`06:59:14.607323Z` (26.457s), returning exit1: **163 passed, two failed of165** across eight suites. Both new failures were actual signed torso support-plane clearance on grade+0.2 at width100, near distances0.18/0.26m: −15.321/−27.872mm against the required+5mm. Contact succeeded, hand clearance stayed64.75mm and planted-foot drift stayed below0.0003mm. No types/browser/video stage launched. Scope `terraform-qa-dd929de6-e9c4-44f6-ae23-a072ad5b603c.scope` closed inactive/dead/empty. This remains failed evidence, not partial acceptance.

Astra's09 candidate reduces close drop to reserve terrain rise under the rear chassis (40mm for the failing20% downhill-ahead slope); captured cross-slope has opposite sign and retains its successful contact pose. Contact/clearance gates stay unchanged. After the required near contact+gain gate, the diagnostic now repeats F then uses V and a trusted right drag to observe the fixed-target stroke obliquely. Extra inspection inputs and actual camera mode/angle are recorded separately; a side-view contact and further inventory gain are required, followed by restoration to first person. No clock/player/camera-state override is used.


### Validation09: measured and live near gates passed; full setup failed

All165 tests passed across eight suites in18.698s (`2027-01-01T07:10:03.004566Z`–`07:10:21.702166Z`); combined types passed at07:10:35.792568Z. Near recheck09 ran07:10:36.085Z–07:11:11.650Z, **18 checks passed/errors[]**. Real first-person Scoop awarded Regolith6→7 with13 contact frames, peak error38.614mm inside the unchanged50mm gate. A second ordinaryF stroke on the same geographical target after its terrain lowered, viewed by V+trusted oblique drag, awarded7→8 with15 contact frames (about42.09mm error). Actual contact frames were third-person, head pitch0.437rad; first-person view restored afterward. These are rendered contact/output passes on the preserved clone, not a full reach/reload pass.

I reviewed `near-side-repeat-motion-0.png` (capture26258–26542ms overlaps contact26385–26623ms) and motion1 recovery, plus first-person diagnostic-motion130. Torso leaves the reticle corridor; the body squats with visible boots, then stands. Recorded video and per-render target/camera traces remain for independent anatomical review. First-stroke raw video frames were extracted; side-stroke extraction remains pending and is not inferred from the earlier extraction.

The full desktop09 stage then failed during pre-play fixture seeding with `ConstraintError: Duplicate save key` at colony-session721. It recorded zero gameplay checks and no page/cleanup errors (`07:11:16.534688Z`–`07:11:30.982Z`). Touch and full contact-video stages were correctly skipped. Overall wrapper exit1 after89.224s; scope `terraform-qa-f6e6b386-9ca1-47e3-b890-22923c712400.scope` confirmed inactive/dead/empty. Source remains frozen, no retry queued pending setup diagnosis. Expanded acceptance remains incomplete despite the successful measured and cloned near gates.

The duplicate fixture key was identified from arrival/failure state: first and third seeded depots shared `e2e_storage_depot_01_1798787490691_449` (middle suffix879). Debug IDs used Date.now plus a random0–999 suffix; all three ran in one millisecond and two suffixes collided. No camera/rig interaction occurred. This is a prepared-setup identifier collision; the failed evidence is retained. Root owns the bounded uniqueness correction before any new trial.


### Validation10 admitted command and scope

Root merged canonical6148b4c2 (structure terrain buffers) into task HEAD38d768f3 and replaced the debug fixture ID suffix with existing uuidv4(), preserving production gameplay/rig logic. This trial reuses09's165-test and live near pass for unchanged motion source, checks RegolithCollection/BuildingSupport integration and combined types, extracts immutable09 side-contact video, then runs full desktop10 and touch10 sequentially and samples their actual contact clips. No broad unit or near replay is repeated. The exact queued command is:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser --wait-ms=3600000 --timeout-ms=1200000 -- env TMPDIR=/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/tmp python3 /mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/logs/reach-validation-10.py
```

Receipts are reach-validation-10.log/.exit/-events.jsonl/-source.json in that ext4 log directory. Queue waiting is not gameplay execution or a pass. Each new trial must use unique evidence labels; this block records the actual invocation, not permission to overwrite retained results.


### Validation10: integration passed; new live near pose still missed

The focused RegolithCollection/BuildingSupport integration suites passed, followed by combined types (`2027-01-01T07:20:17.800468Z`–`07:20:36.153015Z`). The immutable09 side clip was extracted at12fps into17 frames over1.4s, contactvideo26.4179s from25.7679s start; manifest records alignment. I reviewed side04/07/09/12: boots hold their visible ground positions while knees bend/hips move back, then standing recovery. This captures the successful repeated near stroke from the prior clone; it does not prove10's later failed pose.

Desktop10 seeding succeeded with three unique UUID depot IDs, then ran `07:20:37.188Z`–`07:22:21.081Z`: **130 passed/one failed of131**, errors[]. The offered first-person near-foot terrain target measured0.260000m at yaw2.973014335, foot `(1.686285358,273.368926099,0.516098845)`, target `(1.729908415,272.309914868,0.259784528)` and normal `(−0.222069683,0.972607882,−0.068694717)`. F started Scoop but22 rendered frames ended before contactDue at load0.993601; Regolith6→6. Actual palm-target error55.668mm, delta `(−7.492,+53.594,+13.057)`mm. The prior clone's successful pose had a different yaw/slope and cannot stand in for this failure.

Touch and final contact samplers were skipped. Wrapper exit1 at07:22:41.126530Z,143.327 admitted seconds including cleanup. Scope `terraform-qa-9c5ce1c6-df03-4d91-85fa-6fbacd05a042.scope` confirmed inactive/dead/empty. The root/Astra received the new trace and checkpoint for a measured general correction. No retry is queued and the production50mm gate remains unchanged.

A read-only geometry comparison flags an important fixture limit: at10's miss, the target lies169.01mm below the collision foot-bottom, while projection of its local normal across the0.26m horizontal displacement predicts only8.14mm lower. The approximately161mm residual reflects an uneven/lowered target beside a separately supported foot; one plane through the target cannot represent both. The retained10 checkpoint preserves prior terrain strokes. Astra received this independent target/support-height condition for the next regression; this inference is not an additional gameplay pass.


### Validation11 candidate and actual invocation

Astra added a near/load-blended correction using actual desired-wrist distance versus real arm maximum (15mm margin, extra depression capped80mm aim input), retaining root/chest/arm geometry and50mm production contact gate. Four new cases vary captured10 yaw/normal, Idle phase/root height and independent foot support169.011mm above the target plane;169 total tests are expected. Read-only contactPose now records baseRoot/shoulder/armMax/wristDistance.11 reuses the canonical20-minute launcher command above with `reach-validation-11.py`, NEW10 checkpoint/pose/report refs, unique11 labels and the same fixed natural site/prepared assistance. Gates: eight suites→types→required contact+gain/oblique repeat on the failing10 clone→desktop11→touch11→recorded clips. Peak extraction still runs if the near gate fails; full trials do not. Queue waiting is not a pass. All failed10 evidence is preserved.


### Validation11: motion gates passed; second equip helper timed out

All169 measured tests passed in32.963s (finished2027-01-01T07:34:05.576424Z), followed by combined types. The NEW10-clone near gate passed15 checks/errors[]: Regolith6→7,14contact frames, actual peakerror34.034mm; the deeper same-target oblique repeat7→8/contact16, then first-person restore. Raw peak video and side stills reviewed: torso remains below reticle, squat/boots visible obliquely.

Full desktop11 ran2027-01-01T07:34:57.027Z–2027-01-01T07:37:38.177Z and passed all193 explicit checks, including first-person near/comfortable/inside/outside Scoop and actual loose pickup. It then failed on a QA locator timeout for the second Inventory Wield. The ordinary first Wield had moved Shovel to hotbar1; helper searched backpack slots only. Actual failurePNG shows HandEmpty with shovel in embedded hotbar. This does not invalidate successful contact/output checks, but whole trial remains failed and touch/full reload skipped. Wrapperexit1 at07:38:00.682590Z,268.069s total; scopee55e381a-d814-4535-a6f2-b3293150a467 closed inactive/dead/empty.

QA-only correction now clicks the visible shovel hotbar slot within Inventory when no backpack shovel exists; native Hotbar selection sets active hand, and the existing read-only loadout assertion verifies it. First backpack Wield and Unequip remain ordinary UI controls. No runtime source or simulation state changed. Syntax/whitespace checks passed; no retry queued pending next phase.


### Validation12: desktop accepted; touch hotbar centre hit Remove

Desktop12 completed `2027-01-01T07:40:55.955Z`–`07:43:48.093Z`, **269 checks passed/errors[]**. Both modes exact vertical up/down, all offered Scoop/Dig distances, rejected outside distances, actual loose pickup and normal Inventory Wield/Unequip succeeded. Regolith11/IronOre2/Shovel1 and other inventory totals, changed terrain, all three unique depot IDs/anchors/yaws and FP preference survived reload; repeated Scoop11→12 and terrain lowering succeeded. Actual stills and prior near11 raw contact/oblique frames reviewed; final12 contact sampling was skipped because touch failed next.

Touch12 ran07:44:17.551Z–07:46:24.278Z, **197 pass/one fail of198**, errors[]. It completed TP actions and FP collection/loose pickup, then failed after the second hotbar Wield: loadout briefly selected, then Shovel moved back to the backpack. Trace tap at(72.32,749.75) hit the centre of a29.05px embedded inventory hotbar slot; its transparent16px top-right Remove button overlaps that centre. The item was not lost. Native Remove completed asynchronously after the helper's first loadout wait. This is a QA target choice plus existing tiny touch-inventory target issue; full touch Dig/reload are not accepted. The owned helper now selects the slot's lower-left region, checks hit-testing excludes Remove, and retains the actual loadout assertion. No runtime or simulation mutation. Scopef9598d8d-02fb-42eb-9696-50a5fc93a2d3 closed inactive/dead/empty; wrapperexit1 after338.605s. No retry queued.


### Validation13 uses the primary field hotbar

The owner rejected treating a lower-left point on the29px embedded tile as the player-facing solution. That intermediate QA branch was removed before13. Instead, setReachTool reads the item's position only, then uses the normal visible field hotbar's44px centre (non-removable), or desktop Digit1–9. Clearing hand uses native Empty hands(0)/Digit0. Initial backpack Shovel still uses Inventory→Select→Wield. Centre hit-test/size and confirmed loadout are recorded with one tap/key and the skipped Inventory detour. The existing embedded29px target/Remove overlap is explicitly **unresolved UI debt**, not fixed by this acceptance. No app UI changes are part of13.

13's actual canonical launcher command substitutes `reach-validation-13.py` in the recorded20-minute/wait1h/ext4 command. It runs only touch13, then extracts actual contact clips from retained completed desktop12 and touch13. Tests/types/near11 and unchanged desktop12 are not repeated. Source frozen after format/syntax/whitespace checks; queue waiting is not a pass.


### Final prepared-fixture gameplay handoff

| Claim | Evidence | Outcome |
| --- | --- | --- |
| Desktop complete reach/reload | player-camera-reach-desktop-12/report.json | Pass269, errors[];07:40:55.955–07:43:48.093UTC |
| Touch complete reach/reload | player-camera-reach-touch-13/report.json | Pass274, errors[];07:57:25.608–08:00:07.559UTC |
| New lowered-target pose | near-recheck11 report/peak/video | Pass15;34.034mm contact;6→7, repeat7→8 |
| Rig boundaries/regressions | validation11 log/events | Pass169/eight suites, then types |
| Latest terrain integration | validation10 log/events | Pass42/two suites, then types |
| Gait/toggles/head/body baseline | touch07 report/video | Pass96 for recorded original scope |
| Save feedback appearance | feedback-ui01 | Pass15, isolated UI fault injection |
| Embedded Inventory target | touch12 trace/source | Separate Revise; not solved or visually proven by world failurePNG |

Both final profiles persisted Regolith11/IronOre2/Shovel1/Soil1/SoySeed48, changed terrain, first-person preference and all three unique depot IDs/anchors/yaws. Native Empty hands/Digit0 restores the bare-hand equipment precondition; repeated collection11→12 and further terrain lowering succeeded. Outside reach rejects reward; returning inside succeeds. Collection remains0.18–1.0m, shovel0.28–1.55m subject to vertical sphere; contact gates50mm hand/25mm tool. TP vertical-down shoulder-offset target is not equated with FPnear0.26m.

Prepared setup, not funded progression: natural16.875/−106.875 site, depots, Shovel and two ore piles declared before trusted play. No later grants, teleport, terrain flattening, simulation/store/player/camera transform writes or clock overrides. Browser-only pointer-unlock assistance remains disclosed; native Escape unverified. Field hotbar centres measured44×44 with hitnotRemove/loadout confirmation. Initial backpack Wield stays normal Inventory UI. Earlier lower-left embedded-slot workaround was removed before13 and never accepted as an app fix.

13 gameplay returned0 after174.067 admitted seconds, then video sampling failed with ENOSPC on/mnt/sammy. Overall13 exit1 is a post-play artifact failure, separate from the completed274-check report. Partial frames/videos remain preserved. Separate guarded video-only14 completed exit0 with56 touch raw frames at `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/touch13-video-completion/manifest.json`. Desktop12 has56 raw frames/manifest in its video-review-reach directory. Manifests record exact page/report/video alignment; four12fps/1.2s contact windows per profile, single-threadffmpeg. Touch recording retains unused gray canvas beside390px portrait content after viewport resizing.

I reviewed actual08 contact frames for both profiles' TP fartherScoop, FP fartherScoop, loosepickup and Dig, plus near11 peak and oblique side07/09/12. Hands/tool reach selected targets, exterior torso stays below the reticle corridor, close squat retains planted boots and recovers to standing. Body naturally fills more straight-down portrait view; the old internal neck-bearing obstruction is absent. Independent review receives all paths separately. No every-body/every-terrain/multiplayer/FPS claim.

Actual13 launcher uses the recorded canonical wait3600000/runtime1200000/ext4TMPDIR command with reach-validation-13.py;14 uses runtime120000 and decode-touch13-ext4.py. Logs/events/source/exit/wrappers retained in ext4 logs. Scope74f8d0ea-cf61-45c6-ad9a-11ace013c3fa closed inactive/dead/empty after14.15 migration separately bounded600000ms; final checksum/storage receipt follows. Root owns current-main merge, final release validation and publication. This QA owner commits/stages nothing.


### Verified evidence preservation and final storage result

Guarded migration15 completed exit0 in149.063s, 2027-01-01T08:09:42.910000+00:00–2027-01-01T08:12:11.843417+00:00. All2460 files/10,998,382,104 bytes were copied at an80MiB/s cap to `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/evidence`, then every destination size/SHA256 and unchanged source metadata/path inventory was verified before any original removal. The original worktree `playtest-results` is now a symlink to that durable directory, preserving all old paths, profiles/saves, failed artifacts and partial ENOSPC frames. No unrelated data was reclaimed. /mnt/sammy regained about12GB free.

Full per-file hash receipt: `/mnt/TeeBee/agent-sandboxes/terraform-qa-player-camera/logs/evidence-migration.json`; receipt SHA256 `b87456f87d106627c0c2d5ba4ef7e7eeabfd131bb7e2fee9b13053909622b717`. Log/exit: evidence-migration.log/.exit in the same directory. Scope82c04c1f-67aa-406f-b3e5-1a44f5aa11fb closed inactive/dead/empty. The independent reviewer can read final14 frames directly from ext4 during/after relocation. No QA job remains active or queued. Root may now finish current-main integration/release; this report is feature acceptance, not a served-revision claim.


### Combined-main validation16: gamepad/input integration passed

Draftbb2fc8de merged cleanly with canonical80d60a52 to taske4320451fc6ea2722c3d7608defa2ecf681b0a63. Incoming GamepadInput lifecycle, shared UI blockers, Crosshair observer removal and Inventory role/tab semantics were inspected before dispatch. Camera/ToolMotion/body-target geometry remained unchanged. Matching dependencies/ext4 evidence symlink used; no install/source mutation during play.

ONE canonical guard(wait3600000/runtime1200000/ext4TMPDIR) ran reach-validation-16.py. Combined types passed, then62 tests/nine suites passed(max2/min1 workers): PlayerCamera, VerticalBoom, Preference, BodyTarget, CameraPinch, GameplayKeyboard, GamepadInput, GamepadCabButtons and Inventory. No unchanged169 motion repeat or clip decode.

| Merged profile | UTC interval | Outcome |
| --- | --- | --- |
| desktop16 | 2027-01-01T08:18:26.310Z–2027-01-01T08:21:12.957Z | Pass259, errors[] |
| touch16 | 2027-01-01T08:21:38.968Z–2027-01-01T08:24:17.947Z | Pass271, errors[] |

Both profiles completed exact vertical up/down in both modes, initial backpackWield, actual native field hotbar/Digit selection/Emptyhands, Scoop/actual loose pickup/Dig and inside/outside reach outcomes. Regolith11/IronOre2/Shovel1/Soil1/SoySeed48, finite terrain changes, first-person preference and all three unique depot IDs/anchors/yaws survived reload. Repeated collection11→12 and terrain lowering succeeded after the explicit bare-hand precondition. Different counts from earlier trials reflect helper/gesture checks, not weakened output gates.

I reviewed merged native stills: desktopFPnear/TPfar strokes and touchFPnear/Dig. Body/aim framing matches accepted geometry; no new app issue observed. Prior accepted raw pose clips are retained. This trial measures native keyboard/touch paths; it makes no physical-controller gameplay or deviceFPS claim. Existing prepared-fixture, pointer-unlock, no-funded-strategy and separate embeddedInventoryRevise limits remain.

Launcherexit0 after390.875 admitted seconds, finished2027-01-01T08:24:27.923456Z. Scopeterraform-qa-2473dd29-9de1-4570-aaad-55c5dd3c7de9 confirmed inactive/dead/empty. Receipts under ext4logs: reach-validation-16.log/.exit/-events.jsonl/-source.json. Evidence under evidence/colony/player-camera-reach-desktop-16 and player-camera-reach-touch-16; oldworktreepaths resolve by symlink. No active/pending QA job. Only acceptance docs changed after the run; root owns release/served verification, no QA commit.
