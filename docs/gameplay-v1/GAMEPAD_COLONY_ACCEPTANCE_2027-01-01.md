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
npm run qa:gamepad-colony -- --label=gamepad-colony-full-01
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
- Verification of the repaired full campaign and constrained view is pending.

Targeted checks currently pass: type checking, 46 UI/input tests in seven files,
and nine runner-contract checks. The final combined source needs its release
checks and successful full replay before this is an acceptance pass.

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
menu actions receive a nearby badge while focused.
