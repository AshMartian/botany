import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { referenceAnchors, retentionFailures } from '../../scripts/qa/map-retention-evidence.mjs';
import {
  installMapColdDiagnostic,
  markMapColdPhase,
  finishMapColdDiagnostic,
} from '../../scripts/qa/map-cold-diagnostic.mjs';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

// Synthetic hashed terrain isolates network variance. No runtime grants, teleports,
// sculpt setters, Pinia imports or layout fixtures are used by these cases.
// @edit alone seeds one owned shovel in an isolated save BEFORE Play. It does
// not claim that the tool was crafted/paid for during this map regression.
test.beforeEach(async ({ context, baseURL }, info) => {
  if (!baseURL) throw new Error('Frozen production URL required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const delay = Number(process.env.LIVE_MAP_RENDER_DELAY_MS ?? 0);
  if (delay > 0) await info.attach('synthetic-worker-delay', {
    body: JSON.stringify({ milliseconds: delay, scope: 'Synthetic dispatch latency only; excluded from performance comparisons.' }),
    contentType: 'application/json',
  });
  // Synthetic dispatch latency exercises bounded backpressure, not device speed.
  if (delay > 0) await context.addInitScript((delay) => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(this: Worker, message: any, ...args: any[]) {
      if (message?.kind === 'render' && message?.job?.bounds) {
        setTimeout(() => (post as any).call(this, message, ...args), delay);
      } else (post as any).call(this, message, ...args);
    } as typeof post;
  }, delay);
});
// Preserve the actual tile failure rather than inferring a cause from a coarse viewport.
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const state = await page.locator('.surface-survey canvas').evaluate((canvas: any) => {
    const snap = canvas.liveMapSnapshot?.();
    return snap ? { view: snap.view, diagnostics: snap.diagnostics, requests: canvas.liveMapDiagnostics?.().tileRequests, tiles: snap.tiles.map((tile: any) => ({ key: tile.key, width: tile.width, stale: tile.stale, error: tile.error, coverage: tile.coverage })) } : null;
  }).catch(error => ({ diagnosticError: error.message }));
  await info.attach('failed-tile-state', { body: JSON.stringify(state), contentType: 'application/json' });
});
async function enter(page: Page, quality = 'low', ownedShovelFixture = false) {
  await page.goto(`/?quality=${quality}`);
  if (ownedShovelFixture) {
    await expect(page.locator('.play .button').first()).toBeVisible();
    await page.evaluate(async () => {
      if ((window as any).__GAME_DEBUG__?.getState().isPlayerSpawned)
        throw Error('Owned shovel fixture must be installed before Play.');
      if ((await indexedDB.databases()).some((db) => db.name === 'game-inventory'))
        throw Error('Refusing to overwrite an existing inventory fixture.');
      const playerId = 'live-map-owned-shovel-fixture';
      localStorage.setItem('terraform_together_player_id', playerId);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('game-inventory', 3);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('player-inventories');
          request.result.createObjectStore('polar-deposits');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('player-inventories', 'readwrite');
          tx.objectStore('player-inventories').put(
            [
              {
                id: 'shovel',
                name: 'Survey Shovel',
                quantity: 1,
                stackable: false,
                maxStackSize: 1,
                consumable: false,
                iconPath: '/resources/graphics/textures/items/shovel.svg',
                stackId: 'live-map-owned-shovel',
                position: { type: 'hotbar', index: 0 },
              },
            ],
            playerId
          );
          tx.oncomplete = () => resolve();
          tx.onabort = tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });
  }
  const play = page.locator('.play .button').first();
  if (await play.isVisible()) await play.click();
  await page.waitForFunction(
    () => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading;
    },
    null,
    { timeout: 90_000 }
  );
}
async function fingerprint(page: Page, info: TestInfo) {
  const actual = await page.locator('#canvas').evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer =
      gl && extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : null;
    const software = !!renderer && /swiftshader|llvmpipe|lavapipe|software/i.test(renderer);
    return {
      webgl: !!gl,
      renderer,
      backend: software
        ? 'software'
        : renderer && /NVIDIA|AMD|Intel|Apple|Adreno|Mali/i.test(renderer)
          ? 'hardware'
          : 'unknown',
      userAgent: navigator.userAgent,
      devicePixelRatio,
      viewport: { width: innerWidth, height: innerHeight },
      canvasBacking: { width: canvas.width, height: canvas.height },
    };
  });
  const rate = Number(info.project.metadata.pageCpuRate),
    cdp = await page.context().newCDPSession(page);
  const version = await cdp.send('Browser.getVersion');
  await info.attach('renderer-before-gate', {
    body: JSON.stringify({
      ...actual,
      version,
      rate,
      display: process.env.DISPLAY || '',
      headlessSetting: info.project.use.headless ?? 'runner default',
    }),
    contentType: 'application/json',
  });
  if (process.env.LIVE_MAP_EXPECT_HARDWARE === '1') {
    expect(actual.webgl, 'Hardware lane requires an actual WebGL context').toBe(true);
    expect(
      actual.backend,
      'Hardware lane fails on software/unknown; launch flags alone prove nothing'
    ).toBe('hardware');
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  if (info.project.use.hasTouch)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  return {
    ...actual,
    rate,
    version,
    cdp,
    throttleScope:
      'page target only; dedicated-worker scope unverified; GPU unthrottled; not an A16 emulator',
  };
}
async function openSurface(page: Page, info?: TestInfo) {
  if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('m');
  else {
    const atlas = page.getByRole('button', { name: 'Open orbital atlas' });
    if (!(await atlas.isVisible()))
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await atlas.click();
  }
  await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
  const surface = page.locator('.surface-survey');
  await expect(surface).toBeVisible();
  if (info) {
    const stage = await surface.getAttribute('data-map-refinement');
    await captureUi(page, info, `entry-${stage || 'unreported'}-map.png`);
  }
  await page.getByRole('checkbox', { name: 'Show potential inundation' }).uncheck();
  for (let i = 0; i < 24 && Number(await surface.getAttribute('data-detail-span')) > 96; i++)
    await page.getByRole('button', { name: 'Zoom in on surface' }).click();
  if (info) {
    const stage = await surface.getAttribute('data-map-refinement');
    await captureUi(page, info, `dwell-${stage || 'unreported'}-map.png`);
  }
  await expect
    .poll(async () => Number(await surface.getAttribute('data-map-native')))
    .toBeGreaterThan(0);
  return surface;
}
async function snapshot(page: Page, arrays = false) {
  return page.locator('.surface-survey canvas').evaluate((canvas: any, arrays) => {
    const state = canvas.liveMapSnapshot();
    return {
      diagnostics: state.diagnostics,
      view: state.view,
      overview: state.overview,
      tiles: state.tiles.map((tile: any) => ({
        key: tile.key,
        bounds: tile.bounds,
        width: tile.width,
        height: tile.height,
        revision: tile.revision,
        coverage: tile.coverage,
        stale: tile.stale,
        error: tile.error,
        ...(arrays ? { heights: Array.from(tile.heights), rgba: Array.from(tile.rgba) } : {}),
      })),
    };
  }, arrays);
}
// Compare the final target grid, not optional parent/intermediate cache history.
// Reload may go straight to a cached sharper stage and legitimately omit parents.
async function settledNativeSnapshot(page: Page) {
  await page.waitForFunction(() => {
    const state = (document.querySelector('.surface-survey canvas') as any)?.liveMapSnapshot?.();
    return state && !state.view.stale && !state.diagnostics.pending &&
      !state.diagnostics.active && !state.diagnostics.queued;
  });
  const surface = page.locator('.surface-survey');
  const lod = Number(await surface.getAttribute('data-map-lod'));
  const pixelCap = await surface.locator('canvas').evaluate((canvas: any) => canvas.liveMapDiagnostics().pixelCap);
  const state = await snapshot(page, true);
  budgets(state);
  return { ...state, tiles: state.tiles.filter((tile: any) =>
    !tile.stale && tile.width === pixelCap && tile.bounds.width === 128 * 2 ** lod
  ) };
}
function budgets(state: any) {
  const d = state.diagnostics;
  for (const key of [
    'residentBytes',
    'sourceBytes',
    'editBytes',
    'queued',
    'active',
    'pending',
    'requestEpoch',
  ])
    expect(Number.isFinite(d[key]), key).toBe(true);
  expect(d.residentBytes).toBeLessThanOrEqual(d.maxBytes);
  expect(d.sourceBytes).toBeLessThanOrEqual(d.maxSourceBytes);
  expect(d.editBytes).toBeLessThanOrEqual(d.maxSourceBytes);
  expect(Number.isFinite(d.editEntries)).toBe(true);
  expect(d.editEntries).toBeLessThanOrEqual(d.maxEditEntries);
  expect(d.queued).toBeLessThanOrEqual(d.maxQueued);
  expect(d.active).toBeLessThanOrEqual(1);
  if (d.peakBatchBytes !== undefined) expect(d.peakBatchBytes).toBeLessThanOrEqual(d.maxBatchBytes);
  expect(state.tiles.length).toBeLessThanOrEqual(16);
  if (d.peakNativeJobBytes !== undefined)
    expect(d.peakNativeJobBytes).toBeLessThanOrEqual(d.maxNativeJobBytes);
  expect(state.tiles.filter((tile: any) => tile.error)).toEqual([]);
}
async function terrainRecords(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('game-terrain');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const result = await new Promise<any[]>((resolve, reject) => {
      const r = db.transaction('terrain-chunks', 'readonly').objectStore('terrain-chunks').getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return result
      .filter((chunk) => typeof chunk?.chunkId === 'string' && Array.isArray(chunk.vertexData))
      .map((chunk) => ({
        key: chunk.chunkId,
        vertices: chunk.vertexData
          .filter((v: any) => Number.isFinite(v.height))
          .map((v: any) => ({ x: v.x, y: v.y, height: v.height })),
        splats: chunk.splatOverrides || [],
      }))
      .filter((chunk) => chunk.vertices.length || chunk.splats.length)
      .sort((a, b) => a.key.localeCompare(b.key));
  });
}
async function pan(page: Page, touch: boolean, fraction = 0.2) {
  const r = (await page.locator('.surface-survey canvas').boundingBox())!;
  const from = { x: r.x + r.width * 0.45, y: r.y + r.height * 0.55 },
    to = {
      x: r.x + r.width * (0.45 + fraction),
      y: r.y + r.height * (fraction === 0.2 ? 0.6 : 0.55),
    };
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    let active = false;
    try {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...from, id: 1 }],
      });
      active = true;
      for (let i = 1; i <= 8; i++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8, id: 1 },
          ],
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      active = false;
    } finally {
      try {
        if (active)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      } finally {
        await cdp.detach();
      }
    }
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  }
}
async function frames(page: Page, count: number) {
  await page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let n = 0;
        const tick = () => (++n >= count ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    count
  );
}
async function shovelAim(page: Page) {
  return page.evaluate(() => {
    const w = window as any,
      camera = w.camera?.babylonCamera;
    const playerId = localStorage.getItem('terraform_together_player_id');
    const foot = playerId && w.scene?.getMeshByName('playerFoot_' + playerId);
    const root = playerId && w.scene?.getMeshById('characterRoot_' + playerId);
    const hit = camera && w.terrainManager?.raycastTerrainFast(camera.getForwardRay(40), 40);
    if (!foot || !hit) return null;
    const point = hit.point;
    const horizontal = Math.hypot(point.x - foot.position.x, point.z - foot.position.z);
    const reference = root?.position ?? foot.position;
    const rootDistance = Math.hypot(point.x - reference.x, point.z - reference.z);
    const rootHeight = point.y - reference.y;
    const armDistance = Math.hypot(rootDistance - 0.36, rootHeight - 1.06);
    const armReach = rootHeight < 0 ? 1.61 + Math.min(0.04, -rootHeight * 0.1) : 1.61;
    return {
      point: { x: point.x, y: point.y, z: point.z },
      chunkId: hit.chunkId,
      foot: { x: foot.position.x, y: foot.position.y, z: foot.position.z },
      horizontal,
      height: point.y - foot.position.y,
      rootDistance,
      rootHeight,
      armDistance,
      armReach,
      // Diagnostic only: strike() still owns the actual rendered contact gate.
      reachable:
        horizontal >= 0.6 &&
        horizontal <= 1.2 &&
        rootDistance >= 0.42 &&
        rootDistance <= 1.42 &&
        armDistance <= armReach - 0.02,
    };
  });
}

