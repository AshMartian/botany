import { test, expect } from '@playwright/test';

test('pipe a tank to a Replicator and leave connections without spending or changing routes', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bUrl = '/src/stores/buildingStore.ts',
      pUrl = '/src/stores/productionStore.ts',
      cUrl = '/src/stores/colonyStore.ts';
    const b = (await import(bUrl)).useBuildingStore(),
      p = (await import(pUrl)).useProductionStore(),
      c = (await import(cUrl)).useColonyStore();
    const debug = (window as any).__GAME_DEBUG__;
    const tank = debug.placeBuildingNearPlayer('water_tank_01', -6, 7);
    const unit = debug.placeBuildingNearPlayer('replicator_01', 6, 7);
    const storage = debug.placeBuildingNearPlayer('storage_depot_01', 0, -7);
    await b.saveIrrigation([tank, unit, storage]);
    await p.load();
    c.savePatch({ stored: { [tank]: 4 } });
    await p.transact(({ production }: any) => {
      production.units[unit] = {
        stock: { regolith: 3 },
        recipeId: 'mix_concrete',
        batches: 1,
        progress: 0,
      };
      production.units[storage] = { stock: { iron: 10 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(unit, 'replicator_01');
    return { tank, unit, storage };
  });
  const stock = () =>
    page.evaluate(async ({ unit, storage, tank }) => {
      const pUrl = '/src/stores/productionStore.ts',
        cUrl = '/src/stores/colonyStore.ts';
      const p = (await import(pUrl)).useProductionStore().data,
        c = (await import(cUrl)).useColonyStore().data;
      return {
        water: c.stored[tank],
        meter: c.pipedWater[unit],
        output: p.units[unit]?.stock.concrete,
        iron: p.units[storage]?.stock.iron,
        count: p.lines?.length ?? 0,
      };
    }, ids);
  const consoleMenu = page.getByTestId('machine-menu-overlay');
  await consoleMenu.getByRole('button', { name: 'Pipe water to Replicator' }).click();
  await page.getByRole('button', { name: 'Back from connection' }).click();
  await expect(consoleMenu).toBeVisible();
  await page.getByTestId('world-from-machine').click();
  const ui = page.getByTestId('world-build-view');
  const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
  const button = (name: string) => ui.getByRole('button', { name, exact: true });
  const pipe = button('Pipe water to Replicator'),
    back = button('Back from connection');
  await pipe.click();
  await expect(ui.getByLabel('Line destination')).toHaveAttribute('data-value', ids.unit);
  await back.click();
  await expect(pipe).toBeVisible();
  await button('Conveyor').click();
  await page.keyboard.press('Escape');
  await expect(pipe).toBeVisible();
  await button('Pipe').click();
  const tank = await pin(ids.tank).boundingBox();
  if (!tank) throw Error('No tank pin');
  await page.mouse.move(tank.x + 10, tank.y + 10);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(tank.x + 46, tank.y + 10, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await expect(back).toBeVisible();
  await pin(ids.tank).click({ button: 'right' });
  await expect(ui.getByTestId('station-inspector')).toContainText('Water Tank');
  await pin(ids.unit).click();
  await pipe.click();
  await pin(ids.tank).click();
  await expect(page.getByTestId('world-connect')).toBeEnabled();
  expect(await stock()).toMatchObject({ water: 4, count: 0, iron: 10 });
  await page.screenshot({ path: info.outputPath('route.png') });
  await page.getByTestId('world-connect').click();
  await expect.poll(stock).toMatchObject({ count: 1, iron: 8 });
  const water = ui.locator('.recipe-routes [data-resource="water"]');
  await expect(water).toContainText('L/min');
  await expect.poll(async () => (await stock()).meter).toBeGreaterThan(0);
  await water.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('supply.png') });
  await button('Edit pipe to Replicator').click();
  await expect(ui.getByLabel('Line destination')).toHaveAttribute('data-value', ids.unit);
  await back.click();
  await expect.poll(async () => (await stock()).output, { timeout: 60000 }).toBe(4);
  const result = await stock();
  expect(result.water).toBeCloseTo(3);
  expect(result.meter).toBeCloseTo(1);
  expect(result.iron).toBe(8);
  expect(errors).toEqual([]);
});
