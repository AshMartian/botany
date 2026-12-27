#!/usr/bin/env node
/** Repeated production workload suite. Fresh browsers, isolated saves, calibrated CPU reference classes. */
import { chromium } from '@playwright/test';
import { serveBuild } from './bench/server.mjs';
import { measureTimerQuantum } from './bench/timer.mjs';
import { referenceEvidence, matchingReferences } from './bench/references.mjs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, open, unlink } from 'node:fs/promises';
import { CALIBRATION_SOURCE, CPU_PROFILES } from './bench/calibration.mjs';
import { calibrateTrial, verifyTrial, CALIBRATION_LIMITS } from './bench/trial-calibration.mjs';
import { compareBenchmarks, summarizeCase } from './bench/compare.mjs';
import {
  FIXTURE_VERSION,
  setupScenario,
  runCheckpoint,
  runMiningCheckpoint,
  getBenchmarkState,
} from './bench/scenarios.mjs';
import {
  SUITE_VERSION,
  PROFILES,
  parseOptions,
  measurementMetrics,
  absoluteBudgetChecks,
  comparisonPolicy,
  fingerprint,
} from './bench/protocol.mjs';
import {
  executablePath,
  fixtureAssets,
  initializeContext,
  rendererInfo,
  waitForSettled,
  startCapture,
  finishCapture,
  openView,
  closeView,
  exerciseView,
  SOFTWARE_FLAGS,
  HARDWARE_FLAGS,
} from './bench/browser.mjs';

