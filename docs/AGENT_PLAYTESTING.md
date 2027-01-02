# One-agent colony playtesting

One QA owner should be able to reproduce the setup, inspect the real 3D colony, operate it through player controls, and explain the result. Start here for feature acceptance and strategy experiments. Use the current task worktree and its matching `npm ci` dependencies; keep the release procedure in `AGENTS.md`.

## First run

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=install -- npm ci
npm run qa:colony -- --label=colony-compact-01 --variant=compact
npm run qa:colony -- --label=colony-spread-01 --variant=spread
```

The example selects a planetary location, seeds four structures with varied rotations, opens overview and oblique 3D views, connects paid power through a pylon, queues wire production, checks missing-input recovery, loads iron from the pack, walks the player, produces and collects wire, and reloads the colony. Compact and spread change only spacing (8 m versus 24 m offsets); the pylon keeps individual wire legs within range. These are feature trials; they do not establish an optimal strategy.

To verify actual structure placement, rotation, payment and reload receipts with fixture funding:

```sh
npm run qa:colony -- --scenario=scripts/qa/scenarios/colony-placement.mjs --label=placement-01
```

Runs use an isolated, disposable Chromium context and a private Vite server on loopback 4192. Each uses a new save. An occupied port fails; use `--port=4193` to select another. No live Ashbox saves, existing previews or personal browser profiles are used. Source watching is disabled: finish source changes before running and use a fresh run after edits. Do not run against a different worktree's dependencies. `--headed=true` shows the browser when a desktop display is available. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` overrides `/usr/bin/chromium-browser`. The default renderer uses the host GPU; `--renderer=software` uses SwiftShader when necessary and can be much slower. Neither constitutes a physical-device performance test.

For the compiled public game, pass `--url=https://ashbox.tailb01c12.ts.net:4175/`.
This still creates a disposable browser context; it does not use a player's
existing browser profile. The report records the clean served revision before
and after the trial. Public mode uses an observation bridge rather than Vite
source imports. `--profile=desktop` selects 1280 × 800; `--profile=touch` selects
390 × 844 with trusted touch input. With no profile override, a scenario's
`touch: true` retains the 844 × 390 landscape convention. Record the actual
viewport and disclose any keyboard navigation separately.

Continue a retained colony with both `--resume=<checkpoint-save.json>` and
`--prior-report=<report.json>`, using a new label. The runner restores its saved
storage and aliases, skips new fixture grants and structures, and exposes
`qa.resumed`. The scenario must retain paid work and finite depletion instead
of blindly repeating earlier commands. Keep failed runs and original source
identities; a continuation is a new result, not a replacement for a failure.
The runner maps a single saved loopback origin to the selected QA port and records
that mapping; saved database contents remain unchanged. Retain any declared
terrain assistance when continuing a prepared terrain fixture.

Choose a different site with `--latitude=70 --longitude=30`. Latitude is north-positive in [-90,90], longitude is east-positive in [-180,180). The runner translates this into the game's normalized saved landing address before pressing Play. World dimensions and polar projections come from the game. Placement offsets use local terrain-chart metres relative to arrival, rather than degrees or orbital-map pixels. Yaw is degrees about the up axis. This permits polar and seam tests without treating latitude as physical distance.

## Choose the evidence claim first

| Mode      | Setup                                                       | What it can establish                                                                                       |
| --------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `fixture` | Declared location, complete structures and inventory grants | Rendering, layout, controls, simulation behavior, failure recovery and persistence for that prepared colony |
| `fresh`   | Ordinary new game, no seeded location, structures or goods  | Whether a player can fund and execute a strategy from a fresh save                                          |

Fresh scenarios must use the atlas UI to travel. Its transfer is currently a prototype player action, and should be recorded as such. For long funded campaigns and exact-save continuations, retain `scripts/playtest-progression.mjs`, `scripts/qa/fresh-automation.mjs` and `scripts/qa/late-game.mjs`; do not replace their economy and conservation evidence with a fixture.

Fixture setup bypasses costs, placement validation and progression locks. It does **not** verify that a player can construct that layout. Test construction through `qa.place` or the normal build UI separately, including rejected placement, costs and correction. No hidden grants, direct store writes, teleport, clock replacement or injected simulation ticks are allowed after setup. The runner blocks developer debug mutations and permits trusted atlas UI travel during play. That guard is diagnostic, not a security sandbox: review the scenario source and trace for direct imports or other mutations before accepting a fresh-save claim.

