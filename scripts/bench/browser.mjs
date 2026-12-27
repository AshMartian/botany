import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { installSeed } from './protocol.mjs';

export const SOFTWARE_FLAGS = [
  '--no-sandbox',
  '--use-gl=angle',
  '--use-angle=swiftshader-webgl',
  '--enable-unsafe-swiftshader',
  '--enable-webgl',
];
export const HARDWARE_FLAGS = [
  '--no-sandbox',
  '--use-gl=angle',
  '--use-angle=gl',
  '--enable-webgl',
];
export async function executablePath() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    chromium.executablePath(),
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const name of candidates) {
    if (
      await access(name).then(
        () => true,
        () => false
      )
    )
      return name;
  }
  throw Error(
    'Chromium missing: run npx playwright install chromium, or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.'
  );
}
export async function fixtureAssets() {
  const folder = path.resolve('benchmarks/fixtures');
  const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
  const buffers = {};
  for (const [name, info] of Object.entries(manifest.files)) {
    assert(!name.includes('/') && !name.includes('..'), 'Invalid fixture filename');
    const data = await readFile(path.join(folder, name));
    assert.equal(
      createHash('sha256').update(data).digest('hex'),
      info.sha256,
      'Fixture hash mismatch'
    );
    buffers[name] = data;
  }
  return { manifest, buffers };
}
/** Route only the owned context. Live remote terrain is deliberately excluded from CPU regression runs. */
export async function installBenchmarkNetwork(context, { url, assets }) {
  const origin = new URL(url).origin;
  const state = { pending: new Set(), denied: [], failed: [], requests: 0, terrainRequests: 0 };
  context.on('request', (request) => {
    state.pending.add(request);
    state.requests++;
  });
  context.on('requestfinished', (request) => state.pending.delete(request));
  context.on('response', (response) => {
    if (response.status() >= 400)
      state.failed.push({ url: response.url(), error: `HTTP ${response.status()}` });
  });
  context.on('requestfailed', (request) => {
    state.pending.delete(request);
    state.failed.push({ url: request.url(), error: request.failure()?.errorText });
  });
  await context.route('**/*', async (route) => {
    const requested = new URL(route.request().url());
    if (requested.origin === origin) return route.continue();
    if (
      requested.hostname === 'ashmartian.com' &&
      /^\/mars\/patch_\d+_\d+(?:\.raw|_color\.jpg)$/.test(requested.pathname)
    ) {
      state.terrainRequests++;
      const image = requested.pathname.endsWith('.jpg');
      return route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
        contentType: image ? 'image/png' : 'application/octet-stream',
        body: assets.buffers[image ? 'survey-v1.png' : 'terrain-v1.raw'],
      });
    }
    state.denied.push(requested.href);
    return route.abort('blockedbyclient');
  });
  return state;
}
export async function initializeContext(browser, profile, { seed, url, assets }) {
  const { viewport, deviceScaleFactor, hasTouch, isMobile, hardwareConcurrency } = profile;
  const emulation = { viewport, deviceScaleFactor, hasTouch, isMobile };
  const context = await browser.newContext(emulation);
  context.setDefaultTimeout(30000);
  context.setDefaultNavigationTimeout(90000);
  await context.addInitScript(installSeed, { seed });
  const network = await installBenchmarkNetwork(context, { url, assets });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (hasTouch)
    await cdp.send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: profile.maxTouchPoints ?? 5,
    });
  if (hardwareConcurrency) {
    await cdp.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency });
  }
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return { context, page, network, errors, cdp };
}
export async function rendererInfo(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#canvas');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    const description = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null;
    return {
      description,
      webgl: gl?.getParameter(gl.VERSION) ?? null,
      glsl: gl?.getParameter(gl.SHADING_LANGUAGE_VERSION) ?? null,
      kind: !description
        ? 'unknown'
        : /swiftshader|llvmpipe|software|microsoft basic render/i.test(description)
          ? 'software'
          : 'hardware',
    };
  });
}
export async function waitForSettled(page, network, { warmup, stable, maxWarmup }) {
  const start = performance.now();
  let unchangedAt = null,
    signature = null,
    last = null;
  while (performance.now() - start < maxWarmup * 1000) {
    last = await page.evaluate(() => {
      const perf = window.__GAME_PERF__;
      if (typeof perf?.getFrameSample !== 'function' || typeof perf?.getReadiness !== 'function')
        throw Error(
          'Build lacks benchmark telemetry v2. Build current source before benchmarking.'
        );
      perf.start();
      const ready = perf.getReadiness(),
        sample = perf.getFrameSample();
      return {
        ready,
        scope: sample?.scope ?? ready.scope,
        chunks: sample?.chunks ?? 0,
        meshes: sample?.totalMeshes ?? 0,
        textures: sample?.textures ?? 0,
        visible: !document.hidden,
      };
    });
    const next = JSON.stringify([last.scope, last.chunks, last.meshes, last.textures]);
    const valid =
      last.visible &&
      last.ready.ready &&
      last.ready.pendingChunks === 0 &&
      network.pending.size === 0;
    if (valid && next === signature) {
      if (unchangedAt === null) unchangedAt = performance.now();
    } else {
      unchangedAt = null;
      signature = next;
    }
    if (
      performance.now() - start >= warmup * 1000 &&
      unchangedAt !== null &&
      performance.now() - unchangedAt >= stable * 1000
    )
      return { elapsedMs: performance.now() - start, state: last };
    await page.waitForTimeout(200);
  }
  throw Error(
    `Warmup failed to settle within ${maxWarmup}s: ${JSON.stringify({ last, pendingRequests: network.pending.size })}`
  );
}
export async function startCapture(page, seconds) {
  await page.evaluate((duration) => {
    const service = window.__GAME_PERF__;
    service.stop();
    service.start();
    const frames = [];
    const started = performance.now();
    let previous = null,
      lastSample = null;
    const captured = { frames, started, scope: null };
    window.__BENCH_CAPTURE__ = captured;
    captured.promise = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error('Capture stalled or tab was hidden')),
        duration * 1000 + 15000
      );
      const tick = (now) => {
        if (document.hidden) {
          clearTimeout(timer);
          reject(Error('Benchmark tab became hidden'));
          return;
        }
        const raw = service.getFrameSample();
        const fresh = raw && raw.elapsedMs !== lastSample;
        if (previous !== null && frames.length < 20000) {
          frames.push({
            frameMs: now - previous,
            sceneScope: fresh ? raw.sceneScope : null,
            cpuMs: fresh ? raw.cpuMs : null,
            renderMs: fresh ? raw.renderMs : null,
            animationMs: fresh ? raw.animationMs : null,
            activeMeshMs: fresh ? raw.activeMeshMs : null,
            drawCalls: fresh ? raw.drawCalls : null,
            activeTriangles: fresh ? raw.activeTriangles : null,
            totalMeshes: fresh ? raw.totalMeshes : null,
            chunks: fresh ? raw.chunks : null,
            pendingChunks: fresh ? raw.pendingChunks : null,
            zones: fresh ? raw.zones : null,
            elapsedMs: now - started,
          });
        }
        if (fresh) {
          lastSample = raw.elapsedMs;
          captured.scope = raw.scope;
        }
        previous = now;
        if (now - started >= duration * 1000) {
          clearTimeout(timer);
          service.stop();
          resolve({
            frames,
            elapsedMs: now - started,
            scope: captured.scope,
            report: service.report(),
          });
        } else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // Keep early rejection handled while the driver runs input actions.
    captured.promise.catch(() => undefined);
  }, seconds);
}
export async function finishCapture(page) {
  return page.evaluate(() => window.__BENCH_CAPTURE__.promise);
}
export async function openView(page, phase) {
  const began = performance.now();
  if (phase === 'atlas' || phase === 'survey') {
    if (await page.evaluate(() => !!document.pointerLockElement))
      await page.evaluate(() => document.exitPointerLock());
    await page.getByRole('button', { name: 'Open orbital atlas' }).click();
    await page.locator('.planet-canvas').waitFor({ state: 'visible' });
    if (phase === 'survey') {
      await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
      await page.locator('.surface-survey canvas').waitFor({ state: 'visible' });
      // Match a detailed geographic footprint even when entry is near a pole or from far orbit.
      for (let step = 0; step < 20; step++) {
        const width = Number(
          await page.locator('.surface-survey').getAttribute('data-detail-span')
        );
        assert(width > 0, 'Build lacks scale-aware survey telemetry');
        if (Number.isFinite(width) && width <= 192) break;
        if (step === 19) throw Error('Survey did not reach the frozen detail footprint');
        await page.getByLabel('Zoom in on surface').click();
      }
    }
  }
  return performance.now() - began;
}
export async function closeView(page, phase) {
  if (phase === 'atlas' || phase === 'survey')
    await page.getByRole('button', { name: /^Return/ }).click();
}
export async function exerciseView(page, phase, seconds, { touch }) {
  if (phase === 'traverse') {
    if (touch) {
      const box = await page.getByLabel('Movement joystick').boundingBox();
      assert(box, 'Joystick missing');
      const cdp = await page.context().newCDPSession(page);
      const p = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
      try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...p, y: p.y - 45 }],
        });
        await page.waitForTimeout(Math.min(1200, seconds * 600));
      } finally {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      }
    } else {
      await page.locator('#canvas').focus();
      await page.keyboard.down('KeyW');
      try {
        await page.waitForTimeout(Math.min(1200, seconds * 600));
      } finally {
        await page.keyboard.up('KeyW');
      }
    }
  } else if (phase === 'atlas') {
    const box = await page.locator('.planet-canvas').boundingBox();
    assert(box, 'Globe missing');
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.55, { steps: 12 });
    } finally {
      await page.mouse.up();
    }
  } else if (phase === 'survey') {
    for (let i = 0; i < 3; i++) {
      await page.getByLabel(i % 2 ? 'Zoom out on surface' : 'Zoom in on surface').click();
      await page.waitForTimeout(250);
    }
    await page.getByLabel('Planning level').fill('320');
    await page.waitForTimeout(250);
    await page.getByLabel('Planning level').fill('256');
    await page.waitForTimeout(250);
  }
}
