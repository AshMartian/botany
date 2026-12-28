import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

// Synthetic hashed terrain isolates network variance. No runtime grants, teleports,
// sculpt setters, Pinia imports or layout fixtures are used by these cases.
test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL) throw new Error('Frozen production URL required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
});
async function enter(page: Page, quality = 'low') {
  await page.goto(`/?quality=${quality}`);
  const play = page.locator('.play .button').first();
  if (await play.isVisible()) await play.click();
  await page.waitForFunction(() => { const s = (window as any).__GAME_DEBUG__?.getState(); return s?.isPlayerSpawned && !s.isWorldLoading; }, null, { timeout: 90_000 });
}
async function fingerprint(page: Page, info: TestInfo) {
  const actual = await page.locator('#canvas').evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl && extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : null;
    const software = !!renderer && /swiftshader|llvmpipe|lavapipe|software/i.test(renderer);
    return { webgl: !!gl, renderer, backend: software ? 'software' : renderer && /NVIDIA|AMD|Intel|Apple|Adreno|Mali/i.test(renderer) ? 'hardware' : 'unknown', userAgent: navigator.userAgent };
  });
  const rate = Number(info.project.metadata.pageCpuRate), cdp = await page.context().newCDPSession(page);
  const version = await cdp.send('Browser.getVersion');
  await info.attach('renderer-before-gate', { body: JSON.stringify({ ...actual, version, rate, display: process.env.DISPLAY || '', headlessSetting: info.project.use.headless ?? 'runner default' }), contentType: 'application/json' });
  if (process.env.LIVE_MAP_EXPECT_HARDWARE === '1') {
    expect(actual.webgl, 'Hardware lane requires an actual WebGL context').toBe(true);
    expect(actual.backend, 'Hardware lane fails on software/unknown; launch flags alone prove nothing').toBe('hardware');
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  if (info.project.use.hasTouch) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  return { ...actual, rate, version, cdp, throttleScope: 'page target only; dedicated-worker scope unverified; GPU unthrottled; not an A16 emulator' };
}
async function openSurface(page: Page, info?: TestInfo) {
  if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('m');
  else await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
  const surface = page.locator('.surface-survey');
  await expect(surface).toBeVisible();
  if (info) { const stage = await surface.getAttribute('data-map-refinement'); await page.screenshot({ path: info.outputPath(`entry-${stage || 'unreported'}-map.png`) }); }
  await page.getByRole('checkbox', { name: 'Show potential inundation' }).uncheck();
  for (let i = 0; i < 24 && Number(await surface.getAttribute('data-detail-span')) > 96; i++)
    await page.getByRole('button', { name: 'Zoom in on surface' }).click();
  if (info) { const stage = await surface.getAttribute('data-map-refinement'); await page.screenshot({ path: info.outputPath(`dwell-${stage || 'unreported'}-map.png`) }); }
  await expect.poll(async () => Number(await surface.getAttribute('data-map-native'))).toBeGreaterThan(0);
  return surface;
}
async function snapshot(page: Page, arrays = false) {
  return page.locator('.surface-survey canvas').evaluate((canvas: any, arrays) => {
    const state = canvas.liveMapSnapshot();
    return { diagnostics: state.diagnostics, view: state.view, overview: state.overview,
      tiles: state.tiles.map((tile: any) => ({ key: tile.key, bounds: tile.bounds, width: tile.width, height: tile.height,
        revision: tile.revision, coverage: tile.coverage, stale: tile.stale, error: tile.error,
        ...(arrays ? { heights: Array.from(tile.heights), rgba: Array.from(tile.rgba) } : {}) })) };
  }, arrays);
}
function budgets(state: any) {
  const d = state.diagnostics;
  for (const key of ['residentBytes', 'sourceBytes', 'editBytes', 'queued', 'active', 'pending', 'requestEpoch']) expect(Number.isFinite(d[key]), key).toBe(true);
  expect(d.residentBytes).toBeLessThanOrEqual(d.maxBytes);
  expect(d.sourceBytes).toBeLessThanOrEqual(d.maxSourceBytes);
  expect(d.editBytes).toBeLessThanOrEqual(d.maxSourceBytes);
  expect(d.queued).toBeLessThanOrEqual(d.maxQueued); expect(d.active).toBeLessThanOrEqual(1);
  if (d.peakBatchBytes !== undefined) expect(d.peakBatchBytes).toBeLessThanOrEqual(d.maxBatchBytes);
  expect(state.tiles.length).toBeLessThanOrEqual(16);
  expect(state.tiles.filter((tile: any) => tile.error)).toEqual([]);
}
async function terrainRecords(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('game-terrain'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const result = await new Promise<any[]>((resolve, reject) => { const r = db.transaction('terrain-chunks', 'readonly').objectStore('terrain-chunks').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    db.close();
    return result.map(chunk => ({ key: chunk.chunkId, vertices: chunk.vertexData.filter((v: any) => Number.isFinite(v.height)).map((v: any) => ({ x: v.x, y: v.y, height: v.height })), splats: chunk.splatOverrides || [] }))
      .filter(chunk => chunk.vertices.length || chunk.splats.length).sort((a, b) => a.key.localeCompare(b.key));
  });
}
async function pan(page: Page, touch: boolean) {
  const r = (await page.locator('.surface-survey canvas').boundingBox())!;
  const from = { x: r.x + r.width * .45, y: r.y + r.height * .55 }, to = { x: r.x + r.width * .65, y: r.y + r.height * .6 };
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await cdp.detach(); }
  } else { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up(); }
}
async function frames(page: Page, count: number) { await page.evaluate(count => new Promise<void>(resolve => { let n = 0; const tick = () => ++n >= count ? resolve() : requestAnimationFrame(tick); requestAnimationFrame(tick); }), count); }

