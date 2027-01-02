# Shared-world collaboration audit

Requested behavior: durable invited co-op worlds; live customized nearby robots;
pause when empty; advance player-local colonies and resource/trade dependencies;
worker networking/storage; keyboard, touch and controller emotes; compact global,
local and direct chat; expose chat to the agent harness without treating ordinary
messages as goals.

## Baseline findings

The existing SQLite room service already durably orders shared construction,
terrain, production and personal pack commands. One fenced visible client owns
simulation; the host has no entity loop and no offline catch-up. Save download,
serialization and IndexedDB replication already live in a dedicated worker.
These mechanisms are retained, rather than introducing a second authoritative
save or a service worker clock.

Gaps found in source:

- The simulation owner advances the whole production ledger, regardless of where
  players are. Render streaming does not prevent distant production.
- Remote crew are capsules and spheres; movement is interpolated but there are no
  customized robots or social animations.
- Departures across the presence boundary wait for a periodic peer refresh.
  Raster-only distance also misses map-wrap and polar neighbours.
- Presence HTTP/SSE parsing runs on the render thread, independently of the save
  worker. Stationary updates still wake the page every quarter second.
- Robot designs are colony fields, so changing one player's shell changes the
  design loaded by everyone. The workshop already has immediate save and undo.
- There is no text chat, online roster beyond nearby peers, or emote picker.

## Design decisions and player paths

The immediate decision is who to address or which gesture to perform. Feedback
must establish that a message or animation was accepted and seen by another
connection. The colony, player and escape path must stay visible. Chat drafts
survive closing and errors. A gesture spends nothing and must not move the
collision body. Moving or jumping cancels it.

Before this change chat/emotes are unavailable; no existing input sequence
produces either outcome. Callsigns live in the mission menu and the workshop
is the closest existing immediate-setting path. The new social panel reuses
`useDialogFocus`, `no_focus_game`, the HUD's navy/teal controls and existing
controller menu text entry. It adds no Apply step.

Planned repeat inputs (measure separately from rendered acceptance):

| Task              | Keyboard                         | Pointer/touch                                | Controller                                    |
| ----------------- | -------------------------------- | -------------------------------------------- | --------------------------------------------- |
| Global message    | Enter, type, Enter               | Chat, type, Send                             | Open through menu, existing text editor, Send |
| Emote             | H, 1–6                           | Emotes, gesture                              | R3 toggle, stick direction, A                 |
| Cancel            | Escape                           | × or backdrop                                | B or R3                                       |
| Touch entry       | —                                | Navigation, mission menu, Crew chat & emotes | —                                             |
| Correct failed DM | Edit retained draft, Enter       | Edit retained draft, Send                    | Existing text editor                          |
| Robot design      | T, select part, immediate change | Existing workshop path                       | Existing workshop path                        |

Six numbered gestures run clockwise from the top: Wave, Nod, Dance, Sit,
Moonwalk and Cheer. The centre remains empty around the player; the middle × is
an explicit cancel target. The controller's existing R3 pointer remains available
in ordinary menus. In a shared world R3 in the field opens the emote wheel.

Desktop uses a short, bounded bottom-left message preview and two compact
triggers. Touch uses the mission menu, with a compact panel for portrait and
landscape. Chat has one channel picker, one message field and Send. Optional
commands and the online roster are disclosures. Global is the default; Local
uses the same 192 m neighbourhood as presence. `/w "Callsign" message` and
`/w player-id message` resolve online peers; duplicate callsigns require the ID.
The explicit `/goal "Callsign" objective`, `/goal TARGET --pause` and `/goal TARGET --resume` paths send structured participant-bound requests. The server never executes them. The recipient harness checks its private operator allowlist and replay cursor, then acknowledges acceptance or rejection. The local agent thread owns that consumer; ordinary DM text is never parsed as authority. The UI says “Goal request sent” after relay, and awaits a separate agent acknowledgment.

## Activity and persistence contract

The server supplies the active visible player positions. One fenced simulation
owner advances the union of their 192 m neighbourhoods. Overlapping players do not
create extra simulation seconds. Automatic hoses and living root links stay coherent. Activity extends through real wires, pipes, conveyors,
freight assignments, construction supply and enabled or in-flight trade routes.

Activity is applied inside the existing atomic production transaction, rather
than to scene meshes. Sleeping units, crops, biological beds, shipments and
residents are excluded from mutable simulation and merged back without advancing
their timers or deleting their records. Returning starts from the saved partial
work; no elapsed wall time is awarded. The shared clock, climate, progression and
pantry remain colony aggregates. This is one invited shared colony, not separate
sovereign economies or a distributed region server.

Chat is a separate bounded SQLite journal: 200 replayable messages per room and
4096 payload-bound send receipts. Local messages retain their original audience;
arriving later does not reveal previous local messages. DMs replay only to their
two participants, including after server restart. Text is rendered as text,
limited to 400 single-line characters, and rate limited. Names do not grant
authority. Authentication remains the existing private crew credential and
connection fence. Robot profiles are stored per player and are ordinary bounded
appearance fields; peers cannot supply asset URLs.

The social dedicated worker owns presence HTTP, event-stream decoding, replay
and reconnects. The existing save worker remains the sole browser persistence
owner. Service workers remain appropriate for app delivery, not a guaranteed live
clock: [MDN Web Workers](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers)
and [MDN Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API).

All players use the same already-loaded local character rig. Room-wide appearance
metadata is available before a distant player approaches; nearby avatars
instantiate that cached rig and fabricate the existing Terr-A shell. Materials,
GPU uploads, skeleton evaluation and drawing still belong to the render thread.
No model/texture URL or unbounded player asset download comes from peers.

