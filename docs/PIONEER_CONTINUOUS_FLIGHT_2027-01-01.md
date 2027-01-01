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
- At `c4037afd`, types, 340 unit tests in 46 files and 30 Node/browser contracts passed. After the optical/model changes, `4acd8ad5` passed types and 217 affected tests in 24 files.
- The retained nighttime `pioneer-safe-entry-02` fixture passed 13 control/contact/reload checks: 0.366286 m/s touchdown, 6.13327% fuel remaining, three supports, one native-region rebase, no teleport and no sampled excess displacement. All six farthest sampled rocks had terrain support (vertical clearance −0.127 to −0.022 native units); three requested screen rays were missing due to a harness argument bug. This does not establish every visible rock or daylight rendering.
- Visual acceptance still failed: the directional light stayed at zero throughout the nighttime approach and the StandardMaterial globe did not receive native PBR night lighting. At `caf4eec6`, native rough-regolith PBR and its pre-tone-map low-light adaptation resolved the black planet. The retained nighttime entry03 fixture passed 13 checks at 0.36642 m/s contact and 6.1322% fuel; a separate declared full-tank daylight01 fixture at the new 10.2265386 scale passed 14 checks at 0.40768 m/s and 49.9918%. Both retained walking after exit and reload. These prepared probes establish neither funded range nor a complete orbital journey.
- Astra rejected the daylight globe-to-native handoff: a pale rectangular chunk and overlapping surfaces became visible while native fog turned on inside the fade. The next candidate aligns atmospheric presentation before revealing fine terrain and removes backdrop depth writes during overlap. Fresh transition captures remain required.
- Corrected screen rays identify three apparently floating aluminium resources at 237.66, 207.03 and 196.60 native units, embedded by 0.127, 0.125 and 0.115 units. Their silhouette mismatch follows the existing terrain sky belt (fully blended at 123 units) versus ordinary resource fog. That shader is unchanged from main `9c9ad6a1`; this visible issue remains separate existing debt.
- The independent Astra UI review returned **Revise** for forecast ownership, unintended waypoint commands, failed-survey recovery, invalid-route estimates, stale site selection and misleading occupied-pad aid feedback. Source corrections now separate private atlas drafts from saved and commanded plans, expose pending cancellation and preserve the mobile legend. The independent Astra reviewer found the source ownership fixes addressed. Runtime UI, touch and complete-journey review remain pending.
- New full-profile gameplay, the complete recording, independent rendered UI review and served-revision verification remain pending. The previous Pioneer.mp4 is retained as historical evidence of the earlier milestone. Astra is also rebuilding the opening assembly, orbital chronology and mass budget following the user's visual review; the old opening is not accepted for release.
- Physical mobile hardware remains unavailable; touch emulation is not physical-device validation.

Logs are retained on the home disk under `~/.cache/pioneer-safe-*`. The sole gameplay QA owner has prepared normal-input trials in `playtest-results/colony/pioneer-safe-prep/`.

## Current acceptance checkpoint

At draft `ab7dfa1e`, guarded run 13 passed type checking and all 403 affected tests in forty files. Separate prepared daylight and retained nighttime descents passed fourteen and thirteen checks, respectively. Independent Astra review accepted the sampled globe/native transitions; this does not establish every altitude or physical mobile hardware.

The complete journey, fresh funded refill and touch trials then found three blockers. The first shore landing exposed a pit beside the stair exit; polar harvesting rejected live world coordinates; and an airborne autopilot candidate descended too steeply. These failures remain preserved in `pioneer-journey-01`, `pioneer-funded-current-01` and `pioneer-ui-11`. None establishes a completed orbital round trip or a funded refill. The independent UI verdict remains **Revise** pending fresh rendered evidence.

