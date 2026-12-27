#!/usr/bin/env node
// Production-build profiler: fresh browser storage, real menu flow, no source imports.
import { chromium } from '@playwright/test';
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';

const options = { url: 'http://ashbox.tailb01c12.ts.net:4174', seconds: 20, cpuThrottle: 1, output: 'test-results/performance', device: 'desktop', quality: null };
for (let i = 2; i < process.argv.length; i++) {
  const [flag, inlineValue] = process.argv[i].split(/=(.*)/s);
  if (flag === '--help') {
    console.log('node scripts/profile-game.mjs [--url URL] [--seconds 20] [--cpu-throttle 4] [--device desktop|tablet|phone] [--quality low|balanced|high|auto] [--output DIRECTORY]');
    process.exit(0);
  }
  const key = { '--url': 'url', '--seconds': 'seconds', '--cpu-throttle': 'cpuThrottle', '--output': 'output', '--device': 'device', '--quality': 'quality' }[flag];
  if (!key || !(inlineValue || process.argv[i + 1]) || (inlineValue === undefined && process.argv[i + 1].startsWith('--'))) throw new Error(`Invalid option: ${flag}`);
  options[key] = inlineValue === undefined ? process.argv[++i] : inlineValue;
}
options.seconds = Number(options.seconds);
options.cpuThrottle = Number(options.cpuThrottle);
if (!Number.isFinite(options.seconds) || options.seconds < 1 || options.seconds > 300) throw new Error('--seconds must be 1–300');
if (!Number.isFinite(options.cpuThrottle) || options.cpuThrottle < 1 || options.cpuThrottle > 20) throw new Error('--cpu-throttle must be 1–20');
if (!['desktop', 'tablet', 'phone'].includes(options.device)) throw new Error('--device must be desktop, tablet or phone');
if (options.quality && !['low', 'balanced', 'high', 'auto'].includes(options.quality)) throw new Error('--quality must be low, balanced, high or auto');
if (!['http:', 'https:'].includes(new URL(options.url).protocol)) throw new Error('--url must be HTTP(S)');
if (options.quality) { const url = new URL(options.url); url.searchParams.set('quality', options.quality); options.url = url.href; }

