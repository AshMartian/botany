# Worker saves, recovery and frame pacing

The original eight-second capture contained a 1,349.9 ms frame gap and a 1,365 ms browser long task. That frame reported 10.2 ms of scene CPU work, 9.1 ms of GPU work and zero pending terrain chunks. Without a stack trace or save timings we cannot attribute that stall to a particular callback or claim that this change eliminates it.

## Where game saves live

Startup waits for `hydrateRecords()`. A dedicated module worker opens the existing databases, validates durable records, and imports recognized legacy gameplay keys from `localStorage` in one inventory transaction. The marker `legacy-import-complete-v1` commits with the imported records. Original strings remain untouched as backups. Once marked, deleting a migrated key leaves it absent. Corrupt values or unavailable storage fail loading instead of silently reusing a backup or spawning a new game. Other browser preferences stay separate.

| Database | Current version | Durable records |
| --- | --- | --- |
| `game-inventory` | 4 | Player packs, production, construction receipts, polar depletion and `game-json`, including the colony, identity, position, personal shuttle, gameplay preferences, revisions and terrain journal |
| `game-buildings` | 2 | Existing `placed-structures` rows keyed by ID |
| `game-terrain` | 3 | Terrain chunks and `terrain-metadata`, including the last terrain proof |

A previous game tab can block an upgrade. Close that older tab and use **Reload** if loading stalls. A slow-load hint alone cannot identify the cause. Old writers opening an earlier version after upgrade receive `VersionError`. Reverting to an old executable cannot downgrade the save. Preserve the browser profile and use a compatible build. If the game reports a failed save, check available storage and retry after making space. Do not clear site data as a recovery step.

## Ordering and failure behavior

The main thread computes gameplay changes inside an owned logical session. The worker serializes JSON and performs IndexedDB snapshots and full record validation. It stages writes and metadata together, opens a native readwrite transaction only for commit, and acknowledges completion after that transaction succeeds. Each session holds a Web Lock across planning, with a connection-lifetime IndexedDB mutex on browsers without Web Locks. No native transaction is kept alive while waiting on gameplay. Take the construction command lock before inventory when both are needed.

Production, inventory, depletion and staged colony changes commit together in the inventory database. Cross-database operations use durable evidence. A pending shovel or surface grant records its pack revision, rollback inputs and experience before the separate terrain batch. Terrain mutations and the matching proof commit together. Under inventory ownership, settlement checks that proof and revision, then either compensates the pack and affected beds or applies the experience receipt and retires the claim together. A mismatch blocks further changes for recovery. Construction similarly reconciles payment receipts with saved structures.

Navigation checkpoints await position, colony and pending actions. A failed drain keeps the mission open. A successful retry can acknowledge a confirmed quota or abort error if no newer failure intervened. A dead worker or missing commit acknowledgement invalidates its client. Reload to hydrate the actual committed state before continuing. Abrupt tab or process termination cannot guarantee pending writes. Activity rewards outside the terrain journal may be separate follow-up commands.

## Pioneer and harvest recovery

The worker imports the legacy `terraform-personal-starship-v1` row once. A version-one landing starts with 30% fuel. A version-two landing keeps its actual balance, including zero. A paid legacy refuel applies the recorded target and clears its payment together, including when the old client had already applied the target. A pending request with no payment cannot increase fuel. New refuels debit one methane and four oxygen and credit up to 10% of a tank in one native transaction. The ship revision changes with every successful write. A stale pilot cannot debit a newer balance or refund an old reservation.

Manual and local autopilot flight use at most 0.0012 tank (0.12%, or 0.4 seconds of full thrust) of prepaid credit. A single outstanding request fills the gap to that ceiling. Physics and steering keep running while it waits. Only acknowledged credit produces thrust. A normal touchdown, exit, checkpoint or transition to a fixed-price flight settles the unused balance against the same revision. A crash, unconfirmed reply or competing recovery may forfeit up to that ceiling. Reload resumes at the last supported anchor with the committed balance. No per-frame writes or lifetime inventory lock are required.

A live simulation second uses the owned crop state to route water, advance growth and apply pantry receipts. Paid seeds, overflow and the garden's remaining biomass survive the same commit. Recovery checks the current pantry receipt before retiring the garden.

## Main-thread costs

