# Local colony research player

The player joins **EWDSSUWB**, the same saved Ashbox world as the human. Its
ordinary pack, position and structures belong to one persistent room identity.
The first curriculum is a new outpost near global map coordinates **4256, 3744**,
about 512 metres east of the original colony. It must gather and earn its inputs
through normal play. Do not grant materials or withdraw another colony's stock.

This is a shared-world campaign. Existing planetary atmosphere, food, power,
experience and simulation are shared by the current game. Record those advantages;
this cannot establish an isolated fresh-save strategy or independent viability.

## Interface

The CLI and standard MCP server control a persistent Chromium player. Hermes is
an optional consumer of those tools; another local harness can use the same
`game_mcp.py` stdio server without changing the game controller. Observations are
structured data: position, own pack, owned buildings and buffers, nearby designs,
shared conditions, current UI controls and rolling frame intervals. No screenshot
is required to observe or act. Inputs use the actual game keyboard, pointer and
paid UI commands. No model tool can evaluate JavaScript, edit saves, grant goods,
teleport, replace the clock or inject simulation ticks.

| Tool                                           | Contract                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `colony_observe(focus?)`                       | Read state and current clickable references; optional label filter.                                                                                                |
| `colony_quests()` | Read current/next/selected quests, hints, progress, tracking and turn-in state with the latest operator goal. Shared completion can include other players. |
| `colony_quest(action,id?)` | Open/close the normal journal, track an incomplete observed quest ID or turn in a completed unclaimed quest. No direct progress writes. |
| `colony_walk_to(x,z,seconds=15)`               | Calibrate actual movement and steer with WASD toward a waypoint, for at most 20 seconds. Return actual progress, arrival, obstruction or timeout. No image needed. |
| `colony_look(dx=0,dy=80)` | Aim through a bounded native right-button drag. Positive dy looks down. Returns observed rotation changes. |
| `colony_gather(item='regolith',strikes=3,seconds=10)` | Press the offered F resource action, respecting cooldowns and outpost boundaries. Stops on a changed target or unconfirmed gain. Reports personal pack deltas. |
| `colony_act(...)`                              | Press a game key, hold movement up to 3 seconds, click a current UI ref, fill a short field, click ground, pan, scroll, inspect, wait, checkpoint or reload.       |
| `colony_screenshot()`                          | Optional live image for a vision-capable reviewer; the LFM text player uses structured observations.                                                               |
| `colony_report(category,observed,hypothesis?)` | Queue local evidence, separating reported observations from possible explanations.                                                                                 |

Walking is feedback control, not a pathfinding promise: an obstructed waypoint
requires another route. The helper releases held keys even on failure. Inspection
uses the actual 3D marker; the player must walk closer when a marker is out of
range. Screen coordinates and global map coordinates are different APIs.

Every action invalidates UI references. Observe again before clicking. Existing
structures are inspection-only. Construction requires reaching the outpost zone
and being beyond existing depots. Crafting and supply commands use the same spending boundary;
observations distinguish personal stock from eligible nearby storage. Catalog
Available counts can include other players’ depots and are not the player’s pack.
This is a cooperative QA guard, not a security
boundary against a modified client. The actual room still trusts invited clients.

The same controls have a CLI, from the canonical checkout:

```sh
node scripts/local-agent/manage.mjs state
node scripts/local-agent/manage.mjs quests
node scripts/local-agent/manage.mjs quest track QUEST_ID
node scripts/local-agent/manage.mjs walk-to 4256 3744 15
node scripts/local-agent/manage.mjs look 0 80
node scripts/local-agent/manage.mjs gather regolith 3 10
node scripts/local-agent/manage.mjs press KeyB
node scripts/local-agent/manage.mjs inspect BUILDING_ID
node scripts/local-agent/manage.mjs checkpoint
node scripts/local-agent/manage.mjs call '{"command":"act","action":"click","ref":"CURRENT:REF"}'
```

To attach another local harness, register this standard MCP stdio server (the
Python interpreter is the existing Ashbox environment with the MCP SDK):

```json
{
  "mcpServers": {
    "terraform": {
      "command": "/home/ash/.hermes/hermes-agent/venv/bin/python",
      "args": ["/mnt/sammy/code/Terraform-Together/scripts/local-agent/game_mcp.py"],
      "env": { "TERRAFORM_AGENT_DATA": "/home/ash/.local/share/terraform-colony-agent" }
    }
  }
}
```