const HELP = `Terraform benchmark (production build required)
  node scripts/benchmark-game.mjs [--build-dir dist | --url URL]
    [--profiles desktop,mobile-mid,mobile-low] [--scenarios empty,starter,developed]
    [--phases idle,traverse,atlas,survey,sustain] [--repeats 3] [--seconds 10]
    [--warmup 8] [--stable 2] [--max-warmup 60] [--soak-seconds 30]
    [--renderer software|hardware] [--absolute-fps 30|60] [--baseline FILE] [--output DIR]
  node scripts/benchmark-game.mjs compare --baseline FILE --report FILE [--output DIR]
  node scripts/benchmark-game.mjs accept-baseline --report FILE --baseline NEW_FILE
Software rendering gates CPU/workload regressions; frame times are informative, never mobile GPU certification.
Only explicit baseline acceptance can create a reference; it never overwrites an existing reference.`;
const hash = (data) => createHash('sha256').update(data).digest('hex');
const readJson = async (file) => JSON.parse(await readFile(path.resolve(file), 'utf8'));
async function saveJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + '\n');
}
async function lockHost() {
  const file = path.join(
    os.tmpdir(),
    `terraform-benchmark-${process.getuid?.() ?? os.userInfo().username}.lock`
  );
  try {
    const handle = await open(file, 'wx', 0o600);
    await handle.writeFile(
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })
    );
    await handle.close();
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error(
        `Another benchmark lock exists at ${file}. Do not run competing benchmarks. Remove it only after verifying its owning process has exited.`
      );
    throw error;
  }
  return () => unlink(file).catch(() => undefined);
}
async function identifyBuild(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`Build HTML HTTP${response.status}`);
  const html = await response.text();
  const entry = html.match(/<script[^>]*\bsrc=["']([^"']+\.js(?:\?[^"']*)?)["']/i)?.[1];
  if (!entry)
    throw Error('Production JavaScript entry not found; do not benchmark a development server.');
  if (entry.includes('/src/'))
    throw Error('Development-server measurements are not supported; build production first.');
  const entryUrl = new URL(entry, url);
  if (entryUrl.origin !== new URL(url).origin)
    throw Error('Entry script must come from the same build origin.');
  const script = await fetch(entryUrl);
  if (!script.ok) throw Error(`Build script HTTP${script.status}`);
  const bytes = Buffer.from(await script.arrayBuffer());
  return {
    entry: entryUrl.pathname,
    entrySha256: hash(bytes),
    entryBytes: bytes.length,
    htmlSha256: hash(html),
  };
}
function check(name, passed, observed) {
  return { name, passed: Boolean(passed), ...(observed === undefined ? {} : { observed }) };
}
function markdown(report) {
  const lines = [
    '# Terraform benchmark',
    `Status: ${report.status}`,
    `Build: ${report.build?.entrySha256 ?? 'unavailable'}`,
    `Renderer: ${report.compatibility.renderer?.description ?? 'unavailable'}`,
    'CPU classes are calibrated Chromium references. They do not reproduce Safari, device GPUs, memory limits or thermals.',
    '',
    '| Case | Passed trials | Frame p95 median ms | CPU p95 median ms | QA |',
    '| --- | ---: | ---: | ---: | --- |',
  ];
  for (const row of report.cases) {
    const s = summarizeCase(row.trials);
    lines.push(
      `| ${row.id} | ${s.passedTrials} | ${s.metrics.frameP95Ms?.median ?? '—'} | ${s.metrics.cpuP95Ms?.median ?? '—'} | ${s.qaFailures.length ? 'FAIL' : 'pass'} |`
    );
  }
  lines.push(
    '',
    `Baseline readiness: ${report.validation?.readyForBaseline ? 'eligible' : 'NOT eligible'}`,
    `Comparison: ${report.comparison?.status ?? 'not requested'}`,
    ''
  );
  for (const failure of report.errors ?? []) lines.push(`- ${failure}`);
  for (const finding of report.validation?.findings ?? [])
    if (finding.side !== 'candidate')
      lines.push(`- ${finding.caseId ?? 'suite'}: ${finding.message}`);
  return lines.join('\n') + '\n';
}
function requireValidRun(report) {
  if (
    report.status !== 'passed' ||
    !report.validation?.readyForBaseline ||
    !report.validation.calibrationsVerified ||
    !report.validation.allQaPassed ||
    report.validation.selfComparison !== 'pass'
  )
    throw Error('Report is not eligible: require repeated, calibrated, QA-passing stable trials.');
  if (report.compatibility?.protocol?.version >= 4 && !referenceEvidence(report).valid)
    throw Error('Missing or unstable per-trial CPU reference evidence');
}
async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.mode === 'compare') {
    const [baseline, candidate] = await Promise.all([
      readJson(options.baseline),
      readJson(options.report),
    ]);
    requireValidRun(baseline);
    requireValidRun(candidate);
    if (baseline.compatibility?.protocol?.version >= 4 && !matchingReferences(baseline, candidate))
      throw Error('CPU reference conditions differ; comparison is inconclusive');
    const comparison = compareBenchmarks(baseline, candidate, comparisonPolicy(baseline));
    await saveJson(path.resolve(options.output, 'comparison.json'), comparison);
    console.log(JSON.stringify(comparison, null, 2));
    process.exitCode = comparison.exitCode;
    return;
  }
  if (options.mode === 'accept-baseline') {
    const report = await readJson(options.report);
    requireValidRun(report);
    const validation = compareBenchmarks(report, report, comparisonPolicy(report));
    if (validation.status !== 'pass')
      throw Error(`Baseline validation failed: ${validation.status}`);
    const target = path.resolve(options.baseline);
    await mkdir(path.dirname(target), { recursive: true });
    const handle = await open(target, 'wx', 0o644);
    try {
      await handle.writeFile(
        JSON.stringify(
          {
            ...report,
            acceptedAt: new Date().toISOString(),
            baselineSource: path.basename(options.report),
          },
          null,
          2
        ) + '\n'
      );
    } finally {
      await handle.close();
    }
    console.log(`Accepted new baseline: ${target}`);
    return;
  }
  const releaseLock = await lockHost();
  let server = null,
    activeBrowser = null,
    interrupted = false;
  const interruptedHandler = () => {
    interrupted = true;
    void activeBrowser?.close().catch(() => undefined);
  };
  process.once('SIGINT', interruptedHandler);
  process.once('SIGTERM', interruptedHandler);
  const runId = new Date().toISOString().replaceAll(':', '-');
  const output = path.resolve(options.output, runId);
  await mkdir(output, { recursive: true });
  const report = {
    schemaVersion: 1,
    suiteVersion: SUITE_VERSION,
    status: 'running',
    startedAt: new Date().toISOString(),
    build: null,
    calibrations: {},
    verifications: {},
    trialTimings: {},
    cases: [],
    errors: [],
    limitations: [
      'CPU reference classes, not physical-device equivalence.',
      'Software renderer frame times are informative; no mobile GPU/thermal/memory certification.',
      'Synthetic terrain responses; real Mars/network validation is a separate integration lane.',
      'World fixtures bypass construction costs; paid progression is validated separately.',
    ],
    compatibility: {},
  };
  const caseRows = new Map();
  const rowFor = (id) => {
    if (!caseRows.has(id)) {
      const row = { id, trials: [] };
      caseRows.set(id, row);
      report.cases.push(row);
    }
    return caseRows.get(id);
  };
  try {
    let url = options.url;
    if (!url) {
      await readFile(path.resolve(options.buildDir, 'index.html'));
      server = await serveBuild(options.buildDir);
      url = server.url;
    }
    report.url = url;
    report.build = await identifyBuild(url);
    const assets = await fixtureAssets(),
      executable = await executablePath(),
      flags = options.renderer === 'software' ? SOFTWARE_FLAGS : HARDWARE_FLAGS;
    const launch = {
      executablePath: executable,
      headless: true,
      args: flags,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    };
    activeBrowser = await chromium.launch(launch);
    const version = activeBrowser.version();
    await activeBrowser.close();
    activeBrowser = null;
    report.compatibility = {
      host: {
        id: process.env.BENCH_HOST_ID ?? os.hostname(),
        platform: os.platform(),
        release: os.release(),
        arch: os.arch(),
        cpuModel: os.cpus()[0]?.model ?? 'unknown',
        logicalCpus: os.cpus().length,
        totalMemoryBytes: os.totalmem(),
        node: process.version,
        gpuDriver:
          process.env.BENCH_GPU_DRIVER_ID ??
          (await readFile('/proc/driver/nvidia/version', 'utf8').then(hash, () => null)),
      },
      browser: {
        version,
        executableSha256: hash(await readFile(executable)),
        flags,
        playwrightVersion: JSON.parse(
          await readFile(
            new URL('../node_modules/@playwright/test/package.json', import.meta.url),
            'utf8'
          )
        ).version,
      },
      renderer: { description: 'pending', kind: 'unknown' },
      profiles: Object.fromEntries(
        options.profiles.map((id) => [
          id,
          {
            ...PROFILES[id],
            cpuTarget: CPU_PROFILES[id].targetScore,
            benchmark: CALIBRATION_SOURCE.benchmarkVersion,
          },
        ])
      ),
      protocol: {
        version: 4,
        calibrationBoundary:
          'fresh blank context before and after every trial; no running game during probes',
        noisePolicy: 'measured-clock-floor-v1',
        surveyGeographicSpan: 192,
        mapProjection: 'center-tangent-coslat-v1',
        surveyActions: 'three zoom steps; planning water320 then256',
        restore: 'fixture reload after terrain-sampling prepass; not a first-install cold load',
        seconds: options.seconds,
        warmup: options.warmup,
        stable: options.stable,
        maxWarmup: options.maxWarmup,
        minFrames: options.minFrames,
        repeats: options.repeats,
        soakSeconds: options.soakSeconds,
        scenarioIds: options.scenarios,
        phases: options.phases,
        cache:
          'fresh-browser-and-context; routing disables HTTP cache; warm compiled/material state per measured phase',
        network: 'local build plus pinned synthetic terrain; zero added latency',
        calibration: CALIBRATION_LIMITS,
        absoluteFps: options.absoluteFps,
      },
      seed: options.seed,
      fixtureVersion: { plan: FIXTURE_VERSION, terrain: assets.manifest },
    };
    let renderer = null;
    const fixtureFingerprints = new Map();
    for (const profileId of options.profiles)
      for (const scenarioId of options.scenarios)
        for (let repeat = 0; repeat < options.repeats; repeat++) {
          if (interrupted) throw Error('Benchmark interrupted');
          const id = `${profileId}/${scenarioId}`;
          console.log(`Running ${id} trial ${repeat + 1}/${options.repeats}`);
          const trialDir = path.join(output, `${profileId}-${scenarioId}-${repeat + 1}`);
          await mkdir(trialDir, { recursive: true });
          const trialRows = [];
          const trialKey = `${id}/${repeat + 1}`;
          let state = null;
          try {
            activeBrowser = await chromium.launch(launch);
            if (activeBrowser.version() !== version)
              throw Error('Browser version changed during suite');
            report.trialTimings[trialKey] = {
              calibrationStartedAt: new Date().toISOString(),
              order: Object.keys(report.trialTimings).length + 1,
            };
            console.log('  Calibrating trial CPU');
            const trialCalibration = await calibrateTrial(activeBrowser, profileId);
            report.calibrations[trialKey] = trialCalibration;
            report.trialTimings[trialKey].gameStartedAt = new Date().toISOString();
            const profile = PROFILES[profileId];
            state = await initializeContext(activeBrowser, profile, {
              seed: options.seed,
              url,
              assets,
            });
            const cdp = state.cdp;
            await cdp.send('Emulation.setCPUThrottlingRate', {
              rate: trialCalibration.rate,
            });
            await cdp.send('Performance.enable');
            const fixture = await setupScenario(state.page, {
              scenarioId,
              seed: options.seed,
              url: new URL('?profile=1', url).href,
              quality: profile.quality,
              isolatedContext: true,
              timeoutMs: 180000,
            });
            const clock = await measureTimerQuantum(state.page);
            const previousQuantum = report.compatibility.browser.timerQuantumMs;
            if (previousQuantum !== undefined && previousQuantum !== clock.quantumMs)
              throw Error('Document timer precision changed during suite');
            report.compatibility.browser.timerQuantumMs = clock.quantumMs;
            report.compatibility.browser.crossOriginIsolated = clock.crossOriginIsolated;
            const actualRenderer = await rendererInfo(state.page);
            if (actualRenderer.kind === 'unknown' || actualRenderer.kind !== options.renderer)
              throw Error(
                `Requested ${options.renderer} rendering, got ${JSON.stringify(actualRenderer)}`
              );
            if (renderer && fingerprint(renderer) !== fingerprint(actualRenderer))
              throw Error('Renderer changed during suite');
            renderer = actualRenderer;
            report.compatibility.renderer = renderer;
            if (
              fixtureFingerprints.has(scenarioId) &&
              fixtureFingerprints.get(scenarioId) !== fixture.fixtureFingerprint
            )
              throw Error('Fixture changed between runs/profiles');
            fixtureFingerprints.set(scenarioId, fixture.fixtureFingerprint);
            report.compatibility.fixtureVersion.materialized =
              Object.fromEntries(fixtureFingerprints);
            const settled = await waitForSettled(state.page, state.network, options);
            const coldTrace = await state.page.evaluate(() => window.__GAME_PERF__.report());
            await saveJson(path.join(trialDir, 'setup.json'), {
              fixture,
              settled,
              slowestFrames: coldTrace.slowestFrames,
              session: coldTrace.session,
            });
            const restore = {
              boundary:
                fixture.timing.fixtureReloadMs === null ? 'initial-empty-spawn' : 'fixture-restore',
              status: 'passed',
              metrics: {
                loadMs:
                  (fixture.timing.fixtureReloadMs ?? fixture.timing.coldSpawnMs) +
                  settled.elapsedMs,
              },
              checks: [
                check(
                  'fixture-structure-count',
                  fixture.state.game.placedBuildingCount === fixture.expectedCounts.structures
                ),
                check('stable-warmup', true),
              ],
              fixtureFingerprint: fixture.fixtureFingerprint,
              calibrationId: trialKey,
            };
            rowFor(`${id}/restore`).trials.push(restore);
            trialRows.push(restore);
            for (const phase of options.phases) {
              console.log(`  Measuring ${phase}`);
              const openedMs = await openView(state.page, phase);
              const phaseSettled = await waitForSettled(state.page, state.network, options);
              const loadMs = openedMs + phaseSettled.elapsedMs;
              const before = await getBenchmarkState(state.page);
              const duration = phase === 'sustain' ? options.soakSeconds : options.seconds;
              await startCapture(state.page, duration);
              await exerciseView(state.page, phase, duration, { touch: profile.hasTouch });
              const sample = await finishCapture(state.page);
              const after = await getBenchmarkState(state.page);
              const metrics = measurementMetrics(sample, loadMs);
              const checks = [
                check(
                  'enough-frame-samples',
                  sample.frames.length >= options.minFrames,
                  sample.frames.length
                ),
                check('profile-quality', sample.report.snapshot.quality === profile.quality),
                check(
                  'structure-workload-preserved',
                  after.structureIds.length === fixture.expectedCounts.structures
                ),
                check('finite-player-position', Number.isFinite(after.game.playerPosition?.y)),
                check(
                  'vertical-grounding-stable',
                  Math.abs(after.game.playerPosition.y - before.game.playerPosition.y) < 10
                ),
                check(
                  'expected-view-measured',
                  sample.scope ===
                    (phase === 'atlas' ? 'globe' : phase === 'survey' ? 'survey' : 'surface')
                ),
                check(
                  'inventory-workload-preserved',
                  JSON.stringify(after.inventory) === JSON.stringify(before.inventory)
                ),
              ];
              if (phase === 'sustain') {
                const first = sample.frames.find((frame) => Number.isFinite(frame.totalMeshes));
                const last = [...sample.frames]
                  .reverse()
                  .find((frame) => Number.isFinite(frame.totalMeshes));
                checks.push(
                  check(
                    'no-unexpected-resident-growth',
                    before.colony.settlers === after.colony.settlers
                  ),
                  check(
                    'no-sustained-mesh-growth',
                    first && last && last.totalMeshes <= first.totalMeshes + 1
                  ),
                  check('stable-idle-chunk-count', first && last && last.chunks === first.chunks)
                );
              }
              if (phase === 'traverse')
                checks.push(
                  check(
                    'real-input-moved-player',
                    Math.hypot(
                      after.game.playerPosition.x - before.game.playerPosition.x,
                      after.game.playerPosition.z - before.game.playerPosition.z
                    ) > 0.1
                  )
                );
              if (phase !== 'survey')
                checks.push(
                  check(
                    'per-frame-cpu-coverage',
                    sample.frames.filter((f) => Number.isFinite(f.cpuMs)).length >=
                      sample.frames.length * 0.9
                  )
                );
              checks.push(
                ...absoluteBudgetChecks(metrics, {
                  rendererKind: renderer.kind,
                  targetFps: options.absoluteFps,
                })
              );
              const row = {
                calibrationId: trialKey,
                status: checks.every((c) => c.passed) ? 'passed' : 'failed',
                metrics,
                checks,
                scope: sample.scope,
                frames: sample.frames.length,
                durationMs: sample.elapsedMs,
              };
              rowFor(`${id}/${phase}`).trials.push(row);
              trialRows.push(row);
              await saveJson(path.join(trialDir, `${phase}.json`), sample);
              await closeView(state.page, phase);
            }
            // Actual-input and persistence QA cannot be replaced by a passing FPS number.
            console.log('  Checking gameplay progression');
            const qa = [];
            qa.push(
              await runCheckpoint(state.page, {
                id: 'movement',
                input: profile.hasTouch ? 'touch' : 'keyboard',
              })
            );
            qa.push(await runMiningCheckpoint(state.page));
            if (scenarioId !== 'empty')
              qa.push(await runCheckpoint(state.page, { id: 'crafting' }));
            qa.push(await runCheckpoint(state.page, { id: 'atlas' }));
            qa.push(await runCheckpoint(state.page, { id: 'reload', timeoutMs: 180000 }));
            await saveJson(path.join(trialDir, 'qa.json'), qa);
            if (
              state.errors.length ||
              state.network.denied.length ||
              state.network.failed.filter((item) => item.error !== 'net::ERR_ABORTED').length
            )
              throw Error(
                JSON.stringify({
                  pageErrors: state.errors,
                  deniedRequests: state.network.denied,
                  failedRequests: state.network.failed,
                })
              );
            for (const row of trialRows) row.checks.push(check('progression-qa', true));
            await state.context.close();
            report.trialTimings[trialKey].verificationStartedAt = new Date().toISOString();
            console.log('  Verifying trial CPU');
            report.verifications[trialKey] = await verifyTrial(activeBrowser, trialCalibration);
            report.trialTimings[trialKey].verifiedAt = new Date().toISOString();
            for (const row of trialRows) row.checks.push(check('cpu-reference-verified', true));
          } catch (error) {
            const referenceFailure = error.name === 'CalibrationError';
            const message = `${id} trial ${repeat + 1}: ${error.stack ?? error}`;
            report.errors.push(message);
            if (error.name === 'CalibrationError') {
              report.calibrationFailures = report.calibrationFailures ?? {};
              report.calibrationFailures[trialKey] = {
                code: error.code,
                diagnostics: error.diagnostics,
              };
            }
            console.error(message);
            for (const phase of ['restore', ...options.phases]) {
              const key = `${id}/${phase}`;
              const existing = rowFor(key).trials;
              if (existing.length === repeat)
                existing.push({
                  status: referenceFailure ? 'invalid' : 'failed',
                  calibrationId: trialKey,
                  metrics: {},
                  checks: [
                    check(
                      referenceFailure ? 'cpu-reference-verified' : 'trial-completed',
                      false,
                      String(error)
                    ),
                  ],
                });
              else if (existing[repeat]) {
                existing[repeat].status = referenceFailure ? 'invalid' : 'failed';
                existing[repeat].checks.push(
                  check(
                    referenceFailure ? 'cpu-reference-verified' : 'progression-qa',
                    false,
                    String(error)
                  )
                );
              }
            }
            if (state)
              await state.page
                .screenshot({ path: path.join(trialDir, 'failure.png') })
                .catch(() => undefined);
          } finally {
            await activeBrowser?.close();
            activeBrowser = null;
            await saveJson(path.join(output, 'report.json'), report);
          }
        }
    if (interrupted) throw Error('Benchmark interrupted');
    const self = compareBenchmarks(report, report, comparisonPolicy(report));
    const evidence = referenceEvidence(report);
    report.validation = {
      referenceEvidence: evidence,
      calibrationsVerified:
        evidence.valid &&
        Object.keys(report.verifications).length ===
          options.profiles.length * options.scenarios.length * options.repeats &&
        Object.values(report.verifications).every((item) => item.valid),
      allQaPassed:
        report.errors.length === 0 &&
        report.cases.every((row) =>
          row.trials.every(
            (trial) => trial.status === 'passed' && trial.checks.every((item) => item.passed)
          )
        ),
      selfComparison: self.status,
      findings: [...self.findings, ...evidence.findings],
      readyForBaseline: self.status === 'pass' && report.errors.length === 0 && evidence.valid,
    };
    report.status = !report.validation.calibrationsVerified
      ? 'invalid'
      : !report.validation.allQaPassed
        ? 'failed'
        : self.status === 'pass'
          ? 'passed'
          : 'invalid';
    if (options.baseline) {
      const baseline = await readJson(options.baseline);
      requireValidRun(baseline);
      report.comparison = matchingReferences(baseline, report)
        ? compareBenchmarks(baseline, report, comparisonPolicy(baseline))
        : {
            status: 'incompatible',
            exitCode: 2,
            findings: [{ message: 'CPU reference conditions differ' }],
          };
      process.exitCode = report.comparison.exitCode;
    } else process.exitCode = report.status === 'passed' ? 0 : report.status === 'failed' ? 1 : 2;
  } catch (error) {
    report.status = interrupted ? 'interrupted' : 'invalid';
    report.errors.push(error.stack ?? String(error));
    if (error.name === 'CalibrationError')
      report.calibrationFailure = { code: error.code, diagnostics: error.diagnostics };
    process.exitCode = 2;
    console.error(error.stack ?? error);
  } finally {
    await activeBrowser?.close().catch(() => undefined);
    await server?.close();
    report.finishedAt = new Date().toISOString();
    await saveJson(path.join(output, 'report.json'), report);
    await writeFile(path.join(output, 'report.md'), markdown(report));
    process.removeListener('SIGINT', interruptedHandler);
    process.removeListener('SIGTERM', interruptedHandler);
    await releaseLock();
    console.log(`Benchmark ${report.status}: ${path.join(output, 'report.json')}`);
  }
}
main().catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 2;
});