test('@view cold/warm dwell, rapid pan and roundtrip zoom keep live tiles bounded and guidance aligned', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, String(info.project.metadata.quality));
  const host = await fingerprint(page, info);
  try {
    await page.evaluate(() => {
      const samples: any[] = [],
        gaps: number[] = [],
        longtasks: any[] = [];
      let last = 0,
        running = true;
      const observer = new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          if (longtasks.length < 256)
            longtasks.push({ startTime: e.startTime, duration: e.duration });
      });
      try {
        observer.observe({ type: 'longtask', buffered: false });
      } catch {
        /* unsupported remains empty */
      }
      const tick = (now: number) => {
        if (!running) return;
        if (last && gaps.length < 4096) gaps.push(now - last);
        last = now;
        const surface = document.querySelector('.surface-survey');
        if (surface && samples.length < 2048)
          samples.push({
            time: now,
            stage: surface.getAttribute('data-map-refinement'),
            x: surface.getAttribute('data-center-x'),
            z: surface.getAttribute('data-center-z'),
            playerX: surface.getAttribute('data-player-x'),
            playerZ: surface.getAttribute('data-player-z'),
          });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      (window as any).__LIVE_MAP_QA_OBSERVER__ = {
        stop: () => {
          running = false;
          observer.disconnect();
          return { samples, gaps, longtasks };
        },
      };
    });
    const initialCanvases = await page.locator('canvas').count();
    const surface = await openSurface(page, info);
    const openCanvases = await page.locator('canvas').count();
    await captureUi(page, info, 'cold-map.png');
    const before = await terrainRecords(page),
      cold = await snapshot(page);
    budgets(cold);
    const center = [
      await surface.getAttribute('data-center-x'),
      await surface.getAttribute('data-center-z'),
    ];
    const body = [
      await surface.getAttribute('data-player-x'),
      await surface.getAttribute('data-player-z'),
    ];
    const finalStage = String(info.project.metadata.finalStage);
    await expect(surface).toHaveAttribute('data-map-refinement', finalStage);
    expect([
      await surface.getAttribute('data-center-x'),
      await surface.getAttribute('data-center-z'),
    ]).toEqual(center);
    expect([
      await surface.getAttribute('data-player-x'),
      await surface.getAttribute('data-player-z'),
    ]).toEqual(body);
    await captureUi(page, info, 'warm-dwell-map.png');
    const warm = await snapshot(page);
    budgets(warm);
    for (let i = 0; i < 4; i++) {
      await pan(page, !!info.project.use.hasTouch);
      await page.getByRole('button', { name: 'Zoom out on surface' }).click();
      await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    }
    await page.getByRole('button', { name: 'Return to player', exact: true }).click();
    await expect(surface).toHaveAttribute('data-map-refinement', finalStage);
    await frames(page, 45);
    const final = await snapshot(page);
    budgets(final);
    if (info.project.name === 'phone-native') {
      await page.setViewportSize({ width: 820, height: 1180 });
      await expect(surface).toHaveAttribute('data-map-refinement', 'native');
      await captureUi(page, info, 'tablet-refined-map.png');
    }
    expect(
      await terrainRecords(page),
      'Map observation does not write authoritative terrain/paint'
    ).toEqual(before);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const raw = await page.evaluate(() => (window as any).__LIVE_MAP_QA_OBSERVER__.stop());
    const metrics = {
      maxRafGapMs: Math.max(0, ...raw.gaps),
      gaps250: raw.gaps.filter((gap: number) => gap >= 250).length,
      scope:
        'Bounded functional diagnostic. Cold and warm samples retained; page CPU only; no device or baseline promotion.',
    };
    await info.attach('live-map-diagnostic', {
      body: JSON.stringify({ host: { ...host, cdp: undefined }, cold, warm, final, raw, metrics }),
      contentType: 'application/json',
    });
    // Performance timing qualification belongs to the fixed-input guarded runner.
    await captureUi(page, info, 'after-pan-roundtrip.png');
    await page.keyboard.press('Escape');
    expect(
      await page.locator('canvas').count(),
      'Atlas close removes its view canvases'
    ).toBeLessThanOrEqual(initialCanvases);
    await openSurface(page);
    expect(
      await page.locator('canvas').count(),
      'Atlas reopen does not accumulate DOM view canvases'
    ).toBeLessThanOrEqual(openCanvases);
    budgets(await snapshot(page));
    expect(errors).toEqual([]);
  } finally {
    await page.evaluate(() => (window as any).__LIVE_MAP_QA_OBSERVER__?.stop());
    await host.cdp.detach();
  }
});

