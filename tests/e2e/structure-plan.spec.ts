import { test, expect } from '@playwright/test';

test('drone features link storage and a processor on desktop and mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();

  // Seed a funded two-building scene. All configuration below uses ordinary player controls.
  const destination = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts';
    const buildings = (await import(bp)).useBuildingStore(),
      store = (await import(pp)).useProductionStore();
    const debug = (window as any).__GAME_DEBUG__;
    const source = debug.placeBuildingNearPlayer('storage_depot_01', -6, 7);
    const destination = debug.placeBuildingNearPlayer('replicator_01', 6, 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [source, destination]);
    await store.load();
    await store.transact(({ production }: any) => {
      production.units[source] = {
        stock: { regolith: 5, iron: 12, wire: 5 },
        batches: 0,
        progress: 0,
      };
      return '';
    });
    debug.openMachineMenu(source, 'storage_depot_01');
    return destination;
  });
  await page.getByTestId('machine-building-inspector').getByRole('button', {name:'Configure in 3D',exact:true}).click();
  const open = page.getByTestId('world-build-view').getByRole('button', {name:'Configure in 3D',exact:true});
  const marker = (id: string) => page.locator('[data-spatial-point="' + id + '"]');
  const row = (id: string) => page.locator('[data-spatial-row="' + id + '"]');
  const pin = page.locator('[data-pin="' + destination + '"]');
  await open.click();
  await marker('cargo').click();
  await marker('pipe').hover();
  await expect(row('pipe')).toHaveClass(/lit/);
  await marker('pipe').click();
  await expect(page.getByLabel('Pipe fluid')).toHaveAttribute('data-value', 'oxygen');
  await marker('belt').click();
  await page.getByRole('button', { name: 'Add outlet' }).click();
  await expect(page.getByRole('combobox', { name: 'Cargo', exact: true })).toHaveAttribute('data-value', 'iron');
  await pin.click();
  await page.getByTestId('world-connect').click();
  await pin.click();
  await open.click();
  await marker('recipe').click();
  await expect(page.getByLabel('Automatic recipe')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await row('belt').click();
  await marker('belt').click();
  await expect(page.getByTestId('structure-plan')).toHaveAttribute('data-feature', 'belt');
  await expect(page.getByLabel('Conveyor item')).toHaveAttribute('data-value', 'iron');
  await expect(page.getByText(/From Storage Zone/)).toBeVisible();
  expect(errors).toEqual([]);
});
