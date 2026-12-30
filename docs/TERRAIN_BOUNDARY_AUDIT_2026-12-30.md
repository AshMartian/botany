# Terrain boundaries, hand collection and registered caves

This work forward-ports the archived polar/chart and registered-geology system into the current 4175 application. It preserves current local-main automation, pipe balancing, building upgrades, XP, TBM landings, map gestures and native terrain edits. Ported modules come from `geology-charts-20261226-r2-frozen`; rim lifecycle cleanup comes from `automation-geology-20261226-r2-frozen`. Those archived games remain untouched.

## Production audit and behavior

The starting main already contains fine backhoe-v2 strokes, native edge-normal stitching, physical shovel collection and conserved terrain settlement. The older active polar WorldManager, cross-chart cave registration and cave AO/spoil service existed in archived 4174 snapshots, but were absent from the current 4175 runtime. This change integrates those missing systems rather than replacing current main with an old snapshot.

* Empty Hands can scoop native regolith again. Hands and shovels share the physical Dig quote/commit, reach, full-pack, immutable-cave and inventory compensation checks. One successful action both lowers terrain and awards only its paid quantity. A full pack leaves the target visible with its recovery reason.
* Backhoe-v2 retains 216 small overlapping strokes across 18 benches, to approximately six metres below its surveyed surface. Legacy paid cuts, cursors and rubble credit remain intact; active bench work uses an independent bucket-v2 cursor. The full-cycle simulation crosses a four-patch corner and reloads cold midway; its dense floor oracle rejects residual surface spikes.
* Geographic atlas positions and native metric terrain grids are distinct. Azimuthal-equidistant north/south charts continue through each pole; longitude reflects onto the other hemisphere. Native keys and resource IDs are chart-scoped. CPU support uses the rendered indexed triangles.
* Old cave/ore IDs, native heights, cuts, settlements, capacities, spending and stock remain authoritative. Migration adds validated geographic registration metadata. Other charts present their saved removed air through a rigid local transform and conform the untouched top to the loaded native surface. New discoveries cannot refill an overlapping registered or exhausted body.
* Cave replacement meshes retain native top normals/material coordinates. Ambient occlusion affects ambient light; direct light and object shadows remain available. Rim rocks and spoil require support from actual exposed triangles. Footprint probes reject decoration over neighboring openings. Disposing/rebuilding rims removes their owned parent listeners.
* Registered removed air participates in subsequent cuts, root-loss measurement and support detection. Legacy unsupported solids are repaired in their original saved frame even when only their foreign-chart view is loaded (north and south fail-before/pass-after save-transaction regressions). Unsupported disconnected rock falls vertically to actual terrain, conserves volume and becomes mineable landed CSG. Saved landing events survive replay. This is bounded terrain settlement, not an angular rigid-body fracture simulation.
* Mobile TBM planning keeps its existing raster-only guard. Cross-chart access to already saved cave geometry does not enable polar TBM route planning.

Touch collection also exposed an existing XP hit area covering the Empty Hands slot. The coarse-pointer hotbar now clears the XP button and the fuel badge clears the lifted tool bar. Desktop layout is unchanged.

## Performance work and limits

The geometry accounting path no longer exports mesh buffers for every quote. Cold replay batches up to sixteen cutters between conserved settlement events and keeps Manifold ownership explicit on failure. It preserves operation order around landings and all material provenance.

Uncalibrated node/WASM diagnostics compare the original and batched implementation on complete 216-stroke plans at yaw 0 and pi/4, and with 64 unrelated sectors containing 96 old cuts each. Both versions accept the same 214 physical cuts and reject two air-only strokes; removed volumes remain equal (65.30687398770897 / 65.31022731231292 cubic metres for the two orientations), no physical items are awarded, and distant records/counters remain exact. The test clears kernel caches after a JSON save/reload at stroke 108.

Representative cold maxima decreased from 440/670/427 ms to 318/496/312 ms in those diagnostic runs. The unrelated-sector run's total and p95 did not improve. These captures were host-concurrent, not calibrated measurements or a physical iPad benchmark. Cold geometry stalls remain; this report does not certify their elimination. Source/operation replay is authoritative immediately; existing falling-terrain animation visualizes the conserved transition rather than tweening collision surfaces through unsupported shapes.

Artifacts are outside the commit under `/tmp/terraform-terrain-boundary-audit/`: `baseline/`, `batched/`, `stress-baseline.log`, `stress-batched.log`. Failed and superseded browser/test runs remain separate from final qualification.

## Regression and visual evidence

Qualification is in progress. Current combined-source types pass. The focused final terrain/geology/ore/survey/shipping run passes 98 tests with two existing skips. The remaining anchor, resource lifecycle and interior fixtures pass after moving their synthetic coordinates out of newly active polar rows.

Full ESLint reports 25 errors; all 25 exact error-bearing code lines already occur in the local-main baseline (`lint-baseline-comparison.json`). They include existing empty test stubs and existing UI rules, not newly introduced lint errors. Final browser, publisher-unit and served-revision results will be recorded before handoff.

The regression suite includes funded legacy saves (41 finite reserves and 11 caves), idempotent registration/reload, rejected invalid metadata, discovery without replenishment, registered cylinder orientation, north/south gravity and root-loss through old air, indexed-triangle contact, offscreen network distances, asynchronous fractional spawn guards and 100 neighboring rim rebuilds.

The dedicated browser suite is `playwright.terrain-boundary.config.ts`: desktop 1280×800 and touch-emulated 1024×768. It covers hand/shovel collection inside patches and at a four-patch corner, full-pack refusal/recovery, actual hotbar taps, powered backhoe cycles, deep saved benches, terrain settlement, material joins, raster↔cap caves/finite ore and walking through both poles followed by save/reload.

Engineering fixtures seed terrain/geometry/tool or old-save state explicitly. Subsequent interaction, rendering, collision and durable save checks use the game. Fixture captures are not a new-save paid progression claim. Camera inspection and flat RAW test terrain are identified in the individual tests. Emulated touch is not a physical Safari/iPad certification. Independent review is scoped to these changed controls and terrain visuals.

The R3 desktop corner attempt retained its two successful physical cuts but hit the previous five-minute overall fixture limit during the actual IndexedDB export, before reload. It remains a failed attempt. The R4 functional suite declares a ten-minute scenario budget for the full setup/mode correction/four-patch export/travel/reload sequence; geometry, input, conservation and reload assertions are unchanged. This is not a relaxed frame-rate or stall acceptance threshold. R3 and R4 source/artifacts are recorded separately.

R5 combines the current production-goal/tracked-drill work from local main and the separately Ready humanoid collection feature (`0ed19ba`). Native bare-hand scooping awaits the same rendered Scoop contact, uses physical hand reach and shared cadence, and holds its provider pending through the durable result. Duplicate, canceled, switched-tool and full-during-contact cases cannot deform or award twice. Registered veins now feed the tracked rig's actual native stroke plan in either cap; original spending remains unchanged. A 72-pass focused combined run (two existing skips) covers these changes. R5 types pass; compiled rendering qualification is pending. The R3 interior desktop/touch passes and corner failures remain attributed to their earlier artifact, not relabeled as R5 results.