// Large exact height/RGBA assertions are retained in the test, not duplicated
// into Playwright action traces. Screenshots and failure output remain enabled.
test('@edit owned pre-Play shovel: normal Dig/F changes live map height and survives exact durable reload', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, String(info.project.metadata.quality), true);
  const host = await fingerprint(page, info);
  await info.attach('owned-shovel-fixture', {
    body: JSON.stringify({
      scope: 'isolated pre-Play save fixture, not an earned crafting/payment claim',
      database: 'game-inventory',
      version: 3,
      playerId: 'live-map-owned-shovel-fixture',
      tool: 'shovel',
      hotbar: 0,
      afterPlayAuthorityWrites: false,
    }),
    contentType: 'application/json',
  });
  try {
    await openSurface(page);
    await expect(page.locator('.surface-survey')).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage)
    );
    const before = await settledNativeSnapshot(page),
      beforeRecords = await terrainRecords(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Digit1');
    const digMode = page.getByRole('button', { name: 'Dig', exact: true });
    await digMode.click();
    await expect(digMode).toHaveAttribute('aria-pressed', 'true');
    const digPrompt = page.getByRole('button', { name: /^Dig · \+\d+ / }).first();
    const viewport = page.viewportSize()!;
    await page.mouse.click(viewport.width * 0.6, viewport.height * 0.5);
    const aimHistory: any[] = [];
    let aim = await shovelAim(page),
      lockedY = viewport.height * 0.5;
    for (let i = 0; i < 60; i++) {
      aimHistory.push({ step: i, aim, prompt: await digPrompt.isVisible() });
      if (aim?.reachable && (await digPrompt.isVisible())) break;
      // Move the real look input into the shovel envelope, reversing a small step
      // if the ray passes too near the physical feet. A prompt alone is insufficient.
      const dy = aim && aim.horizontal < 0.6 ? -4 : !aim || aim.horizontal > 2.5 ? 16 : 8;
      const locked = await page.evaluate(() => !!document.pointerLockElement);
      if (locked) {
        lockedY += dy;
        await page.mouse.move(viewport.width * 0.6, lockedY, { steps: 2 });
      } else {
        // Native drag-look is the supported fallback when Chromium declines pointer lock.
        await page.mouse.move(viewport.width * 0.6, viewport.height * 0.5);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(viewport.width * 0.6, viewport.height * 0.5 + dy, { steps: 2 });
        await page.mouse.up({ button: 'right' });
      }
      await frames(page, 4);
      aim = await shovelAim(page);
    }
    await info.attach('shovel-aim-readonly', {
      body: JSON.stringify({
        aimHistory,
        final: aim,
        scope:
          'read-only native terrain ray and physical body distances; ordinary look only; actual strike/contact gate remains authoritative',
      }),
      contentType: 'application/json',
    });
    expect(aim?.reachable, 'Aim must be 0.6–1.2 m ahead and vertically reachable before F').toBe(
      true
    );
    await expect(digPrompt).toBeVisible();
    await page.keyboard.press('KeyF');
    await expect
      .poll(async () => JSON.stringify(await terrainRecords(page)))
      .not.toBe(JSON.stringify(beforeRecords));
    // Height commits before the normal150ms splat persistence batch. Observe
    // both durable effects of the strike before freezing the reload comparison.
    const priorSplats = beforeRecords.reduce((sum: number, row: any) => sum + row.splats.length, 0);
    await expect
      .poll(async () =>
        (await terrainRecords(page)).reduce((sum: number, row: any) => sum + row.splats.length, 0)
      )
      .toBeGreaterThan(priorSplats);
    const durable = await terrainRecords(page);
    await openSurface(page);
    await expect(page.locator('.surface-survey')).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage)
    );
    const after = await settledNativeSnapshot(page);
    budgets(after);
    const changed = after.tiles.filter((tile: any) => {
      const old = before.tiles.find((row: any) => row.key === tile.key);
      return old && JSON.stringify(old.heights) !== JSON.stringify(tile.heights);
    });
    expect(
      changed.length,
      'A normal shovel Dig must affect at least one matching native map tile'
    ).toBeGreaterThan(0);
    await info.attach('edited-final-grid', {
      body: JSON.stringify({ keys: changed.map((tile: any) => tile.key), scope: 'Final target LOD/pixel cap; exact heights and RGBA compared after durable reload.' }),
      contentType: 'application/json',
    });
    await page.screenshot({ path: info.outputPath('actual-scoop-map.png') });
    await page.reload();
    await enter(page, String(info.project.metadata.quality));
    expect(await terrainRecords(page)).toEqual(durable);
    await openSurface(page);
    await expect(page.locator('.surface-survey')).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage)
    );
    const restored = await settledNativeSnapshot(page);
    for (const tile of changed) {
      const saved = restored.tiles.find((row: any) => row.key === tile.key);
      expect(saved, `Reloaded tile ${tile.key}`).toBeTruthy();
      expect(saved.heights).toEqual(tile.heights);
      expect(saved.rgba).toEqual(tile.rgba);
    }
    await page.screenshot({ path: info.outputPath('reloaded-scoop-map.png') });
    expect(errors).toEqual([]);
  } finally {
    await host.cdp.detach();
  }
});
// Fixed world regions, actual painter-order draws, no screenshots in this capture.
test('@view @retention sharpened base regions survive small pan and cross-LOD zoom', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await enter(page, String(info.project.metadata.quality));
  const host = await fingerprint(page, info);
  await installMapColdDiagnostic(page);
  try {
    await markMapColdPhase(page, 'open');
    const surface = await openSurface(page);
    await expect(surface).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage)
    );
    await frames(page, 16);
    const read = () =>
      surface.locator('canvas').evaluate((c: any) => {
        const getter = c.liveMapDiagnostics;
        const d = typeof getter === 'function' ? getter() : getter;
        if (!Array.isArray(d?.renderedTiles))
          throw Error('Actual renderedTiles diagnostics required; resident cache is insufficient');
        return { renderedTiles: d.renderedTiles, requestEpoch: d.diagnostics?.requestEpoch };
      });
    const base = {
      x: Number(await surface.getAttribute('data-player-x')),
      z: Number(await surface.getAttribute('data-player-z')),
    };
    const span = Number(await surface.getAttribute('data-detail-span'));
    const initial = await read(),
      anchors = referenceAnchors(initial.renderedTiles, base, span * 0.025),
      evidence: any[] = [];
    const measureMotion = async (label: string, action: () => Promise<void>) => {
      await page.evaluate(() => {
        const w = window as any,
          rows: any[] = [];
        let raf = 0,
          running = true;
        const tick = () => {
          if (!running) return;
          const c = document.querySelector('.surface-survey canvas') as any;
          const g = c?.liveMapDiagnostics,
            d = typeof g === 'function' ? g() : g;
          if (rows.length < 256)
            rows.push({ at: performance.now(), renderedTiles: d?.renderedTiles ?? [] });
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        w.__MAP_RETENTION_MOTION__ = {
          stop: () => {
            running = false;
            cancelAnimationFrame(raf);
            delete w.__MAP_RETENTION_MOTION__;
            return rows;
          },
        };
      });
      let rows: any[] = [];
      try {
        await action();
        await frames(page, 24);
      } finally {
        rows = await page.evaluate(() => (window as any).__MAP_RETENTION_MOTION__?.stop() ?? []);
      }
      expect(rows.length).toBeGreaterThan(0);
      for (const state of rows) {
        const failures = retentionFailures(state.renderedTiles, anchors);
        evidence.push({ label, ...state, failures });
        expect(
          failures,
          `${label}: useful detail at fixed base anchors must remain visibly composed`
        ).toEqual([]);
      }
    };
    await markMapColdPhase(page, 'small-pan');
    await measureMotion('small-pan', () => pan(page, !!info.project.use.hasTouch, 0.04));
    await markMapColdPhase(page, 'cross-lod-out');
    const oldLod = await surface.getAttribute('data-map-lod');
    let zoomSteps = 0;
    await measureMotion('cross-lod-out', async () => {
      do {
        await page.getByRole('button', { name: 'Zoom out on surface' }).click();
        zoomSteps++;
      } while ((await surface.getAttribute('data-map-lod')) === oldLod && zoomSteps < 4);
    });
    expect(
      await surface.getAttribute('data-map-lod'),
      'Workload must actually cross a LOD boundary'
    ).not.toBe(oldLod);
    await markMapColdPhase(page, 'cross-lod-return');
    await measureMotion('cross-lod-return', async () => {
      for (let i = 0; i < zoomSteps; i++)
        await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    });
    budgets(await snapshot(page));
    expect(errors).toEqual([]);
    await info.attach('fixed-base-retention', {
      body: JSON.stringify({
        anchors,
        initial,
        evidence,
        scope:
          'Functional touch/mouse composition proof; actual rendered texel density, not lit-PBR perceptual sharpness or timing acceptance',
      }),
      contentType: 'application/json',
    });
  } finally {
    const cold = await finishMapColdDiagnostic(page);
    await info.attach('phase-marked-cold-diagnostic', {
      body: JSON.stringify(cold),
      contentType: 'application/json',
    });
    await host.cdp.detach();
  }
  await captureUi(page, info, 'retained-base-map.png');
});

