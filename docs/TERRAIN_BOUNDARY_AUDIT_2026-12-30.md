# Terrain boundaries, hand collection and registered caves

The task forward-ports the archived polar charts and registered geology into current local main, rather than replacing the game with an old build. Current map/gesture, automation/payment, construction, forestry, remote terrain, pipe, XP and humanoid collection releases are retained. The normal publisher integrated Ready `463db0c` into local main and HTTPS 4175. Final browser acceptance and served identity are recorded below; separate 4174 and other previews were preserved.

## Resulting behavior

- Empty Hands can scoop native regolith alongside the shovel. One accepted, rendered contact lowers the terrain and awards its paid quantity once. Full pack, duplicate input, equipment changes, cancellation, failed saves and protected foundations/caves cannot create free material or a free deformation. Loose-resource pickup retains its separate eligibility rules.
- The existing backhoe-v2 plan uses 216 small overlapping strokes over 18 benches, reaching about six metres below the surveyed surface. Existing paid cuts/cursors/rubble are retained. Simulations cross a four-patch corner, clear geometry caches halfway through, and reject residual floor spikes and duplicate output.
- Native metric terrain and geographic atlas coordinates remain distinct. Azimuthal-equidistant north/south charts continue through each pole, with longitude reflected to the other side. Cap terrain, edits and resource identities use explicit chart namespaces. CPU support follows the indexed rendered triangles.
- Migration adds validated geographic registration to existing caves and finite ore. IDs, original heights, cuts, settlements, capacity, spending and banked stock remain authoritative. Other charts view the existing removed air through a local transform, while untouched top surfaces conform to native terrain. An overlapping discovery cannot refill an exhausted vein.
- Cavity tops share native material coordinates and stitched normals. Walls use three-dimensional triplanar detail and a warm mineral matrix; the grayscale relief texture is not darkened as an albedo. The wall pigment no longer stretches the native XZ texture vertically. AO affects ambient light while direct lighting, shadows and the underground work light remain available.
- Rocks/spoil around openings require exposed solid support, including neighboring sectors. They cannot cover the next hole. Rim disposal removes its owned parent listener, including repeated neighboring rebuilds. New per-vertex material addresses from main also apply to the rims.
- Solid cave floors participate in foot IK as well as body collision. Decorative, disabled, hidden and falling geometry cannot become a false boot support.
- Disconnected unsupported terrain falls vertically, conserves volume, and reforms into mineable landed CSG. Saved landings replay without refilling deposits or crediting another excavation. Foreign-chart support repair changes the original canonical solid, even when only its transformed view is loaded.

## Bugs found by rendered validation

The earlier R7 artifact had nearly black rims and walls. Controlled presentation-only probes isolated the grayscale relief/albedo error; changing global lights or removing shadows did not repair it. R8 restored warm, readable rims but exposed vertically stretched wall pigment and missing cave-floor IK. Those source fixes and a real-picker regression are included in R9.

R8 North hand collection reached real native ground but reported “Move closer”: collider clearance placed the hit slightly below the boot anchor. Native Scoop now supports a tested 0.2 m lower surface. The real shipped rig reaches contact on those targets and cannot grant before a rendered frame. Loose-pickup bounds, horizontal reach, contact tolerance and cadence are unchanged.

Read-only action telemetry previously resampled wall time after a pose was applied, mislabeling the rendered contact frame as recovery. It now returns a detached snapshot of the last applied collection pose. Tests and browser callers require actual reach/contactDue before the inventory grant, then inspect recovery separately. This changes observation, not solver timing or rewards.

## Simulation and performance evidence

Three real WASM stress simulations complete the full bench plan at yaw 0 and pi/4, including 64 unrelated sectors with 96 historical cuts each. All accept the same 214 physical cuts and two air-only no-ops, preserve old records/counters/banks, and remove respectively 65.30687398770897 and 65.31022731231292 m³. They award no physical items. Geometry caches are cleared at the midpoint and dense support probes reject spikes above the deeper floor.

Accounting no longer exports mesh buffers for every quote. Cold replay batches at most sixteen cutters between conserved landing events and preserves operation order and material provenance. Unchanged frames do not serialize/rebuild caves; distant native edits do not invalidate unrelated local geometry. Registered foreign views remain in the local invalidation set.

