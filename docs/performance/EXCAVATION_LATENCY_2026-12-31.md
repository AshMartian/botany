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

Final regression, rendered validation, timings and publication identity are
recorded below when complete. One QA owner operates desktop and touch engineering
fixtures; independent visual review is separate from running the gameplay.

This host has other active jobs. CPU and input-to-render measurements are
diagnostics, not calibrated FPS or physical iPad certification. Initial loading
of a complete mine, genuinely new shader finalization, GPU uploads, durable saves
and complex support/settlement can still take time. No universal realtime or
freeze-elimination claim follows from this change.
