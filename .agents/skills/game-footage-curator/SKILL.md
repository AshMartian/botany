---
name: game-footage-curator
description: Curate local Terraform Together QA videos into verified silent timelapses and trailer selects, retaining replay setup before raw footage becomes cleanup eligible.
---

# Game footage curator

Choose readable colony growth, machine motion, terrain work, travel and day/night
changes with an identifiable beginning and result. Read the source run's report and
provenance before choosing shots. Watch the actual source and derivative; a passing
runner does not establish a good shot. Prefer a steady wide or oblique view over
menus, loading screens and long idle intervals.

Use `scripts/qa/footage.mjs --help` from the supplied checkout. On Ashbox wrap
inspect/export/review in `node scripts/qa/host-resources.mjs run --kind=build -- ...`.
One bounded export owns the lane; use the established disk evidence root, never a
new RAM-backed scratch path or another worker to evade admission. The helper makes
silent local MP4 derivatives at 8×/24 fps by default, limits FFmpeg threads, preserves
aspect, fully decodes and checks output, hashes provenance, and never deletes raw.
Do not add music, upload, or publish footage unless separately requested.

Example (new output directory each time):

```sh
node scripts/qa/host-resources.mjs run --kind=build -- node scripts/qa/footage.mjs export --source=/disk/run/video/page.webm --out=/disk/run/footage/growth-8x --recipe=/disk/run/replay-input.json --speed=8
```

Use `--start`/`--end` in **source video seconds**, not report timestamps; their
origins can differ. Trim highlights for trailer selects, but retain a verified full
range timelapse if it is to replace that raw run. Pin chosen hero masters with
`--hero-master`; use `--timing-bug` for unresolved motion/latency evidence.
Review the resulting video and record composition, visible action and limitations:

```sh
node scripts/qa/host-resources.mjs run --kind=build -- node scripts/qa/footage.mjs review --metadata=/disk/run/footage/growth-8x/footage.json --reviewer=curator --note='Reviewed full output: readable excavation and hopper movement; prepared fixture.'
```

## Replay and compact retention

Provide a JSON recipe with these fields; artifact paths are relative to the input
recipe and are copied privately into the package with hashes:

```json
{
  "code": { "commit": "FULL_CLIENT_GIT_SHA", "dirty": false, "sourceRef": "/retained/repository", "retainedRef": "refs/terraform-qa/RUN/client", "runnerCommit": "FULL_RUNNER_GIT_SHA", "runnerRetainedRef": "refs/terraform-qa/RUN/runner" },
  "artifacts": { "lockfile": "package-lock.json", "scenario": "scenario.mjs", "outcomes": "report.json" },
  "environment": { "browserVersion": "ACTUAL_VERSION", "nodeVersion": "ACTUAL_NODE_VERSION", "renderer": "gpu or software; actual backend" },
  "command": ["npm", "run", "qa:colony", "--", "--scenario=scenario.mjs", "--label=NEW_LABEL"],
  "setup": { "mode": "fixture", "location": { "latitude": 0, "longitude": 0 }, "assistance": ["ALL actual grants/terrain/clock setup"] }
}
```

Copy the actual command, scenario and setup; do not manufacture a missing seed or
recipe from a video. Include `setup.seed` only when the run supplied one. A dirty
revision requires `artifacts.dirtySnapshot` containing the complete changed source,
including untracked inputs. Preserve a reachable source revision and the versioned
tooling needed to recreate the environment. The helper requires dedicated durable
`refs/terraform-qa/` refs for both client and runner revisions and verifies they
resolve to those commits. Keep these refs while their archived footage is retained;
a commit that merely exists today can be garbage collected after other refs retire.
Use `artifacts.provenance` for the original run provenance when available.
For public-game footage record the clean served revision separately from the QA
runner revision; retain both source identities and include the actual public URL.
For continuations set `continuation: true`, with `artifacts.checkpoint` and
`artifacts.priorReport`. For shared worlds supply `sharedWorld.protectedState` as
private paths plus `sharedWorld.recoveryInstructions`; those originals remain
protected separately. A join code alone cannot recreate an evolving shared world.
Never put credentials into a publicly shared trailer package.

The package retains source hash, source trim, speed, output hash, original outcomes
and copied replay inputs. Unknown legacy setup stays `replay.complete: false` and
raw stays pinned. Inspect `replay.json` and the real source before accepting a
mechanically complete recipe; names and hashes cannot prove the recipe sufficient.
Only a reviewed, validated **full range** timelapse with complete retained replay
inputs and no hero/timing pin can become a lifecycle cleanup candidate. Request
cleanup through the QA storage lifecycle; exporting or approving a video does not
delete anything. Preserve profiles, saves and protected state even after raw pruning.
The `proof --metadata=... --reason=...` command verifies retained file hashes and
emits the lifecycle release object; it also refuses incomplete or pinned exports.

Label prepared fixtures and normally funded gameplay truthfully in the handoff.
Timelapse is visual documentation: it cannot prove real-time latency, frame pacing,
motion smoothness, natural earning or strategy success. Keep original failed outcomes
failed. Report the shot range/speed, provenance, review, replay gaps, pinned originals
and exact output path. Retaining a replay process supports a new run, not a claim
that identical weather, multiplayer history or pixels are guaranteed.
