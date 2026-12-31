# Excavation update latency

This follow-up targets the delay between an accepted Bore and the updated cave
being drawn. The earlier worker and shader fixes remain in place. The solid
subtraction, support/settlement, collision surface, saved cuts, ore and depletion
accounting are unchanged.

## What was expensive

The compiled public game was profiled with the existing flat-raster, owned-auger
engineering fixture on desktop and touch. Separately, the actual kernel/view
functions were exercised against a four-sector dense pit and a sixteen-sector
spread workface, three trials each. Old histories are identical across the CPU
comparison. These are prepared fixtures, not funded fresh-save strategy claims.

In the stress cases, the cut itself was much cheaper than presentation. Repeated
updates rebuilt AO and spoil for distant, unchanged sectors. Lighting repeatedly
projected the same triangles, and spoil constructed its own second triangle
index. Very long Boolean mouth edges could also produce excessively long banks
and support probes. Reducing physical cutter resolution would change persisted
geometry while attacking the cheaper stage; no new cutter/save format was added.

## Changes

- A five-metre dependency halo selects sectors whose normals/lighting/spoil may
  change. One further halo supplies read-only context, including adjacent cave
  roofs. Distant sectors do not need to cross the worker boundary or receive new
  GPU attributes. Streaming, native-normal revision and chart-origin changes still
  refresh the full local workface.
- AO and rim support share a projected-triangle index. Its barycentric transforms
  are computed once per triangle. Exact solid/support queries are checked against
  an exhaustive, independent triangle reference, including cave roofs, seams and
  engine rebasing.
- Visual AO uses a stable 0.9 m representative field, six directions and three
  distances instead of eight directions and four distances. Repeated ray samples
  reuse quarter-metre occupancy columns. This approximation is exclusively for
  shading; collision and spoil support never use it. The job-local column cache
  is bounded at 8,192 entries and is discarded after the job.
- Spoil length is capped even when the Boolean produces a long mouth edge. Its
  complete support-probe footprint stays within two metres of the edge midpoint.
  Support is still checked against the real surface before any bank/rock appears.
- Detail publication retains the same distant rim meshes and owned listeners.
  Updated neighbours are replaced; unloaded parents and scene teardown retire
  their decoration. A 100-publication regression checks this lifecycle.

The halo includes the AO ray, bias, representative displacement and occupancy
column approximation. It also covers the bounded spoil footprint. This keeps the
approximate visual field consistent at sector joins without weakening support.

## Measurement and evidence

The reproducible CPU diagnostic is:

```sh
npx vite-node scripts/qa/terrain-latency-benchmark.ts --incremental=true --out=/tmp/excavation-latency-new.json
```

Run the same script against archived baseline source without `--incremental=true`
for the full-workface comparison. It retains unchanged render buffers as the real
service does. Input and changed-geometry hashes, removed volume, refreshed-sector
counts and nested phase timings are recorded. Do not add nested phase totals.

The browser test records trusted F/pointer-release input to committed state and
after-render updated geometry. Timing starts on the action, after setup and UI
settling; screenshots/readbacks stay outside the capture. Initial touch telemetry
incorrectly watched only click, while the real action commits on pointer release.
That failed QA artifact is retained separately from the corrected baseline replay.

Evidence is outside Git under
`/mnt/sammy/code/Terraform-Together-worktrees/.qa-evidence/excavation-latency/`.
`plan.json` records the hypothesis, owner and scope. Exploratory/concurrent and
interrupted diagnostics are retained, not silently rescored. The long-edge
support-budget probe fails on baseline (11.02 m reach) and passes on the candidate
(1.27 m); it uses the same actual generator and fixture as the unit regression.

## Acceptance and remaining limits

The frozen runtime is draft `533846ee4fff1366db8f2fcc0107e265c1cc9bf4`, based
on local main `9e20d763`. TypeScript, 23 focused regressions and the production
build passed. Compiled acceptance and independent visual review are recorded
below; one QA owner operates all desktop/touch engineering fixtures.

Serial native CPU diagnostics used identical inputs, old histories and retained
buffers, with three trials per case. Changed geometry and removed-volume hashes
match in every comparison. These are shared-host diagnostics, not calibrated
speedup or device FPS claims.

