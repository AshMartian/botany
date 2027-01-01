# Local agent navigation acceptance

The controller provides bounded walking, exact waypoints, native Pioneer flight,
camera controls, callsign updates and quest guidance through CLI and MCP. Hermes
is a provisional consumer. These checks establish controller behavior; autonomous
survival and shared-model decision quality remain unverified.

## Setup and provenance

One QA owner ran serial jobs through the Ashbox resource admission lane. Private
disk evidence lives at `/home/ash/.local/share/terraform-qa/hermes-nav-01/`.
Tests created ordinary isolated multiplayer rooms with normal starting packs and
shuttle reserves. Only hash-verified real terrain was copied. No production
credentials, resource grants, teleports, clock overrides or direct state writes
were used. One declared waypoint failure rejected a normal save request.

This is distinct from the continuing **EWDSSUWB** campaign. Shared-world quest
progress can include other players. These checks do not establish an independently
funded fresh-colony strategy.

## Results

* Local-agent/shared Node contracts: **30 passed**. MCP SDK discovery exposed
  **12** tools. TypeScript and **30** Terr-A feature checks passed.
* Navigation run **03**: desktop native flight, actual persistent controller/CLI,
  and emulated touch waypoint/reload passed. Touch controller and touch flight
  were intentionally untested.
* Desktop flight landed 14 map units from the target. Outward reserve changed
  from 0.3 to 0.264968221; return autopilot ended at 3758,3744 with reserve
  0.229443211. Repeating the arrived command after reload spent no further fuel
  and made no waypoint request.
* The actual controller walked an 8-unit target with real keys in five feedback
  steps, ending within 1.9 units. Paused agent walking and quest turn-in were
  rejected. Operator views, waypoint, journal and checkpoint remained available.
  Reload retained ID, pack, position, callsign, waypoint, goal and tracking.
* Desktop and 390×844 emulated touch recovered from a declared one-time waypoint
  save rejection. Prior point and fuel survived; normal retry and reopen/reload
  retained the new point. Keyboard entry is emulated, not physical-device evidence.
* Identity run **06 passed** in 46.2 seconds, with TypeScript and five layout
  regressions green. Desktop/touch near/far head gaps were 8.212, 8.268, 7.622
  and 8.132 CSS pixels. Names preserved casing at 14px with normal spacing;
  the displaced desktop-far label used a 61.78px leader attached within 3px.
  No own label, head, local-body or reticle overlap was observed. Normal name
  updates, delayed 503/reopen/retry and rejoining retained ID, pack and name.
* Quest entry/track/close used four desktop clicks. Touch used three taps with
  the quest already tracked, issuing no extra Track action. The independent
  [UI audit passed](LOCAL_AGENT_NAVIGATION_UI_AUDIT_2027-01-01.md) for these
  demonstrated paths; successful reward turn-in remains outside this evidence.
* Focused run **07 passed** all 19 updated flight contracts and the desktop flight
  replay (1.3 minutes). The actor landed 16.6433 map units from the requested
  point, the ship 14. Reserve changed 0.3 → 0.2650566701 → 0.2295316594.
  Return anchor was 3758,3744; actor horizontal position 3758,3753 survived reload
  with zero measured drift. Repeated arrival spent no fuel or waypoint request.
  Missing terrain tiles were empty. Vertical pose was not asserted because the
  first reload sample was still settling.

Machine evidence includes `evidence/navigation-03/**/acceptance.json`,
`controller-acceptance.json`, videos, traces and ground/oblique/above views.
`evidence/third-run-report.md` records measurements and exclusions.

## Retained failures and repairs

Run 01 found a visor/fog shader variable collision blocking player startup.
Distinct visor locals and a shader composition regression fixed it. Run 02 passed
flight but exposed missing JSON build identity on the QA source host; source
provenance is now explicit and startup failure closes trace/video cleanly.
Run 03 identity stopped before opening a page because tracing was enabled twice;
the QA configuration was fixed. Run 04's late helper toggled an already tracked
quest; its correction is separate from the real nameplate attachment repair.
Run 05 stopped at TypeScript before a browser opened because the quest test's
JavaScript import lacked a declaration; a typed snapshot declaration repairs it.
Code review then found that flight arrival checked a parked ship without requiring
the actor nearby. The correction requires both positions near the destination;
its focused contracts and desktop flight replay passed in run 07.
The first official candidate, `f8f82ae7`, failed 34 RoomGameplay cases because the
new name projection dereferenced a missing rendering canvas in the NullEngine
fixture. The other 523 files passed (3,956 tests, two skipped); this was not a
resource admission failure. The live game stayed on the previous release.
SharedView now makes only canvas/observer projection optional, retaining room
binding, hydration and synchronization. Focused retest 08 passed TypeScript,
all 34 RoomGameplay cases, five layout regressions and the two-client identity
trial (45.9 seconds). Independent supplemental UI review passed; head gaps were
7.55–8.21px with no new controls, overlap or input changes. The original log remains
`evidence/publisher-f8f82ae7-failure.log`.
Original failures remain retained alongside later runs.

Final publication and the retained-world smoke are recorded separately in
`/home/ash/.local/share/terraform-qa/hermes-nav-01/release-receipt.json`. A focused
pass does not bypass the publisher's combined suite, build and public-client check.

## Model and campaign limits

The approved shared llama-swap endpoint currently returns HTTP 502. Starting its
existing system Docker service requires administrator authentication. No alternate
host or model weights were installed. Player and research services remain stopped.
Real-model naming, short-task quality, autonomous gathering and paid production
remain unverified. An operator or fixture name is never treated as model choice.
Successful completed-quest reward turn-in and recovery from a quest tracking-save
failure have not been exercised live; normal open/track/reload and paused
turn-in rejection are the demonstrated quest paths.

See [the controller runbook](LOCAL_HERMES_PLAYER.md) and
[harness comparison protocol](LOCAL_AGENT_HARNESS_EVALUATION.md). Pi is the first
comparison candidate; adoption requires measured trials with the same shared
model, controller, world, tools and limits. Three-plus-peer label density, polar
offline navigation and calibrated device performance remain outside this check.
