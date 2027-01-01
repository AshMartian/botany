# Pioneer flight planning and measurement

Implementation and model notes. Player-input acceptance and its limits are recorded in [the flight report](PIONEER_FLIGHT_ACCEPTANCE_2026-12-31.md).

The player chose a compressed planet with short trips and asked that scaling remain configurable. Planet radius is independent of the legacy atlas address raster. Physics quantities use SI units. Existing building footprints, terrain edits and saved local metre coordinates retain their meaning; switching the planet profile does not multiply them.

## Player decisions and input path

The immediate decision is whether the current fuel can fund a maneuver and leave enough to descend. This matters because a low periapsis intersects atmosphere or ground even when the shuttle is high above the colony. The map must put the trajectory, periapsis, apoapsis, burn cost and landing reserve beside the command that uses them. The projected path must come from flight state and shared physics, rather than the arrival animation's decorative orbit.

Before this change: board, open M, choose a point, set a waypoint, accept any flood exposure and choose Fly. Nearby autopilot burns continuous thrust; distant flight pays a fixed transfer quote and plays an animation. These are different models. Manual throttle, attitude and SAS have direct controls; there is no orbital maneuver plan or aerodynamic force readout.

Proposed path from the cockpit: M → choose a maneuver in the existing IconSelect → review cost and reserve → engage autopilot → M to return to flight. The picker selects a plan without spending fuel. Only Engage commands the engine. Manual control remains available by disengaging autopilot. Optional detailed numbers belong in a disclosure; immediate fuel shortage and landing reserve remain visible. The existing surface destination and its prepaid transfer quote remain separately identified. No extra Apply/Save step is warranted for selecting a plan.

## Model boundary

Gravity, atmospheric density, aerodynamic lift and drag, thrust, mass flow, remaining delta-v and orbital elements share one configuration and flight state. Osculating apsides describe the instantaneous vacuum orbit; the atmosphere-aware coast prediction may intersect the surface earlier. Burn and landing budgets are estimates with explicit margins, not guarantees against bad manual steering, an obstructed footprint or unloaded collision.

The atmosphere starts windless and nonrotating. The first aerodynamic model is a reduced lift/drag model, not CFD, a shock-heating solver or a claim of flight certification. Numerical coast checks and player-input trials must be reported separately.

