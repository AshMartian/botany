# Controller-only SIM colony acceptance

## Acceptance claim

The original controller test covered menu entry, tools and prepared inspectors.
This scenario starts without a prepared base, constructs every tested structure
through paid UI placement, operates production and logistics, establishes a
resident cohort, and checks continuous food/water/power service across a full
300-second ration interval and reload. It is a funded SIM feature test. Declared
supplies include manufactured components; this does not prove fresh-save funding
or indefinite sustainability on finite ice.

```sh
# Ashbox: owned private managed storage (mode 700; outside RAM/home).
TERRAFORM_QA_ROOT=/mnt/TeeBee/agent-sandboxes/gpad-qa npm run qa:gamepad-colony -- --label=gamepad-colony-full-06
# Separate constrained catalog regression; not a sustained-colony result:
npm run qa:gamepad-colony -- --label=gamepad-colony-phone-01 --profile=touch --controller=playstation --until=catalog
```

The existing colony runner uses an isolated save, private loopback server and
shared host admission lane. `input: 'gamepad'` routes launch, selection, camera
gestures, placement and reload through standard Gamepad API samples. It blocks
keyboard helper use, records trusted keyboard/pointer/touch inputs and rejects
any such input. The normal developer-mutation guard remains active during play.
The controller driver reads DOM/camera positions to select targets; it never
focuses a control, clicks a DOM element, teleports or writes a game store.

## Player outcome and controls

The player needs a working base; inaccessible construction blocks everything
after it. Selecting a tile must preserve access to its price, Build action and
other choices. Its nonmodal materials preview adds information without adding
a mandatory dismissal. A controller reveal must retain the action while focus
passes from the tile to its button.

The run measures paid structures and receipts, a missing-ingredient recipe and
recovery, collected wire, a crafted/equipped shovel and actual digging, refined ore, physical extraction and hauling,
idle-industry shutdown and a 5 kWh bank charged by live generation,
water and irrigation, seeded auto-sow gardens, housing, recreation, arrivals,
reserve-backed pump interruption and recovery, four supplied residents across a
300-second ration interval, production during ground play,
and durable connections, crops and resident services after reload. Screenshots
include an overview, oblique view, ground view and action mappings.

## Findings and verification

- `gamepad-colony-01`: failed at the first Build action. The nonmodal catalog
  preview incorrectly became the exclusive controller navigation layer.
- `gamepad-colony-02`: exposed a second blocker. Build's hover/keyboard reveal
  could disappear during controller focus. Controller focus now participates in
  the shared tile reveal.
- `gamepad-colony-03`: paid for the Replicator; the next placement was correctly
  rejected outside the 14 m construction reach. The driver now walks into range
  through normal stick inputs instead of assuming unlimited drone reach.
- `gamepad-colony-04`: paid for seven structures, including the four solar arrays.
  Walking back through the panel row hit real model collisions.
- `gamepad-colony-05`: exact-save continuation retained those receipts and stocks,
  with no new grants. Short detours returned to the same obstacle. The driver now
  follows a bounded perpendicular waypoint and uses an ordinary jump input.
- `gamepad-bindings-01`: Build's keyboard, Xbox and PlayStation render/fit checks
  passed at 1280 and 390 px. A later remapping step targeted the wrong settings
  surface; in-mission Machine controls is a direct menu entry. The existing tool
  test also failed to acquire its controller scope after loading an auger. The
  harness now holds button samples through two real animation frames rather than
  a fixed 80 ms interval, and verifies focus before continuing.
- `gamepad-bindings-02`: both binding tests and original phone controls passed.
  The desktop prepared worksite aim failed after returning from the drone. The
  declared aiming fixture now uses first person and direct target angles; actual
  F and RT inputs still exercise the production interaction path.
- `gamepad-bindings-03`: all four browser cases passed, including F→F/RT→RT,
  phone tools/text/menu input, keyboard/Xbox/PlayStation Build and saved remapping.
  The reviewed phone settings selectors use shared artwork at 95 × 44 px, fixing
  Cross/Square/Triangle names wrapping into tall columns.
- `gamepad-colony-06`: the exact-save continuation paid for all 12 production/power
  structures and two wire runs. The next inspection stopped on a harness pointer
  overshoot. Stick pulses now span two actual frames and neutralize immediately;
  inspection panning selects the real Pan control before LT dragging.
- `gamepad-colony-07`: crafted wire and activated collection. The immediate
  assertion raced the asynchronous transfer; the following capture showed the
  empty buffer. The scenario now waits for both buffer and pack changes.
