import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 906, height: 566 }, hasTouch: true });
test('set a dry-only goal, queue two products and resume ore-first automation', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const mill = await page.evaluate(async () => {
    const base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const buildings = (await import(base + 'buildingStore.ts')).useBuildingStore(),
      p = (await import(base + 'productionStore.ts')).useProductionStore(),
      m = (await import(base + 'machineStore.ts')).useMachineStore(),
      pack = (await import(base + 'inventoryStore.ts')).useInventoryStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('refinery_01', 6, 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [id]);
    await p.load();
    for (const [item, n] of [
      ['iron_ore', 2],
      ['regolith', 15],
      ['water', 1],
    ])
      await pack.addItem(pack.currentPlayerId, (await import(model)).productionItem(item, n));
    m.openMachine(id, 'refinery_01');
    return id;
  });
  const read = () =>
    page.evaluate(async (id) => {
      const file = '/src/stores/productionStore.ts';
      return (await import(file)).useProductionStore().data.units[id];
    }, mill);
  const panel = page.getByTestId('refinery-panel');
  const press = (name: string) => panel.getByRole('button', { name, exact: true }).tap();
  await expect(panel).toBeVisible();
  await panel.getByRole('checkbox').tap();
  await expect.poll(read).toMatchObject({ refinery: { allowRegolith: false, auto: true } });
  await expect(panel.getByText('Water', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('auto.png') });
  await press('Batches');
  await press('Iron');
  await press('Add to queue');
  await expect.poll(read).toMatchObject({ recipeId: 'refine_iron_ore', batches: 1 });
  await press('Silicon');
  const count = panel.getByRole('spinbutton');
  await count.fill('7');
  await page.getByRole('button', { name: 'Close building inspector', exact: true }).tap();
  await expect(panel).toHaveCount(0);
  await page.evaluate(async (id) => {
    const path = '/src/stores/machineStore.ts';
    (await import(path)).useMachineStore().openMachine(id, 'refinery_01');
  }, mill);
  await expect(panel.getByRole('button', { name: 'Silicon', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(count).toHaveValue('7');
  await page.screenshot({ path: info.outputPath('draft.png') });
  await count.fill('1');
  await press('Add to queue');
  await expect
    .poll(read)
    .toMatchObject({ upcoming: [{ recipeId: 'refine_silica_ore', batches: 1 }] });
  await press('Auto');
  await expect.poll(read).toMatchObject({ refinery: { auto: true, goal: 'silicon' } });
  await press('Iron');
  await press('Load 2 Iron Ore');
  await press('Silicon');
  await panel.getByRole('checkbox').tap();
  await press('Load 15 Regolith');
  await press('Load 1 Water');
  await expect
    .poll(read, { timeout: 55000 })
    .toMatchObject({ stock: { iron: 1, silicon: 1, water: 0, regolith: 0, iron_ore: 0 } });
  await expect.poll(read).toMatchObject({ recipeId: 'refine_silica_ore', automatic: true });
  await page.screenshot({ path: info.outputPath('after.png') });
  expect(errors).toEqual([]);
});
