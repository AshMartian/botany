import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { setupScenario, getBenchmarkState } from '../../scripts/bench/scenarios.mjs';
import {
  fixtureAssets,
  installBenchmarkNetwork,
  rendererInfo,
} from '../../scripts/bench/browser.mjs';

async function captureSettledSurface(page: Page, info: TestInfo, name: string) {
  await expect(page.locator('.orbital-map')).toHaveAttribute('data-transitioning', 'false');
  await expect(page.locator('.surface-survey')).toHaveCSS('opacity', '1');
  let idleFailure: unknown;
  await page.waitForFunction(() => {
    const d = (document.querySelector('.surface-survey canvas') as any)?.liveMapSnapshot?.().diagnostics;
    return d && d.pending === 0 && d.active === 0 && d.queued === 0;
  }, undefined, { timeout: 30_000 }).catch(error => { idleFailure = error; });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const state = await page.locator('.surface-survey canvas').evaluate((canvas: any) => {
    const d = canvas.liveMapDiagnostics(), snap = canvas.liveMapSnapshot();
    return { ...d, view: snap.view, tiles: snap.tiles.map((tile: any) => ({ key: tile.key, stale: tile.stale, error: tile.error, coverage: tile.coverage })) };
  });
  await writeFile(info.outputPath(`${name}-settled-state.json`), JSON.stringify(state, null, 2));
  await info.attach(`${name}-settled-state`, { body: JSON.stringify(state), contentType: 'application/json' });
  await page.screenshot({ path: info.outputPath(`${name}-settled.png`) });
  expect(idleFailure, 'Map work must settle within the existing 30 s readiness budget').toBeUndefined();
  expect(state.tileRequests?.filter((tile: any) => tile.error)).toEqual([]);
  await expect(page.locator('.survey-status')).not.toContainText('update incomplete');
  if ((await page.locator('.surface-survey').getAttribute('class'))?.includes('has-globe'))
    expect(state.overview.canvasCount, 'Globe-owned backdrop must not allocate a second unused overview').toBe(0);
}

test('one uninterrupted pinch crosses globe and survey in both directions', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(info.project.name !== 'touch', 'Multi-touch gesture regression');
  test.setTimeout(180000);
  if (!baseURL) throw Error('Production URL required');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  await setupScenario(page, {
    scenarioId: 'starter',
    seed: 42,
    url: baseURL,
    quality: 'low',
    isolatedContext: true,
  });
  const renderer = await rendererInfo(page);
  await info.attach('actual-renderer', {
    body: JSON.stringify(renderer),
    contentType: 'application/json',
  });
  if (process.env.LIVE_MAP_EXPECT_HARDWARE === '1') expect(renderer.kind).toBe('hardware');
  await page.keyboard.press('m');
  const atlas = page.locator('.orbital-map');
  const box = await page.locator('.planet-canvas').boundingBox();
  if (!box) throw Error('Missing globe');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  // Approach the handoff while remaining on the globe, then keep both fingers down.
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(200);
  }
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', distance: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: x - distance, y, id: 1 },
              { x: x + distance, y, id: 2 },
            ],
    });
  await touch('touchStart', 16);
  await touch('touchMove', 150);
  await expect(atlas).toHaveAttribute('data-view', 'surface');
  await page.waitForTimeout(700);
  const before = Number(await page.locator('.surface-survey').getAttribute('data-span'));
  await touch('touchMove', 175);
  await expect
    .poll(async () => Number(await page.locator('.surface-survey').getAttribute('data-span')))
    .toBeLessThan(before * 0.9);
  await touch('touchMove', 8);
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  await page.waitForTimeout(700);
  await touch('touchMove', 175);
  await expect(atlas).toHaveAttribute('data-view', 'surface');
  await touch('touchEnd', 0);
  await page.screenshot({ path: info.outputPath('continuous-pinch.png') });
  await captureSettledSurface(page, info, 'continuous-pinch');
  await page.keyboard.press('Escape');
  await expect(atlas).toBeHidden();
  await cdp.detach();
});