Corrections extend landing certification across the whole stair corridor and exit, choose reachable uphill foot support near the deployed ramp, copy polar harvest coordinates explicitly, distinguish the green LANDING contact from the white SHIP marker, invalidate stale departure quotes, and label altitude ASL. Astra reproduced the unsafe airborne route numerically before proposing a bounded safer candidate; terrain and fuel rejection must remain authoritative. Fresh gameplay verification is required before release.

## Guarded run 14

Draft `ba2ea7c4` passed type checking and all 451 tests in 45 files. The exact shore replay selected the same position with a 90° heading: walking-corridor grade was 0.09913, compared with 1.8456 for the rejected orientation. Walking, seven paid refills from prepared gases and stair boarding passed. Live launch reached periapsis 6,710 m above the 6,000 m atmosphere, apoapsis 7,308 m, eccentricity 0.00808 and 43.7063% fuel.

The full journey **failed**. An incomplete-foot terrain sample at 4,378 m clearance cancelled the orbital route and started an unnecessary local landing. The commanded point silently changed, and controlled touchdown occurred roughly 56.7 km from the accepted site. Its 0.416 m/s contact does not establish destination success. The trace and raw recording remain in `pioneer-journey-02`; no completed second-site exit or reload is claimed. Astra identified the unconditional contact-recovery branch before rebase commit. Recovery must be limited to near-ground flight and genuine diversion must be visible.

The separate fresh-save refill objective passed in `pioneer-funded-current-02`: normal polar selection, 40 successful gains from 76 G attempts (37 frozen CO₂ and 3 water ice), ordinary recipes, and payment of 1 methane plus 4 oxygen raised fuel from 30% to 40%. Initial-stock check to refill took 55.323 seconds. Missing-reagent rejection, depletion, remaining stock and fuel survived reload. This is one feasibility trial, not an optimal collection strategy. The overall raw trial failed a supplementary whole-globe red-pixel threshold including the unlit hemisphere. Preserved lit-region measurements show 97.48% blue when flooded, 97.15% red when dry and 97.16% red after settling; a corrected dedicated visual check remains required.

The touch trial reached the correct rotated pad at controlled 1.648 m/s contact with no teleport, but an overly strict centre-equality assertion stopped it before exit/reload. It also exposed stale route-error feedback and a noncancelable touchend console error. The independent UI verdict remains **Revise**. Run 14 is terminal; its helpers, port and admission ticket were cleared before further source edits.

## Guarded run 15

Draft `f077ab9c` passed type checking and 489 tests in 51 files. The corrected journey retained its orbital course beyond the prior cancellation point and travelled approximately 58.594 km from route engagement toward the selected north-pole site. It still **failed terminal landing**. A native-chart versus physical-tangent comparison produced 77.60 scene units where the actual native gap was 1.5912. Nineteen zero-duration plans were rearmed instead of handing off to descent. At 11.495% fuel, the transit reserve check returned manual control about 74 m above ground; impact followed at 19.67 m/s. The reserve was still sufficient for assessed emergency braking. Do not count the wreck's reset fuel as flight consumption.

The separate uncrewed Summon trial passed free-pad selection, Watch, camera cycling, Return and unchanged robot position, then impacted before terminal handoff. The mixed-frame terrain query lost approximately 11.5 m of clearance and the native wreck was 6.95 scene units beyond the selected pad. This is an actual completion failure. An explicit native/physical bridge, radial contact frame and safe reserve handoff are required; contact and impact thresholds must remain strict.

The dedicated fresh water trial passed all 15 checks: the selected site stayed fixed, rapid flood/dry bursts updated model, risk, landing gate and the declared illuminated image region, and the dry choice survived arrival and reload. Wet blue coverage was 97.55% after the burst and 97.63% settled; dry red was 97.20% and 97.25%. This supersedes the invalid whole-globe colour criterion without erasing its failed artifact.

