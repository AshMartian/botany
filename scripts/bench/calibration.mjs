// CPU classes approximate the upstream benchmark scores, never a specific phone/GPU/Safari.
export const CALIBRATION_SOURCE = Object.freeze({
  url: 'https://chromium.googlesource.com/devtools/devtools-frontend/+/d88696f4feffe052ac14a7b9f678e6c0ce246a4a/front_end/panels/mobile_throttling/CalibrationController.ts',
  revision: 'd88696f4feffe052ac14a7b9f678e6c0ce246a4a',
  benchmark: 'Lighthouse BenchmarkIndex, DevTools string-growth/array-copy workload',
  license: 'BSD-3-Clause; retained below',
  documentation: 'https://developer.chrome.com/blog/devtools-grounded-real-world',
  benchmarkVersion: 'devtools-benchmark-index-2024-v1',
});
export const CPU_PROFILES = Object.freeze({
  desktop: Object.freeze({ id: 'desktop', targetScore: null }),
  'mobile-mid': Object.freeze({ id: 'mobile-mid', targetScore: 1000 }),
  'mobile-low': Object.freeze({ id: 'mobile-low', targetScore: 264 }),
});

/* computeBenchmarkIndex adapted from Chromium CalibrationController.ts (TypeScript removed).
 * Copyright 2024 The Chromium Authors. License copyright: Copyright 2014 The Chromium Authors.
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 * - Redistributions of source code must retain the above copyright notice,
 *   this list of conditions and the following disclaimer.
 * - Redistributions in binary form must reproduce the above copyright notice,
 *   this list of conditions and the following disclaimer in the documentation
 *   and/or other materials provided with the distribution.
 * - Neither the name of Google Inc. nor the names of its contributors may be
 *   used to endorse or promote products derived from this software without
 *   specific prior written permission.
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
 * ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
 * LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
 * POSSIBILITY OF SUCH DAMAGE.
 */
function computeBenchmarkIndex(duration) {
  const halfTime = duration / 2;
  function benchmarkIndexGC() {
    const start = Date.now();
    let iterations = 0;
    while (Date.now() - start < halfTime) {
      let s = '';
      for (let j = 0; j < 10000; j++) s += 'a';
      if (s.length === 1) throw new Error('Unreachable optimization guard');
      iterations++;
    }
    return Math.round(iterations / 10 / ((Date.now() - start) / 1000));
  }
  function benchmarkIndexNoGC() {
    const arrA = [],
      arrB = [];
    for (let i = 0; i < 100000; i++) arrA[i] = arrB[i] = i;
    const start = Date.now();
    let iterations = 0;
    // Upstream checks time every tenth copy to avoid V8 JCC-alignment cliffs.
    while (iterations % 10 !== 0 || Date.now() - start < halfTime) {
      const src = iterations % 2 === 0 ? arrA : arrB;
      const tgt = iterations % 2 === 0 ? arrB : arrA;
      for (let j = 0; j < src.length; j++) tgt[j] = src[j];
      iterations++;
    }
    return Math.round(iterations / 10 / ((Date.now() - start) / 1000));
  }
  return (benchmarkIndexGC() + benchmarkIndexNoGC()) / 2;
}

export class CalibrationError extends Error {
  constructor(code, message, diagnostics = {}) {
    super(message);
    this.name = 'CalibrationError';
    this.code = code;
    this.diagnostics = diagnostics;
  }
}
function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return { samples, median, relativeSpread: (sorted.at(-1) - sorted[0]) / median };
}

/**
 * Run on a dedicated about:blank page, before navigating to the game.
 * Success leaves the achieved rate applied to this target; failure resets to 1.
 * Profile is 'desktop'|'mobile-mid'|'mobile-low', or { id, ...validation settings }.
 * These are upstream CPU score classes, not Chrome DevTools UI calibration output.
 */
