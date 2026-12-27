import { test, expect } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import {
  setupScenario,
  runCheckpoint,
  runMiningCheckpoint,
  getBenchmarkState,
} from '../../scripts/bench/scenarios.mjs';

test.beforeEach(async ({ context, page, baseURL }, info) => {
  if (!baseURL) throw new Error('Production URL required');
  if (info.project.name === 'touch') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
});

test('owned starter fixture supports input, mining handler, paid UI crafting, atlas and reload', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(240_000);
  if (!baseURL) throw new Error('Benchmark QA requires an explicit production baseURL');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const setup = await setupScenario(page, {
    scenarioId: 'starter',
    seed: 42,
    url: baseURL,
    quality: 'low',
    isolatedContext: true,
  });
  expect(setup.expectedCounts.structures).toBe(6);
  const checkpoints = [];
  checkpoints.push(await runCheckpoint(page, { id: 'movement', input: 'keyboard' }));
  if (await page.getByLabel('Movement joystick').isVisible())
    checkpoints.push(await runCheckpoint(page, { id: 'movement', input: 'touch' }));
  checkpoints.push(await runMiningCheckpoint(page));
  checkpoints.push(await runCheckpoint(page, { id: 'crafting' }));
  checkpoints.push(await runCheckpoint(page, { id: 'atlas' }));
  checkpoints.push(await runCheckpoint(page, { id: 'reload', timeoutMs: 120_000 }));
  const state = await getBenchmarkState(page);
  expect(state.inventory.iron).toBe(8);
  expect(state.inventory.wire).toBe(3);
  expect(state.inventory.regolith).toBe(21);
  expect(errors).toEqual([]);
  await testInfo.attach('benchmark-progression.json', {
    body: JSON.stringify({ setup, checkpoints, errors }, null, 2),
    contentType: 'application/json',
  });
});

test('owned developed fixture restores a stable structure workload without NPC growth', async ({
  page,
  baseURL,
}, testInfo) => {
  test.setTimeout(240_000);
  if (!baseURL) throw new Error('Benchmark QA requires an explicit production baseURL');
  const setup = await setupScenario(page, {
    scenarioId: 'developed',
    seed: 42,
    url: baseURL,
    quality: 'low',
    isolatedContext: true,
  });
  expect(setup.expectedCounts.structures).toBe(32);
  expect(setup.state.structureIds).toHaveLength(32);
  expect(setup.state.colony.settlers).toBe(0);
  const reload = await runCheckpoint(page, { id: 'reload', timeoutMs: 120_000 });
  await testInfo.attach('benchmark-developed.json', {
    body: JSON.stringify({ setup, reload }, null, 2),
    contentType: 'application/json',
  });
});
