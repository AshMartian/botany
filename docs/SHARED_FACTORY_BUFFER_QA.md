# Shared factory buffers

Manual crafting at an inspected, compatible station pays from its free shared
buffer, then the player's pack, then enabled storage within the existing player
access radius. The recipe tile, ingredient guide and durable payment use the
same source plan. Output goes to the pack. A batch already in progress keeps its
ingredients; future queued batches do not lock the entire buffer. A failed
transaction charges no source and grants no output.

Automation consumes its own buffer. A nearby warehouse or ingredients in the
player's pack do not fund queued or repeat work. Supply external stock through
physical conveyors or an existing explicit delivery action. Construction and
global crafting retain their existing material access rules.

A processor whose active queue changes can accept a compatible ingredient that
was already loaded for its previous recipe. That finite delivery uses its
reserved physical buffer slot and frees the final shared route for the new
recipe. New pickups still use only current demand. Processors without active
work and paused queues keep their physical cargo wait, and full buffers, offline ports and standing-target
limits still apply. This delivery policy is a class capability hook, separate
from the new-pickup demand calculation.

## Reproducible trials

One QA owner runs the live game; delegated implementation, simulation and review
work does not launch additional game clients. Use the canonical host resource
launcher from a matching-dependency worktree for each bounded run:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run \
  --kind=browser --wait-ms=3600000 --timeout-ms=1800000 -- \
  node scripts/playtest-colony.mjs \
  --scenario=scripts/qa/scenarios/shared-factory-colony.mjs \
  --label=shared-factory-unique-label --port=4192
```

The solo scenario is `scripts/qa/scenarios/replicator-own-buffer.mjs`. Add
`--profile=touch` for a 390 × 844 touch profile. Choose a new evidence label for
each attempt and keep failures. Do not run a second owner or bypass admission
when waiting. Evidence defaults to `playtest-results/colony/<label>`.

The shared-factory default uses a compact arrangement with 6 m between rows and
7 m inlet branches. `--variant=spread` retains the wider 12 m rows, 14 m branches
and 100 m depot separation for a longer trial; allow at least a 45-minute host
budget for that variant. A declaration that validates has not by itself passed
a live gameplay trial.

Both are prepared feature fixtures. Their complete starting buildings, graph,
finite stored stock and pack grants are declared before input begins. They do
not establish a funded fresh-save construction strategy. The larger trial has 36 structures, 19 junctions and 72 initial connections:
eight shared factory consumers, one initially unconnected consumer, a finite
input warehouse and a full output warehouse. A preloaded full factory buffer
avoids a long warm-up. Eight 12 kW generators provide 96 kW before weather-dependent
wind. Their five initial fuel cycles each and four full fuel depots provide
45 minutes of finite fuel; eight Auto belts replenish only missing fuel cycles.
The worst enabled load after the paid repair is 84.5 kW. The material ledger
counts combustion charges independently from elapsed colony time and saved burn
phase, alongside crafting and the paid belt. All queue changes, pauses, manual crafting, unloading and
the final paid connection use ordinary controls and natural simulation time.
The runner records resolved graph setup, world views, distances, UI measurements,
save checkpoints and reload results. No late grants or injected ticks are allowed.

`SharedFactoryStress.spec.ts` separately exercises eight different recipes with
per-tick inventory conservation, reversed span ordering, scarce arrivals, late
queues, pause/cancel recovery, full storage and reload. Headless ticks are
simulation evidence, distinct from the live UI trials.

## Player decisions

The immediate manual-crafting blocker is material availability. It determines
whether the next component can be made without an unnecessary warehouse. Keep
the existing recipe tile and single Craft action; source accounting must not add
a selection or confirmation step. The ingredient guide explains the available
free buffer, pack and storage at the point where a player investigates a shortage.

For automation, the immediate decision is which recipe to run and how to supply
it. Queue, repeat and machine pause remain immediate existing controls. Recovery
should be possible by filling the buffer or connecting a supply belt without
recreating the order. Shared-line waits must be judged with physical cargo,
receiver state and available space together; a deliberately paused final branch
can hold its loaded item while other branches continue.

From an open station Craft panel, select a recipe to reveal its cost and Craft
action, then craft: two activations on first use. With those details open,
repeat crafting costs one activation per batch. Inspect → Operate → Craft is
navigation, not a new material-source setting. Live action counters and rendered
evidence provide measured counts; these path descriptions are expectations.

## Shared-route capacity

The current route planner reserves every remaining span until a loaded item
passes it. Routes sharing a final depot span consequently dispatch one trip at
a time. Fair source turns prevent a finite peer from being permanently excluded,
but a long trip can take tens of game seconds per item. A full producer gets no
extra source priority. `Route busy` is different from no demand or empty stock.
Recovery budgets must include travel and the other producers' turns; a short
timeout alone cannot establish starvation. The wider fixture is intentionally
available to measure this limit. Pipelining would be a separate transport change
requiring cycle/deadlock, priority and conservation verification.

## Power and recovery feedback

Every live external belt consumes 1 kW, including an idle belt. Each enabled,
wired Replicator consumes 4.5 kW. Explicit grid wiring opts out of auxiliary
power. The retained wind-only trial reached 69 kW demand against approximately
10.36 kW generation: its remaining parcel was progressing at 15% speed when the
480-second peer-completion wait expired. This is an underpowered trial, not proof
of starvation. Its save and failure evidence remain available for an exact-save
power-readout continuation with no added fuel or late stock grant.

Station power now distinguishes **Auxiliary capacity** from its active/inactive
state and reports the percentage actually supplied by the grid. The embedded
Queue uses the inspector's existing **Resume building** action, eliminating a
second Power on button. A single-route ingredient guide omits its redundant
route choice; selecting the current route preserves the batch draft. The solo
trial measures one Resume activation through processing and separately records
return to movement control on desktop and touch.

## Verification record

Initial guarded simulation/crafting check: 61 of 63 assertions passed. The two
new component assertions observed asynchronous publication/popover rendering too
early; they were corrected to await the complete committed state and rendered
controls. All eight shared-factory stress cases passed in that run. Final live
and release evidence is recorded after the admitted verification completes.
