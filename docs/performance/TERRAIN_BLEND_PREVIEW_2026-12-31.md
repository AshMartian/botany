# Auger preview and hybrid shovel editing

Status: implementation draft, not a released or visually accepted feature.
The shared-host resource incident has paused new heavy validation. The original
latency release's two desktop public failures remain open; original failed
captures are retained separately from future reruns.

## Player task and design

The immediate decision is where the auger will cut and whether there is enough
soil to refill or blend the hole. The outcome is a usable excavation floor,
without changing finite ore or silently resetting a cave. No new menu, tool or
Apply step is needed: keep the existing Bore action, shovel mode buttons and
target action/cost. Keep the reticle, terrain, movement controls and hotbar visible.

The prior sequence is equip auger → aim → Bore → wait for visible terrain.
The preview adds no input. Shovel editing previously stops at a saved cavity;
the proposed sequence is equip shovel → aim at supported cavity ground → Dig
or choose Raise/Flatten/Smooth → act → see the committed surface. Mode selection
remains immediate and free. A fill command is paid only after physical contact,
worker preparation and the inventory/production transaction. The actual cost
is shown at the existing target action before starting. First-use, repeat and
correction counts on desktop and touch are still unverified.

## Implementation contract

* A reused 72-segment wire envelope consumes the resolved targeting hit. Aiming
  changes its transform/color, with no extra raycast or vertex upload. It is
  approximate: rough rock cuts intentionally differ from a perfect sphere.
* Native shovel footprint sampling has a 100 ms visual cache with movement and
  terrain-revision invalidation. Native support bounds are projected once per
  quote, retaining the action-time immutable-sector and foundation checks.
* Strokes touching a saved cave use the existing terrain worker. Dig is a shallow
  contact cap. Raise places a thin supported layer; Flatten retains the held
  stroke's grade; Smooth moves toward nearby same-level surface vertices.
* Fill restores the saved native envelope. Raising beyond that envelope or
  building foundations on a refilled cave is not part of this change.
* Positive fill events retain their order relative to cuts and falls. They do
  not delete negative history, refill ore or rewind production counters.
  New durable fills store the bounded accepted soil geometry, including a tiny
  bearing overlap. Cold replay and registered copies reuse that stamp; they do
  not recalculate support against a later layer or accidentally apply it twice.
* One regolith represents four cubic metres. The exact solid difference is
  charged once; unused paid volume remains in the existing fractional balance.
  Re-digging fill yields regolith rather than restored mineral.
* Registered chart copies receive the same positive event, with inverse height
  warping for the original chart. Only disjoint active sectors are billed.
* An unsupported new soil component is refused. Fill quotes wait for stable aim
  and permit only one outstanding worker request. No CSG runs on the browser's
  fallback path. Equipment, position frame, capacity and payment are checked
  again inside the existing durable transaction.

## Validation to complete

Exact volume/fraction tests, cut/fill/fall ordering and cache replay, native/CSG
seams, both cap copies, finite mineral provenance, cancelled/duplicate input,
stale/failed save paths, compiled desktop/touch digging and backfill, visible
preview/materials and exact save/reload. Include the original white-world and
Terr-C prepared-fixture desktop failures rather than declaring them fixed by
an unrelated source change. A bounded UI review and normal local publisher
verification remain required. Engineering fixtures do not establish a funded
fresh-save strategy or physical iPad performance.
