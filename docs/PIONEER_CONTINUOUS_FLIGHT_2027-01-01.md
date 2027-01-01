# Pioneer continuous flight candidate

This draft replaces distant prepaid transfers with finite-thrust waypoint flight. The requested waypoint stays separate from a certified landing target. Nearby free pads take precedence over natural ground; support certification checks the pylon footprint, stair corridor, water, excavation and mild slopes. A target may be diverted when it becomes occupied or unsupported.

The controller retains actual position, velocity and attitude through asynchronous native-terrain preparation. A missing surface never stops camera/input/physics updates. Prepared regions commit synchronously with the inertial frame and buildings, or remain private collision samplers for an uncrewed ship without changing the player's origin. Native and staged chunks share a fifty-chunk budget, including pending allocations. Coarse globe heights are presentation and clearance guidance; only complete native support certifies touchdown.

Manual takeover cancels a pending command and preserves motion. Failed landing checkpoints preserve their actual location and expose a retry through the common ship actions. Landed attitude and pad identity survive reload. Pylons have finite force, stroke and embed limits; excess touchdown speed, load or overturning latches an impact outcome. Pilot rotation and contact spin are retained rather than zeroed to create a landing.

The map distinguishes the green shuttle target from the waypoint and shows finite route fuel, protected landing reserve, burn windows and time to final approach. Actual guidance and speculative map previews have separate state. Flight controls retain Chase, Orbit and Top cameras, navball pitch/yaw stick, independent roll/throttle, SAS and manual takeover.

## Verification in progress

This document is a draft acceptance record, **not a production completion claim**.

- First combined regression: 111 passed / 19 failed, including a scene-vector boundary bug and an unhandled synchronous terrain failure.
- After those fixes: 91 passed / 6 failed. Terminal descent was beginning before horizontal alignment; recovery fixtures also needed to account for retained attitude and distinguish a landing acknowledgement from a periodic snapshot.
- Combined check 05 passed types and 244 of 246 tests across 31 files. Controller, landing contacts, pad hydration, route UI, input, shared chunk capacity and post-commit resource generation passed. Two late mesh-discovery assertions failed and prompted the focused followup below.
- The focused globe followup passed all 13 tests, including outward Babylon normals and bounded late mesh discovery. Combined check 06, after merging local main's crash/replacement features, passed types and 320 of 323 tests across 45 files. Three touchdown-checkpoint fixtures entered the new impact path: their initial tangent-plane positions left roughly 79 physical metres of descent after reframing. Astra corrected those fixtures to a radial controlled approach without changing crash thresholds; the next check is pending.
- The single-owner `pioneer-safe-entry-01` trial retained its legacy one-metre scene scale and used normal flight controls after setup. Manual yaw, camera changes and autopilot reengagement worked. Across 307 samples and one native-region rebase, no teleport or position jump was recorded. Contact speed was 0.366 m/s, fuel changed from 38.8189% to 6.10384%, and the landed anchor persisted exactly on reload. These are prepared-fixture results, not a fresh-save fuel range or production acceptance.
- The trial's raw runner failed a distance assertion that subtracted longitude addresses near the south pole. The original failure remains preserved alongside the corrected projection calculation from the saved poses. The corrected robot-to-ship distance was 9.001 terrain units; reload moved the player by 0.00010 units, and ordinary forward input moved 2.872 units.
- Rendered review failed: the globe was black through most of descent, and distant fine objects remained visible above the horizon after landing. The globe triangle winding has been corrected with an outward-normal regression; fresh numerical and rendered checks remain pending. The successful contact and reload checks do not override this visual blocker.
- Numerical route examples at the recorded 30 km profile reached approach after 1,031 seconds from a full-tank launch (16.31% remaining), and after 920 seconds from a 39% circular orbit (12.52% remaining). These include ten percent landing reserve plus 1.5 percentage points prediction uncertainty. They are numerical fixtures, not live completed landings or universal range limits.
- New full-profile gameplay, the complete recording, independent rendered UI review and served-revision verification remain pending. The previous Pioneer.mp4 is retained as historical evidence of the earlier milestone. Astra is also rebuilding the opening assembly, orbital chronology and mass budget following the user's visual review; the old opening is not accepted for release.
- Physical mobile hardware remains unavailable; touch emulation is not physical-device validation.

Logs are retained on the home disk under `~/.cache/pioneer-safe-*`. The sole gameplay QA owner has prepared normal-input trials in `playtest-results/colony/pioneer-safe-prep/`.

## Known coordinate limit

[The explicit scene/physics metric](PIONEER_FLIGHT_TERRAIN_METRIC.md) preserves existing colonies and old flight snapshots. The legacy raster chart still differs from a spherical tangent metric away from the equator. Exact high-latitude globe-to-fine alignment remains unresolved and must not be described as fully seamless. Native height values also have no verified real-Mars metre datum.
