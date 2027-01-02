# Build grid and water UX review — January 1, 2027

## Scope and evidence

The player needs to compare terrain, spacing, and water while choosing the next
construction site. Keep the five resource balance rows and the four primary
toolbar actions. Add a quiet spacing reference and an optional placement setting;
leave the world, validity, cost, rotation, confirm, and cancellation visible.

Root is the sole gameplay QA owner. The independent `game_ui_auditor` reviews
rendered evidence and source read-only. Chromium touch viewports are emulation,
not physical iPad/Safari performance evidence.

Live evidence is retained outside Git in this task's `playtest-results/colony/`:

- `live-grid-dashboard-audit-01`: dashboard at served `688863b7`, phone
  390×844 / 844×390 and iPad 1024×768 / 768×1024. Power and oxygen each open
  and close in two trusted taps at all four sizes. The overall trial subsequently
  failed because its catalog adapter targeted a hidden Build action before
  selecting the card. Dashboard captures remain useful; this was not a full pass.
- `live-grid-water-audit-02`: corrected catalog card → Build sequence, served
  `e959389a`, natural terrain, retained prepared colony with zero new grants.
  Water on/off captures at 390×844 and 1024×768, return to dashboard, and reload
  passed. Preview only: no paid construction or terrain changes.

## Independent baseline findings

| Surface | Observed evidence | Keep or change | Proposed layout |
| --- | --- | --- | --- |
| Text | Dashboard values use one line per resource; water labels use short litre values. Placement adds generic planning copy alongside specific survey, shortage and supply advice. | Keep numeric comparisons and the specific blocker; remove redundant planning copy from an already-priced preview. | Icons and aligned values; optional reference details behind existing disclosure. |
| Button size | Dashboard rows, camera controls and toolbar targets are at least 44 px. Phone camera bar is already full. | Keep touch areas; no extra direct grid peer. | Reuse the camera-info position for one shared picker with a readable current state. |
| Stacks | Five resource rows compare different resources. Water placement has about nine vertical groups in a 378 px phone dock. | Keep resource comparison together; consolidate optional instructions. | Off / Guides / Snap 3 m in one immediate picker, no Save or Apply. |
| Navigation | Four toolbar peers. Camera commands already occupy six direct targets. | Keep frequent camera gestures direct. | Grid setting replaces camera info trigger; camera reference text moves inside that picker. |
| Space | Dashboard is compact. Phone water dock covers the selected footprint in the baseline. | Do not add a grid legend card or fifth main toolbar action. | Preserve target visibility with existing camera/collapse controls; verify revised busy captures. |
| Noise and reuse | Wet-cell fill is about 48–67% opacity before focus/stripes, competing with terrain, reach and structural boundaries. | Remove cell-wide stripes/fill. | Faint neutral guides; stronger inward water rim with transparent centre and retained litre readings. Reuse IconSelect and WorldBuildIcon. |

The persistent oxygen-row highlight after closing details is existing hover/focus
appearance in emulation, not an established selected-state bug in this change.

## Three whys and inputs

1. **Guides:** a player needs predictable spacing before the next building or road.
   Default 12 m outlines cost no input. Optional 3 m snapping changes placement,
   so it earns a setting, but not three permanent buttons or explanatory prose.
2. **Water:** a player must compare quantity against slope and obstacles. A clear
   centre with an inward glow preserves both decisions; the number prevents a
   color-only reading. The existing direct water-map toggle earns its place for
   frequent comparison.
3. **Sizing:** a player wants repeatable plots. Clearance and art dimensions are
   different. Audit planning reservations before considering asset resizing that
   could affect airlocks, ports, costs, support and saved layouts.

| Task | Baseline / proposed sequence | Evidence status |
| --- | --- | --- |
| Resource details | Row → same row; two taps, no scrolling or save | Measured at four live touch viewports |
| Water comparison | Map toggle; one tap each direction | Exercised in corrected live preview trial |
| Grid preference | View → option; two taps, immediate save | Measured at five touch sizes; reload retains Snap |
| Cancel grid picker | Open → Escape/outside; no preference write | Component no-write coverage; Escape and return exercised on touch viewports |
| Re-select same mode | View → current option; no write | Component no-write coverage; two-tap reselection exercised on touch |
| Save failure | Keep old active mode, show retry feedback, choose again | Simulated persistence failure in component test; not a physical storage-failure claim |

## Grid and size contract

The water field uses **12 m cells**, not terrain chunks. Major guides share its
regional coordinate frame and cell edges. Snap mode adds 3 m subdivisions.
Guides are depth-tested, non-pickable, terrain-draped and faded within a bounded
48 m radius. Camera orbit does not resample terrain. Terrain edits/streaming and
origin changes refresh the surface. The major grid yields to the active ice
survey; faint 3 m subdivisions remain available in Snap mode; turning the general grid off does not turn off the separate water map.

Snapping applies only to new ground inputs. Foundation attachment, pipe fittings
and existing road junctions retain priority. Existing saved poses and undo/redo
restoration do not pass through the grid. Polygon corners use the regional grid;
rectangular pads retain their existing 4–18 m dimension limits. Opposite corners
can produce half-step centres; do not claim that every pad centre is a 3 m point.

