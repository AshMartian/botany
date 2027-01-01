# Player camera acceptance

**Current verdict: resource-blocked; not release acceptance.** QA stopped on the resource-incident coordination request. The final eye/neck-bearing calibration remains unverified in live play. No release is authorized by this report.

The camera trial is a **prepared fixture**, not a funded progression or strategy claim. One QA owner runs the scenario, inspects the live scene and artifacts, checks the resulting inventory and repeats play after reload. The tested working tree is `codex/player-first-person`, based on local main `9d2fe53c`; each run's `provenance.json` records the exact dirty source hashes and copied scenario.

## Hypothesis and setup

Both player views can aim exactly vertically up and down without roll or a singular camera view, then return to ordinary movement and interaction. First person stays mounted to the collision body while the rendered head follows aim after animation; looking down shows the player's body against the terrain. Camera choices survive reload and returning from the construction drone and atlas.

The selected natural site is latitude 16.875°, longitude −106.875°. Setup seeds three storage depots at local offsets `(10,12)`, `(18,12)` and `(−24,14)` metres, rotated 0°, 90° and 180°. Their centre distances are 8.00, 34.06 and 42.05 m; elevation differences are approximately 0.19, 0.64 and 0.83 m. The 8 m compact pair and separated rotated depot are visual anchors, not a placement/payment or range-boundary claim. No inventory grants, flat terrain, teleports, simulation ticks or clock overrides are used. The site is dry, gently sloped natural regolith with the normal starting inventory. Depots are inspected from construction overview, an oblique orbit and the player's ground view.

Success requires the collision proxy pitch to reach ±π/2 and the actual camera forward vector to have vertical magnitude above 0.99999 and horizontal magnitude below 0.003, plus recognizable body framing, successful movement/jump/collection and reload assertions. A five- to seven-minute real play budget bounds each scenario. A blocked near-foot collection at a straight-down view is recovered by tilting the view to an actionable ground target; the ordinary collection must increase packed Regolith.

## Reproduction

Use this worktree's matching npm dependencies and a free loopback port. On this host `/tmp` reaches its per-user quota, so these runs put only their own temporary cache/profile files in `/dev/shm`:

```sh
mkdir -p /dev/shm/tt-player-camera-qa
TMPDIR=/dev/shm/tt-player-camera-qa npm run qa:colony -- --scenario=scripts/qa/scenarios/player-camera.mjs --label=player-camera-desktop-02 --profile=desktop --port=4248 --renderer=hardware
TMPDIR=/dev/shm/tt-player-camera-qa npm run qa:colony -- --scenario=scripts/qa/scenarios/player-camera.mjs --label=player-camera-touch-04 --profile=touch --dev-url=http://127.0.0.1:4250 --renderer=hardware
TMPDIR=/dev/shm/tt-player-camera-qa npm run qa:colony -- --scenario=scripts/qa/scenarios/player-camera.mjs --label=player-camera-desktop-gait-03 --variant=gait --profile=desktop --port=4251 --renderer=hardware
```

Desktop is 1280×800. Touch is 390×844 with trusted touch drags and joystick input; the same touch run also captures the expanded navigation at 844×390. Desktop uses V, right-button drag, W, Shift and Space. Touch switches via Menu → current camera, uses the joystick and Jump, and opens the atlas through the menu. The explicit V conflict probe while the construction drone is open is a keyboard check even in the touch run; it is recorded separately from touch play.

The default scenario checks all four vertical poles, left/right views, movement while looking down, ordinary movement/jump, Regolith collection, protected construction input, return from drone/atlas and reload. `--variant=gait` supplements the full desktop trial with checkpoints taken **during held movement and sprint**, rather than treating a post-move still as animation evidence. Navigation captures include DOM hit targets and trusted touch counts.

## Evidence and outcomes

Artifacts remain outside commits under `playtest-results/colony/` and include screenshots, pose JSON, full saved checkpoints, report, source provenance, trace and video.