## Operational and scale boundaries

The room still has one fenced write ledger and a 32-player cap. A route endpoint includes a bounded 80 m local service area. Proximity alone does not propagate through unrelated buildings. Activity reduces
entity simulation; it does not split the production record into independently
streamed regional records. Large saves can therefore still send a large changed
production record. A claim of scalable region streaming needs its own measured
ledger migration, wire-byte budgets and busy-world load trial.

Functional chassis modules retain their existing colony-wide gameplay effect; cosmetic shell settings are personal. The same Body-before-root initializer preserves the existing bind frame for local and remote rigs. Detailed nearby rigs switch to cheap colored silhouettes beyond 64 m, remote shadows are omitted, and at most one new avatar is fabricated per rendered frame. Empty process-local room caches are bounded; the SQLite rows remain durable. Completed avatar fabrication batches release their scene-disposal callbacks, and already-disposed scenes do not retain pending fabrication requests. This cleanup passed the final social browser run.

The first `localActivity:1` join durably prevents older whole-world clients from owning simulation in that room. They can remain connected for presence and paid actions, but need the current frontend to become simulation owners. This policy survives a backend restart.

World data survives host restart. Presence and emotes are ephemeral. An empty
world does no simulation and needs no server entity timer; idle live clients send
heartbeats at 1 Hz, hidden clients at 0.25 Hz, moving clients at most 4 Hz. Visibility transitions send immediately. Hidden-tab scheduling prevents pose changes from bypassing that budget; the social browser scenarios passed with this correction. Room-wide
appearance/roster broadcasts occur on membership/profile changes, rather than on
every movement packet. Presence checks are bounded by the 32-peer cap and handle
raster wrapping and polar charts.

Release must install the committed compatible host before the frontend depends
on the social API. Preserve the production SQLite database, profiles, 4174 service
and existing agent client. No live shared-world fixture funding is authorized.

## Verification record

TypeScript and 83 focused activity, persistence, production, profile-race and rig
cases passed. All 13 HTTP protocol cases passed against the unchanged server
stage. The final social run passed both scenarios in50.5s: two independent normal
new players at1280×800, plus emulated touch at844×390 and390×844. Actual inputs
covered global/local/DM, structured goal relay through the compiled observation
bridge, failed-DM correction, held W inside chat, keyboard and sampled standard
Gamepad emotes, identity/chat/profile recovery and delayed-profile reload without
a default design overwriting the saved design.

Personal appearance checks verified one upload for a changed selection, zero for
the same selection, Undo, a prepared503 retaining the confirmed130% width,
visible feedback, ordinary80→130 retry and reload recovery. The existing workshop
has no extra Save/Apply step. The default peer body is complete and grounded,
about1.678m tall with feet about3cm above terrain. Its indexed wave width is
about1.187m versus0.769m at idle; the final side-on PNG partly occludes the arm.
The earlier close wave capture remains clearer evidence of the gesture.

The independent UI reviewer accepted the compact121×44 history cue, touch
composer, controls and recovery. It then found that first-person camera placement
inside the invisible self capsule could hide peer names. The final source gates
that obstacle to third-person mode and adds first/third-person visible-name
assertions. The user requested immediate deployment before that additional
queued browser check started, so those new assertions and the final name-fix
capture remain unverified. No extra browser was launched or left running.

All seven remaining shared regressions passed in3.5minutes: native airborne
checkpoint/reload and normal Autoland, SQL-held/lost refuelling replies, large
save/terrain responsiveness, desktop/touch direct-link correction, delayed legacy
models with an intervening peer deposit, and desktop/touch recovery interrupting
Tracks, Dig and a picker. Three earlier shared scenarios also passed: paid
construction/finite stock/terrain/reload, rejected undo/dismantle conservation,
and touch unknown-code recovery. Pioneer setup now reaches35m before the
checkpoint, above Autoland's20m safety clearance. No flight product code changed.

The83-case run's browser startup was infrastructure-blocked by the newly merged
QA tool requiring private permissions on a shared default directory. Its helpers
were confirmed closed. The browser-only retry used the same port and existing
owned disk scratch root with private permissions; no shared directory was changed.
A later queued name check was closed before admission at the user's request.

These are feature acceptance scenarios, not funded fresh-save strategy claims.
The32-online roster, long-history prefill and503 response are prepared fixtures;
they do not establish32 rendered-player performance. Physical controller,
physical iPad and a real mobile software keyboard remain unverified. Remote
presentation covers personal shell, walking/idle and emotes; held equipment,
actions and vehicle models remain separate renderers.

Desktop chat is Enter/type/Enter; emotes H/1–6. Sampled controller input is
R3/stick/A, with B/R3 cancel and neutral release before movement. Touch chat costs
three navigation taps from the world before typing/Send, and Sit costs five taps.
Reading older history adds one intentional New messages action to return live.
Workshop Undo proves cosmetic correction, not world undo.

The backend-only ready stage5a7020cf integrated at83432e16. Release validation
passed types,555 test files/4,220 cases with two existing skips, build and browser.
A committed-source host bundle passed syntax and in-memory health checks, then
the coordinated owner activated it at21:25:15UTC. Internal and HTTPS health both
report social1/localActivity1/playerNames1/workerSaves2 and zero entity ticks.
The same physical SQLite database retained all five worlds and19 player IDs;
the separate4174 game was preserved. This frontend is submitted through the
normal local-main publisher, whose final validation remains required.

All tests use isolated databases. No live world funding, profile reset or model
host restart was performed. The local-agent thread owns private operator binding,
durable control consumption and factual acknowledgment; live goal execution is
not claimed by this audit. Unique evidence is retained outside commits under the
multiplayer-social playtest archive.
