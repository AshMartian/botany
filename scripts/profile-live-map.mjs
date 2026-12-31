#!/usr/bin/env node
// Fixed input host comparison. Never an iPad/GPU emulator or an accepted-baseline promotion.
import path from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { chromium } from '@playwright/test';
import { serveBuild } from './bench/server.mjs';
import {
  initializeContext,
  fixtureAssets,
  rendererInfo,
  HARDWARE_FLAGS,
} from './bench/browser.mjs';
import { setupScenario } from './bench/scenarios.mjs';
import { calibrateTrial, verifyTrial } from './bench/trial-calibration.mjs';
import { acquireBenchmarkHostLock, HostQuietMonitor } from './bench/host-quiet.mjs';
import {
  LIVE_MAP_PROTOCOL,
  planLiveMapTrials,
  summarizeLiveMapCapture,
  liveMapComparison,
  liveMapWaterPreviewActions,
} from './bench/live-map-report.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
// A foreground clock qualification, not a GPU/device calibration or an FPS target.
export const LIVE_MAP_CLOCK_READINESS = Object.freeze({
  sampleMs: 1200,
  timeoutMs: 5000,
  minIntervals: 12,
  maxMedianMs: 100,
  maxGapMs: LIVE_MAP_PROTOCOL.maxFrameGapMs,
});
const foreground = (state) =>
  state?.hidden === false && state.visibilityState === 'visible' && state.focused === true;

export function assessLiveMapClock(probe) {
  const findings = [];
  if (
    !foreground(probe?.before) ||
    !foreground(probe?.after) ||
    probe?.foregroundLost !== false ||
    !Array.isArray(probe?.transitions) ||
    probe.transitions.some((state) => !foreground(state))
  )
    findings.push('Page was not continuously visible and focused');
  const intervals = probe?.intervals;
  if (
    !Array.isArray(intervals) ||
    intervals.length < LIVE_MAP_CLOCK_READINESS.minIntervals ||
    intervals.some((ms) => !Number.isFinite(ms) || ms <= 0)
  )
    findings.push('Insufficient or invalid animation-frame samples');
  else {
    const ordered = [...intervals].sort((a, b) => a - b);
    if (ordered[Math.floor(ordered.length / 2)] > LIVE_MAP_CLOCK_READINESS.maxMedianMs)
      findings.push('Animation-frame clock is throttled');
    if (ordered.at(-1) > LIVE_MAP_CLOCK_READINESS.maxGapMs)
      findings.push('Animation-frame clock stalled during readiness');
  }
  if (
    !Number.isFinite(probe?.elapsedMs) ||
    probe.elapsedMs < LIVE_MAP_CLOCK_READINESS.sampleMs - 20 ||
    !Number.isFinite(probe?.hostElapsedMs) ||
    probe.hostElapsedMs > LIVE_MAP_CLOCK_READINESS.timeoutMs
  )
    findings.push('Frame-clock observation did not complete within its bounded window');
  return { valid: findings.length === 0, findings };
}

export async function ensureLiveMapFrameClock(page) {
  const began = performance.now();
  let watchdog;
  try {
    // Bringing a tab forward does not establish that GNOME/compositor RAF is running.
    const operation = (async () => {
      await page.bringToFront();
      return page.evaluate(
        ({ sampleMs }) =>
          new Promise((resolve) => {
            const state = () => ({
              at: performance.now(),
              hidden: document.hidden,
              visibilityState: document.visibilityState,
              focused: document.hasFocus(),
            });
            const began = performance.now();
            const probe = {
              before: state(),
              transitions: [],
              intervals: [],
              foregroundLost: false,
            };
            const changed = () => {
              if (document.hidden || document.visibilityState !== 'visible' || !document.hasFocus())
                probe.foregroundLost = true;
              if (probe.transitions.length < 32) probe.transitions.push(state());
            };
            document.addEventListener('visibilitychange', changed);
            window.addEventListener('focus', changed);
            window.addEventListener('blur', changed);
            let previous, raf;
            const frame = (now) => {
              if (previous !== undefined && probe.intervals.length < 512)
                probe.intervals.push(now - previous);
              previous = now;
              raf = requestAnimationFrame(frame);
            };
            raf = requestAnimationFrame(frame);
            setTimeout(() => {
              cancelAnimationFrame(raf);
              document.removeEventListener('visibilitychange', changed);
              window.removeEventListener('focus', changed);
              window.removeEventListener('blur', changed);
              resolve({ ...probe, after: state(), elapsedMs: performance.now() - began });
            }, sampleMs);
          }),
        LIVE_MAP_CLOCK_READINESS
      );
    })();
    const probe = await Promise.race([
      operation,
      new Promise((_, reject) => {
        watchdog = setTimeout(
          () => reject(Error('Foreground frame-clock probe timed out')),
          LIVE_MAP_CLOCK_READINESS.timeoutMs
        );
      }),
    ]);
    const evidence = {
      ...probe,
      hostElapsedMs: performance.now() - began,
      limits: LIVE_MAP_CLOCK_READINESS,
    };
    Object.assign(evidence, assessLiveMapClock(evidence));
    if (!evidence.valid) {
      const error = Error(`Unusable foreground frame clock: ${evidence.findings.join('; ')}`);
      error.diagnostics = evidence;
      throw error;
    }
    return evidence;
  } catch (error) {
    if (!error.diagnostics)
      error.diagnostics = {
        valid: false,
        findings: [error.message],
        hostElapsedMs: performance.now() - began,
        limits: LIVE_MAP_CLOCK_READINESS,
      };
    throw error;
  } finally {
    clearTimeout(watchdog);
  }
}

