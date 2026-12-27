#!/usr/bin/env node
/** Reproducible review of retained raised-lake diagnostics. Never promotes a baseline. */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROFILE_CONFIGS = {
  desktop: {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
  },
  'tablet-touch': {
    viewport: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  },
  'phone-touch': {
    viewport: { width: 393, height: 744 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  },
};
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const display = (v) =>
  typeof v === 'number' && !Number.isFinite(v) ? String(v) : v === undefined ? '(missing)' : v;
const key = (profile, rate, repeat) => `${profile}|${rate}|${repeat}`;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const range = (xs) => (xs.length ? [Math.min(...xs), Math.max(...xs)] : null);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

export function makePlan(options = {}) {
  const kind = options.kind || 'normal';
  if (!['normal', 'supplemental', 'gpu-pressure'].includes(kind))
    throw Error('Unknown review plan kind');
  if (kind !== 'normal' && (!options.profiles || !options.rates || options.repeats === undefined))
    throw Error('Supplemental plans must explicitly declare profiles, rates, and repeats');
  const profiles = options.profiles || Object.keys(PROFILE_CONFIGS);
  const rates = options.rates || [1, 4.2];
  const repeats = options.repeats ?? 3,
    seconds = options.seconds ?? 20;
  if (
    !Array.isArray(profiles) ||
    !profiles.length ||
    new Set(profiles).size !== profiles.length ||
    profiles.some((p) => !PROFILE_CONFIGS[p])
  )
    throw Error('Unknown or duplicate profile selection');
  if (
    !Array.isArray(rates) ||
    !rates.length ||
    new Set(rates).size !== rates.length ||
    rates.some((r) => !finite(r) || r < 1 || r > 20)
  )
    throw Error('Invalid CPU rates');
  if (
    !Number.isInteger(repeats) ||
    repeats < 1 ||
    repeats > 3 ||
    !finite(seconds) ||
    seconds < 10 ||
    seconds > 90
  )
    throw Error('Invalid repeats or duration');
  if (
    kind === 'normal' &&
    (!sameSet(profiles, Object.keys(PROFILE_CONFIGS)) || !sameSet(rates, [1, 4.2]) || repeats !== 3)
  )
    throw Error(
      'Normal plan requires all3 profiles × native/4.2 ×3 =18 rows; use an explicit supplemental plan for a subset'
    );
  const renderer = {
    classification: options.renderer?.classification || 'hardware',
    contains: options.renderer?.contains || null,
  };
  if (!['hardware', 'software'].includes(renderer.classification))
    throw Error('Renderer expectation must be hardware or software');
  const expectedKeys = profiles.flatMap((p) =>
    rates.flatMap((r) => Array.from({ length: repeats }, (_, i) => key(p, r, i + 1)))
  );
  return {
    kind,
    profiles,
    rates,
    repeats,
    seconds,
    renderer,
    assetSHA256: options.assetSHA256 || null,
    harnessSHA256: options.harnessSHA256 || null,
    archiveSHA256: options.archiveSHA256 || null,
    expectedKeys,
    expectedRows: expectedKeys.length,
    thresholds: {
      nativeMeanRecentRenderFPSFloor: 27,
      runningRafGapFailureMs: 250,
      volumeAbsoluteM3: 1e-6,
      volumeRelative: 1e-9,
      simulationProgressClockToleranceSeconds: 1e-6,
      runningWorkerErrors: 0,
    },
    gpuPressure: kind === 'gpu-pressure',
  };
}

export function reviewReports(sources, plan = makePlan()) {
  const issues = [],
    rows = [],
    files = [],
    seen = new Map(),
    rendererSet = new Set(),
    assetSet = new Set(),
    harnessSet = new Set(),
    archiveSet = new Set(),
    browserSet = new Set();
  const issue = (code, message, context = {}, category = 'structure') =>
    issues.push({ code, message, category, ...context });
  const number = (value, metric, context, { min = -Infinity } = {}) => {
    if (!finite(value) || value < min) {
      issue(
        'invalid_metric',
        'Required metric is missing, nonfinite, or outside its physical domain',
        { ...context, metric, value: display(value) },
        'metric'
      );
      return false;
    }
    return true;
  };
  if (!Array.isArray(sources) || !sources.length)
    issue('no_reports', 'No report files were supplied');
  for (const source of sources || []) {
    const file = source.path || '(memory report)',
      r = source.report;
    if (source.readError || !object(r)) {
      issue('invalid_report', source.readError || 'Report is not an object', { file });
      files.push({ path: file, readable: false });
      continue;
    }
    const fileContext = { file };
    const declaration = r.profileSelection;
    const declared = declaration?.selected;
    if (
      !Array.isArray(declared) ||
      !declared.length ||
      new Set(declared).size !== declared.length ||
      declared.some((p) => !plan.profiles.includes(p))
    )
      issue(
        'missing_or_invalid_declaration',
        'Report must declare distinct expected profiles belonging to this plan',
        fileContext
      );
    if (declaration?.repeats !== plan.repeats)
      issue('repeat_declaration_mismatch', 'Declared repeat count differs from the plan', {
        ...fileContext,
        actual: display(declaration?.repeats),
        expected: plan.repeats,
      });
    if (!plan.rates.includes(r.rate))
      issue('rate_mismatch', 'Report CPU rate is not in the declared plan', {
        ...fileContext,
        rate: display(r.rate),
      });
    if (r.seconds !== plan.seconds)
      issue('duration_mismatch', 'Running duration differs from the declared plan', {
        ...fileContext,
        actual: display(r.seconds),
        expected: plan.seconds,
      });
    if (typeof r.completed !== 'string' || !Number.isFinite(Date.parse(r.completed)))
      issue(
        'incomplete_report',
        'Missing or invalid completion footer; retained rows do not constitute a completed campaign',
        fileContext
      );
    if (r.failure) issue('report_failure', String(r.failure), fileContext);
    if (r.diagnosticMode !== 'normal')
      issue(
        'intrusive_or_unknown_mode',
        'Normal timing review requires explicitly normal (untraced) captures',
        { ...fileContext, mode: display(r.diagnosticMode) }
      );
    if (r.ownedGpuPressure !== plan.gpuPressure)
      issue(
        'gpu_workload_mismatch',
        'GPU-pressure workload must be declared separately from CPU-only timing',
        { ...fileContext, actual: display(r.ownedGpuPressure), expected: plan.gpuPressure }
      );
    const asset = r.target?.entrySha256,
      harness = r.harness?.sourceScriptSHA256;
    for (const [label, value, expected, set] of [
      ['asset', asset, plan.assetSHA256, assetSet],
      ['harness', harness, plan.harnessSHA256, harnessSet],
    ]) {
      if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value))
        issue('missing_identity', `${label} SHA-256 is missing or invalid`, fileContext);
      else {
        set.add(value);
        if (expected && value !== expected)
          issue('identity_mismatch', `${label} differs from the declared identity`, {
            ...fileContext,
            actual: value,
            expected,
          });
      }
    }
    const archive = r.harness?.archiveManifestSHA256;
    if (archive !== undefined && archive !== null) {
      if (typeof archive !== 'string' || !/^[a-f0-9]{64}$/.test(archive))
        issue('invalid_archive_identity', 'Harness archive manifest SHA is invalid', fileContext);
      else archiveSet.add(archive);
    }
    if (plan.archiveSHA256 && archive !== plan.archiveSHA256)
      issue(
        'archive_identity_mismatch',
        'Harness/helper archive differs from the declared frozen manifest',
        { ...fileContext, actual: display(archive), expected: plan.archiveSHA256 }
      );
    if (typeof r.browser !== 'string' || !r.browser)
      issue('missing_browser_identity', 'Browser version is required', fileContext);
    else browserSet.add(r.browser);
    files.push({
      path: file,
      readable: true,
      completed: r.completed || null,
      declaredProfiles: declared || null,
      repeats: declaration?.repeats ?? null,
      rate: r.rate,
      seconds: r.seconds,
      assetSHA256: asset || null,
      harnessSHA256: harness || null,
      browser: r.browser || null,
    });
    if (!Array.isArray(r.trials)) {
      issue('missing_trials', 'Report trials must be an array', fileContext);
      continue;
    }
    for (const rawTrial of r.trials) {
      const t = object(rawTrial) ? rawTrial : {},
        profile = t.profile?.name,
        repeat = t.repeat;
      const rowKey = key(profile, r.rate, repeat),
        context = {
          file,
          key: rowKey,
          profile: profile || null,
          rate: r.rate,
          repeat: display(repeat),
        },
        before = issues.length;
      if (!plan.expectedKeys.includes(rowKey))
        issue('unexpected_row', 'Row is not part of the declared workload', context);
      if (seen.has(rowKey))
        issue(
          'duplicate_row',
          'Duplicate rows are retained and cannot replace a failed observation',
          { ...context, firstFile: seen.get(rowKey) }
        );
      else seen.set(rowKey, file);
      if (!Array.isArray(declared) || !declared.includes(profile))
        issue('undeclared_row', 'Row profile is absent from its report declaration', context);
      if (t.cpuRate !== r.rate)
        issue('row_rate_mismatch', 'Row CPU rate differs from its report', context);
      if (t.status !== 'captured' || t.failure)
        issue('invalid_trial', 'Trial is incomplete or failed; it remains in the review', {
          ...context,
          status: display(t.status),
          failure: t.failure || null,
        });
      const expectedProfile = PROFILE_CONFIGS[profile];
      if (expectedProfile)
        for (const field of ['viewport', 'deviceScaleFactor', 'hasTouch', 'isMobile'])
          if (
            field === 'viewport'
              ? t.profile.viewport?.width !== expectedProfile.viewport.width ||
                t.profile.viewport?.height !== expectedProfile.viewport.height
              : t.profile[field] !== expectedProfile[field]
          )
            issue('profile_config_mismatch', `Profile ${field} differs from the fixed workload`, {
              ...context,
              actual: t.profile[field],
              expected: expectedProfile[field],
            });
      const renderer = t.renderer,
        actualRenderer = renderer?.unmaskedRenderer;
      if (
        !renderer ||
        !['hardware', 'software'].includes(renderer.classification) ||
        typeof actualRenderer !== 'string' ||
        !actualRenderer
      )
        issue(
          'missing_actual_renderer',
          'An actual, classified canvas renderer fingerprint is required',
          context
        );
      else {
        rendererSet.add(`${renderer.classification}|${actualRenderer}`);
        if (
          renderer.classification !== plan.renderer.classification ||
          (plan.renderer.contains &&
            !actualRenderer.toLowerCase().includes(plan.renderer.contains.toLowerCase()))
        )
          issue(
            'renderer_expectation_mismatch',
            'Actual renderer differs from this plan; no silent backend substitution',
            { ...context, renderer }
          );
      }
      const trialErrors = Array.isArray(t.errors) ? t.errors : null;
      if (!trialErrors)
        issue('missing_error_record', 'Explicit trial error array is required', context);
      const gpuErrors = [];
      for (const e of trialErrors || []) {
        if (e.kind === 'gpuPressureInputUnverified') gpuErrors.push(e);
        else
          issue(
            'capture_error',
            'Page/capture error retained',
            { ...context, error: e },
            'runtime'
          );
      }
      const states = ['initial', 'afterDig', 'final'];
      const initialVolume = t.initial?.stats?.initialVolume;
      const hasInitial = number(initialVolume, 'initial.stats.initialVolume', context, {
        min: Number.MIN_VALUE,
      });
      const tolerance = hasInitial ? Math.max(1e-6, initialVolume * 1e-9) : null;
      let maxResidual = 0;
      const checkStats = (stats, label) => {
        if (!object(stats)) {
          issue('missing_water_metrics', `${label} statistics are required`, context, 'metric');
          return;
        }
        for (const field of ['initialVolume', 'volume', 'volumeError', 'maxDepth', 'time'])
          number(stats[field], `${label}.${field}`, context, {
            min: field === 'volumeError' ? -Infinity : 0,
          });
        if (hasInitial && stats.initialVolume !== initialVolume)
          issue(
            'inventory_changed',
            'Initial finite inventory changed within a capture',
            { ...context, metric: label },
            'metric'
          );
        if (hasInitial && finite(stats.volume) && finite(stats.volumeError)) {
          const residual = Math.max(
            Math.abs(stats.volume - initialVolume),
            Math.abs(stats.volumeError)
          );
          maxResidual = Math.max(maxResidual, residual);
          if (residual > tolerance)
            issue(
              'conservation_failure',
              'Water residual exceeds the preserved threshold',
              { ...context, metric: label, residualM3: residual, toleranceM3: tolerance },
              'metric'
            );
        }
      };
      for (const name of states) {
        const state = t[name];
        if (!object(state) || state.nonfinite !== false || state.negativeCells !== 0)
          issue(
            'invalid_depth_state',
            'Required depth state is missing, nonfinite, or negative',
            { ...context, state: name },
            'metric'
          );
        checkStats(state?.stats, `${name}.stats`);
      }
      if (t.summary?.finiteNonnegativeDepth !== true)
        issue(
          'depth_summary_failure',
          'Final depth summary is missing or reports invalid water',
          context,
          'metric'
        );
      const samples = t.raw?.samples,
        frames = t.raw?.frames;
      if (!Array.isArray(samples) || !samples.length)
        issue('missing_samples', 'Periodic raw samples are required', context, 'metric');
      if (!Array.isArray(frames) || !frames.length)
        issue('missing_frames', 'Raw RAF frames are required', context, 'metric');
      const fps = [],
        workers = [],
        runningFrames = [],
        inputFrames = [];
      for (const [i, sample] of (samples || []).entries()) {
        checkStats(sample.stats, `raw.samples[${i}].stats`);
        number(sample.at, `raw.samples[${i}].at`, context, { min: 0 });
        if (sample.phase === 'running') {
          if (number(sample.view?.fps, `raw.samples[${i}].view.fps`, context, { min: 0 }))
            fps.push(sample.view.fps);
          if (number(sample.workerMs, `raw.samples[${i}].workerMs`, context, { min: 0 }))
            workers.push(sample.workerMs);
          if (
            number(
              sample.diagnostics?.workerErrors,
              `raw.samples[${i}].diagnostics.workerErrors`,
              context,
              { min: 0 }
            ) &&
            sample.diagnostics.workerErrors !== 0
          )
            issue(
              'worker_error',
              'Worker reported errors during the running window',
              { ...context, sampleIndex: i, workerErrors: sample.diagnostics.workerErrors },
              'runtime'
            );
        }
      }
      for (const [i, frame] of (frames || []).entries()) {
        number(frame.at, `raw.frames[${i}].at`, context, { min: 0 });
        const valid = number(frame.ms, `raw.frames[${i}].ms`, context, { min: 0 });
        if (valid && frame.phase === 'running') runningFrames.push(frame.ms);
        if (valid && frame.phase === 'dig') inputFrames.push(frame.ms);
      }
      if (!fps.length || !runningFrames.length)
        issue(
          'missing_running_metrics',
          'Running FPS and RAF observations must be present',
          context,
          'metric'
        );
      const fpsMean = fps.length ? mean(fps) : null;
      if (r.rate === 1 && fpsMean !== null && fpsMean < 27)
        issue(
          'low_native_cadence',
          'Native mean sampled recent-render FPS is below27',
          { ...context, actual: fpsMean, floor: 27 },
          'metric'
        );
      const runningStalls = runningFrames.filter((ms) => ms >= 250),
        inputStalls = inputFrames.filter((ms) => ms >= 250);
      if (runningStalls.length)
        issue(
          'running_stall',
          'Running RAF gap at least250ms is a retained review failure',
          { ...context, count: runningStalls.length, maxMs: Math.max(...runningStalls) },
          'metric'
        );
      const simProgress = t.final?.stats?.time - t.afterDig?.stats?.time;
      if (!number(simProgress, 'simulationProgressSeconds', context, { min: Number.MIN_VALUE })) {
        /* issue retained */
      }
      const declaredProgress = t.summary?.simSeconds;
      const validDeclaredProgress = number(declaredProgress, 'summary.simSeconds', context, {
        min: Number.MIN_VALUE,
      });
      if (finite(simProgress) && simProgress <= 0)
        issue(
          'simulation_not_advanced',
          'Final authority time did not advance after digging',
          { ...context, actualSeconds: simProgress },
          'metric'
        );
      if (
        validDeclaredProgress &&
        finite(simProgress) &&
        Math.abs(declaredProgress - simProgress) > 1e-6
      )
        issue(
          'simulation_progress_mismatch',
          'Declared simulation progress differs from authority clock progress',
          {
            ...context,
            declaredSeconds: declaredProgress,
            actualSeconds: simProgress,
            toleranceSeconds: 1e-6,
          },
          'metric'
        );
      let gpuInput = null;
      if (plan.gpuPressure) {
        const g = t.gpuPressure,
          gpu = Array.isArray(g?.passes)
            ? g.passes
                .map((x) => x.gpuMs)
                .filter((x) => finite(x) && x > 0)
                .sort((a, b) => a - b)
            : [];
        const median = gpu.length ? gpu[Math.ceil(gpu.length * 0.5) - 1] : null;
        const target = g?.targetGpuMs,
          hidden = Array.isArray(g?.labVisibility) ? g.labVisibility.some((x) => x.hidden) : true;
        const rawTimingValid =
          Array.isArray(g?.passes) &&
          g.passes.length > 0 &&
          g.passes.every((x) => finite(x.gpuMs) && x.gpuMs > 0);
        const measured =
          !!g?.gpuTimerSupported &&
          rawTimingValid &&
          gpu.length > 0 &&
          g.disjointSamples === 0 &&
          Array.isArray(g.errors) &&
          !g.errors.length &&
          g.terminated === true &&
          !g.cleanupTimedOut &&
          !hidden;
        const targetVerified =
          measured &&
          finite(target) &&
          target > 0 &&
          median >= target * 0.75 &&
          median <= target * 1.25;
        gpuInput = {
          measured,
          targetVerified,
          gpuMedianMs: median,
          targetMs: target ?? null,
          labEverHidden: hidden,
          rawErrors: gpuErrors,
          scope:
            'Stress-input verification separate from application performance thresholds; no GPU slowdown/device claim.',
        };
        if (!targetVerified || gpuErrors.length)
          issue(
            'gpu_input_unverified',
            'GPU stress timing/target is unsupported or not verified; this is not a measured-load pass',
            { ...context, gpuInput },
            'gpu-input'
          );
      } else if (gpuErrors.length || t.gpuPressure)
        issue(
          'unexpected_gpu_input',
          'GPU load evidence cannot be silently pooled into CPU-only timing',
          context
        );
      rows.push({
        ...context,
        status: t.status || 'invalid',
        renderer: renderer || null,
        native: r.rate === 1,
        meanRunningRecentRenderFPS: fpsMean,
        running250msGapCount: runningStalls.length,
        maxRunningGapMs: runningFrames.length ? Math.max(...runningFrames) : null,
        input250msGapCount: inputStalls.length,
        maxInputGapMs: inputFrames.length ? Math.max(...inputFrames) : null,
        workerMsRange: range(workers),
        maxWaterResidualM3: tolerance === null ? null : maxResidual,
        conservationToleranceM3: tolerance,
        simProgressSeconds: finite(simProgress) ? simProgress : null,
        gpuInput,
        issues: issues.slice(before),
      });
    }
  }
  for (const expected of plan.expectedKeys)
    if (!seen.has(expected))
      issue('missing_row', 'Expected observation is missing; no filtering or replacement', {
        key: expected,
      });
  if (rows.length !== plan.expectedRows)
    issue('row_count_mismatch', 'Observed row count differs from the declared complete plan', {
      observed: rows.length,
      expected: plan.expectedRows,
    });
  for (const [code, set] of [
    ['mixed_renderers', rendererSet],
    ['mixed_artifacts', assetSet],
    ['mixed_harnesses', harnessSet],
    ['mixed_harness_archives', archiveSet],
    ['mixed_browser_versions', browserSet],
  ])
    if (set.size > 1)
      issue(code, 'Different configurations cannot be silently pooled', { values: [...set] });
  const structurePass = !issues.some((x) => x.category === 'structure'),
    metricsPass = !issues.some((x) => ['metric', 'runtime'].includes(x.category)),
    gpuInputPass = plan.gpuPressure ? !issues.some((x) => x.category === 'gpu-input') : null;
  return {
    version: 2,
    plan,
    expectedRows: plan.expectedRows,
    observedRows: rows.length,
    capturedRows: rows.filter((x) => x.status === 'captured').length,
    structurePass,
    metricsPass,
    gpuInputPass,
    pass: structurePass && metricsPass && gpuInputPass !== false,
    calibrated: false,
    baselinePromotion: false,
    scope:
      'Review of declared retained host diagnostics only. A pass is not baseline promotion, physical-device certification, GPU throttling or proof of historical stall causation.',
    reportFiles: files,
    actualRenderers: [...rendererSet],
    issues,
    rows,
  };
}

