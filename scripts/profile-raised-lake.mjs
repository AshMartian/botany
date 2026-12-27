#!/usr/bin/env node
/** Bounded UI replay; no thresholds, calibrated baseline, or physical-device claim. */
import path from 'node:path';
import os from 'node:os';
import { mkdir, writeFile, readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { serveLakeBuild } from './raised-lake/server.mjs';
import { HARDWARE_FLAGS, SOFTWARE_FLAGS } from './bench/browser.mjs';
import { startLakeTrace } from './raised-lake/trace.mjs';
import { probeLakeWorkerScope } from './raised-lake/worker-probe.mjs';
import { startLakeGpuPressure } from './raised-lake/gpu-pressure.mjs';

const HARNESS_VERSION = 5;
const SYSTEM_CHROMIUM = '/usr/bin/chromium-browser';

const PROFILES = [
  {
    name: 'desktop',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
  },
  {
    name: 'tablet-touch',
    viewport: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  },
  {
    name: 'phone-touch',
    viewport: { width: 393, height: 744 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  },
];
const selector = (id) => `[data-testid="${id}"], #${id}`;
const ui = (page, id) => page.locator(selector(id)).first();
const summarize = (values) => {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  const p = (q) => (s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * q) - 1)] : null);
  return {
    count: s.length,
    min: s[0] ?? null,
    median: p(0.5),
    p95: p(0.95),
    p99: p(0.99),
    max: s.at(-1) ?? null,
    mean: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null,
  };
};
const state = (page) =>
  page.evaluate(() => {
    const s = window.__RAISED_LAKE__.getState();
    return {
      stats: s.stats,
      paused: s.paused,
      revision: s.revision,
      workerMs: s.workerMs,
      slow: s.slow,
      wetCells: Array.from(s.depth).filter((x) => x > 0).length,
      nonfinite: Array.from(s.depth).some((x) => !Number.isFinite(x)),
      negativeCells: Array.from(s.depth).filter((x) => x < 0).length,
    };
  });
