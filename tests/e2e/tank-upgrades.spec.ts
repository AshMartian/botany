import { test, expect } from '@playwright/test';

test('pays for two tank upgrades, grows the world model and restores them after reload', async ({
  page,
}) => {
  test.setTimeout(480_000);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const id = await page.evaluate(async () => {
    const buildingPath = '/src/stores/buildingStore.ts',
      productionPath = '/src/stores/productionStore.ts';
    const inventoryPath = '/src/stores/inventoryStore.ts',
      modelPath = '/src/models/machines/Production.ts';
    const b = (await import(buildingPath)).useBuildingStore(),
      p = (await import(productionPath)).useProductionStore();
    const inventory = await import(inventoryPath),
      model = await import(modelPath);
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', 8, 8);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.transact((draft: any) => {
      draft.items = inventory.planInventoryAddition(
        draft.items,
        model.productionItem('iron', 24),
        inventory.useInventoryStore().maxInventorySize
      ).items;
      draft.items = inventory.planInventoryAddition(
        draft.items,
        model.productionItem('silicon', 9),
        inventory.useInventoryStore().maxInventorySize
      ).items;
      return 'Fixture funded';
    });
    return id;
  });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'water_tank_01'),
    id
  );
  await page.getByRole('tab', { name: 'Manage' }).click();
  const upgrades = page.getByTestId('structure-upgrades');
  await expect(upgrades).toContainText('96 L');
  await upgrades.getByRole('button', { name: 'Upgrade structure' }).click();
  await expect(upgrades).toContainText('Level 2', { timeout: 60000 });
  await expect(upgrades).toContainText('240 L');
  await upgrades.getByRole('button', { name: 'Upgrade structure' }).click();
  await expect(upgrades).toContainText('Level 3', { timeout: 60000 });
  await expect(upgrades).toContainText('576 L');
  await page.waitForFunction(
    (id) => (window as any).scene.getTransformNodeByName(`placed_${id}_root`)?.scaling.y === 1.7,
    id
  );
  expect(
    await page.evaluate(
      (id) => (window as any).scene.getTransformNodeByName(`placed_${id}_root`).scaling.x,
      id
    )
  ).toBe(1.2);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180000 }
  );
  await page.waitForFunction(
    (id) => (window as any).scene.getTransformNodeByName(`placed_${id}_root`)?.scaling.y === 1.7,
    id
  );
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'water_tank_01'),
    id
  );
  await page.getByRole('tab', { name: 'Manage' }).click();
  await expect(page.getByTestId('structure-upgrades')).toContainText('576 L');
});