A fixture may declare `terrain: 'flat'` for repeatable clearance checks. The runner replaces incoming RAW terrain with a constant height before loading the scene and records that assistance. Omit it for natural planetary terrain. Fresh scenarios reject this option; a flat fixture cannot establish natural-site suitability. A fixture may also declare `clock: <nonnegative simulation seconds>` as initial setup for dawn/dusk/weather trials. It is durably set before the fixture reload and input-play boundary, and recorded in setup. Fresh scenarios reject it. Never replace the clock or inject ticks during play.

Large factory fixtures may declare `prepared: { nodes, lines, stock }` for an initial conveyor graph, power wires and finite buffer contents. Structure aliases come from `layout`; nodes declare unique names and metre offsets; lines reference those aliases; stock maps structure aliases to canonical resource IDs and positive quantities. The runner checks real ports, route surveys and class buffer capacities, commits the declared setup before input play, and records resolved IDs and quantities. Fresh scenarios reject `prepared`, including an empty declaration. Queues, generated-output history and progress cannot be seeded through it. See [shared factory trials](SHARED_FACTORY_BUFFER_QA.md) for examples and the evidence distinction.

## Shared host budget

On Ashbox, npm QA commands queue through one host-wide resource lane shared with builds, type checks and the local publisher. Check the owner and queue with `node scripts/qa/host-resources.mjs status`. For custom runners or older worktrees, wrap the command with `node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser -- <command> [args...]`.

Keep one QA owner and one browser trial at a time. A full lane or low headroom is **blocked**; do not start another browser, port or cache to work around it. Keep failed artifacts and retry with a new label after the owned process tree is closed. Code review and small isolated checks can continue in parallel. Watch-mode tests hold the lane; prefer `test:ci` for unattended verification. Persistent clients and ordinary development previews remain explicitly owned outside the lane and must stop when idle or during resource pressure. See the [resource runbook and RCA](QA_RESOURCE_INCIDENT_2026-12-31.md).

## Write a scenario

Copy `scripts/qa/scenarios/colony-layout.mjs` to a task-specific `.mjs`, and run:

```sh
npm run qa:colony -- --scenario=scripts/qa/scenarios/my-feature.mjs --label=my-feature-01
```

Export an object, or a function taking CLI options and returning an object:

```js
export default {
  mode: 'fixture',
  hypothesis: 'The remote depot can be inspected and its stock recovered.',
  location: { latitude: 16.875, longitude: -106.875 },
  layout: [{ name: 'depot', blueprint: 'storage_depot_01', x: 12, z: 18, yaw: 90 }],
  inventory: { iron: 4 },
  async run(qa) {
    await qa.view('overview');
    await qa.checkpoint('overview');
    await qa.inspect('depot');
    // Use qa.page locators for the feature's ordinary controls.
    // Check the resulting stock/route/payment, not just button visibility.
    const s = await qa.state();
    qa.check(
      'depot-loaded',
      s.sites.some((site) => site.id === qa.aliases.depot),
      s.sites
    );
  },
};
```

That minimal example checks inspection setup only. Replace its outcome check with the feature's actual gameplay result before claiming acceptance. A fresh strategy scenario omits `location`, `layout` and `inventory`, and uses `mode: 'fresh'`.

| API                                        | Use                                                                                                                                                                                                                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `qa.page`                                  | Playwright page: role/label/test-id locators, pointer and keyboard input. Trace records the actions. Use `chooseOption` from `scripts/qa/ui-select.mjs` for icon selectors.                                                                                                      |
| `qa.world()` / `qa.walk()`                 | Enter the live construction drone with N / return with Done and focus the player canvas. Simulation continues in both views.                                                                                                                                                     |
| `qa.view('overview' / 'orbit' / 'ground')` | Use real camera controls to frame the colony, orbit to an oblique view, or return to the player. Repeat, pan or zoom for larger layouts.                                                                                                                                         |
| `qa.inspect('depot')`                      | Enter Manage, focus and click a fixture alias or building ID through its actual 3D pin, then pan the model beside the inspector; returns the world UI. Focus reveals labels hidden in crowded colonies. Use inspector tabs for operation, inventory, connections and management. |
| `qa.tool('Wire')`                          | Reveal the Site tools menu and choose a tool through its menu item.                                                                                                                                                                                                              |
| `qa.place(blueprint, {name, x, z, turns})` | Select a catalog design, project a local arrival offset, pick ground, rotate in UI steps and pay through Place. Rejects covered/off-screen points and unfunded/invalid previews. Pan/zoom first. No grants are added. Returns the building ID and records its alias.             |
| `qa.holdKey('KeyW', 700)`                  | Timed physical movement/input; always releases the key. Individual holds are limited to 10 seconds.                                                                                                                                                                              |
| `qa.state()`                               | Observation only: sites, geographical player position, camera, inventory, colony and production data. Distinguish packed, buffered, incoming and produced quantities.                                                                                                            |
| `qa.waitFor(predicate, timeoutMs)`         | Poll live state with real time passing. Default 30 seconds; timeout fails and preserves evidence. Scenario play budget defaults to five minutes; set `timeout` in milliseconds for a longer campaign. An overall deadline also bounds setup and reload.                          |
| `qa.check(name, passed, observed)`         | Record an explicit outcome and supporting measurements; failed checks stop the trial. A scenario without any checks fails.                                                                                                                                                       |
| `qa.checkpoint(name)`                      | Screenshot, full state and IndexedDB/local-storage export, recorded under a unique numbered stem. Use simple names with letters, numbers and hyphens.                                                                                                                            |
| `qa.log(action, detail)` / `qa.note(text)` | Record intent, costs, observations and limits. Do not call an untested feature a pass.                                                                                                                                                                                           |

