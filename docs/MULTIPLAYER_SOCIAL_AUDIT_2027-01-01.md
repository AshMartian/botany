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

Functional chassis modules retain their existing colony-wide gameplay effect; cosmetic shell settings are personal. The same Body-before-root initializer preserves the existing bind frame for local and remote rigs. Detailed nearby rigs switch to cheap colored silhouettes beyond 64 m, remote shadows are omitted, and at most one new avatar is fabricated per rendered frame. Empty process-local room caches are bounded; the SQLite rows remain durable. Completed avatar fabrication batches release their scene-disposal callbacks, and already-disposed scenes do not retain pending fabrication requests. This cleanup awaits the final browser run.

The first `localActivity:1` join durably prevents older whole-world clients from owning simulation in that room. They can remain connected for presence and paid actions, but need the current frontend to become simulation owners. This policy survives a backend restart.

World data survives host restart. Presence and emotes are ephemeral. An empty
world does no simulation and needs no server entity timer; idle live clients send
heartbeats at 1 Hz, hidden clients at 0.25 Hz, moving clients at most 4 Hz. Visibility transitions send immediately. A final scheduling correction prevents pose changes from bypassing the hidden-tab budget; final browser validation remains pending. Room-wide
appearance/roster broadcasts occur on membership/profile changes, rather than on
every movement packet. Presence checks are bounded by the 32-peer cap and handle
raster wrapping and polar charts.

Release must install the committed compatible host before the frontend depends
on the social API. Preserve the production SQLite database, profiles, 4174 service
and existing agent client. No live shared-world fixture funding is authorized.

## Verification record

Run 04 passed TypeScript, all 13 HTTP protocol tests, all 82 focused activity,
persistence, production and rig tests, and both new social browser scenarios.
The browser used two independent ordinary new players at 1280×800 and emulated
touch at 844×390/390×844. Actual input covered global/local/DM, an explicit goal
request through the compiled observation bridge, failed-DM correction, held W
inside chat, keyboard and standard-Gamepad emotes, and identity/chat/profile
recovery on reload.

The remote idle, wave and customized-body images now show the complete peer.
Indexed skinned vertices place the feet about 3 cm above sampled terrain, with a
1.678 m default body and wave width 1.19 m versus 0.766 m idle. The shared rig
initializer resets Body before the loader root: Babylon bakes reset transforms
into children, and the opposite order moved the loader mirror into the armature.
The local player's existing initialization order is preserved.

The independent reviewer accepted remote visibility, chat follow, explicit goal
labels, 44 px header targets and appearance failure/recovery. One remaining
landscape density request made the conditional New messages cue content-sized
while retaining its 44 px hit height; its final capture is pending run 05.

Personal design checks observe one upload for a changed selection, zero for the
same selection, Undo, a prepared 503 response retaining the confirmed 130% width,
visible retry feedback, ordinary 80→130 retry, and reload recovery. The workshop
uses its existing feedback dock and adds no Save/Apply. Initial profile creation
and subsequent personal edits share one queue; a delayed background frame cannot
overwrite a newer edit. Functional core appearance follows the colony's existing
active module without republishing personal profiles. Final source review also gates initial profile creation on an authoritative roster response, and prevents delayed own-roster echoes from replacing acknowledged local edits. A new focused regression and delayed-profile browser reload assertion are prepared but unrun; the focused total becomes 83 on success.

The broader regression run passed shared paid construction/finite stock/terrain
and save recovery, rejected undo/dismantle conservation, and touch unknown-code
correction. Its older Pioneer scenario was updated for native airborne reload:
the trace proves exact fuel/identity restoration, while the first setup tried
Autoland below its 20 m safety clearance and then correctly crashed while coasting.
Run 05 raises the launch to 35 m before checkpoint/reload, uses normal Autoland and
Exit, and then continues lost-refuelling-reply checks. It also runs the six
remaining large-reset/link/recovery scenarios. These results remain pending;
there is no verified frontend release claim yet.

Native pilot presence now uses the existing inertial-vector-to-map conversion.
The hidden pilot body is not a terrain-chart address, so treating it as one could
wake unrelated map regions. A focused test covers this distinction. Very distant
orbital height is bounded only for the presence envelope; flight physics and
saved kinematics are unchanged.

These are feature acceptance scenarios, not funded fresh-save strategy claims.
The 32-online roster, long-history prefill and503 response are explicitly prepared
fixtures. They do not establish 32 rendered-player performance. Physical controller
operation, an actual mobile software keyboard and physical iPad performance remain
unverified. Remote presentation currently covers personal shell, walking/idle and
emotes; held equipment/action and vehicle models are separate renderers.

Live baseline observations showed zero server entity ticks and about 71–100 MiB
host service memory at different times, not a calibrated load benchmark. The
SQLite file was 13,463,552 bytes with a 4,441,392 byte WAL at the initial observation.
All tests use isolated databases. No live EWDSSUWB fixture funding, profile reset
or model-host restart was performed by this work.

Input accounting: desktop message Enter/type/Enter; emote H/1–6; sampled standard
controller R3/stick/A with B/R3 to cancel and neutral release before movement.
Touch chat costs 3 taps from the world (navigation → mission menu → Chat & emotes),
plus typing/Send. The 1-click counter starts inside the menu. Touch Sit costs 5 taps
from the world. Returning from deliberately reading history is one New messages
action. Workshop Undo proves cosmetic correction, not world undo.

Evidence is retained outside commits under the multiplayer-social playtest
artifacts. The server-only ready commit 5a7020cf was integrated and its clean
release served at 83432e16. That stage passed types, 555 test files with 4,220
passing cases and two existing skips, production build and final browser checks.
The private committed-source host bundle and in-memory probe are queued; backend
activation and frontend acceptance/publication are still pending. The agent thread owns the
private operator binding, durable control-message consumption and factual
acknowledgment; its integration is not claimed live by this audit.