test('@view cold/warm dwell, rapid pan and roundtrip zoom keep live tiles bounded and guidance aligned', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await enter(page, String(info.project.metadata.quality)); const host = await fingerprint(page, info);
  try {
    await page.evaluate(() => {
      const samples: any[] = [], gaps: number[] = [], longtasks: any[] = []; let last = 0, running = true;
      const observer = new PerformanceObserver(list => { for (const e of list.getEntries()) if (longtasks.length < 256) longtasks.push({ startTime: e.startTime, duration: e.duration }); });
      try { observer.observe({ type: 'longtask', buffered: false }); } catch { /* unsupported remains empty */ }
      const tick = (now: number) => { if (!running) return; if (last && gaps.length < 4096) gaps.push(now - last); last = now;
        const surface = document.querySelector('.surface-survey'); if (surface && samples.length < 2048) samples.push({ time: now, stage: surface.getAttribute('data-map-refinement'), x: surface.getAttribute('data-center-x'), z: surface.getAttribute('data-center-z'), playerX: surface.getAttribute('data-player-x'), playerZ: surface.getAttribute('data-player-z') }); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      (window as any).__LIVE_MAP_QA_OBSERVER__ = { stop: () => { running = false; observer.disconnect(); return { samples, gaps, longtasks }; } };
    });
    const initialCanvases = await page.locator('canvas').count();
    const surface = await openSurface(page, info);
    const openCanvases = await page.locator('canvas').count();
    await page.screenshot({ path: info.outputPath('cold-map.png') });
    const before = await terrainRecords(page), cold = await snapshot(page); budgets(cold);
    const center = [await surface.getAttribute('data-center-x'), await surface.getAttribute('data-center-z')];
    const body = [await surface.getAttribute('data-player-x'), await surface.getAttribute('data-player-z')];
    const finalStage = String(info.project.metadata.finalStage);
    await expect(surface).toHaveAttribute('data-map-refinement', finalStage);
    expect([await surface.getAttribute('data-center-x'), await surface.getAttribute('data-center-z')]).toEqual(center);
    expect([await surface.getAttribute('data-player-x'), await surface.getAttribute('data-player-z')]).toEqual(body);
    await page.screenshot({ path: info.outputPath('warm-dwell-map.png') });
    const warm = await snapshot(page); budgets(warm);
    for (let i = 0; i < 4; i++) {
      await pan(page, !!info.project.use.hasTouch);
      await page.getByRole('button', { name: 'Zoom out on surface' }).click();
      await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    }
    await page.getByRole('button', { name: 'Return to player', exact: true }).click();
    await expect(surface).toHaveAttribute('data-map-refinement', finalStage);
    await frames(page, 45);
    const final = await snapshot(page); budgets(final);
    if (info.project.name === 'phone-native') {
      await page.setViewportSize({ width: 820, height: 1180 });
      await expect(surface).toHaveAttribute('data-map-refinement', 'native');
      await page.screenshot({ path: info.outputPath('tablet-refined-map.png') });
    }
    expect(await terrainRecords(page), 'Map observation does not write authoritative terrain/paint').toEqual(before);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const raw = await page.evaluate(() => (window as any).__LIVE_MAP_QA_OBSERVER__.stop());
    const metrics = { maxRafGapMs: Math.max(0, ...raw.gaps), gaps250: raw.gaps.filter((gap: number) => gap >= 250).length,
      scope: 'Bounded functional diagnostic. Cold and warm samples retained; page CPU only; no device or baseline promotion.' };
    await info.attach('live-map-diagnostic', { body: JSON.stringify({ host: { ...host, cdp: undefined }, cold, warm, final, raw, metrics }), contentType: 'application/json' });
    // Performance timing qualification belongs to the separately coordinated paired run.
    await page.screenshot({ path: info.outputPath('after-pan-roundtrip.png') });
    await page.keyboard.press('Escape');
    expect(await page.locator('canvas').count(), 'Atlas close removes its view canvases').toBeLessThanOrEqual(initialCanvases);
    await openSurface(page);
    expect(await page.locator('canvas').count(), 'Atlas reopen does not accumulate DOM view canvases').toBeLessThanOrEqual(openCanvases);
    budgets(await snapshot(page));
    expect(errors).toEqual([]);
  } finally { await page.evaluate(() => (window as any).__LIVE_MAP_QA_OBSERVER__?.stop()); await host.cdp.detach(); }
});