export async function calibrateCpu(page, cdp, profile = 'mobile-mid') {
  const input = typeof profile === 'string' ? { id: profile } : profile;
  const target = CPU_PROFILES[input?.id];
  if (!target)
    throw new CalibrationError('INVALID_PROFILE', 'Expected desktop, mobile-mid or mobile-low');
  const settings = {
    durationMs: 250,
    samples: 3,
    maxSpread: 0.3,
    maxDrift: 0.2,
    targetTolerance: 0.15,
    maxRate: 100,
    maxIterations: 10,
    ...input,
  };
  for (const key of [
    'durationMs',
    'samples',
    'maxSpread',
    'maxDrift',
    'targetTolerance',
    'maxRate',
    'maxIterations',
  ]) {
    if (!Number.isFinite(settings[key]))
      throw new CalibrationError('INVALID_SETTINGS', `Invalid ${key}`);
  }
  if (
    settings.durationMs < 100 ||
    settings.durationMs > 1000 ||
    !Number.isInteger(settings.samples) ||
    settings.samples < 3 ||
    settings.samples > 7 ||
    settings.maxSpread <= 0 ||
    settings.maxSpread > 0.5 ||
    settings.maxDrift <= 0 ||
    settings.maxDrift > 0.5 ||
    settings.targetTolerance <= 0 ||
    settings.targetTolerance > 0.25 ||
    settings.maxRate <= 1 ||
    settings.maxRate > 100 ||
    !Number.isInteger(settings.maxIterations) ||
    settings.maxIterations < 1 ||
    settings.maxIterations > 12
  )
    throw new CalibrationError('INVALID_SETTINGS', 'Calibration settings exceed bounded limits');
  if (page.url() !== 'about:blank')
    throw new CalibrationError(
      'ACTIVE_PAGE',
      'Calibrate only on a dedicated about:blank page before gameplay'
    );
  const measurements = [];
  const throttle = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const measure = async (rate, phase, count = 1) => {
    await throttle(rate);
    const scores = [];
    for (let i = 0; i < count; i++) {
      const score = await page.evaluate(computeBenchmarkIndex, settings.durationMs);
      if (!Number.isFinite(score) || score <= 0)
        throw new CalibrationError(
          'INVALID_SCORE',
          'Benchmark returned a nonpositive/nonfinite score',
          { score, rate, phase }
        );
      scores.push(score);
    }
    const record = { phase, rate, ...summarize(scores) };
    measurements.push(record);
    if (phase !== 'warmup' && count > 1 && record.relativeSpread > settings.maxSpread)
      throw new CalibrationError(
        'UNSTABLE_HOST',
        'Reference benchmark variance is too high; close competing workloads and retry',
        { measurements }
      );
    return record;
  };
  try {
    await measure(1, 'warmup', 2);
    const unthrottled = await measure(1, 'unthrottled', settings.samples);
    if (target.targetScore !== null && unthrottled.median < target.targetScore)
      throw new CalibrationError(
        'HOST_TOO_SLOW',
        'Host is slower than the target CPU score; throttling cannot speed it up',
        { unthrottled, target }
      );
    let rate = 1;
    if (target.targetScore !== null) {
      let low = 1;
      let high = Math.min(
        settings.maxRate,
        Math.max(1.01, (unthrottled.median / target.targetScore) * 1.5)
      );
      let probe = await measure(high, 'probe');
      while (probe.median > target.targetScore && high < settings.maxRate) {
        high = Math.min(settings.maxRate, high * 2);
        probe = await measure(high, 'probe');
      }
      if (probe.median > target.targetScore * (1 + settings.targetTolerance))
        throw new CalibrationError(
          'TARGET_UNREACHABLE',
          'Target score not reachable within bounded CPU throttle rates',
          { measurements }
        );
      rate = high;
      for (let iteration = 0; iteration < settings.maxIterations; iteration++) {
        rate = Math.floor(((low + high) / 2) * 100) / 100;
        probe = await measure(rate, 'probe');
        if (Math.abs(probe.median / target.targetScore - 1) <= settings.targetTolerance / 2) break;
        if (probe.median > target.targetScore) low = rate;
        else high = rate;
      }
    }
    const throttled = await measure(rate, 'throttled', settings.samples);
    if (
      target.targetScore !== null &&
      Math.abs(throttled.median / target.targetScore - 1) > settings.targetTolerance
    )
      throw new CalibrationError(
        'TARGET_MISMATCH',
        'Repeated throttled benchmark did not match the target tolerance',
        { measurements }
      );
    const recheck = await measure(1, 'unthrottled-recheck', settings.samples);
    const drift = Math.abs(recheck.median / unthrottled.median - 1);
    if (drift > settings.maxDrift)
      throw new CalibrationError(
        'HOST_DRIFT',
        'Host CPU performance drifted during calibration; results are not comparable',
        { measurements, drift }
      );
    await throttle(rate);
    return {
      schemaVersion: 1,
      profile: target.id,
      rate,
      achievedRate: rate,
      valid: true,
      targetScore: target.targetScore,
      achievedScore: throttled.median,
      unthrottledScore: unthrottled.median,
      samples: measurements,
      target: {
        ...target,
        tolerance: settings.targetTolerance,
        meaning: 'upstream benchmark CPU score class',
      },
      unthrottled,
      throttled,
      recheck,
      drift,
      measurements,
      settings,
      achievedSlowdown: unthrottled.median / throttled.median,
      provenance: CALIBRATION_SOURCE,
      limitations:
        'CPU/main-thread benchmark approximation only; not A16, iPhone/iPad, Safari, GPU, thermals, memory bandwidth or device FPS equivalence.',
    };
  } catch (error) {
    try {
      await throttle(1);
    } catch (cleanupError) {
      error.cleanupError = String(cleanupError);
    }
    throw error;
  }
}