test('zoom gestures crossfade both views without changing the destination or moving the body', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.setTimeout(180_000);
  if (!baseURL) throw Error('Production URL required');
  const touch = info.project.name === 'touch';
  const cdp = await context.newCDPSession(page);
  if (touch)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setupScenario(page, {
    scenarioId: 'starter',
    seed: 42,
    url: baseURL,
    quality: 'low',
    isolatedContext: true,
  });
  const renderer = await rendererInfo(page);
  await info.attach('actual-renderer', {
    body: JSON.stringify(renderer),
    contentType: 'application/json',
  });
  if (process.env.LIVE_MAP_EXPECT_HARDWARE === '1') expect(renderer.kind).toBe('hardware');
  await page.keyboard.press('m');
  const atlas = page.locator('.orbital-map');
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  await expect(page.locator('.surface-survey')).toHaveCount(0);
  await page.locator('.site-list button').first().click();
  await page.getByRole('button', { name: 'Set waypoint' }).click();
  const destination = await page.locator('.coords').innerText();
  const body = (await getBenchmarkState(page)).game.playerPosition;
  const globeBox = await page.locator('.planet-canvas').boundingBox();
  if (!globeBox) throw Error('Globe missing');
  const x = globeBox.x + globeBox.width / 2,
    y = globeBox.y + globeBox.height / 2;
  if (touch) {
    for (
      let attempt = 0;
      attempt < 4 && (await atlas.getAttribute('data-view')) === 'planet';
      attempt++
    ) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { x: x - 25, y, id: 1 },
          { x: x + 25, y, id: 2 },
        ],
      });
      for (const distance of [40, 60, 85, 110]) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            { x: x - distance, y, id: 1 },
            { x: x + distance, y, id: 2 },
          ],
        });
        await page.waitForTimeout(80);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
    }
  } else {
    await page.mouse.move(x, y);
    for (
      let attempt = 0;
      attempt < 12 && (await atlas.getAttribute('data-view')) === 'planet';
      attempt++
    ) {
      await page.mouse.wheel(0, -160);
      await page.waitForTimeout(180);
    }
  }
  await expect(atlas).toHaveAttribute('data-view', 'surface');
  // The opaque atlas keeps simulation observers alive without evaluating hidden rigs/meshes.
  expect(
    await page.evaluate(() => ({
      animations: window.scene.animationsEnabled,
      candidates: window.scene.getActiveMeshCandidates().length,
    }))
  ).toEqual({ animations: false, candidates: 0 });
  await expect(page.locator('.surface-survey')).toHaveCSS('opacity', '1');
  await expect(page.locator('.planet-canvas')).toHaveCSS('pointer-events', 'none');
  await page.screenshot({ path: info.outputPath('zoomed-surface.png') });
  await captureSettledSurface(page, info, 'zoomed-surface');
  await page.waitForTimeout(600);
  const box = await page.locator('.surface-survey canvas').boundingBox();
  if (!box) throw Error('Survey missing');
  const sx = box.x + box.width / 2,
    sy = box.y + box.height / 2;
  if (touch) {
    for (
      let attempt = 0;
      attempt < 8 && (await atlas.getAttribute('data-view')) === 'surface';
      attempt++
    ) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [
          { x: sx - 110, y: sy, id: 1 },
          { x: sx + 110, y: sy, id: 2 },
        ],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: sx - 30, y: sy, id: 1 },
          { x: sx + 30, y: sy, id: 2 },
        ],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

      await page.waitForTimeout(300);
    }
  } else {
    await page.mouse.move(sx, sy);
    for (
      let attempt = 0;
      attempt < 12 && (await atlas.getAttribute('data-view')) === 'surface';
      attempt++
    ) {
      await page.mouse.wheel(0, 160);
      await page.waitForTimeout(180);
    }
  }
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  await expect(page.locator('.planet-canvas')).toHaveCSS('opacity', '1');
  await expect(page.locator('.surface-survey')).toHaveCount(1);
  expect(await page.locator('.coords').innerText()).toBe(destination);
  await expect(page.getByRole('button', { name: 'Waypoint saved ✓' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Mars orbital atlas' })).toBeHidden();
  expect(await page.evaluate(() => window.scene.animationsEnabled)).toBe(true);
  await expect
    .poll(() => page.evaluate(() => window.scene.getActiveMeshes().length))
    .toBeGreaterThan(0);
  const after = (await getBenchmarkState(page)).game.playerPosition;
  expect(Math.hypot(after.x - body.x, after.z - body.z)).toBeLessThan(0.2);
  expect(
    await page.evaluate(() => [scrollX, scrollY, document.getSelection()?.toString()])
  ).toEqual([0, 0, '']);
  expect(errors).toEqual([]);
  await cdp.detach();
});
