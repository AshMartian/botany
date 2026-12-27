import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareBenchmarks, summarizeCase } from '../compare.mjs';

const metrics = {
  frameP50Ms: 100,
  frameP95Ms: 200,
  cpuP95Ms: 50,
  cameraAvgMs: 1,
  interactionAvgMs: 2,
  drawCalls: 100,
  triangles: 100000,
  loadMs: 1000,
};
const compatibility = {
  host: { id: 'bench-host-1', platform: 'linux', arch: 'x64' },
  browser: { name: 'chromium', version: '131.0' },
  renderer: 'ANGLE hardware fixture',
  profiles: { low: { width: 1180, height: 820, scale: 1.5, cpuTarget: 150 } },
  protocol: { warmupMs: 3000, captureMs: 10000, cache: 'fresh-context' },
  seed: 42,
  fixtureVersion: 'base-v1',
};
function trial(values = {}) {
  return {
    status: 'passed',
    metrics: { ...metrics, ...values },
    checks: [{ name: 'fixture-ready', passed: true }],
  };
}
function dataset(values = [100, 100, 100]) {
  return {
    schemaVersion: 1,
    suiteVersion: 'terraform-bench-v1',
    compatibility: structuredClone(compatibility),
    cases: [{ id: 'surface-low', trials: values.map((frameP50Ms) => trial({ frameP50Ms })) }],
  };
}
function copy(value) {
  return structuredClone(value);
}

test('summaries compute repeated medians and median absolute deviation without changing input', () => {
  const trials = [
    trial({ frameP50Ms: 98 }),
    trial({ frameP50Ms: 102 }),
    trial({ frameP50Ms: 100 }),
  ];
  const original = copy(trials);
  const summary = summarizeCase(trials);
  assert.equal(summary.metrics.frameP50Ms.median, 100);
  assert.equal(summary.metrics.frameP50Ms.mad, 2);
  assert.equal(summary.passedTrials, 3);
  assert.deepEqual(trials, original);
});

test('identical valid captures pass and build/URL/timestamps are not compatibility', () => {
  const baseline = dataset();
  const candidate = dataset();
  baseline.build = 'old';
  candidate.build = 'new';
  baseline.url = 'http://old';
  candidate.url = 'http://new';
  baseline.capturedAt = 'yesterday';
  candidate.capturedAt = 'today';
  assert.equal(compareBenchmarks(baseline, candidate).status, 'pass');
  assert.equal(compareBenchmarks(baseline, candidate).exitCode, 0);
});

test('canonical object-key order does not change compatibility', () => {
  const baseline = dataset();
  const candidate = dataset();
  candidate.compatibility.host = { arch: 'x64', platform: 'linux', id: 'bench-host-1' };
  assert.equal(compareBenchmarks(baseline, candidate).status, 'pass');
});

test('a repeatable fifteen-percent-plus slowdown is a regression', () => {
  const report = compareBenchmarks(dataset([99, 100, 101]), dataset([115, 116, 117]));
  assert.equal(report.status, 'regression');
  assert.equal(report.exitCode, 1);
  assert.ok(
    report.findings.some(
      (finding) => finding.code === 'metric-regression' && finding.metric === 'frameP50Ms'
    )
  );
  assert.equal(report.cases[0].metrics.frameP50Ms.baselineMedian, 100);
  assert.equal(report.cases[0].metrics.frameP50Ms.candidateMedian, 116);
});

test('absolute and relative floors are both required and configurable', () => {
  const candidate = dataset([115, 115, 115]);
  assert.equal(
    compareBenchmarks(dataset(), candidate, {
      metrics: { frameP50Ms: { relative: 0.1, absolute: 20 } },
    }).status,
    'pass'
  );
  assert.equal(
    compareBenchmarks(dataset(), candidate, {
      metrics: { frameP50Ms: { relative: 0.1, absolute: 2 } },
    }).status,
    'regression'
  );
});

for (const key of [
  'host',
  'browser',
  'renderer',
  'profiles',
  'protocol',
  'seed',
  'fixtureVersion',
]) {
  test(`mixed ${key} fingerprints are incompatible`, () => {
    const candidate = dataset();
    candidate.compatibility[key] = { changed: true };
    const report = compareBenchmarks(dataset(), candidate);
    assert.equal(report.status, 'incompatible');
    assert.equal(report.exitCode, 2);
  });
}

test('missing host identity is invalid even if both fingerprints omit it', () => {
  const baseline = dataset();
  const candidate = dataset();
  delete baseline.compatibility.host;
  delete candidate.compatibility.host;
  assert.equal(compareBenchmarks(baseline, candidate).status, 'invalid');
});

test('noisy baseline or candidate is invalid, not silently accepted', () => {
  assert.equal(compareBenchmarks(dataset(), dataset([60, 100, 150])).status, 'invalid');
  assert.equal(compareBenchmarks(dataset([60, 100, 150]), dataset()).status, 'invalid');
});

