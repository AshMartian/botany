# Terr-C autonomous mines

Manage → Dig boundary reuses the terrain polygon editor. Choose Manual quarry,
Ramp & cavern, or Spiral mine, set the stopping depth and inspect the estimated
Regolith yield before issuing Start mine. The opening restricts surface breaches;
underground work can extend outside it. Both patterns initially dig away from the
fixed home/dump location. Plans and previews never award resources.

Spiral geometry uses a 20 m centreline radius, 6 m roadway and 10% descending
grade. The entry ramp uses 32%. Consecutive laps have about 12.57 m vertical
separation, leaving cover above the 7.2 m rig envelope. The broad ramp retains
edge pillars below 8.5 m. The 64 m operating radius and saved terrain capacity
remain hard limits. Ramp depths that exceed the radius are rejected before
starting or extending. Spiral stopping depths can extend to 120 m.

The route is a compact parametric plan, not thousands of saved waypoints. Terr-C
finishes reachable strokes with the existing terrain worker, then advances up to
2.5 m in checked steps. It verifies the actual floor, swept route, bearing,
chassis support and headroom. Moving cannot excavate or manufacture output.
Quarry work uses the articulated bucket; existing manual Dig/Tunnel and ore
drill orders retain their mechanisms and custody rules. A mine plan must be
retired before assigning a conflicting ore/tunnel order.

Home is the original construction location. Wires, ordinary conveyors and
freight remain connected there while the robot works locally. Its hopper holds
eight items. It hauls full loads along the verified route and preserves partial
unloads when home storage is full. The shortest completed spiral landing can
receive a load when a material lift reaches that level. Otherwise Terr-C returns
to home. An explicit Return home recalls it and disables further automatic work.

## Optional material lift

The Material lift disclosure previews the surveyed surface feeder. Installation
prepays four-metre sections for the planned depth, plus the feeder: two Iron and
one Wire per section, with eight Iron and four Wire for the feeder. Native height
at the head can require an additional section. The actual survey and ordinary
conveyor incline/obstruction rules are checked again before payment. Changed
quotes, missing parts and failed durable writes leave both stock and reservation
unchanged. Repeated installation cannot spend twice.

The lift occupies the access-side wall of the retained core. Its drill cuts a real
narrow shaft in overlapping sections. Installed sections consume the reserved
budget once. Shaft spoil uses the same measured-volume and finite-reserve ledger
as the excavator. Physical parcels travel up the shaft and across the surface
feeder to the home buffer; ordinary player conveyors then move them onward.
The lift holds at most sixteen items. New obstructions, unloaded terrain and full
home storage hold parcels in custody. Digging, assembly and loaded lift motion
share the existing powered motor rather than gaining free parallel throughput.

Pause mine stops new excavation; already accepted haulage and lift deliveries
can finish. Pause building stops all powered work. Planned depth pauses further
digging and flushes a partial hopper. Extend and resume preserves the route,
cuts and installed lift, charging only additional sections. Returning home and
emptying the lift permits removal: only uninstalled section parts are refunded.
Retiring then preserves terrain, home and stock, pauses the building and releases
its mine order. Existing connected-line and freight prerequisites still apply
before packing or moving. Polygon Undo/Redo is editor-local; it is not world
construction undo.

## Verification and evidence

The root agent owns gameplay QA. Prepared fixtures use declared funding and a
constant RAW heightmap with procedural terrain detail, with no injected ticks,
teleports or developer mutations after setup. These trials establish feature
behavior, not fresh-save funding strategy or physical-device performance.

Evidence and logs are retained outside commits under
`/mnt/sammy/qa/terr-c-autonomous-mine/`; runner captures originate in
`playtest-results/colony/terr-c-mine-*` and must be preserved there before task
worktree cleanup. Failed attempts remain part of the record. Runtime source
hashes identify each trial; a fresh run is required after source changes.

Automated coverage includes continuous spiral geometry and correct lower-turn
selection, retained cover, finite quotes, unloaded/blocked/unsupported movement,
bulk and partial unloads, full home/lift buffers, worker waits, power loss,
reload custody, payment rollback, duplicate commands, unused-part refunds,
depth extension, retirement and actual shaft mesh clearance across two sections.

Desktop r10 exercised paid shaft construction → physical spoil parcel → home →
ordinary conveyor → storage, building pause, the first 2.5 m autonomous bench
advance, a fixed home anchor and reload. This is a surface-entry advance;
full-depth spiral laps and repeated underground landing haulage are not claimed
as a played campaign. Their geometry and custody are covered by focused tests.

The independent UI review requires rendered desktop and constrained touch
planning, installed/expanded states and recovery. Initial findings were stable
Pause placement, irrelevant legacy replacement controls, invalid ramp extension,
text undo interception, missing paid-footprint preview and late replan blockers.
The implementation repairs each; final evidence and verdict are recorded before
the ready submission.