/** Recheck reference CPU performance after a suite on an idle about:blank target. */
export async function verifyCpuCalibration(page, cdp, calibration) {
  if (page.url() !== 'about:blank')
    throw new CalibrationError('ACTIVE_PAGE', 'Verify only on an idle about:blank target');
  if (
    !calibration?.valid ||
    !Number.isFinite(calibration.rate) ||
    calibration.rate < 1 ||
    calibration.rate > 100 ||
    !Number.isFinite(calibration.unthrottledScore) ||
    calibration.unthrottledScore <= 0 ||
    !Number.isFinite(calibration.achievedScore) ||
    calibration.achievedScore <= 0 ||
    !CPU_PROFILES[calibration.profile] ||
    calibration.targetScore !== CPU_PROFILES[calibration.profile].targetScore ||
    calibration.provenance?.benchmarkVersion !== CALIBRATION_SOURCE.benchmarkVersion
  )
    throw new CalibrationError(
      'INVALID_CALIBRATION',
      'Missing valid calibration from the same reference benchmark version'
    );
  const settings = calibration.settings;
  if (
    !settings ||
    !Number.isFinite(settings.durationMs) ||
    settings.durationMs < 100 ||
    settings.durationMs > 1000 ||
    !Number.isInteger(settings.samples) ||
    settings.samples < 3 ||
    settings.samples > 7 ||
    !Number.isFinite(settings.maxSpread) ||
    settings.maxSpread <= 0 ||
    settings.maxSpread > 0.5 ||
    !Number.isFinite(settings.maxDrift) ||
    settings.maxDrift <= 0 ||
    settings.maxDrift > 0.5 ||
    !Number.isFinite(settings.targetTolerance) ||
    settings.targetTolerance <= 0 ||
    settings.targetTolerance > 0.25
  )
    throw new CalibrationError('INVALID_CALIBRATION', 'Invalid bounded verification settings');
  const throttle = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const sample = async (rate, count) => {
    await throttle(rate);
    const scores = [];
    for (let i = 0; i < count; i++) {
      const score = await page.evaluate(computeBenchmarkIndex, settings.durationMs);
      if (!Number.isFinite(score) || score <= 0)
        throw new CalibrationError('INVALID_SCORE', 'Invalid post-suite reference score');
      scores.push(score);
    }
    return { rate, ...summarize(scores) };
  };
  try {
    await sample(1, 2); // warm the new idle context before comparing hosts
    const unthrottled = await sample(1, settings.samples);
    const throttled = await sample(calibration.rate, settings.samples);
    if (
      unthrottled.relativeSpread > settings.maxSpread ||
      throttled.relativeSpread > settings.maxSpread
    )
      throw new CalibrationError(
        'UNSTABLE_HOST',
        'Post-suite reference benchmark variance is too high',
        { unthrottled, throttled }
      );
    const drift = Math.abs(unthrottled.median / calibration.unthrottledScore - 1);
    const throttledDrift = Math.abs(throttled.median / calibration.achievedScore - 1);
    if (drift > settings.maxDrift || throttledDrift > settings.maxDrift)
      throw new CalibrationError(
        'HOST_DRIFT',
        'Reference CPU performance drifted across the suite',
        { unthrottled, throttled, drift, throttledDrift }
      );
    if (
      calibration.targetScore !== null &&
      Math.abs(throttled.median / calibration.targetScore - 1) > settings.targetTolerance
    )
      throw new CalibrationError(
        'TARGET_MISMATCH',
        'Post-suite reference score no longer matches its CPU class',
        { unthrottled, throttled }
      );
    return {
      valid: true,
      drift,
      throttledDrift,
      unthrottled,
      throttled,
      provenance: CALIBRATION_SOURCE,
    };
  } finally {
    await throttle(calibration.rate);
  }
}
