# Shared colonies on Ashbox

## Milestone and acceptance

A player creates a colony and receives a short code. A second independent browser joins that code, sees the first player and the same paid buildings, stock and terrain edits, can act on them, disconnects and rejoins without losing accepted changes. Room data survives a host process restart. Solo saves remain separate. The game remains on the existing Ashbox release URL.

This first private co-op milestone trusts invited game clients to execute the existing rules. Ashbox owns the durable commit order, validates the protocol, fences expired writers and prevents stale commits. It is not an anti-cheat server. Do not turn arbitrary client snapshots into a public competitive economy.

## Execution and mechanics

* One **home region** per colony initially. Writes acquire a short, fenced region transaction, refresh committed changes, run the existing game action, and commit the resulting changed records atomically. A stale or disconnected writer cannot overwrite a later owner.
* One eligible, connected client advances colony production. Other peers render and interact, but do not independently advance that clock. Simulation ownership expires and transfers on disconnect or suspension. No client means paused simulation, with no unbounded offline catch-up.
* Inputs and personal inventory belong to a persistent room player. Production buffers, finite deposits, construction payments, structures and edited terrain belong to the colony. Their durable records share one SQLite transaction. Camera and rendering remain local.
* The server has no entity tick. It processes connections, lease claims, active poses and changed records. Presence is transient and spatially filtered; movement is interpolated by observers. No browser renderer runs in the game server.
* Only changed records cross the save boundary. Procedural unmodified terrain is regenerated locally. Terrain changes update loaded meshes and remain available when a chunk is later streamed.

## Boundaries for later scale

The wire protocol includes a region scope and monotonic revision/fence. The first milestone serializes the home colony's transactions; it does not claim a distributed world simulation or a measured dozens-player production capacity. Scale tests must separate active action throughput, durable commit latency, presence fan-out, payload size and idle work.

Later regions can own disjoint production islands and terrain chunks. Wake a region on a command, arrival, power/stock dependency change or scheduled completion; cache idle machines as state plus next event time. Batch linear production only up to its next input/output, energy, wear or finite-deposit boundary. Do not grant output through a full destination or exhausted source. Cross-region cargo must be reserved once and delivered with durable transfer receipts; moving peers never become owners merely by rendering an entity. Critical inventory and construction decisions stay committed through Ashbox, even if cosmetic motion later travels over a peer data channel.