The one-second update remains scheduled after rendering, with one pending job and no unbounded backlog. Live simulation and UI still run on the main thread. The save transport exchanges one packet at a time. Each packet has at most 1,024 tokens, with an approximate 32 KiB target and a time check every 32 tokens. Geometry uses copied slices of at most 8 KiB so the live buffer remains usable.

The worker marks objects wider than 4,096 enumerable properties during its own traversal. On the client these dictionaries use 1,024-entry pages behind a single proxy. A planner can edit, delete, reinsert or redefine ordinary data properties. The next upload walks each page directly, including through Vue wrappers. This avoids both a whole-table key scan and giant dictionary resizes while receiving a snapshot. Individual random lookups may visit each page. The worker reconstructs plain values and the on-disk record format stays unchanged.

The worker validates the polar ledger against its native row keys and builds a dictionary for the same bounded transport. The synchronous production planner tracks the original balance on first assignment to each cell. It cannot delete cells or replace the ledger. Only increased balances are staged, with a revision in the same transaction. The atlas receives changed cell IDs or invalidates its stock view on a full refresh. This still reads and transfers the ledger per production command. The regression in `ProductionPersistence.spec.ts` exercises 20,000 cells with a one-cell edit and an unrelated command. It checks for accidental full client enumeration and counts writes, without asserting a hardware frame-time bound.

Onboarding submits one periodic measurement at a time. Foreground intervals are capped individually at five seconds and coalesced with the latest observation while a save is outstanding. The next scheduled sample or explicit checkpoint/export drains accumulated time. Completion alone never schedules another sample. Hidden and inactive intervals submit no writes. Explicit notes, feedback and starting a new measurement remain separate commands. Periodic position persistence also skips overlapping samples. Checkpoints explicitly capture the latest position.

Keep drafts owned and stable until staging completes. Avoid spreading or enumerating entire receipt tables in a planner. Explicit `Object.keys`, `Object.entries`, or constructing a huge plain object before calling the API can still materialize a whole key list in a single task. Wide client proxies cannot be passed directly to native `structuredClone`. Use the snapshot transport. Accessors, symbol fields, prototype changes and sealing a virtual table are unsupported. A caller attaching mutable live data must guard against changes during staging.

## Reproduce and interpret

Run `node scripts/qa/save-worker.mjs` with Playwright Chromium installed. It builds the production worker in memory and opens an isolated temporary browser origin. Fixture construction and raw legacy JSON creation are outside the measured interval. The probe records individual generator steps and reader calls on the actual client alongside animation frames and Long Tasks. It also checks native aborts, competing clients, worker termination, missing commit replies, production validation and reload. Run `npm run qa:colony -- --label=my-worker-check --variant=compact` for a separate prepared-colony movement, production, transfer and reload check. See [the playtesting standard](../AGENT_PLAYTESTING.md).

The Perf panel's simulation zones and position dispatch timing help locate surrounding gameplay. An asynchronous dispatch zone excludes later worker CPU and the native commit wait. For an unexplained slow frame, record a browser Performance trace with both main and worker tracks. Packet limits cannot guarantee a particular frame rate. Scheduling, rendering, garbage collection, page allocation and upstream gameplay work also affect frame gaps.

### Chromium sample on 31 December 2026

One headless Chromium 159.0.8154.6 run on the shared Linux host used the compiled module worker on a blank loopback page. Each row reports elapsed milliseconds inside one main-thread generator step (writes) or reader call (reads), including any interruptions. Frame counts cover the operation. The maximum frame gap includes two trailing frames.

| Operation | Step p99 / max (ms) | Frames | Maximum gap (ms) | Long Tasks |
| --- | ---: | ---: | ---: | ---: |
| Prebuilt plain 500,000-entry record, write | 2.2 / 217.9 | 413 | 199.9 | 1 × 218 ms |
| Worker-imported record, read | 0.5 / 17.6 | 247 | 16.8 | 0 |
| Same record after deletion, nested edit and insertion, write | 1.8 / 3.4 | 319 | 16.8 | 0 |
| 100,000 rows and an 8 MiB typed array, write | 1.6 / 3.0 | 65 | 16.8 | 0 |
| Same array and geometry, read | 0.5 / 1.7 | 49 | 16.8 | 0 |

The 500,000-entry read took 4.13 seconds end to end. Saving it after edits took 5.33 seconds. Rendering can proceed during that time, but commands sharing the lock still wait. These numbers describe a synthetic sample without a live 3D renderer. They are neither device targets nor guaranteed upper bounds.
