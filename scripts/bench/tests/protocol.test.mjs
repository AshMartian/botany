import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOptions,
  summarize,
  measurementMetrics,
  absoluteBudgetChecks,
  comparisonPolicy,
} from '../protocol.mjs';
test('protocol refuses malformed settings and implicit baseline acceptance', () => {
  for (const args of [
    ['--seconds', 'NaN'],
    ['--profiles', 'mobile-mid,mobile-mid'],
    ['--seed', '-1'],
    ['--url', 'file:///tmp/a'],
    ['accept-baseline', '--report', 'x.json'],
  ])
    assert.throws(() => parseOptions(args));
});
test('default benchmark requires repeated production runs and stable warmup', () => {
  const o = parseOptions([]);
  assert.equal(o.repeats, 3);
  assert.ok(o.stable >= 2);
  assert.deepEqual(o.scenarios, ['empty', 'starter', 'developed']);
});
test('missing per-frame CPU stays unavailable rather than reporting zero', () => {
  const m = measurementMetrics({ frames: [{ frameMs: 20 }, { frameMs: 40 }], report: {} }, 100);
  assert.equal(m.cpuP95Ms, null);
  assert.equal(m.frameP95Ms, 40);
  assert.equal(m.cameraAvgMs, null);
});
test('absolute FPS gates require a hardware renderer', () => {
  assert.equal(
    absoluteBudgetChecks({ frameP95Ms: 10 }, { rendererKind: 'software', targetFps: 30 })[0].passed,
    false
  );
  assert.equal(
    absoluteBudgetChecks({ frameP95Ms: 34 }, { rendererKind: 'hardware', targetFps: 30 })[0].passed,
    false
  );
});
test('software frame times are informative while CPU and workloads remain gated', () => {
  const p = comparisonPolicy({
    compatibility: { renderer: { kind: 'software' } },
    cases: [{ id: 'mobile-mid/starter/idle' }, { id: 'mobile-mid/starter/survey' }],
  });
  assert.ok(!p.cases['mobile-mid/starter/idle'].requiredMetrics.includes('frameP95Ms'));
  assert.ok(p.cases['mobile-mid/starter/idle'].requiredMetrics.includes('cpuP95Ms'));
  assert.deepEqual(p.cases['mobile-mid/starter/survey'].requiredMetrics, [
    'surveyDrawAvgMs',
    'loadMs',
  ]);
});
test('nearest-rank statistics reject unavailable data', () => {
  assert.equal(summarize([null, undefined, NaN]), null);
  assert.equal(summarize([10, 20, 30]).p95, 30);
});

test('tiny zone noise respects a measured clock tick without changing slowdown budgets', () => {
  const policy = comparisonPolicy({
    compatibility: { browser: { timerQuantumMs: 0.1 }, renderer: { kind: 'hardware' } },
    cases: [{ id: 'mobile-mid/starter/idle' }],
  });
  assert.equal(policy.metrics.cameraAvgMs.noiseAbsolute, 0.1);
  assert.equal(policy.metrics.interactionAvgMs.noiseAbsolute, 0.1);
  assert.ok(policy.cases['mobile-mid/starter/idle'].requiredMetrics.includes('cpuP95Ms'));
  assert.ok(policy.cases['mobile-mid/starter/idle'].requiredMetrics.includes('interactionAvgMs'));
  assert.throws(
    () => comparisonPolicy({ compatibility: { browser: { timerQuantumMs: 1 } }, cases: [] }),
    /clock|timer/i
  );
});

test('clock-aware noise allowance still rejects a material interaction slowdown', async () => {
  const { compareBenchmarks } = await import('../compare.mjs');
  const report = (extra) => ({
    schemaVersion: 1,
    suiteVersion: 'terraform-bench-v1',
    compatibility: {
      host: 'h',
      browser: { timerQuantumMs: 0.1 },
      renderer: { kind: 'hardware' },
      profiles: ['mobile-mid'],
      protocol: { version: 3 },
      seed: 42,
      fixtureVersion: 'v1',
    },
    cases: [
      {
        id: 'mobile-mid/starter/idle',
        trials: [0.35, 0.4, 0.45].map((value) => ({
          status: 'passed',
          metrics: {
            frameP50Ms: 20,
            frameP95Ms: 33,
            cpuP95Ms: 20,
            drawCalls: 41,
            triangles: 120000,
            loadMs: 8000,
            cameraAvgMs: 0.4,
            interactionAvgMs: value + extra,
          },
          checks: [{ name: 'qa', passed: true }],
        })),
      },
    ],
  });
  const baseline = report(0),
    candidate = report(0.4);
  assert.equal(compareBenchmarks(baseline, baseline, comparisonPolicy(baseline)).status, 'pass');
  assert.equal(
    compareBenchmarks(baseline, candidate, comparisonPolicy(baseline)).status,
    'regression'
  );
});