const summarize = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
  return { count: sorted.length, mean: values.reduce((a, b) => a + b, 0) / values.length, p50: percentile(.5), p95: percentile(.95), p99: percentile(.99), max: sorted.at(-1) };
};
const numericLeaves = (value, prefix = '', leaves = {}) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return leaves;
  for (const [key, child] of Object.entries(value)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'number' && Number.isFinite(child)) leaves[name] = child;
    else if (child && typeof child === 'object' && !Array.isArray(child)) numericLeaves(child, name, leaves);
  }
  return leaves;
};
const output = path.resolve(options.output);
await mkdir(output, { recursive: true });
const stem = `${new Date().toISOString().replaceAll(':', '-')}-${options.device}-cpu${options.cpuThrottle}${options.quality ? `-${options.quality}` : ''}`;
const result = {
  status: 'starting', startedAt: new Date().toISOString(), options,
  measurement: 'LAB simulation: Chromium on this host. Phone/tablet viewport, touch, DPR and CPU throttling do not measure an actual iPhone, iPad, Safari, A16, or hardware GPU.',
  scenario: 'Fresh browser context; click Play; wait for player spawn and world load; idle camera after 3-second warmup.',
  errors: [],
};
let browser;
try {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (await access('/usr/bin/chromium-browser').then(() => '/usr/bin/chromium-browser').catch(() => undefined));
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl', '--enable-webgl', '--ignore-gpu-blocklist'] });
  result.browserVersion = browser.version();
  const devices = {
    desktop: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 },
    tablet: { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    phone: { viewport: { width: 393, height: 647 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  };
  result.emulation = devices[options.device];
  const context = await browser.newContext(result.emulation);
  const page = await context.newPage();
  page.on('pageerror', (error) => { if (result.errors.length < 50) result.errors.push(error.message); });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: options.cpuThrottle });
  await cdp.send('Performance.enable');
  await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('.play .button').first().click({ timeout: 60000 });
  await page.waitForFunction(() => {
    const s = window.__GAME_DEBUG__?.getState?.();
    return s?.isWorldLoading === false && s?.isPlayerSpawned === true && s?.loadedChunkCount >= 1;
  }, null, { timeout: 120000 });
  await page.evaluate(() => window.__GAME_PERF__?.start?.());
  await page.waitForTimeout(3000);
  const before = await cdp.send('Performance.getMetrics');
  result.sample = await page.evaluate(async (seconds) => {
    const frames = [], stats = [], longTasks = [];
    let observer;
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      observer = new PerformanceObserver((list) => { for (const entry of list.getEntries()) if (longTasks.length < 3000) longTasks.push({ startTime: entry.startTime, duration: entry.duration }); });
      observer.observe({ type: 'longtask' });
    }
    const scene = window.scene;
    const engine = scene?.getEngine?.();
    const renderer = (() => {
      const gl = document.querySelector('canvas')?.getContext('webgl2') || document.querySelector('canvas')?.getContext('webgl');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
    })();
    const snapshot = () => {
      const runtime = window.__GAME_DEBUG__?.getPerformanceSnapshot?.() ?? null;
      return { time: performance.now(), runtime, scene: scene ? {
        meshes: scene.meshes.length, activeMeshes: scene.getActiveMeshes().length,
        totalVertices: scene.getTotalVertices(), activeIndices: scene.getActiveIndices(),
        activeTriangles: scene.getActiveIndices() / 3,
        engineFps: engine?.getFps(), engineFrameTimeMs: engine?.getDeltaTime(),
      } : null, state: window.__GAME_DEBUG__?.getState?.() ?? null };
    };
    const start = performance.now();
    let previous, nextStats = start;
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('Frame sampling stalled')), seconds * 1000 + 30000);
      const tick = (now) => {
        if (previous !== undefined && frames.length < 20000) frames.push(now - previous);
        previous = now;
        if (now >= nextStats && stats.length < 1201) { stats.push(snapshot()); nextStats = now + 250; }
        if (now - start >= seconds * 1000) { clearTimeout(deadline); resolve(); }
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    observer?.disconnect();
    return { elapsedMs: performance.now() - start, frameTimesMs: frames, stats, longTasks, renderer, userAgent: navigator.userAgent, runtimeProfilerAvailable: typeof window.__GAME_DEBUG__?.getPerformanceSnapshot === 'function' };
  }, options.seconds);
  const after = await cdp.send('Performance.getMetrics');
  await page.evaluate(() => window.__GAME_PERF__?.stop?.());
  const prior = Object.fromEntries(before.metrics.map(({ name, value }) => [name, value]));
  result.cdpMetrics = Object.fromEntries(after.metrics.map(({ name, value }) => [name, { value, delta: value - (prior[name] ?? value) }]));
  const frames = result.sample.frameTimesMs;
  result.frameSummaryMs = summarize(frames);
  result.slowFrames = Object.fromEntries([33, 50].map((threshold) => { const count = frames.filter((value) => value > threshold).length; return [`over${threshold}ms`, { count, percent: frames.length ? count / frames.length * 100 : null }]; }));
  result.sceneSummary = Object.fromEntries(['meshes', 'activeMeshes', 'totalVertices', 'activeIndices', 'activeTriangles', 'engineFps', 'engineFrameTimeMs'].map((key) => [key, summarize(result.sample.stats.map((s) => s.scene?.[key]).filter(Number.isFinite))]));
  const runtimeSamples = result.sample.stats.map((s) => numericLeaves(s.runtime));
  result.runtimeSummary = Object.fromEntries([...new Set(runtimeSamples.flatMap(Object.keys))].map((key) => [key, summarize(runtimeSamples.map((s) => s[key]).filter(Number.isFinite))]));
  result.status = 'complete';
} catch (error) {
  result.status = 'failed';
  result.failure = error.stack || String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  result.finishedAt = new Date().toISOString();
  const jsonFile = path.join(output, `${stem}.json`);
  const f = result.frameSummaryMs;
  const report = [
    `# Game performance: ${result.status}`, '', result.measurement, '',
    `URL: ${options.url}`, `Scenario: ${result.scenario}`, `CPU throttle: ${options.cpuThrottle}×; device: ${options.device}; requested sample: ${options.seconds}s`, '',
    `Renderer: ${result.sample?.renderer ?? 'unavailable'}`,
    /swiftshader|llvmpipe|software/i.test(result.sample?.renderer ?? '') ? 'Software renderer detected: absolute frame rates describe this software-rendered lab only and cannot establish device GPU performance.' : '', '',
    f ? `Frame interval (ms): p50 ${f.p50.toFixed(2)}, p95 ${f.p95.toFixed(2)}, p99 ${f.p99.toFixed(2)}; ${f.count} frames.` : 'No completed sample.',
    ...(f ? Object.entries(result.slowFrames).map(([key, value]) => `${key}: ${value.count} (${value.percent.toFixed(1)}%)`) : []), '',
    ...(result.sceneSummary ? ['activeMeshes', 'activeTriangles', 'totalVertices'].map((key) => `${key} median: ${result.sceneSummary[key]?.p50 ?? 'unavailable'}`) : []), '',
    ...Object.entries(result.runtimeSummary ?? {}).filter(([key]) => /drawcall/i.test(key)).map(([key, value]) => `${key} median: ${value.p50}`), '',
    'Frame intervals include browser scheduling and are not GPU timings. Scene vertices count geometry, not per-frame submitted vertices. CDP duration deltas describe main-thread work during the sample.',
    'Draw calls and subsystem timings are available only when the runtime performance snapshot exposes them; missing counters are not zero.', '',
    result.failure || '', `Raw measurements: ${path.basename(jsonFile)}`, '',
  ].join('\n');
  await writeFile(jsonFile, JSON.stringify(result, null, 2));
  await writeFile(path.join(output, `${stem}.md`), report);
  console.log(report);
}
