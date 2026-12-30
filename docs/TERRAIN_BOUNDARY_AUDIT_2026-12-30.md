# Terrain boundaries, hand collection and registered caves

The task forward-ports the archived polar charts and registered geology into current local main, rather than replacing the game with an old build. Current map/gesture, automation/payment, construction, forestry, remote terrain, pipe, XP and humanoid collection releases are retained. The final served identity and final browser acceptance are pending below; a draft or preview is not a production release.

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

R9 concurrent stress diagnostics measured p95 operations around 4.3–5.0 ms, with cold operations still reaching 145–235 ms. These are shared-host Node/WASM observations, **not** a calibrated speedup, frame-time budget, or physical-iPad certification. Cold geometry work remains a performance limit.

Terrain removal stays an atomic durable geometry/collision change per small stroke. Falling material has presentation animation. Rebuilding/morphing collision CSG every animation frame would add work and show unsupported visual ground; this release does not claim a smooth arbitrary mesh-morph system or angular rigid-body fracture physics.

## Qualification

R11 source/runtime: draft `c78de63`, integrated through local main `cd76da8` (including map Ready `65f91d9`). Hashes and immutable compiled output are under `/tmp/terraform-terrain-boundary-audit/compiled-source-r11.json` and `compiled-r11-artifact/`. Subsequent QA-only corrections are recorded separately. Final release revision/build identity will be recorded after the ordinary publisher succeeds.

| Check | Evidence / current status |
| --- | --- |
| Types | R9 pass |
| Terrain/registration/collection/remote-source/character regressions | R11: 408 pass, 2 existing skips (57 files); R10 remote/quarry/kit integration: 36 pass |
| Complete game unit suite | Immutable R10 archive `fe9badf`: 2,979 pass, 2 existing skips (429 files). Subsequent exposed-normal correction: 52 pass, 2 existing skips in focused checks. Final publisher gate pending. |
| Production compilation | R11 pass, entry `index-0dlpA806.js`, SHA-256 `a604b8cb6f653af0474049311ba1e7d23b7c1c2f21eb3da6676d2f95fce41cbf` |
| Desktop and constrained touch matrix | R11 queued: hand/shovel inside a patch, four-patch corner and both caps; deep cave, support fall, powered cuts, seams, chart migration and pole traversal, with reload |
| Independent visual review | R11 desktop/touch deep bench, wall, floor, reload and powered return: bounded Pass. Remaining matrix pending. |
| Local main / HTTPS production | Pending Ready submission and served verification |

The two deep cases run serially; the remaining functional matrix uses two isolated cave workers alongside one isolated collection worker. This concurrency is declared for functional testing and provides no timing acceptance.

Browser fixtures explicitly seed RAW grids, tools, traversal gear, or old earned geometry/finite state. Subsequent inputs, rendering, collision and durable save checks run in the compiled game. They are engineering/migration tests, not a new-save paid-progression claim. Touch uses emulated Chromium on the host GPU; physical Safari/iPad remains unverified.

Matched wall diagnostics then isolated a remaining sector normal defect. The ID break at x≈742 lies on one planar wall, while normals jump across it. Plain PBR and no-shadow views retain the band; unlit colour is largely continuous. Closed-solid normals still included hidden cap faces at unmatched boundary vertices. The correction recomputes exposed non-closure wall normals before joining shared vertices, preserves native top normals, and leaves all geometry/ledger bytes intact. An unmatched-edge regression fails before and passes after the change, including idempotence and separate nearby walls.

The earlier deep-floor capture used fixture placement and settling. R11 adds an outside-rim placement fixture followed by ordinary keyboard or simultaneous joystick/jump touch inputs for descent and a powered exit, with explicitly seeded traversal gear. It is not a claim that every vertical bench is a walkable ramp. Both desktop and touch deep round trips pass on R11. The earlier immediate backward jump hit the rounded lip; the successful normal-input sequence rises in the clear shaft before steering. Runtime physics and clearances were not changed for that retry. Desktop fuel reached 37.5%, touch 42.5%; these are equipped, fueled exits, not an unpowered ramp or empty-tank recovery claim.

Remote integration regressions also found that background raster work was choosing the observer's nearest wrapped copy, outside the canonical cache bounds. Background site/ore work now uses canonical saved coordinates, while visible geometry keeps the nearby physical copy. The existing unattended quarry and finite ore delivery/reload simulations pass, including new placement chart markers and unchanged balances.

The full-rim readability oracle masks actual rim/native pixels, excludes UI/antialias edges, and compares the entire visible rim rather than its brightest half. The rejected R7 capture measures 0.186 rim/native mean luminance; the corrected R8 capture measures 0.535. Raw attempts, superseded helpers and failures remain separate. R9 passes the stricter full-rim oracle (0.543), and R11 retains it plus actual ground-level views and intact-surface pixel/normal checks.

Earlier R3/R5/R6/R7/R8 failures remain attributed to their source and artifacts. Examples include a five-minute setup/export timeout, incorrect physical-target fixture bounds, an obsolete source-module import in a compiled fixture, telemetry mislabeling, and the real rendering/support/reach bugs described above. They are not retroactively promoted by a later diagnostic rescore.

## Scope limits

TBM planning keeps its raster-only guard. Legacy road networks are retained; this patch does not register every old transport system or qualify polar road/traffic/automatic quarry planning. Remote raster sampling from main is retained, while unloaded cap work waits for actual native terrain. The cap charts are local surface projections, not spherical player gravity. Falling terrain is bounded vertical settlement with conserved mineable landed geometry, not a general dynamic-fracture engine.
