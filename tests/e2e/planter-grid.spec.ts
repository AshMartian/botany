import { expect, test } from '@playwright/test';

test('keyboard selects a carried seed without planting or consuming it', async ({ page }) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const inventory = '/src/stores/inventoryStore.ts',
      items = '/src/models/inventory/items/Biology.ts',
      genes = '/src/models/biology/FlowerGenes.ts';
    const pack = (await import(inventory)).useInventoryStore(),
      { FlowerSeed } = await import(items),
      { wildPlant } = await import(genes);
    const debug = (window as any).__GAME_DEBUG__;
    const id = debug.placeBuildingNearPlayer('residential_tower_01', 0, 14);
    pack.setItems(
      [0, 1].map((index) => ({
        ...new FlowerSeed(1, wildPlant('iris', index, 'mushroom')),
        stackId: 'seed-' + index,
        position: { type: 'inventory', index },
      }))
    );
    debug.openMachineMenu(id, 'residential_tower_01');
  });
  const grid = page.getByRole('list', { name: 'Seeds in your backpack' });
  const tiles = grid.getByRole('button');
  await expect(tiles).toHaveCount(2);
  await tiles.first().focus();
  await page.keyboard.press('Tab');
  await expect(tiles.last()).toBeFocused();
  await page.keyboard.press('Space');
  await expect(tiles.last()).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await expect(tiles.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(tiles.last()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Plant here · use 1 seed' })).toBeEnabled();
  expect(
    await page.evaluate(async () => {
      const inventory = '/src/stores/inventoryStore.ts';
      return (await import(inventory))
        .useInventoryStore()
        .items.map((i: { stackId: string }) => i.stackId);
    })
  ).toEqual(['seed-0', 'seed-1']);
});