| Fixture | Baseline median (range), ms | Candidate median (range), ms | Sectors refreshed |
| --- | --- | --- | --- |
| Dense four-sector pit | 379.1 (355.7–462.3) | 259.1 (80.8–267.9) | 4 → 4 |
| Spread sixteen-sector workface | 575.0 (506.6–659.2) | 67.0 (47.6–80.5) | 16 → 4 |

Trusted input to an after-render updated mesh on the same AMD WebGL2 host:

| Prepared auger replay | Public baseline first / repeat, ms | Compiled candidate first / repeat, ms |
| --- | --- | --- |
| Balanced desktop | 1845 / 308 | 1308 / 225 |
| Low tablet touch emulation | 1271 / 268 | 982 / 194 |

These individual observations include action acceptance, save/worker scheduling,
shader readiness and publication. They are not distributions or a physical iPad
benchmark. First-use shader finalization remains much slower than a repeat cut.
The original touch click-only instrumentation failure is retained; the table
uses the corrected pointer-release observer for both sides.

The initial compiled suite passed eight cases: first/repeat/corner auger edits,
textures and exact reload; deeper saved caves; unsupported-island settlement;
and patch-seam material continuity, on desktop and touch. The two Terr-C cases
initially failed because their QA fixture imported an unserved source module.
The test now uses the existing guarded compiled `savePreparedBuildings` adapter;
that adapter can append only newly prepared solo fixture sites. The failed
artifacts remain intact. Both corrected compiled Terr-C cases passed, including
separate powered strokes, visible cut/lift/carry/unload, pause/resume and exact
work/stock/depletion reload. Together the ten distinct compiled cases pass.
After merging local main `f3643f17` (Hermes tooling/docs), TypeScript passed
again; no game runtime changed in that merge. Independent read-only visual
review passed the ten bounded paths: no demonstrated new AO grid pattern,
checkerboard, rectangular material join, obvious isolated spike or floating bank.
Deep overhead benches remain dark; this is not night-wayfinding certification.
The compiled entry was `index-B5nNqwlA.js`, SHA-256
`08527ba692cfbea6cbe2894f09d202705be0a760bd1247c9a3f6eab435e6b56e`.
The normal publisher validates the merged release separately; final served
identity and public-host checks are recorded in the release closure below.

A separate build diagnostic found repeated parsing of Babylon's 661 package
side-effect patterns in Vite's resolver. The original production build passed
in 21m30s; no compiler, vendor or dependency change is included here. That
build-time finding does not explain in-game terrain latency.

This host has other active jobs. CPU and input-to-render measurements are
diagnostics, not calibrated FPS or physical iPad certification. Initial loading
of a complete mine, genuinely new shader finalization, GPU uploads, durable saves
and complex support/settlement can still take time. No universal realtime or
freeze-elimination claim follows from this change.

## Release-gate replay

The first normal combined release attempt (`75fad54e`) did not publish: 3,746
unit cases passed, two existing cases were skipped, and three failed. The
biosphere field-play case hit its existing 5s deadline; the 360-unit quarry loop
hit its existing 180s deadline. Both files passed separately with unchanged
limits. The latter uses a stubbed excavation callback and does no terrain mesh
work. All new terrain cases passed in the failed full run.

The machine SDK inspector case reproduced independently. It observed credited
inventory before the asynchronous shared crafting operation had finished, then
raced its one-second DOM poll for the disappearance of “Saving craft…”. The
QA-only repair spies on the real crafting action, awaits its actual returned
promise and asserts success before the unchanged DOM/payment/output checks.
No runtime crafting code or timeout was changed. All ten SDK cases passed after
this correction; the merged TypeScript check passed again. Original failed/full and targeted logs are retained under the
evidence root. Latest main was merged without conflict; terrain runtime bytes
still match the compiled `533846ee` candidate. The publisher must run the full
combined gate again before this feature is accepted as live.

Main then advanced to `924107be`, preserving the qualified colony-light/UI
release and another Hermes documentation update. That release independently
carried the same crafting-promise wait. The publisher correctly refused the
conflicting SDK test in retry `bec1c4c0`; it did not deploy a partial merge.
The worktree resolution keeps the incoming waits in both existing SDK cases
and additionally asserts successful completion in the affected case. All ten
SDK cases and TypeScript passed on this combined source. The five terrain
runtime files remain byte-identical to the visually accepted `533846ee` draft.