Relevant physical relationships: [NASA rocket equation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/ideal-rocket-equation/), [NASA specific impulse](https://www.nasa.gov/aeronautics/aeronautics-stem/bga/specific-impulse/), and [orbital elements](https://orbital-mechanics.space/classical-orbital-elements/classical-orbital-elements.html).

## Configuration and scale

`src/models/starship/PlanetFlightConfig.ts` owns the planet and vehicle parameters. The compressed profile uses a 30,000 m radius, 3.71 m/s² surface gravity, a 6,000 m atmosphere with 1,500 m scale height, and 0.02 kg/m³ surface density. The vehicle has 2,500 kg dry mass, 7,500 kg propellant capacity, 180 kN thrust and a deliberately compressed-game 90 s specific impulse. Aerodynamic area, lift and drag coefficients, the 10% reserve floor, velocity margin, terminal allowance and orbital altitude factor are configurable. `FLIGHT_PREDICTION` and `FLIGHT_MANEUVER` own forecast budgets and completion tolerances. `PIONEER_PLANET_VIEW` owns the first far-view transition settings.

The real-Mars planet and vehicle profiles are supplied separately. Change the single `DEFAULT_FLIGHT_PROFILE` selection in that configuration file to `{ planet: REAL_MARS, vehicle: REAL_MARS_VEHICLE }` and tune gameplay/streaming budgets; this does not require replacing gravity, propulsion, element, prediction or aerodynamic equations. It does not automatically establish true-Mars flight acceptance. In-flight saves retain their own frame and profile so a later configuration change cannot silently resize an ongoing orbit. A conversion of existing airborne saves would be an explicit migration.

The raster dimensions are geographic addresses, not planet circumference in metres. Local building footprints retain metre dimensions. The bridge uses the historical local terrain chart within the landing region and explicit spherical geography outside it. Fine landing support is loaded before contact and the inertial frame is rotated at handover. This preserves local construction and momentum, but does not establish a seamless, globally metre-exact terrain projection. Polar/chart handovers, high-detail globe LOD and device performance need further acceptance.

## Deterministic numerical comparison

From the task worktree with matching dependencies:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=test -- \
  node_modules/.bin/vitest run src/tests/starship/FlightProbe.spec.ts --minWorkers=1 --maxWorkers=1
```

These are prepared integrations, not player-input flights or funded strategies. The same launch guidance stops burning at the conservative reserve, then coasts. Distance is accumulated ground track within 600 simulated seconds; it is not a maximum-fuel range. A stable vacuum orbit can continue without engine fuel.

| Starting tank | Observed result | Time | Ground track | Peak altitude | Tank left |
| ---: | --- | ---: | ---: | ---: | ---: |
| 10% | Launch budget rejected | 0 s | 0 km | 1 m | 10% |
| 30% | Launch budget rejected | 0 s | 0 km | 1 m | 30% |
| 60% | Reserve cutoff, then reference-sphere impact | 176 s | 17.46 km | 7.196 km | ≈25% |
| 100% | Bound orbit, forecast horizon reached | 600 s | 128.90 km | 7.198 km | ≈40% |

The 100% run ended with vacuum Ap 7.162 km and Pe 6.032 km, above the 6 km atmosphere. The 60% result exposes a limit of the ideal impulse gate: passing the initial estimate does not guarantee finite-thrust insertion. The UI calls the cost an estimate and exposes loss assumptions; the runtime stops at reserve rather than supplying free thrust.

An unpowered comparison starts at 4 km altitude with 250 m/s tangential and −20 m/s radial speed. Both vacuum roll orientations travel 17.143 km in 70.4 s. With air, roll 0° travels 16.172 km in 68.6 s and roll 180° travels 16.899 km in 71.4 s. All retain 30% fuel. Air dissipates energy and dorsal lift changes the path. These end at the reference sphere, without a landing controller or authoritative surface clearance.

## Acceptance requirements

Use declared starting-tank fixtures for controlled comparisons. Record start/end fuel, measured distance, simulation time and wall time, altitude and speed, normal player actions, touchdown and reload. A fixed-cost assisted transfer is not proof of manual propulsion range. A deterministic physics integration is not a browser flight. Neither emulated touch nor a host GPU establishes physical mobile-device performance.

Check a failed insufficient-reserve plan, manual takeover, empty-tank coast, changed aerodynamic attitude, bounded map resources, canceled planning and reload ownership. Preserve all failed attempts and distinguish implementation limits from verified behavior.

## Local release validation

The first ready candidate encountered three durable-workflow timeouts under host contention and the publisher was terminated by its 20-minute outer limit before completing the suite. Exact committed Biosphere, QuarryLoop and ForestColony cases passed sequentially from a 21 MiB native-filesystem export, with their original assertions and deadlines: 3.204/5 s, 93.733/180 s and 80.895/120 s. Logs and checksums are retained in `playtest-results/colony/pioneer-release-probes-9768069/`, outside commits. These diagnostic results supplement the publisher's required full-suite validation.

The current canonical publisher uses the shared host-resource guard, a 60-minute aggregate validation budget and a 65-minute status wait. `TERRAFORM_RELEASE_WAIT_SECONDS` accepts 1 to 86,400 seconds. Submission-specific stall checks and individual test deadlines remain in place. These settings supersede the earlier 45-minute incident override; the worktree does not install an older publisher over the canonical tools.

After merging guarded main `bd2e2727`, the combined draft passed guarded TypeScript, 20 QA contract tests, the focused starship/map checks and the local release shell fixtures. Recording review exposed a fractional full-tank presentation bug. Draft `a0be05db` shares the transaction's full threshold with the common card and actions, normalizes a completed fill to exactly 100%, and distinguishes a tiny valid top-up from zero gain. TypeScript and 95 focused service, save, action and HUD tests passed, including seven paid refills, refusal of an eighth payment, legacy near-full saves and inventory conservation after reload.

The pre-release merge of served main `d81645e4` passed TypeScript, 20 QA contract tests, 185 flight/map/action tests across 22 files and the local release shell fixtures under one guarded, bounded job. The merge retains the publisher's 15-minute FIFO admission waits and 60/65-minute release/status budgets. Pioneer runtime files remain identical to the successful `a0be05db` recording; the measurement reproduction command above also uses host admission.

The subsequent merge of served main `921b7f73` retained both adjacent fixture-contract tests for initial clock and starting fuel. The combined result passed TypeScript, all 21 QA contract tests and 103 affected ship/model tests across five files. The release tools and Pioneer runtime remain unchanged from the preceding verified merge.

The merge of served main `6148b4c2` retains the fixture support, clock and fuel checks. Its combined TypeScript, 22 contract tests and 110 ship/map/control tests across six files passed. The atlas now includes the independently introduced coordinate editor. The retained-orbit `pioneer-orbit-map-09` trial passed all 22 checks across both emulated touch layouts, including editing, reachable destination actions, restored forecast paths, steering, camera cycling and reload. It uses prepared state without grants or burns; the physics, HUD and camera files still match the successful mission recording.