- `player-camera-desktop-01` is the retained failed attempt: fully down produced a full-frame unrecognizable dark chassis surface. It also encountered the host's `/tmp` quota during trace cleanup. It is not acceptance evidence for body framing.
- `player-camera-touch-nav-01` verified the earlier navigation-only layout; it does not establish camera dynamics.
- `player-camera-desktop-02` exercises the corrected mount and true vertical range. Its final report is **pass: 31 checks, no page or cleanup errors**. This is evidence for the first corrected eye calibration, before the later gait/neck-bearing fix. Camera-up forward was `(0,1,3.3e−15)` in third person and approximately `(1.1e−19,1,1.1e−16)` in first person. Downward forward vectors were `(0,−1,≈0)`; roll stayed zero. `15-first-person-body-down.png` shows the torso, arms/hands and two legs against the ground; `16-first-person-looking-down-walking.png` shows the post-move body framing. Those two stills alone do not prove active gait.
- The first full desktop trial collected **1 Regolith from 0** through the normal action. It walked approximately 1.83 m in third person, 2.27 m looking down in first person and 2.40 m in ordinary first person. Jump checkpoints were airborne in both modes. Returning from drone and atlas restored the selected player camera. The full browser reload preserved first person, repeated the vertical-down view and movement/jump, and allowed switching back to third person. All three depot identities, anchors and rotations survived reload.
- Actual desktop video review found a remaining gait/deceleration intrusion: `player-camera-desktop-02/video-review/down-gait-07.png` shows the circular neck-bearing surface crossing the central down-view and hiding the legs; `down-gait-02.png` shows the preceding readable stance. These frames were extracted from the recorded video around 99.2–100.1 seconds; the report records W held at 100.148 seconds, relative to report start, with video creation approximately 0.84 seconds later. The artifact review does not claim an active-gait pass.
- Astra then raised the stable eye mount and moved it forward to 26 cm, with a maximum 28 cm across frame depth, and assigned the neck bearing to the own-player eye-hidden head region. This preserves the camera from animation feedback and retains the full model in third person/shadows, but the final calibration has **not** received live acceptance.
- `player-camera-touch-02` failed during setup: `page.goto` exceeded 300000 ms waiting for `domcontentloaded`, with a blank screenshot and no page errors. No camera play occurred. `player-camera-touch-03` is a retained partial cold-start attempt without a final report; it exited 143 before camera evidence. `player-camera-desktop-gait-03` was stopped before gameplay to reduce host load; it exited 130 and supplies no acceptance.
- `player-camera-touch-04` reused the warm matching-worktree development server at `http://127.0.0.1:4250/` (`--dev-url`, HMR disabled), with its own disposable browser/save. That server reuse was explicit setup assistance. The stopped runner buffered progress through setup, portrait/landscape navigation captures, colony overview/oblique views and early third-person vertical checks. Those partial artifacts remain unreviewed and the run has no final pass. The QA node and all identified browser descendants were stopped immediately without trace/video cleanup compression. No final first-person gait, braking, toggle/reload or complete touch camera-layout pass is claimed.

## Limits

These are Chromium hardware-renderer feature trials under concurrent host load, not physical-phone/iPad performance measurements. The trial does not establish ship-flight acceptance, every equipment/body-size combination, a funded colony layout, terrain obstruction behavior at every planetary site or a multiplayer animation result. No claim of fresh-save strategy success is made. The existing starship camera is covered separately by focused camera/input regression tests.

## Resource incident stop

On the coordinated stop request, no further browser retries, builds, validators or cleanup compression ran. The last active owned QA command was the touch-04 command above. Its node PID 829611 and descendants 829674, 829782, 829789, 829790, 829809, 829810, 829936, 829947 and 832426 were stopped with SIGKILL to avoid the runner starting expensive trace compression during shutdown. This included the isolated Chromium/browser subprocesses and esbuild service. The QA owner had no standalone Vite listener remaining; the root owner was stopping the shared review server on port 4250. Earlier private runner ports were 4248, 4249 and 4251. Existing source edits and all partial evidence were preserved. Host pressure reached 59/61 GiB used RAM with full swap; these attempts provide no performance conclusion.

## UI review and remaining release gates

The independent UI reviewer verified the Settings picker on desktop, portrait phone and landscape phone: cancel and same-choice make zero writes, a changed choice makes one write, reload preserves the preference, and rejected writes roll back with a successful retry. The mobile navigation layout keeps 44 px targets and closes on choice. Its full final gameplay loop remains unverified. Settings evidence is retained under `/tmp/player-camera-ux/`; menu layout evidence is in `player-camera-touch-nav-01`.

Review also identified silent save rejection through desktop V. A lightweight follow-up reuses the existing notification store to explain failure, ignores in-flight/stale requests, deduplicates the notice and dismisses it after a successful V retry. Its new focused regression test and rendered failure/retry path have not been run under the resource stop. The mobile failure/Retry overlay appearance is also unverified.

Before a ready release: obtain coordinated resource admission, rerun the affected tests and typecheck, complete active walking/sprinting/braking/jump visual checks on the final eye/neck calibration, finish trusted portrait/landscape touch switching and reload, and return the new evidence to the independent reviewer. Then merge current local main, verify the combined game and use the normal local publisher. No ready release is requested while these gates remain open.