- `gamepad-colony-08`: verified crafted/collected wire, crafted/equipped shovel,
  actual regolith digging and refined/collected iron. The hauler step used legacy
  console selectors. It now uses Set route → Pickup / Delivery / Rover cargo →
  Save route in the current map editor.
- `gamepad-bindings-04`: all four browser cases passed after adding a shared
  D-pad entry glyph to tool settings and replacing keyboard-only controller help
  with neutral capability/range information. Titles are 218 × 44 px on desktop
  and 154 × 44 px at 390 px. Independent review closed this finding.
- `gamepad-colony-09`: the map route editor saved a real route and the rover
  delivered four regolith to storage. The planned pump site intersected the
  active quarry and was correctly rejected. Water-service candidates now start
  40 m forward of the original base origin, clear of that excavation.
- `gamepad-colony-10`: paid placement reached all 19 structures. Connecting the
  second garden exposed an offscreen map pin in the harness. Connection setup now
  uses the existing source/destination pickers through controller navigation.
- `gamepad-colony-11`: the retained-save service continuation passed all three
  pipes, two 14-seed gardens, four resident arrivals, pump interruption/recovery,
  and 300 simulation seconds without a service shortage. Minimum food was
  4.9867 and minimum stored water was 34.3037 L. Both gardens harvested again.
  PlayStation Build at 390 px, input/mutation audits and durable service reload
  passed. The final water-collection step failed because the harness remained
  on Operate; it now selects the tank's Inventory tab before bottling. This run
  remains a failed diagnostic continuation, not the clean campaign acceptance.
- `gamepad-bindings-05`: the refreshed command omitted the hardware-renderer
  setting and used SwiftShader. Two gameplay cases timed out at frame waits;
  the owned run was stopped and its helpers were confirmed gone. These failures
  and partial evidence remain retained.
- `gamepad-bindings-06`: the corrected hardware/system-Chromium command passed
  all four desktop/390 px cases in 1.2 minutes.
- `gamepad-colony-13`: the reload-only diagnostic passed Inventory-tab water
  collection (carried water 18 → 19), retained structures/services, both input
  audits, both mutation audits and zero page errors. No new grants were added.
- `gamepad-colony-full-01`: the clean funded run paid for all 12 production/power
  structures, then exposed a harness assumption: a new save has no `lines` array
  before its first connection. Empty connection lists now use the normal empty
  default. Its original failure save and source identity are retained.
- `gamepad-colony-14`: combined types, 76 input/UI tests and 25 runner/storage
  checks passed. The new manager rejected the shared default QA root's existing
  group/other access before colony startup. The shared directory was preserved;
  subsequent trials use the owned private managed root shown above.
- `gamepad-colony-15`: the exact full01 save continued without grants and passed
  both wire runs, crafting/collection/equipment/digging (regolith 130 → 131),
  refining, hauling, all 19 paid structures, three pipes and both sown gardens.
  Arrival stalled at one resident with `Habitat power`: the bank was empty at
  simulation clock 972. This is a real supply-planning failure. Completed idle
  industry now pauses through the controller UI; the bank must reach 5 kWh from
  live generation before service construction. A filled tank supplies gardens
  and arrivals while the pump is paused, then the pump replaces landing demand
  after the cohort is established. No clock, funding or power rules change.
- `gamepad-colony-full-02`: the clean run rebuilt all 12 industry/power sites,
  created both wires, passed production/logistics and paused idle industry. Live
  generation charged the bank from 2.509 to 5.006 kWh over clocks 639 → 1265.
  After 15 paid placements the host guard stopped its scope for memory pressure
  (7.84% some / 6.96% full). This result is blocked, not a gameplay failure or
  acceptance pass. The scope is inactive; the pinned run, original report,
  owned scratch backup and `resource-blocked.json` remain retained.
  Review also found that Chromium's disk-temp environment did not cover
  Playwright's Node-side profile/trace allocation. The runner now scopes Node's
  temp environment to its existing owned disk scratch and restores it after
  cleanup, including failures. The same host admission and pressure guard apply.
- `gamepad-colony-full-03`: the clean campaign passed all 100 checks on
  `ddd1aa43`. It paid for all 19 structures, operated production and hauling,
  installed two wires and three pipes, and supplied four residents through
  clocks 1793 → 2093. Minimum food was 4.9867, water 16.4333 L, and reserve
  8.2874 kWh. Reload retained structures, services and crops; water collection
  increased carried water from 18 to 19. Both input audits found zero trusted
  physical inputs, both mutation audits passed, and no page errors occurred.
