import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calibrateCpu,
  verifyCpuCalibration,
  CPU_PROFILES,
  CALIBRATION_SOURCE,
} from '../calibration.mjs';

function fakeHost({ score = 4000, value, url = 'about:blank' } = {}) {
  const state = { rate: 1, scale: 1, evaluations: 0, calls: [] };
  const page = {
    url: () => url,
    evaluate: async (fn, duration) => {
      assert.equal(typeof fn, 'function');
      assert.equal(duration, 250);
      state.evaluations++;
      return value ? value(state) : (score * state.scale) / state.rate;
    },
  };
  const cdp = {
    send: async (method, params) => {
      assert.equal(method, 'Emulation.setCPUThrottlingRate');
      assert.ok(params.rate >= 1 && params.rate <= 100);
      state.rate = params.rate;
      state.calls.push(params.rate);
    },
  };
  return { page, cdp, state };
}

test('mobile classes preserve upstream targets and produce measured calibrated rates', async () => {
  assert.equal(CPU_PROFILES['mobile-mid'].targetScore, 1000);
  assert.equal(CPU_PROFILES['mobile-low'].targetScore, 264);
  for (const profile of ['mobile-mid', 'mobile-low']) {
    const host = fakeHost();
    const result = await calibrateCpu(host.page, host.cdp, profile);
    assert.equal(result.valid, true);
    assert.equal(result.unthrottledScore, 4000);
    assert.equal(result.rate, host.state.rate);
    assert.ok(Math.abs(result.achievedScore / result.targetScore - 1) <= 0.15);
    assert.equal(result.unthrottled.samples.length, 3);
    assert.equal(result.throttled.samples.length, 3);
    assert.equal(result.recheck.samples.length, 3);
    assert.equal(result.drift, 0);
    assert.equal(result.provenance.revision, CALIBRATION_SOURCE.revision);
    assert.match(result.limitations, /not A16/);
    assert.ok(result.measurements.length <= 17);
  }
});
test('desktop measures an unthrottled reference and keeps rate one', async () => {
  const host = fakeHost();
  const result = await calibrateCpu(host.page, host.cdp, 'desktop');
  assert.equal(result.rate, 1);
  assert.equal(result.targetScore, null);
  assert.equal(result.achievedScore, 4000);
  assert.ok(host.state.calls.every((rate) => rate === 1));
});
test('too-slow and nonnumeric hosts fail closed and reset throttling', async () => {
  for (const [host, code] of [
    [fakeHost({ score: 200 }), 'HOST_TOO_SLOW'],
    [fakeHost({ value: () => NaN }), 'INVALID_SCORE'],
  ]) {
    await assert.rejects(calibrateCpu(host.page, host.cdp, 'mobile-mid'), { code });
    assert.equal(host.state.rate, 1);
  }
});
test('unstable reference scores are rejected instead of silently choosing a rate', async () => {
  const host = fakeHost({ value: (s) => (s.evaluations % 2 ? 4000 : 1000) });
  await assert.rejects(calibrateCpu(host.page, host.cdp, 'mobile-mid'), { code: 'UNSTABLE_HOST' });
  assert.equal(host.state.rate, 1);
});
test('bounded search rejects unreachable targets and unverified approximate rates', async () => {
  const unreachable = fakeHost({ value: () => 4000 });
  await assert.rejects(calibrateCpu(unreachable.page, unreachable.cdp, 'mobile-mid'), {
    code: 'TARGET_UNREACHABLE',
  });
  assert.equal(unreachable.state.rate, 1);
  const insufficient = fakeHost({ score: 9000 });
  await assert.rejects(
    calibrateCpu(insufficient.page, insufficient.cdp, { id: 'mobile-mid', maxIterations: 1 }),
    { code: 'TARGET_MISMATCH' }
  );
  assert.equal(insufficient.state.rate, 1);
});
test('invalid profiles/settings and active game pages are rejected before measurement', async () => {
  for (const profile of [
    'A16',
    { id: 'mobile-mid', samples: 100000 },
    { id: 'mobile-low', maxRate: Infinity },
  ]) {
    const host = fakeHost();
    await assert.rejects(calibrateCpu(host.page, host.cdp, profile));
    assert.equal(host.state.evaluations, 0);
  }
  const host = fakeHost({ url: 'http://game.invalid/' });
  await assert.rejects(calibrateCpu(host.page, host.cdp, 'desktop'), { code: 'ACTIVE_PAGE' });
  assert.equal(host.state.evaluations, 0);
});
test('post-suite verification detects host drift and restores calibrated rate', async () => {
  const host = fakeHost();
  const calibration = await calibrateCpu(host.page, host.cdp, 'mobile-mid');
  const checked = await verifyCpuCalibration(host.page, host.cdp, calibration);
  assert.equal(checked.valid, true);
  assert.equal(checked.drift, 0);
  host.state.scale = 0.6;
  await assert.rejects(verifyCpuCalibration(host.page, host.cdp, calibration), {
    code: 'HOST_DRIFT',
  });
  assert.equal(host.state.rate, calibration.rate);
});
test('CDP errors during calibration also restore unthrottled state', async () => {
  const host = fakeHost();
  const send = host.cdp.send;
  host.cdp.send = async (method, params) => {
    if (params.rate > 1) throw new Error('CDP target disconnected');
    return send(method, params);
  };
  await assert.rejects(calibrateCpu(host.page, host.cdp, 'mobile-mid'), /disconnected/);
  assert.equal(host.state.rate, 1);
});

test('post-suite verification rejects corrupt calibration before running workload', async () => {
  const host = fakeHost();
  const calibration = await calibrateCpu(host.page, host.cdp, 'mobile-low');
  const before = host.state.evaluations;
  for (const invalid of [
    { ...calibration, achievedScore: NaN },
    { ...calibration, targetScore: 1000 },
    { ...calibration, settings: { ...calibration.settings, samples: Infinity } },
  ]) {
    await assert.rejects(verifyCpuCalibration(host.page, host.cdp, invalid), {
      code: 'INVALID_CALIBRATION',
    });
  }
  assert.equal(host.state.evaluations, before);
});
