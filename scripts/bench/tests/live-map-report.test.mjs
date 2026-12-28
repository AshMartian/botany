import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planLiveMapTrials,
  summarizeLiveMapCapture,
  liveMapComparison,
  LIVE_MAP_PROTOCOL,
} from '../live-map-report.mjs';

test('plans all 30 trials including a developed colony and reverses build order without removing repeats', () => {
  const rows = planLiveMapTrials();
  assert.equal(rows.length, 30);
  assert.equal(new Set(rows.map((row) => row.id)).size, 30);
  assert.deepEqual(
    rows.slice(0, 6).map((row) => row.artifact),
    ['control', 'candidate', 'candidate', 'control', 'control', 'candidate']
  );
});
test('keeps cold, dwell and input phases separate', () => {
  const result = summarizeLiveMapCapture({
    phases: { dwell: { start: 100, end: 5100, inputs: [] } },
    frames: [
      { phase: 'cold-globe', ms: 280 },
      { phase: 'dwell', ms: 16 },
      { phase: 'dwell', ms: 32 },
    ],
    tasks: [
      { at: 50, ms: 280 },
      { at: 200, ms: 65 },
    ],
  });
  assert.equal(result.dwell.frameMs.max, 32);
  assert.equal(result.dwell.longTasks, 1);
  assert.equal(result.dwell.durationMs, 5000);
});
const validRows = () =>
  planLiveMapTrials().map((row) => ({
    ...row,
    complete: true,
    quietConfirmed: true,
    errors: [],
    reference: { valid: true, unthrottledScore: 4000 },
    verification: { valid: true },
    renderer: { kind: 'hardware' },
    metrics: Object.fromEntries(
      Object.entries(LIVE_MAP_PROTOCOL.phases).map(([p, ms]) => [
        p,
        { durationMs: ms, expectedDurationMs: ms, frameMs: { count: 20, p95: 16.7, max: 33.4 } },
      ])
    ),
  }));
test('comparison rejects missing, duplicate, drifting, software and unconfirmed trials', () => {
  assert.equal(liveMapComparison(validRows()).comparable, true);
  const missing = validRows();
  missing.pop();
  assert.equal(liveMapComparison(missing).comparable, false);
  const bad = validRows();
  bad[0].renderer.kind = 'software';
  bad[1].quietConfirmed = false;
  bad[2].metrics.dwell.durationMs = 7000;
  assert.equal(liveMapComparison(bad).comparable, false);
  const drift = validRows();
  for (const r of drift) if (r.artifact === 'candidate') r.reference.unthrottledScore = 3500;
  assert.equal(liveMapComparison(drift).comparable, false);
  const missingPhase = validRows();
  delete missingPhase[0].metrics.dwell;
  assert.equal(liveMapComparison(missingPhase).comparable, false);
});
test('separates a valid measurement from a real performance regression', () => {
  const rows = validRows();
  for (const row of rows)
    if (row.artifact === 'candidate') row.metrics.dwell.frameMs = { count: 20, p95: 40, max: 300 };
  const report = liveMapComparison(rows);
  assert.equal(report.comparable, true);
  assert.equal(report.performancePass, false);
  assert(report.performanceFindings.length > 0);
});
test('one repeat can never become an accepted comparison or device benchmark', () => {
  const result = liveMapComparison([], { repeats: 1 });
  assert.equal(result.comparable, false);
  assert.equal(result.calibratedToDevice, false);
  assert.equal(result.baselinePromotion, false);
});
