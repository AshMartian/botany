import { chromium } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { serveBuild } from '../bench/server.mjs';
import { fileURLToPath } from 'node:url';
import { fixtureAssets, installBenchmarkNetwork, rendererInfo } from '../bench/browser.mjs';
export function mapColdCanvasProbe() {
  const rows = [];
  window.__COLD_API__ = rows;
  const canvas = HTMLCanvasElement.prototype,
    original = canvas.getContext;
  const contexts = new WeakSet();
  const dimensions = (c) => ({ width: c.width, height: c.height });
  const css = (c) => {
    const r = c.getBoundingClientRect();
    return { width: r.width, height: r.height };
  };
  for (const axis of ['width', 'height']) {
    const descriptor = Object.getOwnPropertyDescriptor(canvas, axis);
    if (!descriptor?.get || !descriptor?.set || !descriptor.configurable)
      throw Error('Canvas size instrumentation unavailable');
    Object.defineProperty(canvas, axis, {
      ...descriptor,
      set(value) {
        if (!this.classList.contains('planet-canvas')) {
          descriptor.set.call(this, value);
          return;
        }
        const before = dimensions(this),
          phase = contexts.has(this) ? 'after-context' : 'before-context',
          begin = performance.now();
        try {
          descriptor.set.call(this, value);
        } finally {
          const ms = performance.now() - begin;
          if (rows.length < 4096)
            rows.push({
              name: 'canvas.' + axis,
              phase,
              at: begin,
              ms,
              requested: value,
              before,
              after: dimensions(this),
              css: css(this),
            });
        }
      },
    });
  }
  canvas.getContext = function (...args) {
    const begin = performance.now(),
      phase = contexts.has(this) ? 'after-context' : 'before-context';
    let result;
    try {
      result = original.apply(this, args);
      if (result && /^(webgl2?|experimental-webgl)$/.test(args[0])) contexts.add(this);
      return result;
    } finally {
      if (this.classList.contains('planet-canvas') && rows.length < 4096)
        rows.push({
          name: 'getContext:' + args[0],
          phase,
          succeeded: !!result,
          at: begin,
          ms: performance.now() - begin,
          backing: dimensions(this),
          css: css(this),
        });
    }
  };
  for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
    if (type)
      for (const name of [
        'texImage2D',
        'texSubImage2D',
        'bufferData',
        'renderbufferStorage',
        'renderbufferStorageMultisample',
      ]) {
        const original = type.prototype[name];
        if (typeof original !== 'function') continue;
        type.prototype[name] = function (...args) {
          if (!this.canvas?.classList.contains('planet-canvas')) return original.apply(this, args);
          const begin = performance.now();
          try {
            return original.apply(this, args);
          } finally {
            if (rows.length < 4096) rows.push({ name, at: begin, ms: performance.now() - begin });
          }
        };
      }
}

async function main() {
  const [artifact, output] = process.argv.slice(2);
  if (!artifact || !output?.startsWith('/mnt/sammy/code/.codex-map-cold-20261227/'))
    throw Error('Immutable artifact and external output required');
  await mkdir(output, { recursive: true });
  const html = await readFile(path.join(artifact, 'index.html'), 'utf8');
  const entry = html.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  if (!entry) throw Error('Immutable entry missing');
  const entrySha256 = createHash('sha256')
    .update(await readFile(path.join(artifact, entry)))
    .digest('hex');
  const server = await serveBuild(artifact);
  let browser, context, cdp, profile, error;
  const report = {
    scope:
      'ONE host-concurrent uncalibrated 15s maximum post-spawn cold-map attribution; API wrappers, CSS size reads and CPU sampling perturb timing; synchronous API durations exclude GPU completion; no gate clearance, comparison, device or baseline promotion',
    artifact,
    entry,
    entrySha256,
    startedAt: new Date().toISOString(),
    headless: process.env.LIVE_MAP_HEADLESS === '1',
    angle: process.env.LIVE_MAP_ANGLE || 'gl',
    errors: [],
  };
  try {
    browser = await chromium.launch({
      headless: process.env.LIVE_MAP_HEADLESS === '1',
      executablePath: '/usr/bin/chromium-browser',
      args: [
        '--no-sandbox',
        '--use-gl=angle',
        `--use-angle=${process.env.LIVE_MAP_ANGLE || 'gl'}`,
        '--enable-webgl',
        '--ignore-gpu-blocklist',
      ],
    });
    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    await installBenchmarkNetwork(context, { url: server.url, assets: await fixtureAssets() });
    await context.addInitScript(mapColdCanvasProbe);
    const page = await context.newPage();
    page.on('pageerror', (e) => report.errors.push(e.message));
    await page.goto(new URL('/?quality=low', server.url).href);
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__?.getState();
        return s?.isPlayerSpawned && !s.isWorldLoading;
      },
      null,
      { timeout: 90000 }
    );
    cdp = await context.newCDPSession(page);
    report.renderer = await rendererInfo(page);
    report.pageCpuRate = 1;
    report.rendererVerificationScope =
      'Main game WebGL context before capture; no physical-device certification';
    if (report.renderer.kind !== 'hardware') throw Error('Hardware renderer not verified');
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
    await cdp.send('Profiler.start');
    let timer;
    const began = Date.now();
    try {
      await Promise.race([
        (async () => {
          await page.keyboard.press('m');
          await page.locator('.planet-canvas').waitFor({ state: 'visible', timeout: 12000 });
          await page.waitForTimeout(8000);
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('15s observation deadline')), 15000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      report.observationHostMs = Date.now() - began;
      profile = (await cdp.send('Profiler.stop')).profile;
    }
    Object.assign(
      report,
      await page.evaluate(() => {
        const c = document.querySelector('.planet-canvas'),
          g = c?.liveMapDiagnostics,
          d = typeof g === 'function' ? g() : g;
        return {
          api: window.__COLD_API__,
          globe: d,
          foreground: { hidden: document.hidden, focused: document.hasFocus() },
        };
      })
    );
  } catch (e) {
    error = e;
    report.error = { name: e.name, message: e.message };
  } finally {
    if (profile) await writeFile(path.join(output, 'cold.cpuprofile'), JSON.stringify(profile));
    if (cdp) await cdp.detach().catch(() => undefined);
    if (context) await context.close();
    if (browser) {
      await browser.close();
      report.browserClosed = !browser.isConnected();
    }
    await server.close();
    report.finishedAt = new Date().toISOString();
    await writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  }
  if (error) throw error;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
