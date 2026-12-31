# Final public acceptance

Published and verified on https://ashbox.tailb01c12.ts.net:4175/ at product
revision `7c3cd618`. Local main includes inspection-only pan repair `14fb422`.
Official status and the downloaded entry hash match the publisher artifact.

- Full publisher: types and 3,378 tests pass, with two existing skips.
- Final desktop native pan/reload: 19/19; touch landscape and portrait: 26/26.
- Camera targets translate while orientation, player position and movement
  flags stay unchanged. Inspectors remain inside the viewport.
- Public rich readouts: desktop 36/36 checks; portrait 30/30. The world reading
  stays separate from the auger and ship dock, with no overflow.
- Each retained colony ends at eight ore spent/delivered, four Iron batches,
  two Wire batches and 88 packed Wire. Both additional public cycles used
  actual extraction/hauling/refining, without packed fixture inputs.
- Stock, cargo, orders, drill/cursor, ore/CSG, pack and building anchors survive
  reload. After natural autosave convergence, pose error is below 1 mm.
- Of 609 model/store/service files compared with material build a79fbee, only
  ConstructionRunner's intentional inspection-movement policy differs.

Astra approved final bounded public HUD/inspection acceptance. These are
declared prepared-colony tests using Chromium touch emulation. Map checks
cover opening/state conservation, not detail quality; all-angle wheel/cargo
art, physical devices, fresh-save economy and calibrated performance remain
outside this acceptance. Raw reports/failures/closures/media and publication
proof are retained in `playtest-results/conveyor-publication/`.

[Reproducible phase commands](CONVEYOR_QA_PHASES.md).

## Earlier evidence and reconciliation history

### Initial conveyor publication

The stale `49154fc` reconciliation is retained in local main through `14ced32`
and merge `a20e98a7`. The publisher verified the clean 4175 build `d267533b`;
its game inputs match that merge. Current Restock, Manage-only site actions,
terrain worker and quarry features are preserved. The initial reconciliation
changed no game inputs. The later HUD correction changes only three Vue
components; resource rules, save schema, terrain and map code remain unchanged.

The compact Manage test now checks the current notification contract: events
remain queued during Manage, then appear on foot after Done. Journal entry,
dismissal and ordinary reentry preserve quest state. The seven-batch draft,
single order write, 44 px controls, bounds and resumed production checks remain.

Before publication, types, 54 focused units, Auto conveyor compatibility/reload,
the standing Wire stock loop and three compact Manage cases passed. Initial
stale notice-visibility failures remain in the evidence. Astra independently
approved the source review after the QA-only adapter rerun.

One QA owner records public desktop/touch material flow separately under
`playtest-results/colony/`. These are declared prepared colonies, not funded
fresh-save economy or optimal-layout experiments. The current pipeline is
Terr-C → physical Terr-D → Storage → Auto conveyor → Refinery → Terr-B Wire.
Desktop material flow passed on public `d267533b` in
`conveyor-public-desktop-07-continuation`: five reserve units were claimed,
four travelled physically in Terr-D, two timed ore-refining batches supplied
one timed Wire batch, and three Wire were collected through the ordinary UI.
The fifth ore remains in the paused drill return stroke. Before/after reload
snapshots preserve that stroke, its held item, cursor, stock and finite ledger
exactly. Loose rubble is measured in cubic metres, not inventory units.

The desktop chain retains the exact failed setup/correction lineage from runs
04–06. A straight wire was correctly refused for crossing the Replicator; a
normal ground click added a bend, yielding a paid 23.9 m route below the 24 m
limit. Existing payments and reserves were retained. Earlier selector and
camera-helper failures remain failed artifacts.

Final bounded desktop/touch HUD acceptance passes. Earlier failed material
artifacts remain failed; their exact-save continuations qualify the outcomes.
Rover stills identify the worksite without certifying every wheel or cargo art.

The landscape-touch preflight found a real new-release overlap: the separately
fixed Pioneer panel intercepted the collapsed scanner title. The retained
`conveyor-public-touch-landscape-02-continuation` failure proves the blocked tap.
The correction moves Pioneer into the existing tool/resource/target dock,
after those controls, with wrapping content and 44 px ship actions. Existing
dock scrolling provides constrained-screen access. The structure readout
continues to float outside the dock. No control is hidden or force-clicked to
work around the overlap; Board, Refuel, Watch and visibility guards remain.

Source evidence and official publication output are retained under
`playtest-results/conveyor-publication/`. Screenshots, videos, saves and caches
stay outside release commits. Touch uses Chromium emulation; physical-device
and calibrated performance claims are excluded.

The corrective HUD has passed the component layout matrix at 1280×820,
390×844, 320×568 and 844×390. Native pointer/touch scrolling reaches the
44 px ship actions and returns to usable tool settings. Astra approved this
bounded layout for publication; full public automation UX acceptance still
requires the touch material loop and busy structure readouts. The compiled
private game preview is an explicitly separate QA artifact, not a live release.
Current-main notification changes are retained in the release merge.

The merged current-main candidate also passes types and 50 focused tests
covering ship controls, notifications, shared persistence and automation flow.
The actual compiled landscape HUD check passes Scan, radius adjustment,
44 px ship actions, refuel-error feedback and exact survey/pack reload.
QA-only follow-ups preserve absent-line resume handling, direction-aware
native scroll gestures and ES2020-compatible fixture initialization.

Pioneer Watch integration is also reconciled: one shared dock is outside the
hidden ordinary HUD. Watch retains Return and Camera, preserves mounted
tool/resource state, and removes the floating target until robot control
returns. A rendered LevelPage regression failed before the correction and
passes afterward. Ten focused component tests, types and scoped lint pass;
the updated desktop/portrait/compact/landscape browser matrix passes 4/4,
including both 44 px Watch commands. Astra approved this bounded Ready gate.
The latest local-main merge leaves those tested game inputs byte-identical.
Physical flight and calibrated performance are outside this acceptance.

The first full publisher retry was rejected before deployment: the final Game
mock cleanup field collided with the testing-library cleanup import during
Vitest hoisting. The two-line cleanupView alias fixes the test initialization
without changing real components or assertions. Exact merged-source reruns
pass five watch tests, 46 grouped tests, types and lint. The rejected full-run
log (3,265 other tests passed) remains separate from the corrected release.

The shader-lighting main release is reconciled without retaining its obsolete
standalone ship-position media query: the approved dock/ship components stay
byte-identical, while shader fixes and notification ship avoidance remain.
Astra reaffirmed Ready. Current-lock dependencies match exactly; types and
78 merged tests pass. Thirty selected material/ore/haul/transfer modules are
byte-identical to public 65ea85ab, allowing clearly attributed material trials
during publication and separate final public HUD/reload checks afterward.

The confirmed follow-up separates inspection from construction navigation.
Manage pans now move only the camera and cancel a previously commanded pan
approach. Default construction following and preview-footprint clearance
remain; transfer, payment and reach rules do not change. Real Scene/View/Move
regressions failed before the fix and pass afterward (21 focused tests, types
and lint). The pose probe independently showed correct saved-address restore:
ending the construction pan and waiting for normal autosave convergence
yields sub-millimetre reload accuracy without a forced save or pose rewrite.
