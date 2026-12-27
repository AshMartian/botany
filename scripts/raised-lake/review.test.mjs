import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { makePlan, reviewReports, reviewFiles, PROFILE_CONFIGS } from './review.mjs';

const ASSET = 'a'.repeat(64),
  HARNESS = 'b'.repeat(64),
  RENDERER = 'ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3060, OpenGL ES 3.2)';
const copy = (x) => structuredClone(x);
const stats = (time = 0) => ({
  initialVolume: 1000,
  volume: 1000,
  volumeError: 0,
  maxDepth: 5,
  time,
});
const state = (time = 0) => ({
  stats: stats(time),
  nonfinite: false,
  negativeCells: 0,
  wetCells: 500,
  paused: true,
});
function trial(profile, rate, repeat) {
  return {
    profile: { name: profile, ...copy(PROFILE_CONFIGS[profile]) },
    cpuRate: rate,
    repeat,
    status: 'captured',
    errors: [],
    renderer: { classification: 'hardware', unmaskedRenderer: RENDERER },
    initial: state(),
    afterDig: state(),
    final: state(80),
    summary: { finiteNonnegativeDepth: true, simSeconds: 80 },
    raw: {
      frames: [
        { at: 1000, ms: 16.7, phase: 'dig' },
        { at: 2000, ms: 16.7, phase: 'running' },
        { at: 2100, ms: 16.7, phase: 'running' },
      ],
      samples: [
        {
          at: 2000,
          phase: 'running',
          view: { fps: 30 },
          workerMs: 2,
          diagnostics: { workerErrors: 0 },
          stats: stats(40),
        },
        {
          at: 2500,
          phase: 'running',
          view: { fps: 28 },
          workerMs: 3,
          diagnostics: { workerErrors: 0 },
          stats: stats(80),
        },
      ],
    },
  };
}
function report(profile, rate, repeats = 3) {
  return {
    completed: '2026-12-27T00:01:00.000Z',
    profileSelection: { selected: [profile], repeats },
    seconds: 20,
    rate,
    diagnosticMode: 'normal',
    ownedGpuPressure: false,
    browser: 'Chrome/158.0.8127.88',
    target: { entrySha256: ASSET },
    harness: { sourceScriptSHA256: HARNESS },
    trials: Array.from({ length: repeats }, (_, i) => trial(profile, rate, i + 1)),
  };
}
const source = (r, name = 'fixture.json') => ({ path: name, report: r });
const normalSources = () =>
  Object.keys(PROFILE_CONFIGS).flatMap((p) =>
    [1, 4.2].map((r) => source(report(p, r), `${p}-${r}.json`))
  );
const onePlan = (rate = 1, options = {}) =>
  makePlan({
    kind: 'supplemental',
    profiles: ['tablet-touch'],
    rates: [rate],
    repeats: 1,
    ...options,
  });
const codes = (r) => r.issues.map((x) => x.code);