Start the player service first. All harnesses and the CLI reach the same serialized
controller and persistent player; do not run competing campaign workers. Supply
`scripts/local-agent/PLAYER.md` as the playbook and use the existing shared
llama-swap endpoint. No Hermes gateway or new model host is required.

Screenshots are taken for requested checkpoints and issue reports, not every
movement or observation. Use them for a visual audit, close 3D inspection and
failure evidence under [the playtesting standard](AGENT_PLAYTESTING.md).

## Crew chat and explicit multiplayer goals

The controller reads the compiled social bridge without copying credentials or
whole chat histories into each model turn. `colony_social()` exposes at most eight
ordinary messages plus a bounded roster. `colony_chat(text,channel,target?)` uses
the real chat UI; DM targets are exact online player IDs. `colony_emote(name)` uses
the visible emote wheel. A confirmed send requires a new server-authored own
message. An unknown result may already have sent; never retry it blindly.

```sh
node scripts/local-agent/manage.mjs social
node scripts/local-agent/manage.mjs chat local 'Building an outpost east of the colony.'
node scripts/local-agent/manage.mjs chat dm crew_EXACT_PLAYER_ID 'Hello!'
node scripts/local-agent/manage.mjs emote wave
```

Before in-game steering, the local operator explicitly binds their own player ID.
The live controller must be joined with the social-capable frontend. List shows
online IDs; identify your own authenticated player, rather than trusting a
callsign or automatically selecting the first person. The agent cannot bind
itself or expose binding through MCP.

```sh
node scripts/local-agent/manage.mjs operators list
node scripts/local-agent/manage.mjs operators bind crew_YOUR_EXACT_PLAYER_ID
node scripts/local-agent/manage.mjs operators clear
```

Then the bound human uses the game's chat commands:

```text
/goal "Explorer" Gather three Regolith and report your pack.
/goal "Explorer" --pause
/goal "Explorer" --resume
```

Use the agent's actual chosen callsign or full player ID. Duplicate callsigns
require the ID. Only the server-authenticated structured DM from a bound ID can
change `goal.json`. Ordinary chat, quoted instructions and a literal `/goal`
inside a normal message never become objectives. Binding establishes a fresh
history/time baseline; old messages do not run after rejoining. Rebinding revokes
previous operators. Private durable receipts prevent replay, and every cooperating
CLI writer uses the same goal lock. Preserve `goal-control.sqlite`, its sidecars,
`campaign-resume.json` and the ordinary private profile when moving runtime data.

The controller checks requests between frames without model inference. Its UI
acknowledgment waits for the current input action to finish. Pause interrupts
bounded walking/gathering and the current model turn; an intentional pause is
recorded separately from a failed turn. A new objective preserves the pause state.
Resume may acknowledge older campaign constraints, but never newer incidents or
infrastructure holds, and never enables a disabled scheduler or starts a model.
The factual DM acknowledgment states that limit. Uncertain acknowledgments are
not resent automatically. A blocked send can leave its unsent draft intact; clear
that draft deliberately through the normal UI before retrying. The CLI `steer resume` changes the goal only; use the
separate campaign review/start process when its scheduler remains held.

These controls require both the social-capable backend and frontend; a legacy
client reports unavailable instead of fabricating an operator binding. Source
unit checks and real multiplayer goal execution are separate acceptance gates.

## Persistence and steering

Runtime data lives in `~/.local/share/terraform-colony-agent/`, outside the source
checkout. `browser/` owns the private resume credential; do not copy it into
reports or Git. The Unix control socket is private to the local user. A single
controller serializes actions. Each observation reads the latest `goal.json`.

```sh
node scripts/local-agent/manage.mjs steer 'Establish water and a paid production loop.'
node scripts/local-agent/manage.mjs steer pause
node scripts/local-agent/manage.mjs steer resume
node scripts/local-agent/manage.mjs report
```

`current.json` is the latest observation. `research.sqlite` is the durable event
ledger: source/build identity, starting pack, actions, positions, own buffers,
incidents and checkpoints. `evidence/` contains retained screenshots and states.
`turns/` and the isolated `hermes/` home preserve local model sessions. Future
development sessions should read the report and reproduce an issue before fixing
the game. The queue sends no messages and makes no paid cloud escalation calls.

`PLAYER.md` is installed as the dedicated profile's playbook. Teaching initially
means documented controls, bounded tools, examples, feedback and a curriculum;
it is not a claim that model weights have been trained or that autonomous survival
has already passed. Promote a lesson only after measured normal play and reload.