// Deliberate failure/cancellation fixtures exercise recovery only. These rows
// must never be included in cold-opening or frame-time performance comparisons.
async function openAtlasOnly(page: Page) {
  if (await page.evaluate(() => !!document.pointerLockElement)) {
    await page.keyboard.press('m');
  } else {
    const atlas = page.getByRole('button', { name: 'Open orbital atlas' });
    if (!(await atlas.isVisible()))
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await atlas.click();
  }
}

test('@recovery failed deferred 3D allocation offers a usable 2D survey and fresh reopen', async ({
  page,
}, info) => {
  test.skip(
    !['desktop-native', 'phone-page-cpu4.2'].includes(info.project.name),
    'Desktop and constrained touch recovery coverage'
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page, String(info.project.metadata.quality));
  const host = await fingerprint(page, info);
  await page.evaluate(() => {
    const state = { failures: 0, restore: [] as (() => void)[] };
    for (const constructor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (!constructor) continue;
      const prototype = constructor.prototype,
        original = prototype.bufferData;
      prototype.bufferData = function (this: WebGLRenderingContext, ...args: any[]) {
        const canvas = this.canvas as HTMLCanvasElement & {
          liveMapDiagnostics?: { initializing?: boolean };
        };
        if (
          !state.failures &&
          canvas.matches?.('.planet-canvas') &&
          canvas.liveMapDiagnostics?.initializing
        ) {
          state.failures++;
          throw new Error('QA deferred globe allocation failure');
        }
        return (original as any).apply(this, args);
      } as typeof original;
      state.restore.push(() => {
        prototype.bufferData = original;
      });
    }
    (window as any).__MAP_ALLOCATION_FAULT__ = state;
  });
  try {
    await openAtlasOnly(page);
    const atlas = page.locator('.orbital-map');
    await expect(atlas.getByRole('alert')).toContainText(
      'The 3D globe could not start on this device.'
    );
    expect(await page.evaluate(() => (window as any).__MAP_ALLOCATION_FAULT__.failures)).toBe(1);
    await captureUi(page, info, 'deferred-failure.png');
    const fallbackInputs = await countUiClicks(page);
    await page.getByRole('button', { name: 'Open surface survey', exact: true }).click();
    expect(await fallbackInputs.count()).toBe(1);
    await fallbackInputs.stop();
    const surface = page.locator('.surface-survey');
    await expect(surface).toHaveAttribute('aria-hidden', 'false');
    for (
      let step = 0;
      step < 24 && Number(await surface.getAttribute('data-detail-span')) > 96;
      step++
    )
      await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    await expect
      .poll(async () => Number(await surface.getAttribute('data-map-native')))
      .toBeGreaterThan(0);
    await expect(surface).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage)
    );
    const before = Number(await surface.getAttribute('data-span'));
    await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    await expect
      .poll(async () => Number(await surface.getAttribute('data-span')))
      .toBeLessThan(before);
    await captureUi(page, info, 'deferred-failure-usable-survey.png');
    await page.keyboard.press('Escape');
    await expect(atlas).toHaveCount(0);
    await openAtlasOnly(page);
    await expect(atlas).toHaveAttribute('data-view', 'planet');
    await expect
      .poll(() =>
        page
          .locator('.planet-canvas')
          .evaluate((canvas: any) => canvas.liveMapDiagnostics?.initializing)
      )
      .toBe(false);
    await expect(atlas.getByRole('alert')).toHaveCount(0);
    await expect(page.locator('.planet-canvas')).toHaveCount(1);
    await captureUi(page, info, 'deferred-failure-fresh-reopen.png');
    await page.keyboard.press('Escape');
    await expect(atlas).toHaveCount(0);
    expect(errors).toEqual([]);
    await info.attach('recovery-fixture-scope', {
      body: JSON.stringify({
        fault: 'One deferred planet bufferData call throws',
        failures: 1,
        scope: 'Failure recovery only; excluded from performance samples',
      }),
      contentType: 'application/json',
    });
  } finally {
    await page.evaluate(() => {
      for (const restore of (window as any).__MAP_ALLOCATION_FAULT__?.restore ?? []) restore();
      delete (window as any).__MAP_ALLOCATION_FAULT__;
    });
    await host.cdp.detach();
  }
});

