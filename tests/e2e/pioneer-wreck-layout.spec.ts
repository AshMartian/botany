import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { createFixturePlan } from '../../scripts/bench/scenarios.mjs';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test('prepared multi-wreck arrival layout in narrow touch landscape', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.setTimeout(420_000);
  if (!baseURL) throw Error('Private fixture server missing');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  expect(page.url()).toBe('about:blank');
  await page.goto(`${baseURL}/?quality=low`, { waitUntil: 'domcontentloaded', timeout: 300_000 });
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  const plan = createFixturePlan({ scenarioId: 'empty', seed: 42 });
  await page.evaluate((fixture) => {
    localStorage.setItem('terraform_together_player_id', fixture.playerId);
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({
        position: { x: fixture.spawn.x / 18432, z: fixture.spawn.z / 9216 },
        timestamp: '2026-12-22T00:00:00.000Z',
      })
    );
    localStorage.setItem('terraform-colony-v1', JSON.stringify(fixture.colony));
  }, plan);
  await page.locator('.play .button').first().click({ timeout: 300_000 });
  await page.waitForFunction(
    () => {
      const state = (window as any).__GAME_DEBUG__?.getState?.();
      return state?.isPlayerSpawned && !state.isWorldLoading && state.loadedChunkCount > 0;
    },
    undefined,
    { timeout: 300_000 }
  );
  const sourceFiles = [
    'src/views/gui/OrbitalMap.vue',
    'src/views/gui/SurfaceSurvey.vue',
    'src/models/navigation/PlanetRenderer.ts',
    'src/services/PioneerWreckView.ts',
    'src/stores/inventoryStore.ts',
    'tests/e2e/pioneer-wreck-layout.spec.ts',
  ];
  const hashes: Record<string, string> = {};
  for (const file of sourceFiles)
    hashes[file] = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
  const provenance = {
    kind: 'prepared layout fixture; not gameplay or fresh-save acceptance',
    revision: execFileSync('git', ['-c', `safe.directory=${process.cwd()}`, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim(),
    viewport: { width: 844, height: 390, touch: true },
    setup:
      'One isolated browser context, ordinary starter inventory, seeded location, 12 same-count personal wrecks and arrival-map state.',
    hashes,
  };
  await writeFile(info.outputPath('provenance.json'), JSON.stringify(provenance, null, 2));
  await page.evaluate(async () => {
    const pinia = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia;
    const player = pinia._s.get('player').selfPlayerId;
    const importModule = new Function('path', 'return import(path)');
    const saves = await importModule('/src/services/GameSaves.ts');
    const item = {
      id: 'iron',
      name: 'Iron',
      iconPath: '',
      stackable: true,
      maxStackSize: 99,
      quantity: 3,
      stackId: 'fixture-iron',
      position: { type: 'inventory', index: 0 },
    };
    const wrecks = Array.from({ length: 12 }, (_, i) => ({
      id: `fixture-wreck-${i}`,
      owner: player,
      anchor: { x: 3700 + i * 20, y: 270, z: 3744 },
      speed: 20,
      items: [item],
    }));
    await saves
      .gameSaves()
      .database(saves.inventorySchema)
      .transaction((tx: any) =>
        tx.saveJSON('terraform-pioneer-wrecks-v1', { version: 1, wrecks }, 'pioneerWrecks')
      );
    pinia._s.get('personal-starship').selectingLanding = true;
    pinia._s.get('app').setMapOpen(true);
  });
  const atlas = page.locator('.orbital-map[data-arrival="true"]');
  await expect(atlas).toBeVisible({ timeout: 120_000 });
  const locate = atlas.getByRole('button', { name: /Locate wreck/ });
  const number = atlas.getByRole('spinbutton', { name: 'Wreck number' });
  await expect(locate).toBeVisible({ timeout: 120_000 });
  await expect(number).toBeVisible();
  await page.screenshot({ path: info.outputPath('multi-wreck-arrival-844x390.png') });
  const first = await locate.innerText();
  await number.fill('12');
  await page.evaluate(() => {
    const pinia = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia;
    pinia._s.get('personal-starship').error = 'Fixture telemetry update';
  });
  await expect(atlas.getByRole('alert')).toContainText('Fixture telemetry update');
  await expect(number).toHaveValue('12');
  await number.dispatchEvent('change');
  await expect(locate).not.toHaveText(first);
  await page.evaluate(() => {
    const pinia = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia;
    pinia._s.get('personal-starship').error = '';
  });
  await page.screenshot({ path: info.outputPath('multi-wreck-selected-12-844x390.png') });
  const land = atlas.getByRole('button', { name: 'Land here', exact: true });
  const metrics = await atlas.evaluate((node) => {
    const rect = (selector: string) => {
      const element = node.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom };
    };
    return {
      wreck: rect('.wreck-controls'),
      sidebar: rect('.atlas-sidebar'),
      risk: rect('.arrival-commit .risk'),
      acceptance: rect('.arrival-commit input[type="checkbox"]'),
      inspect: rect('.arrival-actions button:not(.primary-action)'),
      landing: rect('.arrival-commit .primary-action'),
    };
  });
  await writeFile(
    info.outputPath('layout-metrics.json'),
    JSON.stringify(
      { metrics, first, twelfth: await locate.innerText(), landingVisible: await land.isVisible() },
      null,
      2
    )
  );
  expect((await locate.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect((await number.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const landingBox = await land.boundingBox();
  const wreckBox = await locate.boundingBox();
  const inspect = atlas.getByRole('button', { name: /Inspect surface/ });
  const inspectBox = await inspect.boundingBox();
  expect(landingBox).not.toBeNull();
  expect(inspectBox).not.toBeNull();
  expect(landingBox!.y + landingBox!.height).toBeLessThanOrEqual(390);
  expect(inspectBox!.height).toBeGreaterThanOrEqual(44);
  expect(inspectBox!.y + inspectBox!.height).toBeLessThanOrEqual(390);
  expect(wreckBox!.y + wreckBox!.height).toBeLessThanOrEqual(landingBox!.y);
  const risk = atlas.locator('.arrival-commit .risk');
  const riskBox = await risk.boundingBox();
  expect(riskBox).not.toBeNull();
  expect(riskBox!.y).toBeGreaterThanOrEqual(57);
  const acceptance = atlas.locator('.arrival-commit input[type="checkbox"]');
  if (await acceptance.count()) {
    const box = await acceptance.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(landingBox!.y);
    await acceptance.tap();
  }
  await expect(land).toBeEnabled();
  const hit = await land.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  expect(hit).toBe(true);
  // A second prepared layout removes all but one synthetic wreck; no live save is used.
  await page.evaluate(async () => {
    const importModule = new Function('path', 'return import(path)');
    const saves = await importModule('/src/services/GameSaves.ts');
    await saves.gameSaves().database(saves.inventorySchema).transaction(async (tx: any) => {
      const records = await tx.readJSON('terraform-pioneer-wrecks-v1', 'pioneerWrecks');
      await tx.saveJSON('terraform-pioneer-wrecks-v1', { version: 1, wrecks: [records.wrecks.at(-1)] }, 'pioneerWrecks');
    });
    window.dispatchEvent(new Event('pioneer-wrecks-changed'));
  });
  await expect(number).toHaveCount(0);
  await expect(atlas.getByRole('button', { name: 'Locate wreck · 3 items' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('single-wreck-arrival-844x390.png') });
  const singleLanding = await land.boundingBox();
  await writeFile(info.outputPath('single-layout-metrics.json'), JSON.stringify({ landing: singleLanding }, null, 2));
  expect(singleLanding).not.toBeNull();
  expect(singleLanding!.y + singleLanding!.height).toBeLessThanOrEqual(390);
  const beforeSurvey = {
    coordinates: await atlas.locator('.coords').innerText(),
    risk: await risk.innerText(),
    accepted: (await acceptance.count()) ? await acceptance.isChecked() : null,
  };
  const inspectHit = await inspect.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  expect(inspectHit).toBe(true);
  await inspect.tap();
  await expect(atlas).toHaveAttribute('data-view', 'surface', { timeout: 120_000 });
  await expect(atlas).toHaveAttribute('data-transitioning', 'false', { timeout: 120_000 });
  await page.screenshot({ path: info.outputPath('single-wreck-surface-844x390.png') });
  const surfaceAcceptance = atlas.locator('.arrival-commit input[type="checkbox"]');
  const afterSurvey = {
    coordinates: await atlas.locator('.coords').innerText(),
    risk: await risk.innerText(),
    accepted: (await surfaceAcceptance.count()) ? await surfaceAcceptance.isChecked() : null,
  };
  await writeFile(info.outputPath('survey-transition-metrics.json'), JSON.stringify({ beforeSurvey, afterSurvey }, null, 2));
  if ((await surfaceAcceptance.count()) && !(await surfaceAcceptance.isChecked()))
    await surfaceAcceptance.tap();
  await expect(land).toBeEnabled();
  await page.screenshot({ path: info.outputPath('single-wreck-surface-accepted-844x390.png') });
  await land.tap();
  await page.waitForFunction(() => {
    const pinia = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia;
    return !!pinia._s.get('personal-starship').pendingDestination;
  }, undefined, { timeout: 30_000 });
});
