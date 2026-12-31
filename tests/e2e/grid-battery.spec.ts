import { expect, test } from '@playwright/test';
import { startAtConstructionSite } from './helpers/construction';
import { captureUi, countUiClicks } from './helpers/uiAudit';

test.use({ hasTouch: true, viewport: { width: 906, height: 566 } });
test('recover trace metals, install one pylon battery and store grid surplus', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startAtConstructionSite(page);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const game = (window as any).__GAME_DEBUG__,
      base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const mill = game.placeBuildingNearPlayer('refinery_01', -6, 7),
      host = game.placeBuildingNearPlayer('power_pylon_01', 6, 7),
      store = game.placeBuildingNearPlayer('storage_depot_01', -7, -8),
      sun = game.placeBuildingNearPlayer('solar_array_01', 8, -8);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [mill, host, store, sun]);
    await p.load();
    const { unitFor } = await import(model);
    if (
      !(await p.transact(({ production: s }: any) => {
        const u = unitFor(s, mill);
        u.refinery = { auto: true, goal: 'iron', allowRegolith: false };
        u.stock = { regolith: 45, water: 3 };
        unitFor(s, store).stock = { wire: 2, iron: 1 };
        return 'Ready';
      }))
    )
      throw Error(p.message);
    const configure = p.configureRefinery.bind(p);
    (window as any).__GOAL_WRITES__ = 0;
    p.configureRefinery = (...args: any[]) => {
      (window as any).__GOAL_WRITES__++;
      return configure(...args);
    };
    game.openMachineMenu(host, 'power_pylon_01');
    return { host, mill, store };
  });
  const bank = page.getByTestId('grid-battery'),
    install = bank.getByRole('button', { name: 'Install battery' });
  await expect(install).toBeDisabled();
  await expect(bank).toContainText('Lithium 0 / 1');
  await bank
    .locator('img')
    .evaluateAll((nodes) => Promise.all(nodes.map((node) => (node as HTMLImageElement).decode())));
  await captureUi(page, info, 'shortage.jpg', 85);
  await page.keyboard.press('Escape');
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'refinery_01'),
    ids.mill
  );
  const panel = page.getByTestId('refinery-panel');
  await expect(panel).toBeVisible();
  await captureUi(page, info, 'default.jpg', 85);
  for (const name of ['Auto', 'Iron']) await panel.getByRole('button', { name, exact: true }).tap();
  expect(await page.evaluate(() => (window as any).__GOAL_WRITES__)).toBe(0);
  const clicks = await countUiClicks(page);
  await panel.getByRole('button', { name: 'Lithium', exact: true }).tap();
  await expect(panel).toContainText('45 / 45 buffered');
  await expect(panel).toContainText('3 / 3 buffered');
  expect(await page.evaluate(() => (window as any).__GOAL_WRITES__)).toBe(1);
  await captureUi(page, info, 'recover.jpg', 85);
  await page.setViewportSize({ width: 390, height: 844 });
  await captureUi(page, info, 'mobile.jpg', 85);
  const collect = panel.getByRole('button', { name: 'Collect Lithium' });
  await expect(collect).toBeEnabled({ timeout: 90000 });
  for (const name of ['Lithium', 'Iron', 'Silicon', 'Aluminium']) {
    await expect(panel.getByRole('button', { name: 'Collect ' + name })).toBeInViewport({
      ratio: 0.99,
    });
  }
  await expect(panel.locator('[data-saved="lithium"]')).toHaveText('1.2% saved');
  await expect(panel.locator('[data-saved="silicon"]')).toHaveText('50.9% saved');
  await captureUi(page, info, 'outputs.jpg', 85);
  await page.setViewportSize({ width: 1366, height: 768 });
  await captureUi(page, info, 'metals.jpg', 85);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(collect).toBeInViewport();
  await collect.tap();
  await expect(collect).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'power_pylon_01'),
    ids.host
  );
  await expect(install).toBeEnabled();
  await captureUi(page, info, 'install.jpg', 85);
  await install.tap();
  expect(await clicks.count()).toBe(3);
  await clicks.stop();
  const gauge = bank.getByRole('progressbar');
  await expect
    .poll(() => gauge.evaluate((node: HTMLProgressElement) => node.value))
    .toBeGreaterThan(0);
  await page.setViewportSize({ width: 1366, height: 768 });
  await captureUi(page, info, 'charged.jpg', 85);
  const saved = await page.evaluate(async ({ host, mill, store }) => {
    const base = '/src/stores/';
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    await p.load();
    return [
      p.data.units[host].reserveKwh,
      p.data.units[mill].stock,
      p.data.units[store].stock,
      p.data.units[mill].residue,
    ];
  }, ids);
  expect(saved[3]).toMatchObject({ lithium: 5, silicon: 509000 });
  expect(saved[0]).toBeGreaterThan(0);
  expect(saved[1]).toMatchObject({
    iron: 3,
    silicon: 4,
    aluminium: 5,
    lithium: 0,
    regolith: 0,
    water: 0,
  });
  expect(saved[2].wire ?? 0).toBe(0);
  expect(saved[2].iron ?? 0).toBe(0);
  await page.getByTestId('machine-action-dismantle').filter({ visible: true }).first().tap();
  await expect(page.getByText('Dismantling destroys the battery and its charge.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await expect(page.getByRole('progressbar', { name: 'Grid reserve' })).toBeVisible();
  await captureUi(page, info, 'overview.jpg', 85);
  expect(errors).toEqual([]);
});