test('@recovery close before deferred readiness cancels startup and reopens a single globe', async ({
  page,
}, info) => {
  test.skip(
    !['desktop-native', 'phone-page-cpu4.2'].includes(info.project.name),
    'Desktop and constrained touch recovery coverage'
  );
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page, String(info.project.metadata.quality));
  const host = await fingerprint(page, info);
  await page.evaluate(() => {
    const originalSet = window.setTimeout.bind(window),
      originalClear = window.clearTimeout.bind(window);
    const state = { held: null as number | null, cancelled: false, fired: false };
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: any[]) => {
      const canvas = document.querySelector('.planet-canvas') as any;
      // The single post-RAF zero task is held so Escape can deterministically
      // occur before readiness. Restore the real scheduler before reopening.
      if (state.held === null && delay === 0 && canvas?.liveMapDiagnostics?.initializing) {
        state.held = originalSet(() => {
          state.fired = true;
          if (typeof callback === 'function') callback(...args);
        }, 30_000);
        return state.held;
      }
      return originalSet(callback, delay, ...args);
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id === state.held) state.cancelled = true;
      originalClear(id);
    }) as typeof window.clearTimeout;
    (window as any).__MAP_READINESS_HOLD__ = {
      state,
      restore: () => {
        window.setTimeout = originalSet;
        window.clearTimeout = originalClear;
      },
    };
  });
  try {
    await openAtlasOnly(page);
    const atlas = page.locator('.orbital-map');
    await expect
      .poll(() => page.evaluate(() => (window as any).__MAP_READINESS_HOLD__.state.held))
      .not.toBeNull();
    expect(
      await page
        .locator('.planet-canvas')
        .evaluate((canvas: any) => canvas.liveMapDiagnostics?.initializing)
    ).toBe(true);
    await captureUi(page, info, 'pending-startup.png');
    await page.keyboard.press('Escape');
    await expect(atlas).toHaveCount(0);
    const cancellation = await page.evaluate(() => {
      const fixture = (window as any).__MAP_READINESS_HOLD__;
      fixture.restore();
      return { ...fixture.state };
    });
    expect(cancellation.cancelled, 'Disposal clears the held startup task').toBe(true);
    expect(cancellation.fired).toBe(false);
    await openAtlasOnly(page);
    await expect(atlas).toHaveAttribute('data-view', 'planet');
    await expect
      .poll(() =>
        page
          .locator('.planet-canvas')
          .evaluate((canvas: any) => canvas.liveMapDiagnostics?.initializing)
      )
      .toBe(false);
    await expect(page.locator('.planet-canvas')).toHaveCount(1);
    await expect(atlas.getByRole('alert')).toHaveCount(0);
    await captureUi(page, info, 'cancelled-startup-fresh-reopen.png');
    await page.keyboard.press('Escape');
    await expect(atlas).toHaveCount(0);
    expect(errors).toEqual([]);
    await info.attach('startup-cancellation-fixture', {
      body: JSON.stringify({
        ...cancellation,
        scope: 'Deterministic deferred-task cancellation only; excluded from performance samples',
      }),
      contentType: 'application/json',
    });
  } finally {
    await page.evaluate(() => {
      (window as any).__MAP_READINESS_HOLD__?.restore();
      delete (window as any).__MAP_READINESS_HOLD__;
    });
    await host.cdp.detach();
  }
});