export async function reviewFiles(paths, plan) {
  const sources = [];
  for (const file of paths) {
    try {
      sources.push({ path: file, report: JSON.parse(await readFile(file, 'utf8')) });
    } catch (error) {
      sources.push({ path: file, readError: String(error) });
    }
  }
  return reviewReports(sources, plan);
}

async function main() {
  const args = process.argv.slice(2),
    options = {},
    inputs = [];
  let output;
  const names = {
    '--kind': 'kind',
    '--profiles': 'profiles',
    '--rates': 'rates',
    '--repeats': 'repeats',
    '--seconds': 'seconds',
    '--renderer-class': 'rendererClass',
    '--renderer-contains': 'rendererContains',
    '--asset-sha': 'assetSHA256',
    '--harness-sha': 'harnessSHA256',
    '--archive-sha': 'archiveSHA256',
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help') {
      console.log(
        'Usage: node scripts/raised-lake/review.mjs REPORT... [--output NEW_JSON] [--renderer-class hardware|software] [--renderer-contains TEXT] [--asset-sha SHA] [--harness-sha SHA] [--archive-sha SHA]\nDefault normal plan: all3 profiles × rates1,4.2 ×3 repeats =18 rows. Subsets require --kind supplemental|gpu-pressure --profiles tablet-touch --rates 4.2 --repeats 3. No baseline promotion.'
      );
      return;
    }
    if (arg === '--output' || names[arg]) {
      const value = args[++i];
      if (value === undefined) throw Error(`Missing value for ${arg}`);
      if (arg === '--output') output = value;
      else options[names[arg]] = value;
    } else if (arg.startsWith('--')) throw Error(`Unknown option ${arg}`);
    else inputs.push(arg);
  }
  if (options.profiles) options.profiles = options.profiles.split(',');
  if (options.rates) options.rates = options.rates.split(',').map(Number);
  for (const name of ['repeats', 'seconds'])
    if (options[name] !== undefined) options[name] = Number(options[name]);
  options.renderer = {
    classification: options.rendererClass || 'hardware',
    contains: options.rendererContains || null,
  };
  const result = await reviewFiles(inputs, makePlan(options));
  const json = JSON.stringify(result, null, 2) + '\n';
  if (output) await writeFile(output, json, { flag: 'wx' });
  else process.stdout.write(json);
  if (!result.pass) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((e) => {
    console.error(e.stack || String(e));
    process.exitCode = 2;
  });
