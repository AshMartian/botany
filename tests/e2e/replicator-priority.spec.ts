import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 906, height: 566 }, hasTouch: true });
test('queue a blocked order and a ready one, then repeat automatically when idle', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => {
    const state = (window as any).__GAME_DEBUG__?.getState();
    return state?.isPlayerSpawned && !state.isWorldLoading;
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Seed only a blank processor and the ingredients for a single wafer batch.
  const site = await page.evaluate(async () => {
    const base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore(),
      p = (await import(base + 'productionStore.ts')).useProductionStore(),
      m = (await import(base + 'machineStore.ts')).useMachineStore(),
      pack = (await import(base + 'inventoryStore.ts')).useInventoryStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
    if (!id) throw Error('Player must spawn before placing a Replicator.');
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.load();
    await pack.addItem(pack.currentPlayerId, (await import(model)).productionItem('silicon', 2));
    m.openMachine(id, 'replicator_01');
    return id;
  });
  const read = () =>
    page.evaluate(async (id) => {
      const path = '/src/stores/productionStore.ts';
      const state = (await import(path)).useProductionStore().data;
      const u = state.units[id];
      return {
        recipe: u?.recipeId,
        repeat: u?.repeatRecipe ?? '',
        auto: !!u?.automatic,
        skip: u?.skipBlocked,
        stock: u?.stock,
        runs: state.completed.craft_silicon_wafer ?? 0,
      };
    }, site);
  const inspector = page.getByTestId('building-inspector');
  const orders = inspector.getByTestId('replicator-orders');
  const picker = orders.getByRole('combobox', { name: 'Automatic recipe' });
  async function choose(recipe: string) {
    await picker.tap();
    await expect(page.locator('[role=option][data-value^=refine_]')).toHaveCount(0);
    await page.locator('[role=option][data-value="' + recipe + '"]').tap();
    await expect(picker).toHaveAttribute('data-value', recipe);
  }
  await choose('craft_wire');
  await orders.getByRole('button', { name: 'Queue 1 batch' }).tap();
  await expect.poll(read).toMatchObject({ recipe: 'craft_wire', skip: true });
  await expect(
    orders.getByRole('status').filter({ hasText: 'Queued 1 batch · 3 Wire' })
  ).toBeVisible();
  await choose('craft_silicon_wafer');
  await orders.getByRole('button', { name: 'Add to queue' }).tap();
  await expect(
    orders.getByRole('status').filter({ hasText: 'Queued 1 batch · 2 Silicon Wafer' })
  ).toBeVisible();
  await orders.getByRole('button', { name: 'Repeat when idle' }).tap();
  await expect.poll(read).toMatchObject({ repeat: 'craft_silicon_wafer' });
  await inspector.getByRole('combobox', { name: 'Building task', exact: true }).tap();
  await page.getByRole('option', { name: 'Queue', exact: true }).tap();
  const skip = inspector.getByRole('button', { name: 'Skip blocked orders' });
  await skip.tap();
  await expect(skip).toHaveAttribute('aria-pressed', 'false');
  await inspector.getByRole('button', { name: 'Add order', exact: true }).tap();
  await orders.getByRole('button', { name: 'Load 2 Silicon', exact: true }).tap();
  await inspector.getByRole('combobox', { name: 'Building task', exact: true }).tap();
  await page.getByRole('option', { name: 'Queue', exact: true }).tap();
  const list = inspector.getByRole('list', { name: 'Production orders' });
  const jobs = list.getByRole('listitem');
  await expect(jobs).toHaveCount(2);
  await expect(jobs.first()).toContainText('Need 2 Iron');
  await expect(jobs.last()).toContainText('Waiting');
  await skip.tap();
  await expect
    .poll(read)
    .toMatchObject({ recipe: 'craft_silicon_wafer', skip: true, stock: { silicon: 2 } });
  await expect(jobs.first()).toContainText('Need 2 Iron');
  await expect(jobs.last()).toContainText('Processing');
  await page.screenshot({ path: info.outputPath('ready-first.png') });
  await list.getByRole('button', { name: 'Cancel Craft Wire' }).tap();
  await list.getByRole('button', { name: 'Cancel order' }).tap();
  await expect(jobs).toHaveCount(1);
  await expect
    .poll(read, { timeout: 60000 })
    .toMatchObject({ auto: true, runs: 1, stock: { silicon_wafer: 2, silicon: 0 } });
  await expect(jobs.first()).toContainText('Auto');
  await expect(jobs.first()).toContainText('Need 2 Silicon');
  await inspector.getByRole('combobox', { name: 'Building task', exact: true }).tap();
  await page.getByRole('option', { name: 'Orders', exact: true }).tap();
  await orders.getByRole('button', { name: 'Stop repeat' }).tap();
  await expect.poll(read).toMatchObject({ auto: false, repeat: '', runs: 1 });
  expect(errors).toEqual([]);
});