Planning reservations are 12×12 m (one cell), 24×12 m (two cells), and 24×24 m
(four cells). They are **not supported 24 m terrain foundations**: current
foundation editing caps spans at 18 m. Existing structures are not rescaled.
The registry audit reports clearance/foundation metadata, not measured mesh bounds,
and reservations still need extra terrain clearance and room for doors/routes.

Representative source measurements:

| Structure | Existing envelope | Planning implication |
| --- | --- | --- |
| Water Extractor | 3.2 m clearance diameter | Fits one major cell; finer subdivisions avoid wasting whole cells on small equipment. |
| Earth Landing Pad | 8 m clearance diameter | Fits one cell before additional approach/route clearance. |
| Residential Tower | 13 m clearance diameter | Exceeds a 12 m cell on both axes; reserve four cells, audit art/ports before suggesting a smaller version. |
| Initial factory floor | 13.6×14.6 m actual rectangular boundary | Reserve four cells rather than squeezing a functioning production floor. |
| Factory with eight extensions | 50.8×14.6 m actual floor boundary | Needs ten cells in a 5×2 reservation; not every expandable building fits a one/two/four-cell taxonomy. |

The reproducible `scripts/qa/audit-build-grid-sizes.mjs` report covers all registry
blueprints plus factory extension variants. It must run under host admission.
The report contains 39 base blueprints and three factory variants: 35 base
blueprints fit one-cell envelopes and four require four-cell envelopes. Including
factory variants, six entries need four cells and one needs ten. No entry needs
exactly two cells. The retained natural colony also supplied observed visible
world bounds for 21 sites across 14 blueprints at their saved rotations. For
example the landing pad rendered at 8×8 m, and the extractor at 2.7×2.7 m; these
are separate observations, not replacements for placement clearances.

## Candidate verification and independent verdict

- `npm run check:types` passed against combined local main `0e5c8e39` plus this change.
- Eight focused test files passed, 57 tests: regional grid coordinates and
  terrain refresh/disposal, water overlays, immediate setting success/pending/
  cancellation/reselection/failure/retry, road joins and placement durability.
- `candidate-grid-water-01` passed 17 checks on natural retained terrain,
  including four dashboard orientations and independent water/grid visibility.
- `candidate-grid-placement-01` passed 24 checks in its declared flat fixture:
  three-Regolith placement charged once; undo refunded once; redo preserved the
  exact off-grid pose while Snap was active. Move cancel preserved pose/stock;
  committed Move charged one Regolith. Repeat retained blueprint and 15° rotation.
  Paid roads saved snapped endpoints; foundation attachment took priority over
  the grid. Landing was preview-only. Terrain rectangle was 9×6 m with a specific
  overlap blocker, polygon was draft-only, and cancellation spent nothing.
  Reload retained structures, roads and Snap mode.
- `candidate-grid-water-02` passed nine checks. One normal two-finger pan after
  the retained iPad-to-phone orientation change brought the full target and
  rotation handle above the dock. Default and busy picker captures preserve the
  world target. The shown target is dry, plan-only, with Need 3 Iron; this is not a
  funded pump or production acceptance claim.
- Independent `game_ui_auditor` verdict: **Pass** for this diff after reviewing
  actual source, new files, screenshots, DOM inventories and recorded inputs.
  Existing full-height road dock and oxygen-row hover appearance are separate
  polish debt, not regressions in this change.

Grid choices and disclosures were trusted-input counted. Construction counts
come from the recorded normal-input sequence: Move/confirm and repeat placement
three taps each, preview cancellation one tap, Undo and Redo one tap each.
Simulated persistence failure is component coverage, not a physical device
storage failure trial. Chromium touch emulation does not establish Safari/device
performance. The updated desktop camera/keyboard regression passed in
`grid-camera-regression-03`. The four routing fixtures now explicitly select the
Connections task. Run05 passed opening the new view picker, checking camera
reference text and dismissing it with Escape in all four contexts. The **full
routing suite failed later**, outside this diff: gas/belt expected numeric zero
instead of explicit waiting states, and wire/water compared changing live rates
against earlier preview values. Do not report that suite as passing. A proposed
test-only assertion update is preserved outside the release at
`/home/ash/.cache/terraform-build-grid-water-ux/legacy-routing-assertions-unverified.patch`.
Its rerun was interrupted while queued, before browser launch: **Blocked**, not Pass.

The independent auditor rechecked this distinction and confirmed that the UI Pass
stands: no critical proof is missing for unchanged grid/picker/water runtime.
These later legacy simulation assertions are separate test debt. Mandatory
publisher types, unit, build and PWA checks remain the release gate. The publisher
uses its own validated canonical dependency installation; no further validation
will use the task's unregistered dependency backup without provenance verification.

The newer local-main commits `ff95b959` and `9c9ad6a1` were fast-forwarded into
this worktree after the feature checks; they change documentation and QA tooling,
not the reviewed game inputs. Dependency audit reports this task's custom backup
as an unregistered target; its owner worktree and this task have the identical
complete lock hash `c6c5ee952850ea428f4aee09cb4b2bc172a07cb34aceadd1aa556af2684c4ade`.
The shared target is the original dependency installation owned and retained by
the earlier colony-balance task. New npm cache and QA scratch use disk storage
under `/mnt/TeeBee/agent-sandboxes/`.
