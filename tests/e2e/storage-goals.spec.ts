import { expect, test } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';

test.use({ hasTouch: true });
test('a standing Wire target wakes up after a storage withdrawal', async ({ page }, info) => {
  // Two real powered batches plus belt travel and device-size changes.
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const bench = await page.evaluate(async () => {
    const base = '/src/stores/';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.load();
    (window as any).__RESTOCK_COMMANDS__ = [];
    for (const method of ['configureProcessor', 'setProductionGoal', 'setStorageGoal'] as const) {
      const original = p[method].bind(p);
      p[method] = (...args: any[]) => {
        (window as any).__RESTOCK_COMMANDS__.push(method);
        return original(...args);
      };
    }
    (await import(base + 'machineStore.ts')).useMachineStore().openMachine(id, 'replicator_01');
    return id;
  });
  const orders = page.getByTestId('replicator-orders'),
    panel = orders.getByTestId('storage-goal');
  const button = (name: string) => orders.getByRole('button', { name, exact: true });
  const task = page.getByRole('combobox', { name: 'Building task', exact: true });
  const chooseTask = async (name: string) => {
    await task.tap();
    await page.getByRole('option', { name, exact: true }).tap();
  };
  const escapeVisible = async () => {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    const inspector = page.getByTestId('building-inspector');
    await expect(inspector.getByRole('heading', { level: 2 }).first()).toBeInViewport({ ratio: 1 });
    await expect(
      inspector.getByRole('button', { name: 'Close building inspector', exact: true })
    ).toBeInViewport({ ratio: 1 });
  };
  const clicks = await countUiClicks(page);
  await captureUi(page, info, 'entry.png');
  await orders.getByRole('combobox', { name: 'Automatic recipe' }).tap();
  await page.locator('[role=option][data-value=craft_wire]').tap();
  await orders.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('7');
  await chooseTask('Restock');
  await expect(panel).toContainText('Build a Storage Zone');
  await expect(
    page.getByTestId('building-inspector').getByText('Select recipe and batches', { exact: true })
  ).toHaveCount(0);
  await captureUi(page, info, 'no-storage.png');
  expect(await clicks.count()).toBe(4);
  await clicks.stop();
  // The focused picker owns letter keys. The Orders shortcut applies after
  // keyboard focus leaves that input control.
  await page.keyboard.press('KeyE');
  await expect(task).toHaveAttribute('data-value', 'stock');
  await page.keyboard.press('Tab');
  await page.keyboard.press('KeyE');
  await expect(task).toHaveAttribute('data-value', 'orders');
  await expect(orders.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue('7');
  await chooseTask('Restock');
  await chooseTask('Queue');
  await page.getByRole('button', { name: 'Choose a recipe', exact: true }).tap();
  await expect(task).toHaveAttribute('data-value', 'orders');
  await expect(orders.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue('7');
  expect(await page.evaluate(() => (window as any).__RESTOCK_COMMANDS__)).toEqual([]);
  const [storage, second] = await page.evaluate(async (id) => {
    const base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const d = (window as any).__GAME_DEBUG__;
    const store = d.placeBuildingNearPlayer('storage_depot_01', -4, 7);
    const wind = d.placeBuildingNearPlayer('wind_turbine_01', -10, -7);
    const other = d.placeBuildingNearPlayer('storage_depot_01', -9, 0);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [store, wind, other]);
    const { unitFor } = await import(model);
    if (
      !(await p.transact(({ production: s }: any) => {
        unitFor(s, id).stock.iron = 4;
        unitFor(s, store).stock.wire = 5;
        s.lines = [
          {
            id: 'output',
            kind: 'belt',
            from: id,
            to: store,
            item: 'wire',
            paused: false,
            fast: false,
            reserve: 0,
            sections: 3,
            bends: [],
            progress: 0,
          },
        ];
        return 'Connected';
      }))
    )
      throw Error(p.message);
    return [store, other];
  }, bench);
  // The game advances at most one simulation second per rendered frame. A
  // refill needs two 20-tick Wire batches and five 4-tick belt deliveries.
  async function expectStock(text: string, timeout: number) {
    try {
      await expect(panel).toContainText(text, { timeout });
    } catch (error) {
      const state = await page.evaluate(async ({ bench, storage }) => {
        const path = '/src/stores/productionStore.ts';
        const p = (await import(path)).useProductionStore();
        return JSON.parse(JSON.stringify({
          busy: p.busy, message: p.message, bench: p.data.units[bench],
          storage: p.data.units[storage], completed: p.data.completed,
          line: p.data.lines?.find((line: any) => line.id === 'output'),
        }));
      }, { bench, storage });
      throw new Error(`Timed out waiting for ${text}; production state: ${JSON.stringify(state)}`, { cause: error });
    }
  }
  const setup = await countUiClicks(page);
  await chooseTask('Restock');
  const count = panel.getByRole('spinbutton');
  await count.fill('5');
  await captureUi(page, info, 'desktop.png');
  await button('Start restocking').tap();
  await expect(panel).toContainText('Stocked');
  expect(await setup.count()).toBe(3);
  await setup.stop();
  await page.setViewportSize({ width: 906, height: 566 });
  await button('Edit target').tap();
  await count.fill('6');
  await captureUi(page, info, 'tablet.png');
  await button('Cancel').tap();
  await expect(panel).toContainText('5 / 5');
  const open = async (id: string, kind: string) =>
    page.evaluate(
      async ([id, kind]) => {
        const path = '/src/stores/machineStore.ts';
        (await import(path)).useMachineStore().openMachine(id, kind);
      },
      [id, kind]
    );
  await open(storage, 'storage_depot_01');
  const shelf = page.getByRole('tabpanel', { name: 'Operate' }).getByTestId('shelf-target');
  await expect(shelf).toContainText('5 / 5');
  await expect(shelf).toBeVisible();
  await captureUi(page, info, 'shelf.png');
  await page.getByRole('tab', { name: 'Inventory' }).tap();
  const inventory = page.getByRole('tabpanel', { name: 'Inventory' }).getByTestId('shelf-target');
  await expect(inventory).toContainText('5 / 5');
  await captureUi(page, info, 'inventory-entry.png');
  await inventory.scrollIntoViewIfNeeded();
  await captureUi(page, info, 'inventory.png');
  const transfer = await countUiClicks(page);
  await page.getByTestId('stock-here-wire').tap();
  await captureUi(page, info, 'selected.png');
  await page.getByRole('button', { name: 'Take 5 Wire to pack' }).tap();
  await expect(inventory).toContainText('0 / 5');
  expect(await transfer.count()).toBe(2);
  await transfer.stop();
  await page.getByRole('tab', { name: 'Operate' }).tap();
  await expect(shelf).toContainText('0 / 5');
  await open(bench, 'replicator_01');
  await expect(panel).toContainText('0 / 5');
  await expect(panel).not.toContainText('Stocked');
  await captureUi(page, info, 'working.png');
  await expectStock('5 / 5', 240_000);
  await expect(panel).toContainText('Stocked');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(orders).not.toContainText('Draft routing');
  await captureUi(page, info, 'phone.png');
  const edit = await countUiClicks(page);
  await button('Edit target').tap();
  await count.fill('6');
  await captureUi(page, info, 'update.png');
  await button('Update target').tap();
  await expectStock('6 / 6', 90_000);
  expect(await edit.count()).toBe(2);
  await edit.stop();
  await button('Stop restocking').tap();
  await expect(panel).toHaveCount(0);
  await expect(task).toHaveAttribute('data-value', 'orders');
  await open(storage, 'storage_depot_01');
  await expect(shelf).toHaveCount(0);
  await open(bench, 'replicator_01');
  await chooseTask('Restock');
  const zones = panel.getByRole('combobox', { name: 'Storage Zone' });
  await zones.tap();
  await captureUi(page, info, 'zones.png');
  await page.keyboard.press('Escape');
  await expect(zones).toHaveAttribute('data-value', storage);
  await zones.tap();
  await page.locator('[role=option][data-value="' + second + '"]').tap();
  await expect(panel).toContainText('Pauses other Wire belt deliveries');
  await count.fill('37');
  await chooseTask('Orders');
  await open(storage, 'storage_depot_01');
  await expect(shelf).toHaveCount(0);
  await page.setViewportSize({ width: 906, height: 566 });
  await open(bench, 'replicator_01');
  await chooseTask('Restock');
  await expect(count).toHaveValue('37');
  await expect(zones).toHaveAttribute('data-value', second);
  await captureUi(page, info, 'retained.png');
  await expect(button('Start restocking')).toBeInViewport({ ratio: 1 });
  await captureUi(page, info, 'tablet-create.png');
  await button('Start restocking').tap();
  await expect(panel).toContainText('Connect a Wire belt or add Terr-D');
  await expect(panel.getByRole('status')).toBeInViewport({ ratio: 1 });
  await escapeVisible();
  await captureUi(page, info, 'no-route.png');
  await page.getByRole('button', { name: 'Close building inspector', exact: true }).tap();
  await expect(panel).toHaveCount(0);
  await open(bench, 'replicator_01');
  await expect(panel).toContainText('Connect a Wire belt or add Terr-D');
  await escapeVisible();
  await captureUi(page, info, 'no-route-reopened.png');
  await button('Stop restocking').tap();
  await expect(panel).toHaveCount(0);
  await expect(orders.getByText(/Restocking stopped/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('Monitoring storage', { exact: true })).toHaveCount(0);
  await escapeVisible();
  await captureUi(page, info, 'stopped.png');
  expect(await page.evaluate(() => (window as any).__RESTOCK_COMMANDS__)).toEqual([
    'setStorageGoal',
    'setStorageGoal',
    'setProductionGoal',
    'setStorageGoal',
    'setProductionGoal',
  ]);
  expect(errors).toEqual([]);
});
