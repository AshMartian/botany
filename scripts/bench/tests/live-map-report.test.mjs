import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planLiveMapTrials,
  summarizeLiveMapCapture,
  liveMapComparison as compare,
  LIVE_MAP_PROTOCOL,
  LIVE_MAP_PHASE_INPUT_COUNTS,
  liveMapWaterPreviewActions,
} from '../live-map-report.mjs';
import { HOST_QUIET_POLICY } from '../host-quiet.mjs';
const quietProof = () => ({
  schema: 'host-quiet-v1',
  valid: true,
  lock: { acquired: true, released: true },
  policy: HOST_QUIET_POLICY,
  preflightCleanSamples: 2,
  findings: [],
  samples: Array.from({ length: 903 }, (_, i) => ({ time: i * 1000, processes: [] })),
  closures: planLiveMapTrials().map((_, i) => ({
    time: 30000 + i * 30000,
    closed: true,
    processes: [],
  })),
});
const liveMapComparison = (rows, options = {}) =>
  compare(rows, { hostQuiet: quietProof(), ...options });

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
function captureFor(step = 1000 / 60, spike = 0) {
  const phases = {},
    frames = [];
  let start = 1000;
  const counts = LIVE_MAP_PHASE_INPUT_COUNTS;
  for (const [name, duration] of Object.entries(LIVE_MAP_PROTOCOL.phases)) {
    const end = start + duration;
    phases[name] = {
      start,
      end,
      inputs: Array.from({ length: counts[name] }, (_, index) => ({
        index,
        lateMs: 0,
        dispatchMs: 0,
      })),
    };
    let at = start,
      first = true;
    while (at + (first && spike ? spike : step) <= end) {
      const ms = first && spike ? spike : step;
      at += ms;
      frames.push({ phase: name, at, ms });
      first = false;
    }
    start = end;
  }
  return { phases, frames, tasks: [] };
}
const validRows = () =>
  planLiveMapTrials().map((row, index) => {
    const capture = captureFor();
    return {
      ...row,
      complete: true,
      quietConfirmed: true,
      hostWindow: { start: 2000 + index * 30000, end: 31000 + index * 30000 },
      cleanup: {
        contextClosed: true,
        browserClosed: true,
        processesClosed: true,
        serverClosed: true,
        processesClosedAt: 30000 + index * 30000,
      },
      errors: [],
      reference: { valid: true, unthrottledScore: 4000 },
      verification: { valid: true },
      renderer: { kind: 'hardware' },
      capture,
      metrics: summarizeLiveMapCapture(capture),
    };
  });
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
    if (row.artifact === 'candidate') {
      row.capture = captureFor(40, 300);
      row.metrics = summarizeLiveMapCapture(row.capture);
    }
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
test('comparison requires continuous host proof, clean samples and coverage of every trial', () => {
  assert.equal(compare(validRows()).comparable, false);
  for (const change of [
    { valid: false },
    { findings: ['EXTERNAL_JOB'] },
    { lock: { acquired: true, released: false } },
    { samples: [] },
    {
      samples: [
        { time: 0, processes: [] },
        { time: 1000, processes: [] },
        { time: 5000, processes: [] },
      ],
    },
    {
      samples: [
        { time: 0, processes: [] },
        { time: 1000, processes: [] },
        { time: 2000, processes: [{ pid: 42, kind: 'test', cpuPercent: 1 }] },
      ],
    },
  ]) {
    const result = compare(validRows(), { hostQuiet: { ...quietProof(), ...change } });
    assert.equal(result.comparable, false);
    assert.equal(result.performancePass, false);
  }
  const uncovered = validRows();
  uncovered[0].hostWindow.end = 3000;
  assert.equal(liveMapComparison(uncovered).comparable, false);
  const absent = validRows();
  delete absent[0].hostWindow;
  assert.equal(liveMapComparison(absent).comparable, false);
});
test('rejects relabelled workload fields, reordered trials and caller-redefined plans', () => {
  for (const [key, value] of [
    ['artifact', 'candidate'],
    ['scenario', 'developed'],
    ['rate', 9],
    ['repeat', 5],
    ['profile', { ...LIVE_MAP_PROTOCOL.profiles[0], viewport: { width: 999, height: 800 } }],
  ]) {
    const rows = validRows();
    rows[0][key] = value;
    const result = liveMapComparison(rows);
    assert.equal(result.comparable, false);
    assert(result.findings.some((message) => message.includes('planned workload')));
  }
  const reversed = validRows();
  [reversed[0], reversed[1]] = [reversed[1], reversed[0]];
  assert.equal(liveMapComparison(reversed).comparable, false);
  const plan = planLiveMapTrials();
  plan[0] = { ...plan[0], artifact: 'candidate' };
  assert.equal(liveMapComparison(validRows(), { planned: plan }).comparable, false);
});
test('rejects overlapping800ms windows even with apparently valid clean-host and closure proof', () => {
  const rows = validRows(),
    proof = quietProof();
  proof.samples.splice(2, 0, { time: 1500, processes: [] });
  proof.closures = rows.map(() => ({ time: 1500, closed: true, processes: [] }));
  for (const row of rows) {
    row.hostWindow = { start: 1100, end: 1900 };
    row.cleanup.processesClosedAt = 1500;
  }
  const result = compare(rows, { hostQuiet: proof });
  assert.equal(result.comparable, false);
  assert(result.findings.some((message) => message.includes('capture/window')));
  const overlap = validRows(),
    overlapProof = quietProof();
  for (const row of overlap) {
    row.hostWindow = { start: 2000, end: 31000 };
    row.cleanup.processesClosedAt = 30000;
  }
  overlapProof.closures = rows.map(() => ({ time: 30000, closed: true, processes: [] }));
  assert.equal(compare(overlap, { hostQuiet: overlapProof }).comparable, false);
});
test('requires raw phase chronology and frame summaries to agree with the available host window', () => {
  for (const mutate of [
    (row) => {
      delete row.capture;
    },
    (row) => {
      row.capture.phases.dwell.end += 1;
    },
    (row) => {
      row.metrics.dwell.frameMs.max += 1;
    },
    (row) => {
      row.capture.phases.pan.inputs.pop();
    },
    (row) => {
      row.capture.phases['water-preview'].inputs.pop();
    },
    (row) => {
      row.capture.frames.push(null);
    },
    (row) => {
      const phase = row.capture.phases['zoom-roundtrip'];
      phase.start += 100000;
      phase.end += 100000;
      for (const frame of row.capture.frames)
        if (frame.phase === 'zoom-roundtrip') frame.at += 100000;
    },
  ]) {
    const rows = validRows();
    mutate(rows[0]);
    assert.equal(liveMapComparison(rows).comparable, false);
  }
});
test('a success flag cannot hide failed or missing trial cleanup/process closure evidence', () => {
  for (const mutate of [
    (row) => {
      delete row.cleanup;
    },
    (row) => {
      row.cleanup.browserClosed = false;
    },
    (row) => {
      row.cleanup.browserClosed = 'false';
    },
    (row) => {
      row.cleanup.processesClosed = false;
    },
  ]) {
    const rows = validRows();
    mutate(rows[0]);
    assert.equal(liveMapComparison(rows).comparable, false);
  }
  const proof = quietProof();
  proof.closures[0].closed = false;
  assert.equal(compare(validRows(), { hostQuiet: proof }).comparable, false);
});
test('allows the first RAF timestamp to precede the phase task by less than its own frame interval', () => {
  const rows = validRows();
  for (const row of rows)
    for (const frame of row.capture.frames) if (frame.phase === 'cold-globe') frame.at -= 18;
  assert.equal(liveMapComparison(rows).comparable, true);
});
test('actual runner water recipe performs check, click and six keys in order and declares eight inputs', async () => {
  const calls = [];
  const actions = liveMapWaterPreviewActions(
    { check: async () => calls.push('check') },
    { click: async () => calls.push('click'), press: async (key) => calls.push(key) }
  );
  assert.equal(actions.length, 8);
  assert.equal(LIVE_MAP_PHASE_INPUT_COUNTS['water-preview'], actions.length);
  for (const action of actions) await action();
  assert.deepEqual(calls, ['check', 'click', ...Array(6).fill('ArrowRight')]);
});
