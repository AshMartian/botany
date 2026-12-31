# Pioneer independent Astra UI audit

Verdict: **Pass**. Reviewer `astra_visual` and sole gameplay QA owner `astra_playtest` both used GPT-6.3 Astra. The reviewer inspected rendered evidence before tracing implementation, reviewed corrections twice, and confirmed no remaining blockers. Final gameplay revision d25279d plus a source-verified one-line Preparing descent skip-label correction; that wording itself was not recaptured.

Evidence: ignored `playtest-results/colony/pioneer-{opening-04,skip-03,touch-03,flight-02,compact-02,staggered-01,spread-02,depletion-05}` and `playtest-results/flight-hud/fixture-report.json` with desktop, portrait, landscape, active-target, signed-pitch and rolled-prograde captures. See the gameplay report for assistance, provenance, measured outcomes and failed attempts.

## Launch and entry

| Inventory | Observed evidence | Keep/change and proposed layout |
| --- | --- | --- |
| Text | Eight-word transfer caption; transient phase title | Keep one title/caption |
| Button | Skip about178×44px | Keep direct action upper-right |
| Stacks | One escape action | Keep; no command menu |
| Navigation | Choose landing site before selection; Skip to landing afterward | Keep distinct consequences |
| Space | Header76/800px; route fits1280×800 and700×960 | Keep world center clear |
| Noise/reuse | Correct stage cutoff, adapter separation, shield, streaks and visible rollout; no ordinary HUD | Keep shared dialog focus |

Three whys: establish ship/destination, prepare the site decision, permit skipping without choosing a location. Measured path: zero clicks and about31s to orbit or one Skip click. Reload bypasses launch. Final video confirms the themed terrain transition hides the loading graphic and falling avatar.

## Orbital landing

| Inventory | Observed evidence | Keep/change and proposed layout |
| --- | --- | --- |
| Text | Short elevation guidance, coordinates and flood consequence | Keep region→elevation→risk; corrected above/below wording |
| Button | Land about288×44px; picker about60px with two comparison lines | Keep price/consequence; Inspect could be compacted later |
| Stacks | Region picker, water disclosure, conditional acknowledgment | Keep optional preview collapsed |
| Navigation | Exit, Inspect, Land; redundant footer removed | Keep one primary command |
| Space | Header96/800px; expanded preview scrolls picker but retains coordinates | Keep one scroll region |
| Noise/reuse | Relief colors, blue inundation, orbit and destination; shared IconSelect/atlas | Keep relevant map information |

Three whys: viable terrain enables settlement; future flooding affects that decision; Land commits a position and deserves a separate command. Measured: suggestion two clicks plus Land one, default safe site one click. Correction opens water settings and uses End→Home without losing coordinates. Skip plus alternate suggestion and Land totals four clicks. Fresh arrival, movement and reload passed.

## Ground ship actions

| Inventory | Observed evidence | Keep/change and proposed layout |
| --- | --- | --- |
| Text | Missing Methane/Oxygen one line; recipe price on Refuel | Keep one local shortage |
| Button | Board96×44px, priced Refuel140×46px | Keep meaningful price/hit area |
| Stacks | Board/Refuel replaced by Watch during autonomous flight | Keep mutually exclusive states |
| Navigation | Ordinary movement/navigation available; panel suppressed in competing modes | Keep contextual availability |
| Space | Panel clears minimap/survey; portrait crosses torso but clears movement controls | Nonblocking placement polish |
| Noise/reuse | One propellant reading/price; tracking and casing reset | Keep single panel boundary |

Three whys: board or replenish before a sortie; stock/fuel determines availability; one named paid command suffices. Measured: Board one click; Refuel one, including repeat after reload. A batch debited exactly1 methane+4 oxygen for10 percentage points. Unfunded failure preserved inventory/fuel. Summon is M+one click+wait; optional Watch/Return add two clicks. Empty reserve blocks summon; paid recovery enables another sortie.

## Flight HUD

| Inventory | Observed evidence | Keep/change and proposed layout |
| --- | --- | --- |
| Text | Autopilot off/on, SAS on/off, Land1.2%; active landing range overrides saved waypoint | Keep clear mode/target/price |
| Button | Desktop112×44px; touch Atlas54×44, Autopilot104×44, axes44×44 | Keep; all centers hit |
| Stacks | Cut/Full, flight commands, conditional Exit, three axis pairs | Keep frequent controls direct; group by purpose |
| Navigation | Walking HUD hidden; Exit only landed; Atlas chooses destination | Keep no extra control screen |
| Space | HUD660×237 desktop,374×317 portrait,820×179 landscape | Essential-instrument density exception; keep upper center clear |
| Noise/reuse | ±pitch headings000°/180°; rolled prograde matches projection | Keep distinct marker shapes and one navball |

Three whys: control attitude/thrust immediately, conserve fuel and recover safely. Direct assistance and priced landing justify their space. Desktop: M+three waypoint/navigation clicks, Board, Z, W370ms, X, T; touchdown about21s after its checkpoint, Exit one click. Each touch orientation: Board→Full→Pitch400ms→Cut→Land, four taps and one hold, with1.2 percentage points charged. Final captures retain ship/fin tips and reachable controls. Latest fixtures validate actual-target cue/range and geometry without claiming fixture flight acceptance.

## Fixes and limits

Resolved invisible route, portrait clipping, spent-stage burns, adapter discontinuity, entry attitude, offscreen descent, obstructed rollout, camera clipping, minimap leakage, loading logo, immediate-save mismatch, touch overlap, misleading mode/cost labels, stale target, held-key releases, signed-pitch guidance oscillation and paid-receipt recovery.

Residual polish: portrait panel crosses the avatar torso and Watch remains wide; neither blocked actions. Globe shading can lag rapid planning-level changes. No physical iPad, controller or funded strategy claim. Remote autopilot completion and all prolonged-storage/full-tank receipt failure combinations were not demonstrated live; focused tests cover storage and receipt recovery. Dynamics model local surface flight, not full orbital propagation; distant routes compress time. Construction Move/history behavior was outside this change.