## Offline operation

After setup, game, controller and research worker are local. Inference uses the
existing shared llama-swap service. The
game endpoint is loopback port 14175, which reaches the same room database as the
public invite. A human can still join through the ordinary Ashbox URL.

`prepare` downloads real, hash-recorded Mars tiles for the campaign corridor.
Runtime requests for those URLs are fulfilled from the private terrain pack;
other external requests are blocked. systemd also denies non-loopback IP traffic
for the browser and research worker. The shared inference service retains its
existing hosting policy. A missing/invalid terrain tile
blocks actions and records coverage, instead of accepting procedural fallback as
successful Mars play. This is offline play within prepared coverage, not a claim
that every planetary destination is already cached.

Setup may need connectivity to provision dependencies and terrain. It is distinct
from the offline runtime. Do not copy the normal Hermes profile's credentials,
channels, cron jobs or cloud fallback configuration. Main and auxiliary inference
are explicitly local; title upgrades and compression are disabled for these short
turns. MCP sampling is disabled. The profile selects only the game server and
disables general terminal, file, browser and delegation toolsets.

```sh
node scripts/qa/host-resources.mjs run --kind=install -- npm ci
node scripts/local-agent/manage.mjs prepare
# Extend the pack after a coverage report; restart the player to load its manifest.
node scripts/local-agent/manage.mjs pack
# Extend around another target without deleting the existing pack (setup only):
node scripts/local-agent/manage.mjs pack 4256 3744 2
node scripts/local-agent/manage.mjs profile
node scripts/local-agent/install.mjs
node scripts/local-agent/manage.mjs doctor
systemctl --user start terraform-colony-player
# Start only after doctor confirms the shared endpoint and configured alias.
systemctl --user start terraform-colony-research
```

The installer creates only the player and bounded research-worker units. It does
not install an inference server, fetch or copy weights, provision CUDA libraries,
or change the common hosting configuration. The default is the existing FIFO
queue at `http://127.0.0.1:1235/v1` and its `lfm3-harbor-hermes-4090` alias. The
common llama-swap configuration owns the existing Hermes LoRA, 65,536-token
context, NAS model paths and per-GPU routing. Keep that routing policy intact.
`doctor` checks that the shared endpoint advertises the selected alias; it does
not establish generation quality or colony-playing competence.

If shared inference is unavailable, the worker fails before starting a campaign.
Restore the common host rather than launching a substitute server. The player
CLI remains usable without inference. No extra Hermes messaging gateway is needed:
the worker invokes bounded Hermes CLI turns with the dedicated profile. Existing
personal gateways and model services are outside this installer's ownership.

The installed Hermes requires at least a 64K context; the profile matches the
existing shared alias's 65,536. Changing metadata without matching server capacity
is not a valid way to satisfy this requirement.

Services are bounded: the browser runs for at most four hours; a research batch
runs for at most twenty minutes and a limited number of turns.
Starting another batch resumes the same player, not a new save. No automatic
startup enablement or unlimited restart loop is installed. Use `systemctl --user
stop terraform-colony-research` to stop thinking; stop `terraform-colony-player`
to checkpoint and disconnect. The world remains saved. Stop the research worker
before updating its profile or controller, then resume after verification.

The installer also writes an **opt-in** campaign timer; it does not enable it.
For repeated useful batches, acknowledge the current ledger, resume the goal and
start the timer:

```sh
node scripts/local-agent/campaign.mjs start
node scripts/local-agent/manage.mjs steer resume
systemctl --user start terraform-colony-campaign.timer
node scripts/local-agent/campaign.mjs status
```

It checks once a minute and starts only the existing research worker. It requires
the same player, exact model alias through shared local inference, valid terrain
coverage and an unpaused goal. An active worker prevents another launch.
Unavailable inference backs off up to five minutes without restarting Docker,
fetching weights or creating another host. New incidents, worker failures or a
completed batch without measured changes to position, pack or owned structures
hold for review. UI clicks, time and shared production alone cannot keep it
running. Review the ledger, fix the constraint and run `campaign.mjs start` to
acknowledge before resuming. The four-hour player limit still applies; this timer
does not silently reconnect a stopped player.

```sh
node scripts/local-agent/campaign.mjs pause
systemctl --user stop terraform-colony-campaign.timer
node scripts/local-agent/manage.mjs steer pause
```

