# Solar petals

The Solar Array is an eight-blade mechanical flower, with two articulated
teardrop sections per blade. Open cells face the local sun; folded metal backs
form a protective bud. A telescoping spindle supports the cap throughout motion.
Inner and outer section wipers run two out-and-back cycles inside the night shell.
The status beacon stays on the fixed pedestal, clear of every petal pose.

`SolarArray.solarOperation` is the common policy for power dispatch, placement
estimates, operating status and presentation. Clear-day output retains the prior
12 kW peak, elevation curve and airborne-dust attenuation. Exposure tapers near
the horizon and between 55% and 75% dust; a fully sheltered array produces zero.
Cleaning has no resource reward or artificial immunity to airborne dust.

The gimbal follows the same local solar basis as terrain lighting, converts into
each building's rotated frame and limits tilt to about 55 degrees. The circular
1.8 m build radius is unchanged. Conservative obstacle bounds reserve the full
swept head. Geometry is shared between repeated sections, hinges and wipers and
between placed arrays; the industrial copier preserves nested mesh instances.

Motion consumes elapsed simulation time. Pausing the array stops generation
immediately; the visual shell takes up to five simulated seconds to park. The
inspector reports Opening/Closing during that transition. Global clock stops
cannot produce indefinite cleaning or motion. Reload reconstructs the safe target
pose from local weather and enabled state; sub-frame transition continuity is
intentionally not persisted. Preview models remain representative open flowers.

There is no new player setting. The immediate decision is whether this array
should contribute power; the next useful result is generation or safe parking.
Existing Operate, Generation/dust values and Pause/Resume express that decision.
Tracking, folding and cleaning add zero player inputs. From an already open
inspector, recorded desktop parking requires one activation and no Apply.

## Acceptance evidence

Root owns gameplay QA. The independent `game_ui_auditor` reviews the rendered
states and source without operating another gameplay campaign. All browser work
uses host admission, one server and fresh sequential disposable contexts.

| Trial | Outcome |
| --- | --- |
| `solar-desktop-r13` | Pass, 17 checks, no page errors: funded rotated placement, one refund, cancel without spending, Redo preserving identity/payment, independent common sun direction, parking, reopening and reload |
| `solar-touch-r13` | Pass, 13 checks, no page errors: 390 × 844 trusted-touch inspection, direct parking/reopening, independent sibling and reload; both structures are explicitly seeded |
| `solar-sunset-r13` | Pass, 8 checks, no page errors: begins before sunset, then closes and cleans automatically with zero generation; reload preserves the policy |
| `solar-dawn-r13` | Pass, 8 checks, no page errors: begins sheltered before dawn, opens without a command and produces power; reload restores tracking |
| `solar-sunset-r15` | Pass, 9 checks, no page errors: corrected Night · cleaning status in the active Operate pane, zero output, automatic work and reload |
| `visual-r13` | Shader-ready open/quarter/half/three-quarter/closed views, supported cap, opposing sun normals, internal cleaning cutaway and 25-array field; no page errors |

Sunset/dawn fixtures declare their initial saved clock before setup reload; time
then passes through ordinary simulation. Neither clock replacement nor injected
ticks occurs during play. Placement uses declared fixture funding. These are
feature trials, not a funded fresh-save strategy campaign or a continuously
played full-sol campaign.

The desktop first placement takes five measured pointer activations from an
already open overview, including one rotation. Opening that overview and camera
movement are excluded. The deliberate Undo → catalog → preview → Escape cancel →
reopen drone → Redo correction uses four inferred pointer activations plus Escape
and N; it is not the shortest repeat-build path. Parking takes one measured
activation from the open inspector on desktop and touch; Resume uses the existing
one-action control. Automatic tracking, folding and cleaning require zero inputs.

Seven relevant test files passed 52 tests, including actual mesh bounds, outward
normals/culling, shared nested instances, independent rotations and polar bases,
stopped-clock behavior, safe target reconstruction on partial reload, both wiper
strokes, severe dust, dawn/dusk, power dispatch and existing night/storage loops.
TypeScript passed; checked-file lint has zero errors. The preexisting main
`WorldBuild.aimControl` lint finding is outside the changed lines. Seven fixture
contract checks reject initial-clock assistance in fresh-save scenarios. Unit-test
startup omits the development-only API middleware so it never opens a developer
shared-colony database. A final no-override run passed 67 Solar/room/backend
tests across three files, verifying that isolation.

The isolated field renders 25 arrays using 14 shared source geometries and 15
draw calls. Its median CPU `scene.render()` measurement was about 1 ms on this
shared desktop host, with fixed poses, simple lighting and no colony simulation.
This is not GPU frame time, animated-colony performance or physical-device FPS.
The first pre-shader single-array draw counter is excluded; its image was captured
after shader readiness.

Review found and repaired a floating cap, missing outer-section wipers,
misdirected normals, an unsafe moving beacon mount and misleading transition
feedback. The final night-label refinement makes cleaning visible ahead of the
separate dust reading; 11 focused regression tests, TypeScript and a fresh
nine-check sunset UI trial passed after that refinement.

Final independent UI verdict: **Pass** for the reviewed solar model, controls
and workflows. The reviewer inspected rendered desktop/touch/default/parked/night
states, sampled fold trajectory, cap support, both cleaning sections, source and
recorded input outcomes. This does not approve the separate Terr-C animation
backlog or establish physical-device FPS.

Evidence root: `/mnt/sammy/qa/solar-petals/`; normal-input reports, videos, traces,
DOM inventories and save checkpoints are archived under `colony/`, with original
paths recorded in `ARCHIVE_MAP.json`. Failed and
preliminary attempts are retained, including storage/harness failures; they are
not acceptance passes. The local publisher repeats the full suite and verifies
the clean served revision before publication is reported.

The first combined publisher suite passed 3,913 tests and caught the old rectangular
array's geometry ceiling in `CraftingModels.spec.ts`. The flower now has explicit
ceilings for its 50 articulated mesh/instance objects, 14 shared source geometries,
2,500 source triangles and 11,000 expanded triangles. The generic mapping check also
identified missing petal UVs; each shell face now has finite planar mapping without
changing its vertex-colour appearance. All 16 focused Solar/WeatherGrid/CraftingModels
checks passed after the correction; TypeScript passed and checked files have zero
lint errors. The isolated render's 15 submissions remain
a measured fixture result, rather than a claim inferred from the mesh count.

Reload intentionally reconstructs a safe weather-selected endpoint rather than
persisting continuous sub-frame animation. Full natural-storm campaigns and
physical-device performance are not established; storm operation has shared
policy and rendered-fixture coverage. A parked/closed fixture is not proof of
world Move after packing or disconnection.

The separate [Terr-C animation critique](TERR_C_ANIMATION_CRITIQUE_2026-12-31.md)
records a Revise verdict and phase-by-phase repair/validation process. The solar
work does not claim those excavator animation repairs.