export function assertLiveMapForegroundCapture(capture) {
  if (
    capture?.foregroundLost !== false ||
    !Array.isArray(capture?.foreground) ||
    !capture.foreground.length ||
    capture.foreground.some((state) => !foreground(state))
  )
    throw Error('Measured page lost visibility or focus; trial is incomparable');
}
async function fingerprint(build) {
  const html = await readFile(path.join(build, 'index.html'), 'utf8');
  const entry = html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  if (!entry) throw Error('Production entry missing');
  const bytes = await readFile(path.join(build, entry.replace(/^\//, '')));
  return {
    directory: path.resolve(build),
    entry,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}
async function installProbe(page) {
  await page.evaluate(() => {
    const capture = { phase: '', phases: {}, frames: [], tasks: [], states: [], running: true };
    const recordForeground = () => {
      if (capture.foreground.length < 128)
        capture.foreground.push({
          at: performance.now(),
          hidden: document.hidden,
          visibilityState: document.visibilityState,
          focused: document.hasFocus(),
        });
      if (document.hidden || document.visibilityState !== 'visible' || !document.hasFocus())
        capture.foregroundLost = true;
    };
    capture.foreground = [];
    capture.foregroundLost = false;
    capture.recordForeground = recordForeground;
    recordForeground();
    document.addEventListener('visibilitychange', recordForeground);
    window.addEventListener('focus', recordForeground);
    window.addEventListener('blur', recordForeground);
    window.__LIVE_MAP_CAPTURE__ = capture;
    let previous = performance.now();
    const frame = (now) => {
      if (!capture.running) return;
      if (previous && capture.phase)
        capture.frames.push({ phase: capture.phase, ms: now - previous, at: now });
      previous = now;
      capture.raf = requestAnimationFrame(frame);
    };
    capture.raf = requestAnimationFrame(frame);
    capture.observer = new PerformanceObserver((list) =>
      capture.tasks.push(...list.getEntries().map((e) => ({ at: e.startTime, ms: e.duration })))
    );
    capture.observer.observe({ type: 'longtask' });
    capture.timer = setInterval(() => {
      const survey = document.querySelector('.surface-survey');
      const canvas = survey?.querySelector('canvas');
      const globe = document.querySelector('.planet-canvas');
      const getter =
        survey?.liveMapDiagnostics ?? canvas?.liveMapDiagnostics ?? globe?.liveMapDiagnostics;
      capture.states.push({
        at: performance.now(),
        phase: capture.phase,
        dataset: survey ? { ...survey.dataset } : null,
        diagnostics: typeof getter === 'function' ? getter() : (getter ?? null),
      });
    }, 250);
  });
}
async function runPhase(page, name, duration, actions = []) {
  await page.evaluate((name) => {
    const c = window.__LIVE_MAP_CAPTURE__;
    c.phase = name;
    c.phases[name] = { start: performance.now(), inputs: [] };
  }, name);
  const began = performance.now();
  for (const [index, action] of actions.entries()) {
    const due = began + index * ((duration * 0.8) / Math.max(1, actions.length));
    await pause(due - performance.now());
    const started = performance.now();
    await action();
    await page.evaluate(
      ({ name, index, lateMs, dispatchMs }) =>
        window.__LIVE_MAP_CAPTURE__.phases[name].inputs.push({ index, lateMs, dispatchMs }),
      { name, index, lateMs: started - due, dispatchMs: performance.now() - started }
    );
  }
  await pause(began + duration - performance.now());
  await page.evaluate((name) => {
    const c = window.__LIVE_MAP_CAPTURE__;
    c.phases[name].end = performance.now();
    c.phase = '';
  }, name);
}
async function snapshot(page) {
  return page.evaluate(() => ({
    position: window.__GAME_DEBUG__?.getState()?.playerPosition,
    waypoint: localStorage.getItem('terraform-navigation-v1'),
    visible: !document.hidden,
  }));
}
async function finishProbe(page) {
  return page.evaluate(() => {
    const c = window.__LIVE_MAP_CAPTURE__;
    c.running = false;
    cancelAnimationFrame(c.raf);
    clearInterval(c.timer);
    c.observer.disconnect();
    c.recordForeground();
    document.removeEventListener('visibilitychange', c.recordForeground);
    window.removeEventListener('focus', c.recordForeground);
    window.removeEventListener('blur', c.recordForeground);
    return {
      phases: c.phases,
      frames: c.frames,
      tasks: c.tasks,
      states: c.states,
      foreground: c.foreground,
      foregroundLost: c.foregroundLost,
    };
  });
}
const cleanupDeadline = async (operation, timeoutMs) => {
  let timer;
  try {
    return await Promise.race([
      operation(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Cleanup deadline')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
/** Cleanup is part of trial validity, and only touches handles owned by this runner. */
export async function closeLiveMapTrial(
  { row, context, browser, hostGuard, onBrowser },
  timeoutMs = 5000
) {
  const cleanup = {
    contextClosed: !context,
    browserClosed: !browser,
    processesClosed: false,
    processesClosedAt: null,
  };
  if (context)
    try {
      await cleanupDeadline(() => context.close(), timeoutMs);
      cleanup.contextClosed = true;
    } catch {
      hostGuard.fail('CONTEXT_CLEANUP_FAILED');
    }
  if (browser)
    try {
      await cleanupDeadline(() => browser.close(), timeoutMs);
      if (typeof browser.isConnected !== 'function' || browser.isConnected())
        throw Error('Browser remains connected');
      cleanup.browserClosed = true;
    } catch {
      hostGuard.fail('BROWSER_CLEANUP_FAILED');
    }
  try {
    const closure = await hostGuard.verifyTrialClosed();
    cleanup.processesClosed = closure.closed === true;
    cleanup.processesClosedAt = closure.time;
  } catch {
    hostGuard.fail('PROCESS_CLOSURE_UNVERIFIED');
  }
  const closed = cleanup.contextClosed && cleanup.browserClosed && cleanup.processesClosed;
  if (row) {
    row.cleanupAttempts = [...(row.cleanupAttempts ?? []), cleanup];
    row.cleanup = cleanup;
    if (!closed) {
      row.complete = false;
      if (!row.error)
        row.error = {
          name: 'CleanupError',
          message: 'Trial cleanup could not be verified',
          diagnostics: cleanup,
        };
    }
  }
  if (closed) onBrowser(null);
  else hostGuard.fail('TRIAL_CLEANUP_FAILED');
  return closed;
}
async function trial(spec, artifact, assets, output, hostGuard, onBrowser) {
  const row = {
    ...spec,
    artifactInfo: artifact,
    complete: false,
    quietConfirmed: process.env.LIVE_MAP_QUIET_CONFIRMED === '1',
    startedAt: new Date().toISOString(),
    hostWindow: { start: hostGuard.time() },
    throttleScope: {
      page: spec.rate,
      worker: 'not normalized; page throttle does not establish worker rate',
      gpu: 'actual hardware; no GPU slowdown emulation',
    },
  };
  const server = await serveBuild(artifact.directory);
  let browser, context;
  try {
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
      headless: false,
      args: [...HARDWARE_FLAGS, '--ignore-gpu-blocklist'],
    });
    onBrowser(browser);
    row.reference = await calibrateTrial(browser, 'desktop');
    const app = await initializeContext(browser, spec.profile, {
      seed: 42,
      url: server.url,
      assets,
    });
    context = app.context;
    await app.cdp.send('Emulation.setCPUThrottlingRate', { rate: spec.rate });
    await setupScenario(app.page, {
      scenarioId: spec.scenario,
      seed: 42,
      url: server.url,
      quality: 'low',
      isolatedContext: true,
    });
    row.renderer = await rendererInfo(app.page);
    if (row.renderer.kind !== 'hardware') throw Error('Hardware renderer was not verified');
    row.frameClock = {};
    row.frameClock.before = await ensureLiveMapFrameClock(app.page);
    row.before = await snapshot(app.page);
    await app.cdp.send('Performance.enable');
    const prior = await app.cdp.send('Performance.getMetrics');
    await installProbe(app.page);
    await runPhase(app.page, 'cold-globe', LIVE_MAP_PROTOCOL.phases['cold-globe'], [
      async () => {
        await app.page.keyboard.press('m');
        await app.page.locator('.orbital-map').waitFor();
        if (await app.page.getByRole('checkbox', { name: 'Show potential inundation', includeHidden: true }).isChecked())
          throw Error(
            'Protocol v2 requires both artifacts to start dry; rebuild the matched control.'
          );
      },
    ]);
    const globe = await app.page.locator('.planet-canvas').boundingBox();
    await app.page.mouse.move(globe.x + globe.width / 2, globe.y + globe.height / 2);
    await runPhase(
      app.page,
      'zoom-in',
      LIVE_MAP_PROTOCOL.phases['zoom-in'],
      Array.from({ length: 30 }, () => () => app.page.mouse.wheel(0, -200))
    );
    await app.page.locator('.surface-survey').waitFor({ timeout: 15000 });
    await runPhase(app.page, 'dwell', LIVE_MAP_PROTOCOL.phases.dwell);
    const box = await app.page.locator('.surface-survey canvas').boundingBox();
    const pan = async (direction) => {
      const x = box.x + box.width / 2,
        y = box.y + box.height * 0.55;
      if (spec.profile.hasTouch) {
        await app.cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y, id: 1 }],
        });
        for (let i = 1; i <= 8; i++)
          await app.cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: x + (direction * box.width * 0.22 * i) / 8, y, id: 1 }],
          });
        await app.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await app.page.mouse.move(x, y);
        await app.page.mouse.down();
        await app.page.mouse.move(x + direction * box.width * 0.22, y, { steps: 8 });
        await app.page.mouse.up();
      }
    };
    await runPhase(
      app.page,
      'pan',
      LIVE_MAP_PROTOCOL.phases.pan,
      Array.from({ length: 8 }, (_, i) => () => pan(i % 2 ? 1 : -1))
    );
    // Opening optional controls is setup, outside the measured water-input phase.
    const planning = app.page.locator('.water-settings > summary');
    if ((await planning.count()) && !(await planning.evaluate((el) => el.parentElement.open)))
      await planning.click();
    const slider = app.page.locator('#future-water');
    await runPhase(
      app.page,
      'water-preview',
      LIVE_MAP_PROTOCOL.phases['water-preview'],
      liveMapWaterPreviewActions(
        app.page.getByRole('checkbox', { name: 'Show potential inundation' }),
        slider
      )
    );
    await app.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await runPhase(
      app.page,
      'zoom-roundtrip',
      LIVE_MAP_PROTOCOL.phases['zoom-roundtrip'],
      Array.from({ length: 24 }, (_, i) => () => app.page.mouse.wheel(0, i < 12 ? 250 : -250))
    );
    row.capture = await finishProbe(app.page);
    assertLiveMapForegroundCapture(row.capture);
    row.frameClock.after = await ensureLiveMapFrameClock(app.page);
    row.metrics = summarizeLiveMapCapture(row.capture);
    const after = await app.cdp.send('Performance.getMetrics'),
      old = Object.fromEntries(prior.metrics.map((x) => [x.name, x.value]));
    row.browserMetrics = Object.fromEntries(
      after.metrics
        .filter((x) => /Duration|HeapUsedSize/.test(x.name))
        .map((x) => [x.name, { value: x.value, delta: x.value - (old[x.name] ?? 0) }])
    );
    row.after = await snapshot(app.page);
    row.errors = [...app.errors];
    row.network = {
      requests: app.network.requests,
      terrainRequests: app.network.terrainRequests,
      failed: app.network.failed,
      denied: app.network.denied,
    };
    const a = row.before.position,
      b = row.after.position;
    if (
      !a ||
      !b ||
      Math.hypot(a.x - b.x, a.z - b.z) > 1e-5 ||
      JSON.stringify(JSON.parse(row.before.waypoint || '{}').waypoint ?? null) !==
        JSON.stringify(JSON.parse(row.after.waypoint || '{}').waypoint ?? null)
    )
      throw Error('Map inputs changed geographic player position or saved waypoint');
    if (!row.after.visible) throw Error('Measured tab became hidden');
    await context.close();
    context = null;
    row.verification = await verifyTrial(browser, row.reference);
    row.complete = true;
  } catch (error) {
    row.error = { name: error.name, message: error.message, diagnostics: error.diagnostics };
  } finally {
    await closeLiveMapTrial({ row, context, browser, hostGuard, onBrowser });
    try {
      await server.close();
      row.cleanup.serverClosed = true;
    } catch {
      row.complete = false;
      row.cleanup.serverClosed = false;
      hostGuard.fail('SERVER_CLEANUP_FAILED');
    }
    row.finishedAt = new Date().toISOString();
    row.hostWindow.end = hostGuard.time();
    await writeFile(path.join(output, spec.id + '.json'), JSON.stringify(row, null, 2) + '\n', {
      flag: 'wx',
    });
  }
  return row;
}
export async function main(args = process.argv.slice(2)) {
  const [control, candidate, folder] = args;
  if (!control || !candidate || !folder)
    throw Error('Usage: profile-live-map.mjs CONTROL_BUILD CANDIDATE_BUILD OUTPUT_DIRECTORY');
  const output = path.resolve(folder);
  await mkdir(output, { recursive: true });
  const repeats = Number(process.env.LIVE_MAP_REPEATS || 3),
    planned = planLiveMapTrials(repeats);
  const releaseLock = await acquireBenchmarkHostLock();
  let report,
    hostGuard,
    activeBrowser,
    interrupted = false;
  const interrupt = () => {
    interrupted = true;
    hostGuard?.fail('INTERRUPTED');
    void activeBrowser?.close().catch(() => undefined);
  };
  const onBrowser = (browser) => {
    activeBrowser = browser;
    if (interrupted) void browser?.close().catch(() => undefined);
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    const artifacts = {
        control: await fingerprint(control),
        candidate: await fingerprint(candidate),
      },
      assets = await fixtureAssets();
    report = {
      protocol: LIVE_MAP_PROTOCOL,
      artifacts,
      fixtureManifest: assets.manifest,
      planned,
      trials: [],
      startedAt: new Date().toISOString(),
      scope:
        'Fixed page-CPU host comparison; workers/GPU are not normalized to a mobile device. No device certification or baseline promotion.',
    };
    await writeFile(path.join(output, 'plan.json'), JSON.stringify(report, null, 2) + '\n', {
      flag: 'wx',
    });
    hostGuard = new HostQuietMonitor();
    await hostGuard.start();
    if (interrupted) hostGuard.fail('INTERRUPTED');
    for (const spec of planned) {
      if (!hostGuard.valid) break;
      console.log('START', spec.id);
      report.trials.push(
        await trial(spec, artifacts[spec.artifact], assets, output, hostGuard, onBrowser)
      );
      console.log(
        'END',
        spec.id,
        report.trials.at(-1).complete ? 'complete' : report.trials.at(-1).error?.message
      );
    }
  } finally {
    let proof;
    try {
      if (activeBrowser)
        await closeLiveMapTrial({
          row: report?.trials.at(-1),
          browser: activeBrowser,
          hostGuard,
          onBrowser,
        });
      proof = hostGuard ? await hostGuard.finish() : null;
    } catch {
      proof = { schema: 'host-quiet-v1', valid: false, findings: ['MONITOR_FINALIZATION_FAILED'] };
    } finally {
      const released = await releaseLock();
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', interrupt);
      if (interrupted)
        proof = { ...proof, valid: false, findings: [...(proof?.findings ?? []), 'INTERRUPTED'] };
      if (report) report.hostQuiet = { ...proof, lock: { acquired: true, released } };
    }
  }
  report.comparison = liveMapComparison(report.trials, {
    repeats,
    planned,
    hostQuiet: report.hostQuiet,
  });
  report.finishedAt = new Date().toISOString();
  await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(JSON.stringify(report.comparison, null, 2));
  if (!report.comparison.comparable) process.exitCode = 2;
  else if (!report.comparison.performancePass) process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error.stack ?? error);
    process.exitCode = 1;
  });