Pause stops a worker only when its invocation matches one launched by this
supervisor. A stale `campaign.lock` needs owner review; do not clear it to run a
second worker. Browser/research scratch stays on disk and each service has a
256 MiB swap allowance. Profiles and the research ledger remain durable.

Fresh model turns receive a compact measured continuation instead of prior model
reasoning. Hermes usage receipts retain token counts and exit reason. An explicit
iteration-budget stop can continue only after a normal action produced a measured
personal change, with no incident or failed receipt. Other nonzero exits hold.

## Performance, research and the second model

Rolling median/p95 frame intervals and inference wall time are operational
diagnostics. Record renderer, game revision, model, context, host and concurrent
load. They do not establish physical-device FPS or a regression baseline.
Use the existing [calibrated benchmark](BENCHMARKING.md) in a separate, repeatable
lane, with inference idle during measurements. Do not infer a game regression
from GPU contention caused by the model itself.

Use the configured local model for short steps; deterministic helpers handle
continuous movement. A second planning/review model is outside this milestone.
If commissioned later, it should consume compact evidence through the same
controls, with its actual memory and latency measured alongside the browser.
Do not download or host a second model as an implicit fallback.

New profiles select the existing `lfm3-harbor-hermes-4090` common-host alias.
For an older profile, select it in the player's private `config.json`, then run
`manage.mjs profile` to use the same FIFO endpoint and 4090 route. Keep the real 65,536 context:
installed Hermes requires at least 64,000, separately from short six-call turns.

Installed Qwen4 Q4 shards total about 30.64 GiB before projector and KV cache. Its
existing separate serving profile uses CPU offload and 8K context; it cannot
replace this Hermes profile or be assumed to fit alongside LFM. That container
is outside the common host's GPU matrix. A compact planning pass needs coordinated
routing, measured memory/latency and a distinct short-context contract before
enabling it. No Q3 download or alternate host is implied.

## Small-model prompt setup

The dedicated profile keeps one persistent playbook in `agent.system_prompt`.
The worker launches Hermes with `--ignore-rules`, which skips contextual files,
SOUL identity and automatic skill loading. This avoids adding the copied SOUL a
second time. The generated skill remains a portable reference; it is not silently
loaded by this restricted profile. Regenerate the profile after validated source
integration so the installed playbook and tool paths match that release.

Existing Hermes settings under `agent` disable parallel-call and generic task
completion guidance, Python environment probing, and automatic coding context.
This matches a serialized game controller and bounded factual turns. Global
Hermes configuration and source remain untouched. Keep the real 65,536-token
server context even when the current prompt is much shorter; context metadata is
not an allocation or performance measurement.

A read-only audit found no playbook duplication under the current launch. Known
source prose before parameter schemas and observations was about 15.6K characters
with the generic guidance enabled. Disabling parallel/completion guidance removes
1,387 characters. These are character counts, not LFM tokenizer counts, latency
measurements or evidence of successful autonomous play. Use actual usage receipts
and normal gameplay results to decide whether Hermes performs well enough.

## Harness decision and evidence

Keep Hermes provisionally. The controller, CLI, MCP contract and research ledger
are independent of it. Evaluate another harness only when repeated runs identify
a concrete limitation, using the same shared model alias, world, starting pack,
goal, tool contract and turn/time limits. Compare completed objectives, invalid
calls, recovery from blocked actions, fabricated success claims, inference time,
token use and process overhead. Change the harness only if that improves measured
play or reliability enough to justify maintaining it.

Basic normal-input navigation and position/pack persistence after reload have been
verified with this controller. An early Hermes controls lesson used a temporary,
base-model inference host. That host and its private CUDA copies were removed;
those model results do not validate the approved shared LoRA stack or establish
Hermes as the best harness. The shared-host campaign must be rerun before making
that claim. Autonomous funded construction, survival and a production loop have
not yet passed. Retain failed-turn evidence and hosting provenance in the runtime
ledger rather than treating basic movement as colony-building success.

Graduation: verify navigation and recovery, then paid construction, input/power
recovery, production and collection, reload, and a repeated resource-limited
campaign. A model that gets stuck should produce a reproducible finding, not a
fabricated successful colony. Distinguish missing controls, model mistakes,
intentional constraints, resource exhaustion and confirmed game defects.

## Waypoints, flight, view and identity