async function range(page, id, target) {
  const input = ui(page, id);
  const ticks = await input.evaluate((el, value) => {
    const min = Number(el.min || 0),
      max = Number(el.max || value),
      step = Number(el.step || 1);
    return Math.round((Math.max(min, Math.min(max, value)) - min) / step);
  }, target);
  await input.focus();
  await input.press('Home');
  for (let i = 0; i < ticks; i++) await input.press('ArrowRight');
}
async function dig(page, cdp, touch) {
  await ui(page, 'mode-dig').click();
  await range(page, 'brush-radius', 3);
  await range(page, 'brush-depth', 2);
  for (let pass = 0; pass < 4; pass++) {
    const route = await page.evaluate(() =>
      window.__RAISED_LAKE__
        .getState()
        .layout.guide.map((p) => window.__RAISED_LAKE_VIEW__.projectCell(p.x, p.z))
    );
    if (route.some((p) => !p)) throw Error('Guide projection is outside the rendered scene');
    const points = pass % 2 ? [...route].reverse() : route;
    if (touch) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...points[0], id: 1 }],
      });
      for (let i = 1; i < points.length; i++)
        for (let step = 1; step <= 3; step++) {
          const a = points[i - 1],
            b = points[i];
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: a.x + ((b.x - a.x) * step) / 3, y: a.y + ((b.y - a.y) * step) / 3, id: 1 },
            ],
          });
        }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(points[0].x, points[0].y);
      await page.mouse.down();
      for (const p of points.slice(1)) await page.mouse.move(p.x, p.y, { steps: 3 });
      await page.mouse.up();
    }
    const prior = await page.evaluate(() => window.__RAISED_LAKE__.getDiagnostics().committedSaves);
    await ui(page, 'save-lab').click();
    await page.waitForFunction((old) => {
      const d = window.__RAISED_LAKE__.getDiagnostics();
      return d.pendingSaves === 0 && d.committedSaves > old;
    }, prior);
  }
}
// Fixed host main-thread probe. It does not calibrate the worker, GPU, or any device.
async function blankProbe(context, rate) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    return await page.evaluate(() => {
      const raw = [];
      let checksum = 0;
      for (let sample = 0; sample < 7; sample++) {
        const start = performance.now();
        for (let i = 1; i <= 500_000; i++) checksum += Math.sqrt(i + sample) % 11;
        raw.push(performance.now() - start);
      }
      return { rawMs: raw, checksum };
    });
  } finally {
    await cdp.detach();
    await page.close();
  }
}
async function installProbe(page) {
  await page.evaluate(() => {
    const p = (window.__lakeProfile = {
      frames: [],
      tasks: [],
      samples: [],
      running: true,
      started: performance.now(),
      phase: 'dig',
      longTaskSupported: false,
      contextEvents: [],
      samplerDurationsMs: [],
    });
    const canvas = document.querySelector('#lake-canvas');
    for (const type of ['webglcontextlost', 'webglcontextrestored'])
      canvas.addEventListener(type, (event) =>
        p.contextEvents.push({
          type,
          at: performance.now(),
          phase: p.phase,
          statusMessage: event.statusMessage || null,
        })
      );
    performance.mark('lake-harness:probe:start');
    let previous;
    const frame = (t) => {
      if (previous !== undefined) p.frames.push({ at: t, ms: t - previous, phase: p.phase });
      previous = t;
      if (p.running) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    try {
      p.observer = new PerformanceObserver((list) =>
        p.tasks.push(
          ...list.getEntries().map((e) => ({ at: e.startTime, ms: e.duration, phase: p.phase }))
        )
      );
      p.observer.observe({ type: 'longtask', buffered: false });
      p.longTaskSupported = true;
    } catch {
      /* unsupported API is recorded, not represented as zero work */
    }
    const sample = function sampleLakeDiagnostics() {
      if (!p.running) return;
      const sampleStart = performance.now();
      if (window.__lakeTraceEnabled) performance.mark('lake-harness:sample:start');
      const s = window.__RAISED_LAKE__.getState();
      const v = window.__RAISED_LAKE_VIEW__;
      p.samples.push({
        at: performance.now(),
        phase: p.phase,
        documentHidden: document.hidden,
        visibilityState: document.visibilityState,
        diagnostics: window.__RAISED_LAKE__.getDiagnostics(),
        view: v.getDiagnostics?.() ?? null,
        workerMs: s.workerMs,
        revision: s.revision,
        stats: { ...s.stats },
        memory: performance.memory
          ? {
              usedJSHeapSize: performance.memory.usedJSHeapSize,
              totalJSHeapSize: performance.memory.totalJSHeapSize,
              jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
            }
          : null,
      });
      const sampleMs = performance.now() - sampleStart;
      p.samplerDurationsMs.push(sampleMs);
      if (window.__lakeTraceEnabled) {
        performance.mark('lake-harness:sample:end');
        performance.measure(
          'lake-harness:sample',
          'lake-harness:sample:start',
          'lake-harness:sample:end'
        );
      }
      p.timer = setTimeout(sample, 500);
    };
    sample();
  });
}
async function trial(browser, url, profile, repeat, seconds, rate, output, execution) {
  const { name: _name, ...contextOptions } = profile;
  const context = await browser.newContext(contextOptions);
  const entry = {
    profile,
    repeat,
    cpuRate: rate,
    execution,
    status: 'incomplete',
    hostStart: { at: new Date().toISOString(), loadavg: os.loadavg(), freeMemory: os.freemem() },
    errors: [],
  };
  let page;
  let trace;
  let pressure;
  try {
    entry.blankBefore = await blankProbe(context, rate);
    page = await context.newPage();
    page.on('crash', () => entry.errors.push({ kind: 'crash', message: 'Page crashed' }));
    page.on('pageerror', (e) => entry.errors.push({ kind: 'pageerror', message: e.message }));
    page.on('requestfailed', (r) =>
      entry.errors.push({ kind: 'network', url: r.url(), message: r.failure()?.errorText })
    );
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.__RAISED_LAKE__?.getState()?.bed?.length);
    entry.renderer = await page.evaluate(() => {
      const canvas = document.querySelector('#lake-canvas');
      const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
      if (!gl)
        return { classification: 'unknown', reason: 'Existing canvas WebGL context unavailable' };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const vendor = String(gl.getParameter(gl.VENDOR));
      const renderer = String(gl.getParameter(gl.RENDERER));
      const unmaskedVendor = ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)) : null;
      const unmaskedRenderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null;
      const fingerprint = `${unmaskedVendor ?? ''} ${unmaskedRenderer ?? ''}`;
      const software = /swiftshader|llvmpipe|softpipe|swrast|lavapipe|software|basic render/i.test(
        fingerprint
      );
      const hardware = /nvidia|geforce|radeon|intel|apple|adreno|mali|qualcomm|powervr|amd/i.test(
        fingerprint
      );
      return {
        classification: software ? 'software' : hardware ? 'hardware' : 'unknown',
        classificationBasis:
          'Reported existing canvas renderer; hardware label is not device validation',
        vendor,
        renderer,
        unmaskedVendor,
        unmaskedRenderer,
        version: String(gl.getParameter(gl.VERSION)),
        shadingLanguageVersion: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)),
        debugRendererInfoAvailable: !!ext,
      };
    });
    const expectedRenderer = process.env.LAKE_EXPECT_RENDERER || '';
    entry.expectedRenderer = expectedRenderer || null;
    if (
      expectedRenderer &&
      !String(entry.renderer.unmaskedRenderer || '')
        .toLowerCase()
        .includes(expectedRenderer.toLowerCase())
    ) {
      entry.rendererMismatch = true;
      throw Error(
        `Expected renderer ${expectedRenderer}, observed ${entry.renderer.unmaskedRenderer || 'unknown'}`
      );
    }
    // Low is a rendering choice; it never changes the water authority.
    const quality = ui(page, 'render-quality');
    await quality.selectOption('low');
    entry.quality = await quality.inputValue();
    if (entry.quality !== 'low') throw Error('Low rendering selection was not applied');
    entry.initial = await state(page);
    if (!entry.initial.paused) throw Error('Fresh fixture must be paused');
    if (process.env.LAKE_WORKER_SCOPE_PROBE === '1')
      entry.workerProbeBefore = await probeLakeWorkerScope(page);
    if (process.env.LAKE_DIAGNOSTIC === 'trace') {
      await page.evaluate(() => {
        window.__lakeTraceEnabled = true;
      });
      trace = await startLakeTrace({
        browser,
        page,
        cdp,
        output,
        stem: `${profile.name}-${repeat}`,
        maxMs: 60000,
      });
    }
    await installProbe(page);
    await dig(page, cdp, profile.hasTouch);
    entry.afterDig = await state(page);
    if (!(entry.afterDig.stats.excavatedVolume > entry.initial.stats.excavatedVolume))
      throw Error('Normal UI excavation did not lower terrain');
    if (process.env.LAKE_GPU_PRESSURE === '1') {
      if (entry.renderer.classification !== 'hardware')
        throw Error('GPU pressure requires observed hardware rendering');
      pressure = await startLakeGpuPressure(page, {
        expectedRenderer: process.env.LAKE_EXPECT_RENDERER,
        targetGpuMs: 8,
        maxMs: 60000,
      });
      entry.gpuPressureInitial = pressure.initial;
      if (!pressure.initial.available)
        throw Error('Owned GPU pressure unavailable; retain unsupported evidence');
    }
    await ui(page, 'simulation-speed').selectOption('4');
    await ui(page, 'play-pause').click();
    await page.evaluate(() => {
      window.__lakeProfile.phase = 'running';
      performance.mark('lake-harness:running:start');
    });
    await page.waitForTimeout(seconds * 1000);
    await page.evaluate(() => performance.mark('lake-harness:running:end'));
    await ui(page, 'play-pause').click();
    await page.waitForFunction(() => window.__RAISED_LAKE__.getState().paused);
    entry.final = await state(page);
    if (pressure) entry.gpuPressure = await pressure.stop();
    entry.raw = await page.evaluate(() => {
      const p = window.__lakeProfile;
      p.running = false;
      clearTimeout(p.timer);
      p.observer?.disconnect();
      const canvas = document.querySelector('[data-testid="lake-canvas"], #lake-canvas');
      const box = canvas.getBoundingClientRect();
      return {
        frames: p.frames,
        tasks: p.tasks,
        samples: p.samples,
        longTaskSupported: p.longTaskSupported,
        wallMs: performance.now() - p.started,
        timingMarks: performance
          .getEntriesByType('mark')
          .filter((x) => x.name.startsWith('lake-harness:'))
          .map((x) => ({ name: x.name, startTime: x.startTime, duration: x.duration })),
        documentHidden: document.hidden,
        visibilityState: document.visibilityState,
        contextEvents: p.contextEvents,
        samplerDurationsMs: p.samplerDurationsMs,
        canvas: {
          width: canvas.width,
          height: canvas.height,
          cssWidth: box.width,
          cssHeight: box.height,
          dprX: canvas.width / box.width,
          dprY: canvas.height / box.height,
          devicePixelRatio,
        },
      };
    });
    for (const event of entry.raw.contextEvents) {
      if (event.type === 'webglcontextlost')
        entry.errors.push({
          kind: 'webglcontextlost',
          message: 'Lab context loss observed',
          event,
        });
    }
    if (
      entry.gpuPressure &&
      entry.gpuPressure.pressureVerification?.pressureAcceptance !== 'measured-target-load'
    )
      entry.errors.push({
        kind: 'gpuPressureInputUnverified',
        message: 'GPU timing/target input unsupported or not verified; raw load data retained',
        verification: entry.gpuPressure.pressureVerification,
      });
    if (trace) entry.trace = await trace.stop();
    if (process.env.LAKE_WORKER_SCOPE_PROBE === '1')
      entry.workerProbeAfter = await probeLakeWorkerScope(page);
    entry.summary = {
      samplerOverheadMs: summarize(entry.raw.samplerDurationsMs),
      frameMs: summarize(entry.raw.frames.map((x) => x.ms)),
      runningFrameMs: summarize(
        entry.raw.frames.filter((x) => x.phase === 'running').map((x) => x.ms)
      ),
      observedRafHz: entry.raw.frames.filter((x) => x.phase === 'running').length / seconds,
      freezeGaps: Object.fromEntries(
        [100, 250, 1000].map((ms) => [
          String(ms),
          entry.raw.frames.filter((x) => x.ms >= ms).length,
        ])
      ),
      runningFreezeGaps: Object.fromEntries(
        [100, 250, 1000].map((ms) => [
          String(ms),
          entry.raw.frames.filter((x) => x.phase === 'running' && x.ms >= ms).length,
        ])
      ),
      longTaskMs: entry.raw.longTaskSupported ? summarize(entry.raw.tasks.map((x) => x.ms)) : null,
      workerSnapshotMs: summarize(entry.raw.samples.map((x) => x.workerMs)),
      view: {
        scope: 'Renderer diagnostics; CPU submission timing does not measure GPU completion',
        fps: summarize(entry.raw.samples.map((x) => x.view?.fps)),
        drawCalls: summarize(entry.raw.samples.map((x) => x.view?.drawCalls)),
        renderDPR: summarize(entry.raw.samples.map((x) => x.view?.renderDPR)),
        cpuRenderP95Ms: summarize(entry.raw.samples.map((x) => x.view?.renderP95Ms)),
        activeMeshes: summarize(entry.raw.samples.map((x) => x.view?.activeMeshes)),
      },
      maxAbsVolumeError: Math.max(...entry.raw.samples.map((x) => Math.abs(x.stats.volumeError))),
      finalVolumeResidual: entry.final.stats.volume - entry.initial.stats.initialVolume,
      finiteNonnegativeDepth: !entry.final.nonfinite && entry.final.negativeCells === 0,
      simSeconds: entry.final.stats.time - entry.afterDig.stats.time,
    };
    await page.screenshot({ path: `${output}/${profile.name}-${repeat}.png` });
    await page.close(); // terminate the app worker and render loop before blank diagnostic
    page = undefined;
    entry.blankAfter = await blankProbe(context, rate);
    entry.status = 'captured';
  } catch (error) {
    entry.failure = error.stack ?? String(error);
    entry.status = 'invalid';
  } finally {
    if (pressure && !entry.gpuPressure) {
      try {
        entry.gpuPressure = await pressure.stop();
      } catch (e) {
        entry.errors.push({ kind: 'gpuPressure', message: String(e) });
      }
    }
    if (trace && !entry.trace) {
      try {
        entry.trace = await trace.stop();
      } catch (e) {
        entry.errors.push({ kind: 'trace', message: String(e) });
      }
    }
    entry.hostEnd = {
      at: new Date().toISOString(),
      loadavg: os.loadavg(),
      freeMemory: os.freemem(),
    };
    await context.close();
  }
  return entry;
}
async function main() {
  const [input, folder, duration = '20', throttle = '1'] = process.argv.slice(2);
  if (!input || !folder || input === '--help') {
    console.log(
      'Usage: node scripts/profile-raised-lake.mjs BUILD_DIR_OR_URL OUTPUT_NEW_DIR [RUN_SECONDS=20] [PAGE_CPU_RATE=1]'
    );
    console.log(
      'Serial 3 repeats each desktop/tablet/phone; Low; normal UI digging + sustained running. Bounded diagnostic only. Page CDP slowdown does not verify worker slowdown; no A16/GPU/device emulation.'
    );
    process.exit(input === '--help' ? 0 : 2);
  }
  const seconds = Number(duration),
    rate = Number(throttle);
  if (!(seconds >= 10 && seconds <= 90) || !(rate >= 1 && rate <= 20))
    throw Error('RUN_SECONDS must be10..90; PAGE_CPU_RATE1..20');
  const selectedNames = process.env.LAKE_PROFILES
    ? process.env.LAKE_PROFILES.split(',').map((x) => x.trim())
    : PROFILES.map((p) => p.name);
  if (
    !selectedNames.length ||
    new Set(selectedNames).size !== selectedNames.length ||
    selectedNames.some((name) => !PROFILES.some((p) => p.name === name))
  )
    throw Error('Unknown or duplicate LAKE_PROFILES selection');
  const selectedProfiles = PROFILES.filter((p) => selectedNames.includes(p.name));
  const repeats = Number(process.env.LAKE_REPEATS || 3);
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 3)
    throw Error('LAKE_REPEATS must be 1..3');
  const rendererMode = process.env.LAKE_RENDERER_MODE || 'hardware-requested';
  const launchFlags = rendererMode === 'software' ? SOFTWARE_FLAGS : HARDWARE_FLAGS;
  const output = path.resolve(folder);
  await mkdir(output); // refuse to overwrite prior runs, including invalid trials
  let server, browser;
  const report = {
    version: 1,
    input,
    started: new Date().toISOString(),
    seconds,
    rate,
    diagnosticMode: process.env.LAKE_DIAGNOSTIC || 'normal',
    ownedGpuPressure: process.env.LAKE_GPU_PRESSURE === '1',
    workerScopeProbe: process.env.LAKE_WORKER_SCOPE_PROBE === '1',
    profileSelection: { selected: selectedProfiles.map((p) => p.name), repeats },
    environment: Object.fromEntries(
      [
        'DISPLAY',
        'WAYLAND_DISPLAY',
        'XDG_RUNTIME_DIR',
        'LIBGL_ALWAYS_SOFTWARE',
        'EGL_PLATFORM',
        'LD_LIBRARY_PATH',
      ].map((k) => [k, process.env[k] || null])
    ),
    calibrated: false,
    baselinePromotion: false,
    claim:
      'Host Chromium bounded replay. Not physical iPad/Safari, A16, GPU or whole-simulation device emulation. RAF intervals measure page scheduling, not GPU completion.',
    throttleScope:
      'Emulation.setCPUThrottlingRate sent to page session only. Dedicated-worker slowdown unverified; GPU unthrottled. Worker timing is host diagnostic.',
    references: [
      'https://chromedevtools.github.io/devtools-protocol/tot/Emulation/#method-setCPUThrottlingRate',
      'https://developer.chrome.com/blog/devtools-grounded-real-world',
    ],
    host: {
      platform: os.platform(),
      release: os.release(),
      cpus: os.cpus().map((c) => c.model),
      totalMemory: os.totalmem(),
    },
    trials: [],
  };
  try {
    let url;
    if (/^https?:\/\//.test(input)) url = new URL('/raised-lake.html', input).href;
    else {
      server = await serveLakeBuild(input);
      url = new URL('/raised-lake.html', server.url).href;
    }
    const html = await fetch(url).then((r) => {
      if (!r.ok) throw Error(`HTML HTTP${r.status}`);
      return r.text();
    });
    report.target = { url, htmlSha256: createHash('sha256').update(html).digest('hex') };
    const entry = html.match(/<script[^>]+src="([^"]+)"/);
    if (entry) {
      const asset = new URL(entry[1], url).href;
      const bytes = Buffer.from(await fetch(asset).then((r) => r.arrayBuffer()));
      report.target.entry = asset;
      report.target.entrySha256 = createHash('sha256').update(bytes).digest('hex');
    }
    const executable = SYSTEM_CHROMIUM;
    const resolvedExecutable = await realpath(executable);
    const executableBytes = await readFile(resolvedExecutable);
    const sourceFile = fileURLToPath(import.meta.url);
    report.harness = {
      version: HARNESS_VERSION,
      sourceFile,
      sourceScriptSHA256: createHash('sha256')
        .update(await readFile(sourceFile))
        .digest('hex'),
    };
    try {
      const manifestFile = path.resolve(path.dirname(sourceFile), '..', 'manifest.json');
      report.harness.archiveManifestSHA256 = createHash('sha256')
        .update(await readFile(manifestFile))
        .digest('hex');
      report.harness.archiveManifestPath = manifestFile;
    } catch {
      report.harness.archiveManifestSHA256 = null;
    }
    report.launch = {
      executable,
      resolvedExecutable,
      launcherSHA256: createHash('sha256').update(executableBytes).digest('hex'),
      requestedFlags: launchFlags,
      rendererMode,
      headless: true,
      display: process.env.DISPLAY || null,
    };
    browser = await chromium.launch({
      executablePath: executable,
      args: launchFlags,
      headless: true,
    });
    report.browser = browser.version();
    const browserCDP = await browser.newBrowserCDPSession();
    try {
      report.launch.browserVersion = await browserCDP.send('Browser.getVersion');
    } catch (error) {
      report.launch.browserVersionError = String(error);
    }
    try {
      report.launch.actualCommandLine = (
        await browserCDP.send('Browser.getBrowserCommandLine')
      ).arguments;
      const binary = report.launch.actualCommandLine[0];
      report.launch.actualBinary = await realpath(binary);
      report.launch.actualBinarySHA256 = createHash('sha256')
        .update(await readFile(report.launch.actualBinary))
        .digest('hex');
    } catch (error) {
      report.launch.actualBinaryMetadataError = String(error);
    }
    await browserCDP.detach();
    const execution = {
      harness: report.harness,
      launch: report.launch,
      runtimeTarget: report.target,
    };
    for (const profile of selectedProfiles)
      for (let repeat = 1; repeat <= repeats; repeat++) {
        const result = await trial(browser, url, profile, repeat, seconds, rate, output, execution);
        report.trials.push(result);
        await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
        if (result.rendererMismatch)
          throw Error('Renderer expectation failed; campaign stopped without retry.');
        console.log(
          JSON.stringify({
            profile: profile.name,
            repeat,
            status: result.status,
            summary: result.summary,
            failure: result.failure,
          })
        );
      }
    report.completed = new Date().toISOString();
    if (report.trials.some((t) => t.status !== 'captured' || t.errors.length)) process.exitCode = 1;
  } catch (error) {
    report.failure = error.stack ?? String(error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    await server?.close();
    await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
}
main().catch((e) => {
  console.error(e.stack ?? e);
  process.exitCode = 1;
});
