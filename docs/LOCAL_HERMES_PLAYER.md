# Local Hermes colony research player

The player joins **EWDSSUWB**, the same saved Ashbox world as the human. Its
ordinary pack, position and structures belong to one persistent room identity.
The first curriculum is a new outpost near global map coordinates **4256, 3744**,
about 512 metres east of the original colony. It must gather and earn its inputs
through normal play. Do not grant materials or withdraw another colony's stock.

This is a shared-world campaign. Existing planetary atmosphere, food, power,
experience and simulation are shared by the current game. Record those advantages;
this cannot establish an isolated fresh-save strategy or independent viability.

## Interface

Hermes uses MCP tools backed by a persistent Chromium player. Observations are
structured data: position, own pack, owned buildings and buffers, nearby designs,
shared conditions, current UI controls and rolling frame intervals. No screenshot
is required to observe or act. Inputs use the actual game keyboard, pointer and
paid UI commands. No model tool can evaluate JavaScript, edit saves, grant goods,
teleport, replace the clock or inject simulation ticks.

| Tool | Contract |
| --- | --- |
| `colony_observe(focus?)` | Read state and current clickable references; optional label filter. |
| `colony_walk_to(x,z,seconds=15)` | Calibrate actual movement and steer with WASD toward a waypoint, for at most 20 seconds. Return actual progress, arrival, obstruction or timeout. No image needed. |
| `colony_act(...)` | Press a game key, hold movement up to 3 seconds, click a current UI ref, fill a short field, click ground, pan, scroll, inspect, wait, checkpoint or reload. |
| `colony_screenshot()` | Optional live image for a vision-capable reviewer; the LFM text player uses structured observations. |
| `colony_report(category,observed,hypothesis?)` | Queue local evidence, separating reported observations from possible explanations. |

Walking is feedback control, not a pathfinding promise: an obstructed waypoint
requires another route. The helper releases held keys even on failure. Inspection
uses the actual 3D marker; the player must walk closer when a marker is out of
range. Screen coordinates and global map coordinates are different APIs.

Every action invalidates UI references. Observe again before clicking. Existing
structures are inspection-only. Construction requires reaching the outpost zone
and being beyond existing depots. This is a cooperative QA guard, not a security
boundary against a modified client. The actual room still trusts invited clients.

The same controls have a CLI, from the canonical checkout:

```sh
node scripts/local-agent/manage.mjs state
node scripts/local-agent/manage.mjs walk-to 4256 3744 15
node scripts/local-agent/manage.mjs press KeyB
node scripts/local-agent/manage.mjs inspect BUILDING_ID
node scripts/local-agent/manage.mjs checkpoint
node scripts/local-agent/manage.mjs call '{"command":"act","action":"click","ref":"CURRENT:REF"}'
```

Screenshots are taken for requested checkpoints and issue reports, not every
movement or observation. Use them for a visual audit, close 3D inspection and
failure evidence under [the playtesting standard](AGENT_PLAYTESTING.md).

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

After setup, game, model, controller, Hermes gateway and worker are local. The
game endpoint is loopback port 14175, which reaches the same room database as the
public invite. A human can still join through the ordinary Ashbox URL.

`prepare` downloads real, hash-recorded Mars tiles for the campaign corridor.
Runtime requests for those URLs are fulfilled from the private terrain pack;
other external requests are blocked. systemd also denies non-loopback IP traffic
for the browser, model, Hermes gateway and campaign. A missing/invalid terrain tile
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
npm ci
node scripts/local-agent/manage.mjs prepare
# Extend the pack after a coverage report; restart the player to load its manifest.
node scripts/local-agent/manage.mjs pack
node scripts/local-agent/manage.mjs profile
node scripts/local-agent/install.mjs
systemctl --user start terraform-colony-inference terraform-colony-player terraform-colony-hermes
systemctl --user start terraform-colony-research
```

The installer expects the already installed Ashbox llama.cpp binary and LFM3 GGUF;
`TERRAFORM_LLAMA_BIN` and `TERRAFORM_LFM_MODEL` override their paths. Its compatible
CUDA 12 libraries live privately in `runtime/lib/`; the host's CUDA 13 installation
and existing gateways are untouched. Installation checks for the 4090 backend so
an absent library cannot silently turn the campaign into slow CPU inference.

The installed Hermes requires at least a 64K context. The server and profile both
use 65,536, one inference slot and disabled reasoning. Keep their settings aligned.
An 8K or 16K server does not pass this Hermes version's admission check.

Services are bounded: the browser, gateway and model run for at most four hours;
a research batch runs for at most twenty minutes and a limited number of turns.
Starting another batch resumes the same player, not a new save. No automatic
startup enablement or unlimited restart loop is installed. Use `systemctl --user
stop terraform-colony-research` to stop thinking; stop `terraform-colony-player`
to checkpoint and disconnect. The world remains saved. Stop the research worker
before updating its profile or controller, then resume after verification.

## Performance, research and the second model

Rolling median/p95 frame intervals and inference wall time are operational
diagnostics. Record renderer, game revision, model, context, host and concurrent
load. They do not establish physical-device FPS or a regression baseline.
Use the existing [calibrated benchmark](BENCHMARKING.md) in a separate, repeatable
lane, with inference idle during measurements. Do not infer a game regression
from GPU contention caused by the model itself.

LFM handles short steps; deterministic helpers handle continuous movement.
The later Qwen4 role is planning/review when a local run stalls. It should receive
compact structured evidence and propose a new plan, while the same player tools
retain action authority. It should not run for every frame or keypress.

The Qwen4 35B-A3B Q4 shard files currently occupy approximately 30.6 GiB on disk.
That is not a measurement of peak VRAM. A Q3 candidate, CPU offload or split GPUs
must be measured with its actual context/cache plus the browser and LFM resident.
The host has a 24 GB 4090 and a 12 GB 3060. The large critic is **not commissioned
by this first controller milestone**; no silent cloud substitute is used.

Graduation: verify navigation and recovery, then paid construction, input/power
recovery, production and collection, reload, and a repeated resource-limited
campaign. A model that gets stuck should produce a reproducible finding, not a
fabricated successful colony. Distinguish missing controls, model mistakes,
intentional constraints, resource exhaustion and confirmed game defects.