Touch trial 13 cleared the superseded route error and produced no noncancelable-touch console error. It reached the correct pad at 0.452 m/s, but its immediate visual-foot assertion preceded completed pylon extension. The raw failure remains preserved; exit and reload need a bounded settled-support check. Dense descent samples and ray measurements around the earlier visual-defect altitude show ready effects/textures and overlapping coarse/detail surfaces; the reviewed images did not reproduce the isolated black polygons. This does not establish their cause or removal. A separate abrupt sky change at 6,000 m is directly confirmed; Astra's opacity patch awaits verification.

Run 15 is terminal and all owned helpers, port and admission ticket were cleared before implementation resumed. Independent approval remains **Revise**. Physical mobile testing remains unavailable.

Draft `9b8571d4` added the native bridge, radial contact handling, reserve handoff,
sky opacity and replacement-launch feedback. Before guarded run 16 was admitted,
independent Astra review found a Chase heading singularity through horizontal flight
and an ambiguous saved heading at chart-hysteresis boundaries. The queued run was
withdrawn without admission, gameplay or compiler execution; its ticket, helpers and
port were confirmed clear. This is not a gameplay or resource-admission failure.
The corrected candidate must return to the FIFO tail and pass fresh verification.

## Guarded run 17

After merging local main `c18c7859`, draft `350daa23` passed type checking and 538 of 541 affected tests across 54 files. Two older local landing fixtures entered the real impact/replacement path; their fuel reset and missing flight object exposed failures rather than successful landings. A third trial reached the correct supported pad, but its root-height assertion was tighter than the existing 0.015 native contact tolerance. Fresh diagnostics retain pre-contact attitude, velocity and actual contact response while preserving the physical limits. No browser or new journey recording ran. All owned helpers, admission ticket and port were cleared before diagnostic edits.

The corrected Chase heading and saved chart regressions passed. The historical black-polygon event was located in the raw recording at 276.120 seconds, between clear neighbouring frames. It remains an unexplained recorded defect; the sky-opacity correction does not establish its cause or removal. Independent visual acceptance and production publication remain pending.

## Focused diagnostic run 18

Draft `aebca625` ran only the three landing cases. The corrected uncrewed pad-support test passed. Both older local trials exposed actual impacts on valid, ready support. In the legacy-scale trial, repeated zero-throttle intervals preceded contact at 3.051 m/s total speed; the leg solver was stable but the service correctly rejected the speed. In the profile-scale pad trial, contact occurred at 3.530 m/s total and 3.449 m/s inward speed, correctly entering the impact path. Fuel was available in both cases. Astra is correcting the terminal control interaction; physical speed and support limits remain unchanged. This was a diagnostic failure, with no browser run or completed journey claim. Owned helpers and ticket were confirmed clear before further edits.

## Guarded run 19

Draft `62028c06` passed type checking and all 545 tests in 54 files, including all 105 ship-service cases. Both prior impact fixtures now complete controlled landings with the unchanged speed and support limits. An independent Astra source review found the upright thrust projection consistent with the actual Y-X-Y attitude, while noting that counter-roll tracks heading at finite rates rather than instantaneously.

Browser setup was **blocked before launch**: the managed artifact helper rejected the shared evidence root because it was not private. No gameplay, recording or UI acceptance is claimed from this run. The QA owner is preparing a separate owned private disk directory; the shared directory is unchanged. All owned helpers, admission ticket and port were cleared before further edits.

Independent Astra UI review also found a release blocker in failed-landing-save recovery: successful direct Exit or checkpoint retries could leave the retry action pending, and an autonomous retry could retain the obsolete save alert. A service correction and real persistence regressions are required, alongside common-action and map-panel checks. The normal full journey and final independent visual approval remain pending.

## Known coordinate limit

[The explicit scene/physics metric](PIONEER_FLIGHT_TERRAIN_METRIC.md) preserves existing colonies and old flight snapshots. The legacy raster chart still differs from a spherical tangent metric away from the equator. Exact high-latitude globe-to-fine alignment remains unresolved and must not be described as fully seamless. Native height values also have no verified real-Mars metre datum.