Add `async afterReload(qa, before, after)` alongside `run` for feature-specific persistence assertions and repeated UI operations after the runner reloads. Observation guards are reinstalled for that phase. The worked examples check stock, paid power lines and payment receipts this way.

## Acceptance sequence

1. State one falsifiable hypothesis and predeclare success, timeout and expected failure. Identify the revision, input scenario and evidence mode.
2. Select a site appropriate to the feature. Record terrain, slope, source availability and flood exposure. For location-sensitive changes include a contrasting site: flat/sloped, ordinary/polar, or seam-adjacent as applicable.
3. Compare a compact cluster, a rotated/staggered layout and a separated layout. Exercise the actual range boundary on both sides when relevant; do not assume 8/24 m is a game's supply threshold. Record measured horizontal centre distances, vertical differences and applicable footprint/port clearance. Use real placement for overlap and spacing acceptance.
4. Inspect from above, an oblique angle and ground level. Look for sinking/floating models, entrances, clipping, route clearance and readable selections. Capture a close view of the tested connection or moving machine. Review the saved images/video; successful automation alone does not establish visual quality.
5. Execute the player loop: acquire or load inputs, construct/connect/configure, run in real time, move or inspect while it works, and collect/use the output. Measure the change. Include one relevant failure and recovery, such as insufficient stock, paused power, blocked placement or a full destination.
6. Reload and repeat the affected operation. The runner compares durable building IDs, blueprints, planetary anchors and rotations automatically. Add feature-specific assertions for routes, orders, stock, finite reserves, payment receipts or moving cargo; these are not proven by structural persistence alone.
7. Report pass, fail, blocked or untested per claim, with evidence paths and remaining gaps. A failed run remains a failed artifact; use a new label for the correction. Do not silently repair a save.

For strategy comparisons hold revision, site, starting resources, duration and objective constant; vary one decision at a time. Repeat promising trials at least three times, record elapsed time, resource costs, throughput, shortages, travel and recovery effort, and report spread as well as the median. Separate simulated game time from wall time if the game exposes both. A software-rendered run is not device FPS evidence. Do not declare a winning strategy from a pretty layout or one successful production batch.

## Evidence and handoff

Each managed run is stored on disk under `TERRAFORM_QA_ROOT/runs/<task>/<run-id>/`; on Ashbox the default is the short private per-user directory `/mnt/TeeBee/agent-sandboxes/tqa-<uid>`. It includes `run.json`, `report.json`, `provenance.json`, `replay-input.json`, the copied scenario, numbered PNG/state/save checkpoints, `telemetry.json` after successful play, a Playwright `trace.zip`, and browser video. Provenance hashes actual source/QA files and records dirty state; a commit ID alone does not describe an uncommitted candidate. The replay input records the invocation with credential-like arguments redacted, the package-lock hash, runtime, setup and durable scenario path. Reports include setup assistance, checks, errors, timing, aliases and pair distances. Distances are centre-to-centre on the active local chart, not building-edge or path distances. Review the full scene before relying on them after a long travel/rebase.

Long scenarios can declare `traceScreenshots: false` to omit the duplicate raw
trace screencast while retaining continuous video, numbered PNGs and the API/DOM
trace. The report records the capture choice. Node and Chromium temporary files
use the run's owned disk scratch until helpers close; the parent environment is
restored afterward.