- `gamepad-bindings-07`: the four existing browser cases passed. The new paid
  connection regression demonstrated that the opener's Escape only returned
  from connection detail, leaving the drone menu open. Contextual toggles now
  invoke the existing Done button, including its pending-operation lock and
  normal focus return. B/Escape retains hierarchical Back behavior. Independent
  review added an active-layer guard: a covering Craft/catalog dialog dismisses
  first; its inert world Done cannot activate underneath it.
- `gamepad-bindings-09`: all six hardware/system-Chromium browser cases passed
  on `82a7e01c`, including real paid connection editing at 1280 and 390 px.
  RT selected Zoom once, A dismissed covering Craft while retaining the world
  editor, and held A then invoked Done once without Escape, Jump, physical
  input or page errors. Independent UI/source review passed.
- `gamepad-colony-full-04`: the host memory guard stopped early construction
  for 5.05% some/full pressure (exit 124). Its scope is inactive, owner is gone,
  and the pinned profile/scratch backup and resource-blocked.json are retained.
  This is blocked, not a gameplay failure. The original report remains running
  because the guard terminated its owner. Full05 then used the same guard
  after confirmed helper closure.
- `gamepad-colony-full-05`: the final combined clean campaign passed all 100
  checks on `842340f5` (documentation-only successor to tested runtime
  `82a7e01c`). All 19 structures were paid through controller UI, two wires and
  three pipes persisted, both gardens harvested, and four residents remained
  supplied through clocks 1784 → 2084. Across 916 polls, minimum food was
  4.9867, stored water 16.7467 L and reserve 8.2509 kWh. Bank charging from
  generation was 2.4538 → 5.0077 kWh over clocks 653 → 1281. PlayStation Build
  at 390 px, exact structure/connection/service reload, auto-sow and tank
  collection (18 → 19 carried water) passed. Controller audits recorded 2670
  actions during play and 2797 after reload, with zero trusted physical inputs,
  developer mutations or page errors. Gameplay took 36 minutes 12 seconds;
  the scope is inactive and both owner/helpers are gone. The complete trace,
  video, numbered captures and saves remain retained.
  This source includes the saved-A opener, alternate RT selection/hold and
  menu-to-field carry suppression repairs.
  The dedicated connection regression pays for a wire through controller UI;
  endpoint placement and first-person aiming are declared setup assistance.
  Native Enter/Space activation retains its selection/hold role in world menus.

After full05, the final remapping audit found B could take generic Back before
its close action, and mapped bumpers/triggers could also navigate or drag after
closing. The router now prioritizes and consumes every allowed close binding.
`gamepad-bindings-12` passed all 14 browser cases on `0e169241`: all eight
bindings (A/B/X/Y/LB/RB/LT/RT) opened and closed a real paid connection on desktop,
with A/B repeated at 390 px. A-owned mission footers show RT/R2 Select, and an
LT-owned pointer footer omits unavailable Drag. Each close invokes Done once,
with no Escape, Jump, physical input or page error. Shared footer rendering also
omits a fictitious dedicated close when its binding is Off.

Type checking, 100 affected UI/input tests in twelve files and 27 runner checks
passed on that source. The publisher's earlier full unit run found one stale
`getByText('F')` assertion (4,237 passed, two skipped); the field-prompt regression
now checks the CSS-rendered keycap and retains accessible-name, uniqueness and
click-once checks. The final publisher must pass its complete suite before
integration. Latest local main was merged as `6a35ac17`; the UI/input runtime is
identical to `0e169241`, with only server/social and QA storage changes inherited.

The verified controls milestone passes type checking, 100 UI/input tests in twelve
files, 27 runner/storage/cache checks and 14 browser cases. Full05 passes sustained-colony acceptance on its exact clean `842340f5` source.
The later close-priority/footer follow-up is verified separately by the mapping
matrix; it changes no economy, placement, service or reload path. Independent
review judged these affected checks sufficient without another full economy replay.
The resource-blocked full04 remains distinct from that successful replay.

Independent rendered review found the right-side Build glyphs readable without
label clipping or added focus stops. The compact controller keyboard footer is
48 × 51 px per button. Catalog tiles exceed the 88 px review threshold because
they combine model art, the design caption and a 44 px paid action. Five existing
category filters exceed the four-peer threshold but remain one row and leave
the selected tile, materials and Build visible. These are recorded keep decisions,
not new navigation layers.

