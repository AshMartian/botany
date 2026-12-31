import { expect, test } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';

test.use({ hasTouch: true });
test('start, inspect and stop a production goal, then supply a wafer batch from a refinery', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const bench = await page.evaluate(async () => {
    const base = '/src/stores/';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.load();
    (await import(base + 'machineStore.ts')).useMachineStore().openMachine(id, 'replicator_01');
    return id;
  });
  const orders = page.getByTestId('replicator-orders');
  const goal = orders.getByTestId('production-goal');
  const start = orders.getByRole('button', { name: 'Start auto goal' });
  const stop = goal.getByRole('button', { name: 'Stop goal' });
  await orders.getByRole('combobox', { name: 'Automatic recipe' }).tap();
  await page.locator('[role=option][data-value=craft_silicon_wafer]').tap();
  await captureUi(page, info, 'desktop.png');
  await start.tap();
  await expect(goal).toContainText('Build or power a Refinery');
  await captureUi(page, info, 'blocked.png');
  await page.setViewportSize({ width: 906, height: 566 });
  await captureUi(page, info, 'touch.png');
  await orders.getByRole('button', { name: 'Other orders' }).tap();
  await expect(orders.getByRole('combobox', { name: 'Automatic recipe' })).toHaveAttribute(
    'data-value',
    'craft_silicon_wafer'
  );
  await captureUi(page, info, 'other-orders.png');
  await orders.getByRole('button', { name: 'Back to goal' }).tap();
  await stop.tap();
  await expect(goal).toHaveCount(0);
  await captureUi(page, info, 'stopped.png');
  // Seed only a refinery with two ore, one remaining silicon and the connecting belt.
  const mill = await page.evaluate(async (id) => {
    const base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const r = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('refinery_01', -4, 7);
    const turbine = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer(
      'wind_turbine_01',
      -10,
      -7
    );
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [r, turbine]);
    const { unitFor } = await import(model);
    if (
      !(await p.transact(({ production: s }: any) => {
        unitFor(s, r).stock.silica_ore = 2;
        unitFor(s, id).stock.silicon = 1;
        s.lines = [
          {
            id: 'goal-belt',
            kind: 'belt',
            from: r,
            to: id,
            item: 'silicon',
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
    return r;
  }, bench);
  await start.tap();
  await expect(goal).toContainText('Refinery');
  await captureUi(page, info, 'working.png');
  const switchTo = async (id: string, kind: string) =>
    page.evaluate(
      async ([id, kind]) => {
        const path = '/src/stores/machineStore.ts';
        (await import(path)).useMachineStore().openMachine(id, kind);
      },
      [id, kind]
    );
  await switchTo(mill, 'refinery_01');
  const panel = page.getByTestId('refinery-panel');
  await expect(panel.getByRole('button', { name: 'Feed Silica Ore by conveyor' })).toHaveCount(1);
  await expect(panel.getByRole('button', { name: 'Feed Iron Ore by conveyor' })).toHaveCount(0);
  await captureUi(page, info, 'borrowed.png');
  await switchTo(bench, 'replicator_01');
  await expect(goal).toBeVisible();
  await expect(goal).toContainText('Goal complete', { timeout: 85000 });
  await expect(goal).toContainText('2 / 2');
  const stock = await page.evaluate(
    async ([id, r]) => {
      const path = '/src/stores/productionStore.ts';
      const { units } = (await import(path)).useProductionStore().data;
      return [units[id].stock.silicon_wafer, units[r].stock.silica_ore ?? 0];
    },
    [bench, mill]
  );
  expect(stock).toEqual([2, 0]);
  await captureUi(page, info, 'complete.png');
  await goal.getByRole('button', { name: 'Dismiss' }).tap();
  await switchTo(mill, 'refinery_01');
  await expect(panel.getByRole('button', { name: 'Feed Iron Ore by conveyor' })).toHaveCount(1);
  await switchTo(bench, 'replicator_01');
  await expect(goal).toHaveCount(0);
  expect(errors).toEqual([]);
});