test('default complete plan requires18 rows and passes hand-checked valid metrics without baseline promotion', () => {
  const plan = makePlan(),
    result = reviewReports(normalSources(), plan);
  assert.equal(plan.expectedRows, 18);
  assert.equal(result.observedRows, 18);
  assert.equal(result.capturedRows, 18);
  assert.equal(result.pass, true);
  assert.equal(result.rows[0].meanRunningRecentRenderFPS, 29);
  assert.equal(result.rows[0].simProgressSeconds, 80);
  assert.equal(result.rows[0].maxWaterResidualM3, 0);
  assert.equal(result.baselinePromotion, false);
  assert.equal(result.calibrated, false);
});
test('normal partial selection is rejected; supplemental tablet3/rate4.2 is explicit', () => {
  assert.throws(() => makePlan({ profiles: ['tablet-touch'] }), /Normal plan/);
  assert.throws(
    () => makePlan({ kind: 'supplemental', profiles: ['tablet-touch'], rates: [4.2] }),
    /explicitly declare/
  );
  const plan = makePlan({
    kind: 'supplemental',
    profiles: ['tablet-touch'],
    rates: [4.2],
    repeats: 3,
  });
  assert.equal(plan.expectedRows, 3);
  assert.equal(reviewReports([source(report('tablet-touch', 4.2))], plan).pass, true);
});
test('missing reports and missing rows fail instead of shrinking the expected plan', () => {
  const result = reviewReports([], makePlan());
  assert.equal(result.pass, false);
  assert.equal(result.expectedRows, 18);
  assert.equal(result.issues.filter((x) => x.code === 'missing_row').length, 18);
  assert.ok(codes(result).includes('no_reports'));
});
test('invalid JSON and absent files are retained as failures with all expected rows still missing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'lake-review-'));
  try {
    const bad = path.join(dir, 'bad.json');
    await writeFile(bad, '{not json');
    const result = await reviewFiles([bad, path.join(dir, 'missing.json')], onePlan());
    assert.equal(result.pass, false);
    assert.equal(result.reportFiles.length, 2);
    assert.equal(result.issues.filter((x) => x.code === 'invalid_report').length, 2);
    assert.ok(codes(result).includes('missing_row'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test('completion footer and explicit declared profiles/repeats/rates are required', () => {
  for (const mutate of [
    (r) => delete r.completed,
    (r) => delete r.profileSelection,
    (r) => (r.profileSelection.repeats = 2),
    (r) => (r.rate = 4.2),
  ]) {
    const r = report('tablet-touch', 1, 1);
    mutate(r);
    const result = reviewReports([source(r)], onePlan());
    assert.equal(result.pass, false);
    assert.equal(result.observedRows, 1);
  }
});
test('an invalid trial is retained, and a duplicate valid row cannot replace it', () => {
  const r = report('tablet-touch', 1, 1);
  r.trials[0].status = 'invalid';
  r.trials[0].failure = 'retained timeout';
  r.trials.push(trial('tablet-touch', 1, 1));
  const result = reviewReports([source(r)], onePlan());
  assert.equal(result.pass, false);
  assert.equal(result.observedRows, 2);
  assert.equal(result.rows[0].status, 'invalid');
  assert.ok(codes(result).includes('invalid_trial'));
  assert.ok(codes(result).includes('duplicate_row'));
});
test('283.3ms running stall is retained and exact250ms threshold fails', () => {
  for (const [gap, pass] of [
    [249.99, true],
    [250, false],
    [283.3, false],
  ]) {
    const r = report('tablet-touch', 4.2, 1);
    r.trials[0].raw.frames[1].ms = gap;
    const result = reviewReports([source(r)], onePlan(4.2));
    assert.equal(result.pass, pass);
    assert.equal(result.rows[0].maxRunningGapMs, gap);
    assert.equal(result.rows[0].running250msGapCount, pass ? 0 : 1);
  }
});
test('native27FPS floor is inclusive; low26.95 fails, slowdown cadence is reported without inventing native floor', () => {
  for (const [rate, fps, pass] of [
    [1, 26.95, false],
    [1, 27, true],
    [4.2, 20, true],
  ]) {
    const r = report('tablet-touch', rate, 1);
    for (const s of r.trials[0].raw.samples) s.view.fps = fps;
    const result = reviewReports([source(r)], onePlan(rate));
    assert.equal(result.pass, pass);
    assert.equal(result.rows[0].meanRunningRecentRenderFPS, fps);
  }
});
test('nonfinite or missing required metrics cannot be filtered into a pass', () => {
  const mutations = [
    (t) => (t.raw.samples[0].view.fps = NaN),
    (t) => (t.raw.samples[0].stats.volumeError = Infinity),
    (t) => (t.raw.frames[0].ms = null),
    (t) => delete t.final.stats.maxDepth,
    (t) => (t.raw.samples[0].workerMs = NaN),
  ];
  for (const mutate of mutations) {
    const r = report('tablet-touch', 1, 1);
    mutate(r.trials[0]);
    const result = reviewReports([source(r)], onePlan());
    assert.equal(result.pass, false);
    assert.ok(codes(result).includes('invalid_metric'));
  }
});
test('finite nonnegative depth and conservative inventory are independent requirements', () => {
  for (const mutate of [
    (t) => (t.final.negativeCells = 1),
    (t) => (t.final.nonfinite = true),
    (t) => (t.final.stats.volume = 1000.000002),
    (t) => (t.raw.samples[0].stats.initialVolume = 1001),
  ]) {
    const r = report('tablet-touch', 1, 1);
    mutate(r.trials[0]);
    assert.equal(reviewReports([source(r)], onePlan()).pass, false);
  }
  const r = report('tablet-touch', 1, 1);
  r.trials[0].final.stats.volumeError = 1e-6;
  assert.equal(reviewReports([source(r)], onePlan()).pass, true);
  r.trials[0].final.stats.volumeError = 1.0001e-6;
  assert.ok(codes(reviewReports([source(r)], onePlan())).includes('conservation_failure'));
});
test('page errors fail even when all metrics are valid', () => {
  const r = report('tablet-touch', 1, 1);
  r.trials[0].errors.push({ kind: 'pageerror', message: 'retained failure' });
  const result = reviewReports([source(r)], onePlan());
  assert.equal(result.pass, false);
  assert.ok(codes(result).includes('capture_error'));
});
test('mixed actual renderers are not pooled or hidden by expected renderer flags', () => {
  const plan = makePlan({
    kind: 'supplemental',
    profiles: ['desktop', 'tablet-touch'],
    rates: [1],
    repeats: 1,
  });
  const a = report('desktop', 1, 1),
    b = report('tablet-touch', 1, 1);
  b.trials[0].renderer = { classification: 'software', unmaskedRenderer: 'ANGLE SwiftShader' };
  const result = reviewReports([source(a, 'hardware.json'), source(b, 'software.json')], plan);
  assert.equal(result.pass, false);
  assert.equal(result.rows.length, 2);
  assert.equal(result.actualRenderers.length, 2);
  assert.ok(codes(result).includes('mixed_renderers'));
  assert.ok(codes(result).includes('renderer_expectation_mismatch'));
});
test('artifact/harness identity changes and trace-heavy captures cannot pass normal timing review', () => {
  const sources = normalSources();
  sources[1].report.target.entrySha256 = 'c'.repeat(64);
  sources[2].report.harness.sourceScriptSHA256 = 'd'.repeat(64);
  sources[3].report.diagnosticMode = 'trace';
  const result = reviewReports(sources, makePlan());
  assert.equal(result.pass, false);
  assert.ok(codes(result).includes('mixed_artifacts'));
  assert.ok(codes(result).includes('mixed_harnesses'));
  assert.ok(codes(result).includes('intrusive_or_unknown_mode'));
});
test('GPU-input verification is separate: unsupported timing never becomes a measured load pass', () => {
  const plan = onePlan(1, { kind: 'gpu-pressure' }),
    r = report('tablet-touch', 1, 1);
  r.ownedGpuPressure = true;
  r.trials[0].gpuPressure = {
    gpuTimerSupported: false,
    passes: [{ gpuMs: null }],
    disjointSamples: 0,
    errors: [],
    terminated: true,
    targetGpuMs: null,
    labVisibility: [{ hidden: false }],
  };
  r.trials[0].errors = [{ kind: 'gpuPressureInputUnverified', message: 'timer unavailable' }];
  const result = reviewReports([source(r)], plan);
  assert.equal(result.metricsPass, true);
  assert.equal(result.gpuInputPass, false);
  assert.equal(result.pass, false);
  assert.equal(result.rows[0].gpuInput.measured, false);
  assert.ok(codes(result).includes('gpu_input_unverified'));
});
test('GPU stress input requires resolved non-disjoint target timing and visible lab, independently of rendering thresholds', () => {
  const plan = onePlan(1, { kind: 'gpu-pressure' });
  const valid = report('tablet-touch', 1, 1);
  valid.ownedGpuPressure = true;
  valid.trials[0].gpuPressure = {
    gpuTimerSupported: true,
    passes: [{ gpuMs: 7 }, { gpuMs: 8 }, { gpuMs: 9 }],
    disjointSamples: 0,
    errors: [],
    terminated: true,
    targetGpuMs: 8,
    labVisibility: [{ hidden: false }],
  };
  assert.equal(reviewReports([source(valid)], plan).pass, true);
  for (const mutate of [
    (g) => (g.disjointSamples = 1),
    (g) => (g.passes = [{ gpuMs: 1 }]),
    (g) => g.labVisibility.push({ hidden: true }),
    (g) => (g.terminated = false),
    (g) => (g.passes[1].gpuMs = Infinity),
  ]) {
    const r = copy(valid);
    mutate(r.trials[0].gpuPressure);
    const result = reviewReports([source(r)], plan);
    assert.equal(result.metricsPass, true);
    assert.equal(result.gpuInputPass, false);
    assert.equal(result.pass, false);
  }
});

test('explicit frozen archive identity detects helper changes even when main harness SHA is unchanged', () => {
  const expected = 'e'.repeat(64),
    r = report('tablet-touch', 1, 1);
  const plan = onePlan(1, { archiveSHA256: expected });
  assert.equal(reviewReports([source(r)], plan).pass, false);
  r.harness.archiveManifestSHA256 = expected;
  assert.equal(reviewReports([source(r)], plan).pass, true);
  r.harness.archiveManifestSHA256 = 'f'.repeat(64);
  const result = reviewReports([source(r)], plan);
  assert.equal(result.pass, false);
  assert.ok(codes(result).includes('archive_identity_mismatch'));
});

test('finite rollback state cannot hide a worker error or missing worker status', () => {
  for (const mutate of [
    (t) => (t.raw.samples[0].diagnostics.workerErrors = 1),
    (t) => delete t.raw.samples[0].diagnostics.workerErrors,
    (t) => (t.raw.samples[0].diagnostics.workerErrors = NaN),
  ]) {
    const r = report('tablet-touch', 1, 1);
    mutate(r.trials[0]);
    const result = reviewReports([source(r)], onePlan());
    assert.equal(result.pass, false);
    assert.ok(
      result.issues.some((x) => x.code === 'worker_error' || x.metric?.includes('workerErrors'))
    );
  }
});

test('a frozen worker with finite water and healthy render cadence cannot pass', () => {
  const r = report('tablet-touch', 1, 1);
  r.trials[0].final.stats.time = 0;
  r.trials[0].summary.simSeconds = 0;
  const result = reviewReports([source(r)], onePlan());
  assert.equal(result.pass, false);
  assert.ok(codes(result).includes('simulation_not_advanced'));
});

test('declared simulation progress is required and must agree within1e-6 seconds', () => {
  for (const [value, pass] of [
    [undefined, false],
    [NaN, false],
    [0, false],
    [79.5, false],
    [80 + 1e-7, true],
    [80 + 1e-5, false],
  ]) {
    const r = report('tablet-touch', 1, 1);
    r.trials[0].summary.simSeconds = value;
    const result = reviewReports([source(r)], onePlan());
    assert.equal(result.pass, pass, `progress=${value}`);
  }
});