The operator changes the target with `manage.mjs steer 'OBJECTIVE'`, or pauses and
resumes with `steer pause` / `steer resume`. Every observation and bounded turn
reads the latest goal. `manage.mjs goal` shows it, and `goal OBJECTIVE` is an alias
for steering. The model cannot rewrite the operator goal through its game tools. This changes the agent's objective, not the world's clock.

```sh
node scripts/local-agent/manage.mjs waypoint 4256 3744
node scripts/local-agent/manage.mjs fly-to 4256 3744 15
node scripts/local-agent/manage.mjs ship autopilot-off
node scripts/local-agent/manage.mjs view ship-orbit
node scripts/local-agent/manage.mjs view overview
node scripts/local-agent/manage.mjs view oblique
node scripts/local-agent/manage.mjs view player
node scripts/local-agent/manage.mjs name 'OPERATOR CHOSEN CALLSIGN'
```

The corresponding MCP tools are `colony_waypoint`, `colony_fly_to`, `colony_ship`,
`colony_view` and `colony_name`. Flight uses the normal Pioneer reserve, boarding,
engine/autopilot, landing and paid refuelling. Native flight runs between model
turns. A bounded tool call may return **in-flight**; only observed landing at the
target establishes arrival. `--acknowledge-risk` explicitly accepts a visible
landing/flood warning; the default preserves the game's warning gate. Flight
requires the destination and neighbouring Mars tiles in the offline pack.
Waypoints and ship saves are private to this multiplayer player.

Views use ordinary player camera inputs. Ship cameras are Chase, Orbit and
Overhead. The macro does not exit a vehicle or discard a construction preview.
Screenshots remain a separate optional command.

A callsign edit changes the existing player's authenticated profile, not its
resume token or inventory owner. Nearby explorers receive the updated name and
see it over the avatar and in the shared-colony list. Names persist across
rejoining and server restart. Ask the local model to choose its own name through
`colony_name` when shared inference is available; a test label or an operator edit
is not a model choice.

### UI decisions and acceptance scope

Previously, precise waypoints required globe pointing and repeated corrections.
The existing coordinate readout now opens two coordinate fields; edit, finish,
then use the existing Set waypoint action. This keeps navigation precise without
adding a second Apply step or any flight charge while browsing.

Previously, callsigns were entered only when joining and could not be changed on
resume. An inline field in the existing shared-colony panel lets teammates
identify the current player. Edit → Enter or blur persists once; Escape restores
the confirmed name. No additional Save dialog is needed. The world remains
visible when returning to play. Tests use declared temporary names; the real
agent's naming choice remains pending until the approved model host responds.

## Short goals and persistent curriculum

`profile` injects the canonical PLAYER.md playbook and writes a standard
`hermes/skills/terraform-player/SKILL.md` plus its hash. The restricted profile
receives these instructions explicitly; it does not require general file or
skill-editing tools. Every short turn observes the latest operator goal and
real quest state. Journal actions use normal UI and preserve the game's
tracking, turn-in and persistence rules. Recovery hints can differ from an
older completed quest with the same ID.

The CLI defaults to operator attribution. A local harness using the CLI sets
`TERRAFORM_AGENT_CALLER=agent`; MCP always uses agent actions. Operator view,
inspection, waypoint and checkpoint controls remain available while paused;
agent movement and quest turn-in require a resumed campaign. Operator activity
does not count as model progress. CLI controller failures return a nonzero exit.

World walking supports cached nonpolar routes up to 512 map units per request,
with actual movement limited to 20 seconds. Use successive observed waypoints for
longer walks or the native Pioneer flight helper. `pack X Z` prepares radius 3 by
default, wraps longitude tiles at the map seam and preserves existing hashes.
Coordinates are in `[0,18432)` by `[0,9216)`; polar projection remains unsupported
by this rectangular offline pack.

Persistent player/research services are capped at two CPU cores and 3 GiB memory
apiece. The player cannot move into a separate desktop scope. Unattended research
still has a bounded turn/time budget and uses the common inference host. QA uses
the shared host admission lane and a private disk scratch directory; no model
weights are downloaded or copied by these scripts.

[Harness research and comparison protocol](LOCAL_AGENT_HARNESS_EVALUATION.md)
keeps Hermes provisional, identifies Pi as the first lightweight comparison,
and separates controller correctness from unmeasured local model competence.

[Navigation acceptance and retained failures](LOCAL_AGENT_NAVIGATION_ACCEPTANCE_2027-01-01.md)
records the controller checks, private evidence paths and campaign limits.