The final publisher stress run measured p95 operations around 4.0–4.8 ms, with cold operations still reaching 138–217 ms. These are shared-host Node/WASM observations, **not** a calibrated speedup, frame-time budget, or physical-iPad certification. Cold geometry work remains a performance limit.

Terrain removal stays an atomic durable geometry/collision change per small stroke. Falling material has presentation animation. Rebuilding/morphing collision CSG every animation frame would add work and show unsupported visual ground; this release does not claim a smooth arbitrary mesh-morph system or angular rigid-body fracture physics.

## Qualification

Frozen R14 runtime source: `9a5571f`, built on local main `cd76da8` (including map Ready `65f91d9`), released as `463db0c1a6ffa22c658fa9e5a4b1a52bbbc2d53d`. Hashes and immutable compiled output are under `/tmp/terraform-terrain-boundary-audit/compiled-source-r14.json` and `compiled-r14-artifact/`. Subsequent QA-only corrections are recorded separately. The public game is [HTTPS 4175](https://ashbox.tailb01c12.ts.net:4175/).

| Check | Evidence / current status |
| --- | --- |
| Types | R14 pass |
| Terrain/registration/collection/remote-source/character regressions | R14 affected set: 119 pass, 2 existing skips (12 files). Earlier combined terrain/character and remote-source checks are retained in the evidence history. |
| Complete game unit suite | Publisher release archive: 2,989 pass, 2 existing skips, 431 files; types pass. |
| Production compilation | R14 pass, entry `index-UHaoJ7M2.js`, SHA-256 `01d0077ec9b08ca55f9e87ed9f8c333392a7840ce41f11b3607949e54b422e31` |
| Desktop and constrained touch matrix | R14: all 30 cases pass serially, plus the targeted floating-scenery replay. Actual EGL renderer recorded. |
| Independent visual review | Independent game UI reviewer: bounded Pass for completed R14 source, desktop/touch interactions, rendered matrix and known floating-scenery repair; no remaining demonstrated visual/input blocker. |
| Local main / HTTPS production | Ready `463db0c` integrated and served. Publisher production/PWA checks pass; four additional public-host gameplay checks pass. |

Public entry: `assets/index-9PLG6fjG.js`, SHA-256 `7af64ccac72c377cfc7dddfefe069ae4c12a80c93f8875dcd2dd14fe5d7775fc`. Before/after public revision and asset checks agree; committed game/QA inputs match the frozen R14 source. The four public checks cover desktop/touch four-patch hand/shovel digging, South cap→raster cave/support/reload, and equipped desktop deep entry/reload/return. Their isolated contexts retain engineering-fixture attribution and do not modify the user's existing browser save. Logs and live identities are under `/tmp/terraform-terrain-boundary-audit/live-{http-identity,validation}.json` and `test-results/terrain-live-{hand,geology,deep}/`.

The final R14 matrix uses one browser worker with Linux EGL and records its actual AMD ANGLE/radeonsi renderer. The four earlier R12 seam cases used two isolated browser workers. The earlier R12 other 26 functional cases used three workers; the additional deep-approach diagnostic records actual movement input, focus and collision rays. This concurrency provides no timing acceptance. Failed and diagnostic attempts remain separate from acceptance.

Browser fixtures explicitly seed RAW grids, tools, traversal gear, or old earned geometry/finite state. Subsequent inputs, rendering, collision and durable save checks run in the compiled game. They are engineering/migration tests, not a new-save paid-progression claim. Desktop and touch use emulated Chromium. The R12 browser subprocess was confirmed to use SwiftShader software WebGL despite the requested GL flags; these are functional/rendering checks, not hardware-GPU or physical Safari/iPad performance qualification.

Matched wall diagnostics then isolated a remaining sector normal defect. The ID break at x≈742 lies on one planar wall, while normals jump across it. Plain PBR and no-shadow views retain the band; unlit colour is largely continuous. Closed-solid normals still included hidden cap faces at unmatched boundary vertices. The correction recomputes exposed non-closure wall normals before joining shared vertices, preserves native top normals, and leaves all geometry/ledger bytes intact. An unmatched-edge regression fails before and passes after the change, including idempotence and separate nearby walls.

R12 fixes a second lighting discontinuity after normal stitching: each sector previously selected its own coarse ambient-visibility representative. A four-sector, nonplanar, overlapping-cut regression reproduced a 0.028125 AO difference at shared vertices. A single native-coordinate representative/cache and a union-of-solid neighbor query reduce that gap to zero, preserving geometry, depth, source state and native top lighting. Reversing sector order and rebasing the engine origin retain the result. All four compiled sector/chunk × desktop/tablet seam cases pass: 74 shared samples, normal gap zero, AO gap zero; intact native-surface comparisons cover 184–212 points. Their Play setup uses a click even in tablet emulation; separate played hand/deep tests establish touch input.

The AO broad phase also excludes distant sectors. Structural regressions with 16 and 64 unrelated sectors fail on the old implementation and pass now: bounds reads fall from 24,296 to 3,302 and from 367,712 to 13,490 respectively. This proves bounded local lookup behavior, not a measured FPS gain. Grid/representative construction and cold geometry still cost work.

The earlier deep-floor capture used fixture placement and settling. R11 adds an outside-rim placement fixture followed by ordinary keyboard or simultaneous joystick/jump touch inputs for descent and a powered exit, with explicitly seeded traversal gear. It is not a claim that every vertical bench is a walkable ramp. Both desktop and touch deep round trips pass on R11. The earlier immediate backward jump hit the rounded lip; the successful normal-input sequence rises in the clear shaft before steering. Runtime physics and clearances were not changed for that retry. Desktop fuel reached 37.5%, touch 42.5%; these are equipped, fueled exits, not an unpowered ramp or empty-tank recovery claim.

Independent review then caught narrow vertical coloured bands on legacy curved gravity walls, outside the planar seam oracle. They remain with shadows/AO disabled and under unlit rendering; a plain material largely removes them. The triplanar texture weights used smoothed lighting normals, including upward rim/floor contributions, so physical vertical faces could select an XZ projection. A new rendered regression changes only shading normals under unlit rendering and compares fully cut wall pixels (actual ray-interpolated depth): old R12 fails with 702 samples, mean RGB change 1.703704 and maximum 28. The shader now derives projection weights from physical face derivatives outside the conditional cut branch. Lighting normals, source/vertex positions, cuts, texture count and depletion are unchanged. R13 passes the same rendered invariant on desktop (702 samples) and touch (90 samples), both mean/max RGB difference zero. Independent rendered re-review cleared the bands; R14 retains this invariant in both gravity cases.

Powered cases also gain an actual paused after-four-strokes view. The earlier working image showed arm motion, not the resulting trench. That camera is explicitly a review fixture aimed at the actual workface, rather than hiding the gameplay UI. Play/reload use taps on the touch project. The ordinary right-drag or touch look-away clears the contextual card before the fixture review camera frames the work; no UI elements are hidden.

The first R12 desktop deep approach timed out during the three-worker matrix. A separate read-only diagnostic retained all 16 input samples: forward remained held, focus/visibility remained true, there were no blur events, and nine forward collision rays found no blocker. It moved 3.187 m in 19.393 s while visible simulation steps arrived roughly once per second. A later process check confirmed Chromium’s GPU subprocess used SwiftShader software WebGL; the requested GL flag had not forced hardware. This establishes slow rendering/simulation progress and software-renderer attribution, not proof that the terrain itself blocked movement. R13 passes the desktop deep round trip serially on the recorded EGL renderer in 21.3 s total. No approach timeout, collision or movement threshold was relaxed. This is functional recovery from the diagnostic, not a calibrated application speedup. The R12 touch deep case already passes its ordinary-input round trip, reload and wall checks, with minimum fuel 51.25%.

Remote integration regressions also found that background raster work was choosing the observer's nearest wrapped copy, outside the canonical cache bounds. Background site/ore work now uses canonical saved coordinates, while visible geometry keeps the nearby physical copy. The existing unattended quarry and finite ore delivery/reload simulations pass, including new placement chart markers and unchanged balances.

The full-rim readability oracle masks actual rim/native pixels, excludes UI/antialias edges, and compares the entire visible rim rather than its brightest half. The rejected R7 capture measures 0.186 rim/native mean luminance; the corrected R8 capture measures 0.535. Raw attempts, superseded helpers and failures remain separate. R9 passes the stricter full-rim oracle (0.543), and R11 retains it plus actual ground-level views and intact-surface pixel/normal checks.

Earlier R3/R5/R6/R7/R8 failures remain attributed to their source and artifacts. Examples include a five-minute setup/export timeout, incorrect physical-target fixture bounds, an obsolete source-module import in a compiled fixture, telemetry mislabeling, and the real rendering/support/reach bugs described above. They are not retroactively promoted by a later diagnostic rescore.

## Final scenery support finding

Independent R13 review flagged a slab inside the South cap→raster cavity. Visibility controls isolated native scatter; temporary thin-instance picking identified `outcrop_7_62_slab` instance 1. Its bottom was 263.37684 while actual CSG support was 259.93426: a 3.44258 m unsupported gap. The new browser support oracle fails on that old build. It probes actual outcrop geometry against rendered native/CSG triangles in every chart inspection/reload view.

The existing main scatter hook was retained, but only read native patch cuts and refreshed after a sector-footprint change. Virtual sectors for registered caves have no native cuts; a second native cut can also open an already replaced sector without changing its footprint. Opening clearances now include transformed registered source cuts and refresh before the mask fast path. Covered roofs retain their original scatter, and unchanged clearances retain their identity. These are conservative cosmetic exclusions, not new excavation or item credits.

Two real service→scatter regressions fail before and pass after the repair. They preserve covered roofs, verify a new opening in the same sector, preserve every remaining seeded transform, restore JSON exactly and remove stale metadata on unload. Four pure cases check exposed/covered strokes, flat-ended vertical shafts, rotation and raster wrapping. The affected combined unit set passes 51 tests with two existing skips. The old R13 browser fails at the measured 3.44258 m gap. R14 targeted replay and full matrix pass; the slab is excluded before/after reload. All 32 chart-view support reports contain zero nearby outcrop candidates, so they prove conservative exclusion, not measured support for retained instances. Remaining distant seeded transforms are independently retained by unit regression.

Evidence: final compiled gates and source/QA manifests are in `/tmp/terraform-terrain-boundary-audit/compiled-{r14,browser-r14}-status.json`, `compiled-source-r14.json` and `r14-executed-qa.json`. The linked worktree retains `test-results/terrain-r14-complete/` (30 cases), `terrain-r14-support/` (known defect), and prior red/diagnostic runs. Source and QA bytes stayed frozen throughout the final matrix. Scoped lint reports no errors; existing non-null/test and unused-parameter warnings remain.

## Interaction and independent review

Independent review found no remaining demonstrated terrain visual/input blocker in the final fixtures. Gathering enables crafting, visible deformation confirms its award, readable footing supports traversal, and automatic support repair needs no extra command. Existing controls provide each action without another Save/Apply.

Desktop gathering uses four task clicks plus three F commands (including one refusal), with two Play clicks outside the task counter. Touch uses seven trusted clicks plus one blocked-target tap and two separate Play taps. Smooth→Dig is two mode selections. Deep entry/return uses ordinary movement and powered jump after outside-only setup; fully fueled MK2 gear is supplied. Final return fuel is approximately 11.8% desktop / 35.3% touch. Powered-result review includes seeded rig/inspector setup, actual Manage→Pause/dismissal, a real look-away gesture and a disclosed review camera; it establishes the first four strokes, while the complete 216-stroke plan is covered by simulation.

| Shared surface | Evidence and decision |
| --- | --- |
| Text | Short action/reward and full-pack remedy retained; existing duplicated quest guidance is separate debt. |
| Button size | Touch modes meet 44 px; desktop modes 94.5×34. Existing shared action is 200×54; no new enlargement. |
| Stacks | Four grading modes remain in the existing disclosure, with Dig direct. |
| Navigation | Existing compact desktop/tablet navigation; no new confirmation. |
| Space | Reticle, deformation, footing and separated movement controls remain visible. |
| Noise/reuse | Shared controls/material repairs; no extra explanatory overlays. |

First view stays navigation/guidance → world target → contextual action/hotbar. Building Move/undo/redo, unrelated settings and paid new-save progression were not recertified by this terrain review.

## Scope limits

TBM planning keeps its raster-only guard. Legacy road networks are retained; this patch does not register every old transport system or qualify polar road/traffic/automatic quarry planning. Remote raster sampling from main is retained, while unloaded cap work waits for actual native terrain. The cap charts are local surface projections, not spherical player gravity. Falling terrain is bounded vertical settlement with conserved mineable landed geometry. Settled CSG is the collision/save authority at commit; the subsequent falling meshes are noncolliding ballistic presentation. This is not a general dynamic-fracture or in-flight mineable rigid-body engine.