Run03's measured automated traversal: Structures activation at cumulative press
26 → Replicator at 44 → preview at 46 → paid placement at 52. Repeat construction
reached Structures at 57 → Refinery at 77 → preview at 79, then correctly rejected
the out-of-reach point. These are bumper traversal counts, not an optimized
fastest path. Walking, pointer steering, holds and waits are recorded separately.

The reusable hint components are documented in [Input hints](../INPUT_HINTS.md).
They support keyboard keycaps, Xbox labels and PlayStation shapes, use saved
machine remaps, and place the action glyph on the right of Build buttons. Native
menu actions receive a nearby badge while focused or hovered by the controller
pointer. The shared routing predicate suppresses Select prompts during on-foot
Jump input. The independent hint UI review passed desktop and constrained renders;
the full05 sustained campaign also passed. A later source review caught
option-command shortcut metadata overriding a picker's activation key. Generic
focused hints now use Enter (Space for marked hold actions); a regression covers
E/F/Q option metadata. Independent review closed that finding.

Durable local evidence: `/mnt/TeeBee/agent-sandboxes/gamepad-colony-evidence-2027-01-01/`. Only this task’s ignored artifacts were moved from the pressured primary volume; all failure saves and traces are retained.
Managed scratch/manifests use `/mnt/TeeBee/agent-sandboxes/gpad-qa/`; profiles and
unique evidence remain protected. The full scenario allows 45 minutes, including
up to 20 minutes of real generation/charging; the owned QA batch is bounded to
55 minutes and runs one clean campaign.

Diagnostic continuations accept `--from=haul` or `--from=services` only with an
exact retained save and its prior report. They verify saved production/tool or
hauling prerequisites and skip previously exercised phases without new grants.
Use their prior reports for earlier coverage. They do not replace the clean full
replay, which always constructs and operates the full base from its funded start.


## Independent UI review of the controls milestone

Read-only reviewer `/root/gamepad_ui_review` returned Pass on `82a7e01c` for
shared hints, Build/catalog, binding settings, tool help, controller keyboard
and connection editing. Desktop 1280, phone 390 and constrained 320 × 640
keyboard evidence were reviewed. The final-source overview, oblique and ground
captures also have no visual blocker. After checking full05 report/provenance
and reload/input audits, the reviewer returned Pass for the combined funded
SIM acceptance. This covers emulated standard pads, the tested 19-building
base and one 300-second service interval on finite ice, including intentional
industry shutdown and reserve management; it does not claim fresh funding,
indefinite supply, optimal strategy or physical-hardware compatibility.

| Inventory | Observed evidence and retained layout |
| --- | --- |
| Text | Build cost/action readable; settings introduction 10 words and help 12 words, two lines each; neutral tool range/capability copy retained. |
| Button size | Build 44 px, glyph 25 px; settings selectors 95 × 44 px; tool title 154 × 44 px phone / 218 × 44 px desktop; keyboard footer 48 × 51 px. |
| Stacks | Inspected design has one paid action; settings compare three command rows; tools keep frequent modes direct; connections retain grouped endpoints and cost. |
| Navigation | Five existing catalog categories partition 39 designs without another navigation layer; settings apply immediately; covering Craft owns dismissal before world Done. |
| Space | Materials leave tile and Build exposed; mappings/status/Done fit at 390 px; keyboard fits 320 × 640; reticle, tool action and hotbar stay visible. |
| Reuse/noise | Shared renderer/resolver for keycaps and both controller families; compact IconSelect slot retains full accessible names; one focused/hovered badge avoids duplicates and heading collisions. |

The player's immediate decisions are inspect cost then spend, choose a binding
or tool setting then use it, and edit the selected line then return to play.
Inspection earns its separate input by exposing materials before payment;
settings add no Save/Apply step. Same-action close reuses Done and its lock;
B/Escape remains hierarchical. Continuous alternate-RT holds are unit-covered,
not a cab-driving browser acceptance claim. No optimized navigation-total or
exhaustive spatial/cab-editor coverage is asserted.


The independent reviewer returned Pass for the final follow-up on `0e169241`
after inspecting the bindings12 captures/inventories and all eight close mappings.
The 390 px R2 Select footer is unclipped; the LT-owned pointer footer omits Drag.
Existing Atlas/Quest mission-row density is unrelated debt, not introduced by
these footer changes. Full05's runtime identity remains separate from the later
mapping repair; no claim implies that the long campaign ran unexecuted source.
