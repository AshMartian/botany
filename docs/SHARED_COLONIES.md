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