test('@edit actual normal-input scoop changes live map height and survives exact durable reload', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await enter(page, String(info.project.metadata.quality)); const host = await fingerprint(page, info);
  try {
    await openSurface(page); await expect(page.locator('.surface-survey')).toHaveAttribute('data-map-refinement', String(info.project.metadata.finalStage));
    const before = await snapshot(page, true), beforeRecords = await terrainRecords(page);
    await page.keyboard.press('Escape');
    const viewport = page.viewportSize()!; await page.mouse.click(viewport.width * .6, viewport.height * .5);
    for (let i = 1; i <= 5 && !await page.getByText('Collect Regolith', { exact: true }).isVisible(); i++) {
      await page.mouse.move(viewport.width * .6, viewport.height * .5 + i * 60, { steps: 6 }); await frames(page, 3);
    }
    await expect(page.getByText('Collect Regolith', { exact: true })).toBeVisible();
    await page.keyboard.press('KeyF');
    await expect.poll(async () => JSON.stringify(await terrainRecords(page))).not.toBe(JSON.stringify(beforeRecords));
    const durable = await terrainRecords(page);
    await openSurface(page); await expect(page.locator('.surface-survey')).toHaveAttribute('data-map-refinement', String(info.project.metadata.finalStage));
    const after = await snapshot(page, true); budgets(after);
    const changed = after.tiles.filter((tile: any) => { const old = before.tiles.find((row: any) => row.key === tile.key); return old && JSON.stringify(old.heights) !== JSON.stringify(tile.heights); });
    expect(changed.length, 'A real scoop must affect at least one matching native map tile').toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath('actual-scoop-map.png') });
    await page.reload(); await enter(page, String(info.project.metadata.quality));
    expect(await terrainRecords(page)).toEqual(durable);
    await openSurface(page); await expect(page.locator('.surface-survey')).toHaveAttribute('data-map-refinement', String(info.project.metadata.finalStage));
    const restored = await snapshot(page, true);
    for (const tile of changed) {
      const saved = restored.tiles.find((row: any) => row.key === tile.key);
      expect(saved, `Reloaded tile ${tile.key}`).toBeTruthy();
      expect(saved.heights).toEqual(tile.heights); expect(saved.rgba).toEqual(tile.rgba);
    }
    await page.screenshot({ path: info.outputPath('reloaded-scoop-map.png') });
    expect(errors).toEqual([]);
  } finally { await host.cdp.detach(); }
});