test('a slowdown over policy limits but inside observed noise is invalid, not pass', () => {
  const report = compareBenchmarks(dataset([95, 100, 105]), dataset([110, 116, 122]));
  assert.equal(report.status, 'invalid');
  assert.ok(report.findings.some((finding) => finding.code === 'ambiguous-regression'));
});

for (const value of [null, undefined, NaN, Infinity, -1, '100']) {
  test(`missing or invalid required metric ${String(value)} is never treated as zero`, () => {
    const candidate = dataset();
    candidate.cases[0].trials[1].metrics.cpuP95Ms = value;
    assert.equal(compareBenchmarks(dataset(), candidate).status, 'invalid');
  });
}

test('a missing metric on one otherwise passed trial invalidates the comparison', () => {
  const candidate = dataset();
  delete candidate.cases[0].trials[2].metrics.cameraAvgMs;
  assert.equal(compareBenchmarks(dataset(), candidate).status, 'invalid');
});

test('unsupported metrics require explicit scope applicability, never implicit dropping', () => {
  const baseline = dataset();
  const candidate = dataset();
  for (const report of [baseline, candidate])
    for (const current of report.cases[0].trials) current.metrics.cameraAvgMs = null;
  assert.equal(compareBenchmarks(baseline, candidate).status, 'invalid');
  const requiredMetrics = Object.keys(metrics).filter((metric) => metric !== 'cameraAvgMs');
  assert.equal(
    compareBenchmarks(baseline, candidate, { cases: { 'surface-low': { requiredMetrics } } })
      .status,
    'pass'
  );
});

test('insufficient trials cannot establish a passing baseline', () => {
  assert.equal(compareBenchmarks(dataset([100, 100]), dataset()).status, 'invalid');
  assert.equal(compareBenchmarks(dataset(), dataset([100, 100])).status, 'invalid');
  assert.equal(compareBenchmarks(dataset(), dataset(), { minTrials: 5 }).status, 'invalid');
});

test('a failed QA check fails regardless of fast frame metrics', () => {
  const candidate = dataset([10, 10, 10]);
  candidate.cases[0].trials[0].checks[0].passed = false;
  const report = compareBenchmarks(dataset(), candidate);
  assert.equal(report.status, 'regression');
  assert.equal(report.exitCode, 1);
  assert.ok(report.findings.some((finding) => finding.code === 'qa-failed'));
});

test('a failed trial is not discarded to retain only passing measurements', () => {
  const candidate = dataset();
  candidate.cases[0].trials.push({ status: 'failed', metrics: {}, checks: [] });
  assert.equal(compareBenchmarks(dataset(), candidate).status, 'regression');
});

test('invalid measurements, missing QA evidence, and a bad baseline cannot pass', () => {
  const candidate = dataset();
  candidate.cases[0].trials[0].status = 'invalid';
  assert.equal(compareBenchmarks(dataset(), candidate).status, 'invalid');
  const missingChecks = dataset();
  delete missingChecks.cases[0].trials[0].checks;
  assert.equal(compareBenchmarks(dataset(), missingChecks).status, 'invalid');
  const badBaseline = dataset();
  badBaseline.cases[0].trials[0].checks[0].passed = false;
  assert.equal(compareBenchmarks(badBaseline, dataset()).status, 'invalid');
});

test('missing baseline, mismatched suite, duplicate cases and missing cases fail closed', () => {
  assert.equal(compareBenchmarks(undefined, dataset()).status, 'invalid');
  const otherSuite = dataset();
  otherSuite.suiteVersion = 'terraform-bench-v2';
  assert.equal(compareBenchmarks(dataset(), otherSuite).status, 'incompatible');
  const duplicate = dataset();
  duplicate.cases.push(copy(duplicate.cases[0]));
  assert.equal(compareBenchmarks(dataset(), duplicate).status, 'invalid');
  const missing = dataset();
  missing.cases = [];
  assert.notEqual(compareBenchmarks(dataset(), missing).status, 'pass');
});

test('zero baselines use an absolute floor without NaN or Infinity deltas', () => {
  const baseline = dataset();
  const candidate = dataset();
  for (const current of baseline.cases[0].trials) current.metrics.cameraAvgMs = 0;
  for (const current of candidate.cases[0].trials) current.metrics.cameraAvgMs = 0.3;
  const report = compareBenchmarks(baseline, candidate);
  assert.equal(report.status, 'regression');
  assert.equal(report.cases[0].metrics.cameraAvgMs.relativeDelta, null);
});

test('invalid policies do not weaken gates silently', () => {
  assert.equal(compareBenchmarks(dataset(), dataset(), { minTrials: 0 }).status, 'invalid');
  assert.equal(
    compareBenchmarks(dataset(), dataset(), { metrics: { frameP50Ms: { relative: -1 } } }).status,
    'invalid'
  );
  assert.equal(compareBenchmarks(dataset(), dataset(), { requiredMetrics: [] }).status, 'invalid');
});
