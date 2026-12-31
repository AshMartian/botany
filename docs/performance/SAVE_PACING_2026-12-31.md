# Save work and frame pacing

The supplied eight-second capture contains one 1,349.9 ms frame gap and one
1,365 ms browser long task. The slow frame reports 10.2 ms of scene CPU work,
9.1 ms of GPU work and zero pending terrain chunks. Other recorded intervals
are mostly 16.7 ms. The report has no save timings or JavaScript stack trace,
so it establishes a main-thread stall, not which save or callback caused it.

## Changes

Production drafts normally come from IndexedDB as plain objects. Saving them
previously built a full JSON string, parsed another full object graph, and then
asked IndexedDB to snapshot it again. The common path now uses IndexedDB's native
snapshot directly. An action that attaches non-cloneable reactive data still
uses the previous JSON conversion after a synchronous `DataCloneError`.

The fallback remains inside the original transaction. Input and output
validation, inventory and machine writes, depletion checks, construction
receipts, aborts, and waiting for `tx.done` are retained. No schema or save-format
migration is required. A failed quota write is not retried as a clone conversion.

Colony JSON serialization unwraps nested Vue records as it walks them, avoiding
reactive enumeration and getter overhead for resident and receipt tables.
`localStorage` still acknowledges critical colony writes synchronously. Payment
and recovery callers continue to receive failure before applying a patch.

The one-second update is scheduled in a timer after scene rendering, leaving
the browser a paint opportunity before periodic work. Per-frame movement and
presentation retain their render callbacks. Only one periodic job can be pending
through its production commit; slow storage cannot accumulate a queue of ticks.
Unstarted work is cancelled on scene disposal; an active commit can finish.
The normal tick retains fractional elapsed time. During slow commits, simulation
does not replay an unbounded backlog of missed seconds.

This reduces main-thread work; it does not move the simulation or all storage to
a worker. Native IndexedDB snapshotting, validation and `localStorage` can still
take main-thread time. Scheduling alone cannot make a very large task nonblocking.

## Capture attribution

The existing Perf report now includes synchronous CPU zones:

- `save.production.restore`, `save.production.validate`, `save.production.clone`
  and `save.production.proxyClone` distinguish the native path from compatibility
  conversion. IndexedDB completion waits are excluded from these CPU timings.
- `save.colony.serialize`, `save.colony.write`, `save.position` and `save.playtest`
  distinguish periodic local-storage work.
- `simulation.production`, `simulation.colony` and `simulation.quests` identify
  the update work surrounding those saves. Nested zones overlap; do not sum them.

Repeat a 30-second Perf capture in the affected browser after updating. Compare
long-task duration and the slowest-frame zones. A remaining long task without a
matching zone needs a Chromium Performance trace; this patch does not establish
that the original freeze was caused by saving or has been eliminated.

## Validation

Regression tests cover native snapshot detachment, reactive fallback, quota
failure, malformed input, atomic rollback after queued writes, competing inventory
actions, cross-client construction recovery and reloads. Scheduler checks cover
render ordering, no pending-job backlog, failure, and disposal before and during
a durable commit.

An isolated Node/Vue fixture with 232 resident records, 32 bonds per resident and
2,048 receipts compared the old and new colony JSON serialization in alternating
order. After four warmups, 20 observations per path had medians of 7.72 and
1.88 ms on this host. This is a synthetic serialization measurement, not a
measurement of the player's save or an FPS comparison.

A production-browser check used a fresh save, a test Replicator to activate
periodic production, seven inventory regolith and keyboard movement. Ten
production and colony snapshots completed during the capture; all seven items
and the colony clock survived reload, with no page errors. This host used
SwiftShader, so its frame rate is not a device performance result.

In the same browser, an isolated IndexedDB test alternated the old and native
write paths for a synthetic payload of 128 arrays of 1,024 heights. After two
warmups and eight observations per path, median synchronous preparation and
`put` time was 12.1 ms before and 2.7 ms after. These timings exclude waiting for
transaction completion. Both paths wait for commit before the next observation.
