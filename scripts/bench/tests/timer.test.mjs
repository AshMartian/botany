import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleClock, measureTimerQuantum } from '../timer.mjs';
test('clock sampling recognizes quantized ticks without confusing repeated timestamps with zero cost', () => {
  let calls = 0;
  assert.equal(sampleClock(() => Math.floor(calls++ / 5) * 0.1).quantumMs, 0.1);
  assert.equal(sampleClock(() => 1).quantumMs, null);
});
test('unavailable and coarse clocks fail closed', async () => {
  for (const quantumMs of [null, 0, NaN, 1])
    await assert.rejects(
      measureTimerQuantum({ evaluate: async () => ({ quantumMs, samples: 32 }) }),
      /timer/i
    );
  assert.equal(
    (
      await measureTimerQuantum({
        evaluate: async () => ({ quantumMs: 0.1, samples: 32, crossOriginIsolated: false }),
      })
    ).quantumMs,
    0.1
  );
});