Chromium needs a short IPC socket path during launch. On Ashbox, an unset `TERRAFORM_QA_ROOT` selects the private per-user SSD directory `/mnt/TeeBee/agent-sandboxes/tqa-<uid>`; the older shared `/mnt/TeeBee/agent-sandboxes/terraform-qa` directory is left untouched and is not selected for new runs. Keep an explicit override on a direct disk-backed path with owner-only permissions and no symlink components; keep the root path short enough that its `s/<nonce>` scratch path stays within 60 bytes. The managed storage preflight rejects longer roots before starting Chromium. If Chromium reports a singleton socket path-length error before the game loads, use another short private disk directory and retry through the same host admission lane. Keep long run IDs and descriptive evidence names inside the managed `runs/<task>/<run-id>/` tree, not in the scratch root path. A launch failure before game load is blocked infrastructure, not a gameplay result.

Use `node scripts/qa/run-storage.mjs status` to inspect managed runs and `node scripts/qa/run-storage.mjs gc` to see abandoned scratch candidates. GC is a dry run; `gc --apply` only removes scratch with a dead matching owner and no live references. It never removes evidence, profiles, saves or checkpoints. The old `--evidence-root` option is for a direct disk-backed path with no symlink components; normal runs should use managed storage.

Open the trace with `npx playwright show-trace <run>/trace.zip`. Saves include IndexedDB and their original loopback origin; preserve the file and origin when using a continuation workflow. An export is a checkpoint, not proof that a resumed session has been tested. Outputs are ignored by Git: retain them locally and link relevant files in the QA handoff. For durable NAS archival, use `/mnt/nas/data/agents/terraform-together/playtests/README.md`; copy completed runs without deletion, verify the destination before updating the index, and leave active run scratch on the local SSD. Never commit videos, screenshots, browser caches or exported player saves.

One QA agent owns this whole run. This workflow does not delegate automatically. Required independent UI reviews under the game UI audit skill still apply when shipping player-facing changes.

Use this compact handoff for every feature or strategy claim:

```text
Claim and hypothesis:
Revision, dirty state, scenario and evidence directory:
Mode, location, setup assistance and layout distances:
Player actions and measured outcome (expected / observed):
Failure and recovery exercised:
3D views reviewed and visual findings:
Reload assertions:
Verdict: pass / fail / blocked / untested
Strategy comparison, repetitions and limits (if applicable):
```

## Shared Ashbox colonies

Use the live [Ashbox game](https://ashbox.tailb01c12.ts.net:4175/), choose **Play with friends**, then **Create colony**. The mission menu contains **Copy code**. A person or a second independent QA browser chooses **Join colony** with that code. Save the code and the exact `/build-info.json` revision in the run evidence. Keep each player's persistent browser profile if their pack must resume. A code identifies the world; the private browser credential identifies the player.

Both clients must use the normal gameplay command paths. Declare fixture funding separately; never edit SQLite, localStorage or IndexedDB to simulate a successful shared action. Verify the second browser's structure, finite stock and terrain before reconnecting. Test simultaneous withdrawals of the final item, owner handoff, disconnect/rejoin and a server restart separately. A second tab in the same profile resumes the same player and replaces its connection; use independent contexts for different crew.

`npm run test:shared` checks protocol persistence, fencing and 32 connections. `npm run test:shared:e2e` launches an isolated temporary room service and two real clients through paid construction, contention, terrain and resumption. See [shared colony operation and limits](SHARED_COLONIES.md). An attended QA browser can stay in the same code while the user joins; do not describe a headless test as a permanently autonomous player.

## Local model player

The [offline local player](LOCAL_HERMES_PLAYER.md) exposes structured observations,
bounded player actions and waypoint walking through MCP or a CLI. Screenshots are
optional during normal operation and retained for visual checks and incidents.
Hermes is a provisional harness; retain the same controls and evidence when
comparing another harness through the existing shared llama-swap model.
Its persistent player joins the existing shared world and must earn its own
materials. Label it a shared-world campaign: shared XP, power, food and atmosphere
prevent treating this as an isolated fresh-save strategy test. The same evidence
and normal-input requirements above still apply.

Exact waypoint, native Pioneer flight, camera presets, callsign and operator-goal
controls are documented with the local player. Record actual fuel, landing
distance, player identity and reload state. An in-flight response establishes
progress, not completed arrival; temporary QA names are not a model's choice.