Browser suspension must be treated as owner loss, not as a reliable clock. [Browser visibility behavior](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API). Peer networking would still require signaling and is not a substitute for durable authority. [WebRTC connectivity](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Connectivity). The installed Node 22 runtime supplies the SQLite API used here; verify that runtime when installing. [Node 22 SQLite](https://nodejs.org/download/release/v22.15.0/docs/api/sqlite.html).

## Implementation plan

1. Durable room service: join/resume, authenticated connections, changed-record journal, fenced writes, simulation ownership and bounded spatial presence. Test contention, restart, duplicate commits and old-owner rejection.
2. Opt-in browser persistence namespace and shared mutation boundary. Preserve existing single-player behavior. Refresh persistent stores and affected scene geometry before accepting the next action.
3. Replace the nonfunctional friend-code screen with Create and Join. Show the code, connection/recovery status and nearby players in the existing game menu/HUD. Reuse the game's buttons and focus behavior.
4. Run two independent browsers through paid construction, resource transfer, terrain edits, reconnect and ownership handoff. Measure concurrent sessions without adding server entity ticking. Independently audit desktop/touch entry and recovery.
5. Merge current local main, validate, submit a ready commit, install the committed host service support and verify a live joinable QA colony on Ashbox.

## UI decisions before implementation

The player needs to choose a persistent colony before entering it; a code identifies the shared colony rather than changing a local navigation label. Create and Join each deserve one explicit action because they connect to a room and select its save. Existing Play with Friends currently takes menu → friends → create/join → Play without a shared result. The replacement keeps menu → friends → Create, or menu → friends → enter code → Join. Copying a code is optional. Inside the game, connection/code belong in one compact shared-colony readout; reconnect errors must preserve the view and prevent unpublished local changes. No save-settings confirmation is added.

## Running and operating

**Play:** open Ashbox → Play with friends → Create colony. Open the mission menu to copy its eight-character code. Other players choose Play with friends → Join code → Join colony. A direct `/?colony=CODE` link also joins. The original browser profile resumes its private crew identity and pack; another profile becomes a new crew member. Closing the last client pauses the world. Rejoining restores accepted changes. Returning to solo selects the existing separate solo save.

**Development:** Node 22.13+ is required by the colony service. `npm run dev` serves both game and API. The development SQLite file is `node_modules/.terraform-colonies/dev.sqlite`, outside Vite's replaceable optimizer cache. The isolated E2E server uses a temporary database. `TERRAFORM_COLONY_DB=/absolute/path/save.sqlite` overrides either.

**Production:** the committed local host adds `/api/colonies` on the same Ashbox origin. After the ready commit is integrated into local main, run `bash scripts/release/local/install.sh` from canonical main to install/restart the committed host. This preserves the existing 4174 service. The production database is `~/.local/share/terraform-colonies/colonies.sqlite`, outside release directories and rollback symlinks. Restrict backups like player credentials; stop `terraform-ipad.service` for a filesystem backup of the database plus its WAL, then restart it. Never copy just the main file while SQLite is writing. Current schema changes are additive; an older host simply doesn't expose the room API.

`GET /api/colonies/health` reports protocol version, cap and process counters. No player tokens belong in logs or QA artifacts. Room codes grant access to an invited co-op world; the service remains private on the tailnet. Browser reload reconnects after an expired session or server restart. Lost commit acknowledgements are retried with the same receipt. Failed actions restore committed state before further writes.

The current production ledger is one changed save record and edited terrain is sent by chunk. This is a migration boundary, not the final per-island wire format. Before increasing the player cap, split production islands into independently revisioned records and measure a busy colony. A slow client holds the home write lease during existing action execution; prepare costly geometry and animation before acquiring a short commit lease in the next iteration. Stationary peers use a one-second heartbeat and do not rebroadcast identical poses; moving peers update at most four times per second. Remote crew currently use lightweight interpolated suit proxies.

## Join alongside a QA client

`npm run qa:shared -- --minutes=120 --output=/absolute/evidence/path` opens a real persistent QA browser on the released game, creates a colony and writes `session.json` with its join code and build identity. Add `--code=ABCDEFGH` to join an existing colony; `--url=http://127.0.0.1:PORT/` targets a preview. This is a connected observer and simulation participant, not an autonomous decision-making bot. The script closes after the chosen duration (maximum 24 hours) or SIGTERM. It uses a dedicated private browser profile under `~/.local/share/terraform-colonies/qa-browser`; never commit that profile or copy its tokens into evidence. An agent can use the same room for attended playtests and report the code to the user.

The durable service workload checks include 32 protocol clients committing four commands each, conserving one contended counter and updating a 6KB structure record. On the shared development host, the event-driven queue completed 128 commits in 1.96 seconds (p50 474ms, p95 559ms; SQLite commit time 376ms; zero entity ticks). Those timings include a local HTTP load generator and vary with other Ashbox tasks. They do not establish rendered 32-player FPS or late-colony throughput.

## Verification of this milestone

The two independent Chromium clients pass paid storage placement through the player UI, shared buffer transfers, simultaneous withdrawal of the final item, a real rendered shovel strike with a supplied hit, geographic terrain equality across different floating origins, simulation handoff, close/rejoin with the same identity and pack, and disconnect/reload recovery. Funding and tool supply are declared fixtures; stock transfers and the terrain interaction call existing game commands, rather than claiming a complete input-driven strategy run. The separate touch test uses emulated taps and checks unknown-code correction and Back.

The independent `game_ui_auditor` returned **Pass** for Create/Join, the code/peer menu and connection recovery, reviewing desktop and constrained touch captures plus DOM measurements. Clipboard failure, selectable code, held-W reset, pointer-lock release, keyboard trapping, Escape and successful reload are covered. Physical iPad, onscreen keyboard, controller input and a rendered 31-peer menu remain untested. The existing atlas/journal menu density remains separate UI debt.

Final focused checks: TypeScript, 14 game persistence/production tests, four HTTP service tests (including real streamed events), and both desktop/touch integration tests pass. The same-player regression issues a production command and a direct pack mutation together; both complete under the consistent colony-before-inventory lock order. The acceptance run funds the actual ground-fill quote separately from the blueprint fixture, preserving slope-dependent construction costs.

The Node service lives under `src/server` so the publisher's isolated source archive includes the development API dependency. Loading the configuration from an isolated committed export succeeds. The bundled-host regression also passes, preserving the existing native catalog. Browser QA navigates participants away before trace export so open event streams cannot stall profile shutdown.

A full release run passed 3,231 tests but exceeded the existing 5-second dome and 60-second long-quarry deadlines on the busy host. Focused reruns reproduced the dome overrun and measured the quarry at 57 seconds, then 30 seconds with lighter load. Those two functional deadlines are now 15 and 120 seconds; their geometry, 11,000-step cap and resource-conservation assertions are unchanged. Both files pass all eight tests with those budgets. Dedicated performance measurements remain separate from functional-test wall time.

## Worker save compatibility

The worker backend requires `workerSaves: 2` in both the health and join replies. The first successful v2 join upgrades that room, closes its v1 peers and fences v1 connections across host restarts. Other rooms keep their existing protocol. Upgrading adds SQLite tables for upgraded rooms and payload-bound receipts. Records, journals and old receipts remain intact. The service still trusts invited clients to run the simulation.

Install the committed host from canonical local main **before** publishing a frontend that requires the worker capability. The static publisher changes the web release and leaves the running host bundle alone. Verify health before enabling rooms in the frontend. Keep the upgraded host when switching static releases. A pre-upgrade host cannot enforce the new fences.

### Room routing

The dedicated worker authenticates one connection and player. It upgrades the three existing `terraform-room-<code>-<logical db>` schemas in place to fence old fixed-version callers. Its disposable replicas are `terraform-room-<code>-<playerId>-<logical db>`. Every new connection starts from the server's full authoritative state. No solo gameplay backup or old native replica is a source for this reset.

| Data | Scope and wire address |
| --- | --- |
| Structures and terrain | Room, unchanged `game-buildings/placed-structures` and `game-terrain/terrain-chunks` |
| Polar deposits and revision | Room, `game-inventory/polar-deposits` and `game-inventory/game-json` key `polar-revision-v1` |
| Production, payments | Room, `game-inventory/player-inventories` keys `terraform-production-v1`, `terraform-construction-payments-v1` |
| Colony including XP, playtest and guidance | Room, replica `game-json` keys `terraform-colony-v1`, `terraform-playtest-v1`, `terraform-guidance-v1` mapped to existing `local/state`. Legacy colony JSON and the initial water-frame object use legacy validation. New colony writes carry a versioned JSON envelope for strict validation. Historical quest and experience keys stay in SQLite. |
| Pack | Personal, `game-inventory/player-inventories` keyed by authenticated player ID |
| Position, ship and navigation | Personal, `game-inventory/game-json` keys `playerGlobalPosition`, `terraform-personal-starship-v1`, `terraform-navigation-v1` |
| Objectives and levels | Personal, `game-inventory/game-json` keys `terraform-objectives-v1`, `terraform-objectives-v1-active`, `completedLevelsIds`, `lastCompletedLevelsId` |
| Recipe and storage layout | Personal, `game-inventory/game-json` prefixes `replicator:recipe:`, `terraform.storage.slots.v1.` |
| Pack revision, shovel claim, import marker | Personal, `game-inventory/game-json` keys `inventory-revision:<playerId>`, `pending-shovel`, `legacy-import-complete-v1` |
| Terrain receipt | Personal, `game-terrain/terrain-metadata` key `last-shovel` |
| Local identity and replica generation | Derived from authenticated connection, `game-json` keys `terraform_together_player_id`, `replica-connection-v2`. The resume credential remains a separate browser entry `terraform-shared-session-<code>`. |
| Device preferences | Local only, unscoped `game-inventory/game-json` allowlist `terraform-performance-v1`, `terraform-supersample-v1`, `terraform-native-resume`, `settings`, `terraform.machine-controls.v1`, `terraform-terr-a-favorites-v1`, `terraform-terr-c-mode-v1` |

For personal JSON and terrain metadata the wire key adds `<playerId>/` before the listed replica key. The host filters private patches in both full snapshots and incremental responses. Only a resumed player with a matching saved credential and matching room-prefixed player ID can import browser backups. Only room-prefixed position, ship and navigation are eligible. The worker validates missing entries, seeds initial position when necessary and commits the personal marker in the same fenced submission. A later deletion remains authoritative. Browser backups are retained.

Room entry opens a separate device client. It loads only the listed preferences. The legacy Terr-C mode is a raw string with values `tracks`, `dig` or `tunnel`. The device transaction commits `device-import-complete-v1` independently of the solo `legacy-import-complete-v1` marker. A previous solo import covers both. After a device-first import, solo startup still imports missing gameplay records and skips preference backups, including any preference the player later deleted.

### Command contract

Use a fresh `SaveClient` for `joinRoom({code, name, token})`. Omit code and token to create a room. Read `readRoomLegacy(identity, localStorage)` before updating the resume credential, then await `initializeRoom(legacy, hydrate)`. The menu may use a short-lived join client, save the credential and navigate. Gameplay rejoins and initializes before boot. Pulse, leave and SSE carry only compact presence and revision signals. Queue `refreshRoom()` when a newer revision arrives.

Each `withRoomCommand(async owner => …, kind)` queues a root. Solo receives an undefined owner. Pass the room owner explicitly to `database(schema, owner)` and `withCommand(name, work, owner)`. Acquire construction before inventory and avoid reentering either. Register asynchronous child operations with `owner.run(work)` and use `owner.fail(error)` for failures converted to business results. A normal false result alone does not signal an abort. Child commits acknowledge provisional native writes. Only the outer command acknowledges the matching remote commit and successful hydration. A tick denied before planning skips its callback.

The runtime uses `withSharedMutation(work, parent?, kind?)` for gameplay. Omitting the parent starts an independent root. For nested work `client.withRoomOwner(parent, work)` verifies the original capability and registers the child. Only the inventory command that issued a payment or terrain commit callback may use it. `owner.afterCommit(publish)` defers synchronous presentation until the server acknowledges the write. Hydration then applies any newer records returned on replay. Recovering a reservation inside one command reads its provisional production state through that same live owner.

The async `hydrate(change, owner)` callback receives a read-only capability. Reread affected stores using this owner. A reset covers all stores and all loaded terrain. Otherwise `change.stores` contains logical store names and `change.terrainKeys` lists up to 64 affected terrain keys. Larger changes request a reset. Use `change.revision` during hydration. The client's `roomRevision` advances only after hydration succeeds. An unowned read, another root, `refreshRoom()` or `flush()` queues behind the active command, so never await those inside a command or hydration callback.

The worker retries an ambiguous commit once using the identical bytes and request ID. The host records a payload digest with each v2 receipt and retains the latest 4,096 receipts per room in the same write transaction. Exact replays are supported within that window. After eviction the original stale fence prevents reexecution. If an earlier reply was lost, rejection of the replay still leaves the outcome uncertain. An explicit rejection of the initial commit restores and hydrates the full server state before another writer enters. After an ambiguous attempt only a matching acknowledgement resolves the command. Unresolved outcomes, failed refreshes or worker loss require a fresh connection and authoritative reset. Never automatically repeat the gameplay action. Run `npm run test:shared` and `npm run test:ci -- src/tests/persistence/Room.spec.ts src/tests/persistence/RoomGameplay.spec.ts` for admitted host and worker checks. SharedView changes must retain the headless gameplay contract: optional labels or other visual overlays cannot require a rendering canvas for room hydration, transactions or synchronization. Also verify affected overlays in the rendered game.

A busy action rejected at begin (HTTP 423) becomes eligible for checkpoint recovery once the worker releases the room lock. No planner ran and no candidate needs rollback. A rejection at commit requires a successful authoritative reset first. In either case, capture the function returned by `client.checkpointRetry()`. Invoke it only after an explicit successful checkpoint retry and before awaiting `client.flush()`. Recovery requires a later acknowledged action and an unchanged failure revision. A newer failure or uncertain outcome cannot be cleared by this callback. Only native aborts qualify for `client.isConfirmedAbort(error)`.

### Checkpoints and verification

A checkpoint pauses periodic writes, flushes pending brush and splat batches, settles flight fuel and position, and drains both world and device clients. It repeats the drain if either client acquired more work. A terminal worker or unconfirmed room write requires a fresh load through Reconnect.

The isolated Playwright suite in `playwright.shared-colony.config.ts` exercises two prepared clients, including paid placement, final-stock contention, a rendered shovel hit, simulation handoff, reconnect, dismantling, delayed flight fuel and two dropped refill receipts. Its large-save probe times an 8 MiB terrain reset and a 2 MiB changed batch using real browser workers. These measurements cover paged records and typed grids. An arbitrary prebuilt plain object with hundreds of thousands of keys can still stall during initial key enumeration. The test does not measure device-specific gameplay frame rates. Abrupt termination can forfeit an acknowledged but unused flight debit of up to 0.0012 tank. A normal checkpoint refunds the unused amount.

## Prepared shared endgame tour

An observer in an empty room is not a showcase colony. Create a separate, populated
world and verify its arrival view with a new browser before sharing the code:

```sh
node scripts/qa/shared-showcase.mjs --minutes=120
```

This runs against the public Ashbox release by default; `--url=...` selects another
compatible host. It creates a new code through the game menu, samples live terrain,
and declares fixture structures through the authenticated, fenced room API. It
refuses to append its layout to an occupied room. A normal validated production
transaction supplies finite inputs, mature biology, residents, roads and a prepared
breathable atmosphere. It does not edit SQLite or browser storage directly.

After setup, the owner opens the construction drone, returns to ground, walks and
lets real production run. A second independent visitor joins, checks the same
building IDs and mature biology, inspects the live 3D view, and reloads. Evidence
includes screenshots, state checkpoints, served build identity and a `session.json`
containing the actual code and invite URL. Output directories must be new. Setup or
acceptance failures are retained as failures; only share the successful session.
`--minutes=0` closes both test clients after verification. Otherwise the guide stays
connected for up to the requested duration (maximum one day). The saved colony
remains joinable afterward; simulation pauses when no client is connected.

The tour has housing, three six-bay factories, mature living domes and glasshouses,
farms, water reserves, renewable generation and Powerpacks. Arrival is beside the
central plaza. It demonstrates a prepared endgame appearance and saved cooperative
world, **not** earned progression, a self-sustaining strategy or a performance
benchmark. Follow [the playtesting standard](AGENT_PLAYTESTING.md) for those claims.


## Explorer callsigns

In the mission menu, edit **Your callsign** and finish with Enter or by leaving the
field. Escape restores the confirmed name. A failed update retains the draft for
retry. This renames the current explorer; it preserves the same resume identity,
pack and structure ownership. Nearby players see the name over the avatar and in
the shared-colony list. Rejoining keeps the confirmed name even if an old invite
URL still contains an earlier callsign.

The join response keeps `name` for the colony name and adds `playerName` for the
explorer. Profile changes use the authenticated current connection and are
persisted independently from world simulation. The health endpoint advertises
`playerNames: 1` when the serving backend supports the profile command. After a
verified local-main release that changes the bundled backend, run the canonical
`scripts/release/local/install.sh` and verify this capability; publishing the web
bundle alone does not replace the already-running backend bundle.

## Local activity and social collaboration

The social milestone adds player-local activity, per-player cosmetic profiles,
cached Terr-A rigs, six replicated gestures and durable bounded chat. Read the
[implementation audit and acceptance](MULTIPLAYER_SOCIAL_AUDIT_2027-01-01.md) for
the verification state and limits. `npm run test:shared:social` runs the social
and existing two-player browser scenarios through the shared host admission lane.

Enter opens chat; H opens the numbered emote wheel. On a standard controller,
R3 toggles the wheel in the field, the left stick selects, A performs and B
cancels. R3 retains its pointer behavior in other menus. Touch uses mission menu
→ Crew chat & emotes. Global is the default; Local reaches nearby players.
`/w "Callsign" message` or `/w player-id message` sends a DM to an online player.
Ordinary messages never replace an agent's goal. The local agent harness owns
operator-authorized goal changes and can expose the bounded chat observation.

A compatible host advertises `social:1` and `localActivity:1`. Install that
committed backend before publishing the dependent frontend. A room's first
scoped join durably fences older whole-world simulation owners, including after
restart; their paid actions and presence remain available. Reload retained agent
clients after the new frontend is served so they can advance local activity.
Never replace their private browser profile or the production SQLite database.

One fenced simulation owner advances the union of player neighbourhoods and
resource/trade dependencies. The existing shared pantry, clock, research and
climate remain aggregates. The production wire record is still monolithic:
activity scoping does not claim independently streamed regional ledgers or a
measured32-renderer capacity.
