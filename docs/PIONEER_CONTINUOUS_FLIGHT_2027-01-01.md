# Pioneer continuous flight candidate

This draft replaces distant prepaid transfers with finite-thrust waypoint flight. The requested waypoint stays separate from a certified landing target. Nearby free pads take precedence over natural ground; support certification checks the pylon footprint, stair corridor, water, excavation and mild slopes. A target may be diverted when it becomes occupied or unsupported.

The controller retains actual position, velocity and attitude through asynchronous native-terrain preparation. A missing surface never stops camera/input/physics updates. Prepared regions commit synchronously with the inertial frame and buildings, or remain private collision samplers for an uncrewed ship without changing the player's origin. Native and staged chunks share a fifty-chunk budget, including pending allocations. Coarse globe heights are presentation and clearance guidance; only complete native support certifies touchdown.

Manual takeover cancels a pending command and preserves motion. Failed landing checkpoints preserve their actual location and expose a retry through the common ship actions. Landed attitude and pad identity survive reload. Pylons have finite force, stroke and embed limits; excess touchdown speed, load or overturning latches an impact outcome. Pilot rotation and contact spin are retained rather than zeroed to create a landing.

The map distinguishes the green shuttle target from the waypoint and shows finite route fuel, protected landing reserve, burn windows and time to final approach. Actual guidance and speculative map previews have separate state. Flight controls retain Chase, Orbit and Top cameras, navball pitch/yaw stick, independent roll/throttle, SAS and manual takeover.

## Verification in progress

This document is a draft acceptance record, **not a production completion claim**.

- First combined regression: 111 passed / 19 failed, including a scene-vector boundary bug and an unhandled synchronous terrain failure.
- After those fixes: 91 passed / 6 failed. Terminal descent was beginning before horizontal alignment; recovery fixtures also needed to account for retained attitude and distinguish a landing acknowledgement from a periodic snapshot.
- Latest controller/UI/input run: 117 passed / 1 failed. Remaining failure was late pad hydration on reload; the controller now refreshes native pad support before boarding. That correction and subsequent visual changes still require the next combined check.
- Pure terrain/globe tests passed before the latest combined edits; the staging-capacity followup passed eight tests, including the shared fifty-chunk peak. Final combined validation is still required.
- Numerical route examples at the recorded 30 km profile reached approach after 1,031 seconds from a full-tank launch (16.31% remaining), and after 920 seconds from a 39% circular orbit (12.52% remaining). These include ten percent landing reserve plus 1.5 percentage points prediction uncertainty. They are numerical fixtures, not live completed landings or universal range limits.
- New live gameplay, full recording, independent rendered UI review and served-revision verification remain pending. The previous Pioneer.mp4 is retained as historical evidence of the earlier milestone.
- Physical mobile hardware remains unavailable; touch emulation is not physical-device validation.

Logs are retained on the home disk under `~/.cache/pioneer-safe-*`. The sole gameplay QA owner has prepared normal-input trials in `playtest-results/colony/pioneer-safe-prep/`.

## Known coordinate limit

[The explicit scene/physics metric](PIONEER_FLIGHT_TERRAIN_METRIC.md) preserves existing colonies and old flight snapshots. The legacy raster chart still differs from a spherical tangent metric away from the equator. Exact high-latitude globe-to-fine alignment remains unresolved and must not be described as fully seamless. Native height values also have no verified real-Mars metre datum.
