import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 1000 }, hasTouch: true });

test('a reviewed Terr-C proves the route, then a capped unattended replacement supplies the same storage', async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click({ timeout: 60_000 });
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 120_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const w = window as any;
    const stores = async (name: string) => import('/src/stores/' + name + 'Store.ts');
    const models = async (name: string) => import('/src/models/' + name + '.ts');
    const colony = (await stores('colony')).useColonyStore();
    const p = (await stores('production')).useProductionStore();
    const machines = (await stores('machine')).useMachineStore();
    const buildings = (await stores('building')).useBuildingStore();
    const world = (await models('terrain/WorldManager')).default;
    const { unitFor, groundDeposit } = await models('machines/Production');
    const { worldPosition } = await models('machines/Spatial');
    const rig: Record<string, any> = {};
    const fixtures: [string, string, number, number][] = [
      ['mine', 'excavator_01', -15, 4],
      ['depot', 'storage_depot_01', 12, 6],
      ['truck', 'hauler_01', -5, -3],
      ['power', 'solar_array_01', -8, 20],
      ['pad', 'rover_pad_01', 15, -14],
    ];
    for (const [id, bid, x, z] of fixtures) {
      const uid = w.__GAME_DEBUG__.placeBuildingNearPlayer(bid, x, z);
      const site = buildings.placedBuildings.find((s: any) => s.id === uid);
      site.id = id;
      site.anchorVersion = 2;
      site.globalPosition = worldPosition(site, world.getGlobalPlayerPosition());
      rig[id] = site;
    }
    colony.data.names.depot = 'Foundry Stores';
    colony.data.names.truck = 'Terr-D 01';
    await buildings.saveIrrigation(Object.keys(rig));
    await p.transact(({ production }: any) => {
      const cell = groundDeposit(rig.mine, {});
      production.groundSpent[cell.key] = cell.capacity - 2;
      production.groundCapacity[cell.key] = cell.capacity;
      unitFor(production, 'depot').stock = { iron: 9, wire: 6, regolith: 6 };
      return '';
    });
    await p.configureRoute('truck', 'mine', 'depot', 'regolith');
    // Run more active seconds per frame. Preserve the game's terrain sampling,
    // voxel excavation, IndexedDB commits and all physical hauler steps.
    const tick = p.tick;
    let speed = 1,
      running = false;
    p.tick = async (nav: any) => {
      if (running) return;
      running = true;
      try {
        for (let i = 0; i < speed; i++) await tick(nav);
      } finally {
        running = false;
      }
    };
    w.quarryQA = {
      run: (n: number) => {
        speed = n;
      },
      nearEnd: () =>
        p.transact(({ production }: any) => {
          const order = production.quarries.orders[0];
          production.groundSpent[order.key] = production.groundCapacity[order.key] - 1;
          return '';
        }),
      status: () => {
        const s = p.data;
        const order = s.quarries?.orders[0];
        const truck = s.units.truck;
        return {
          id: order?.sourceId,
          budget: order?.budget,
          hold: order?.hold,
          haul: s.hauled,
          stock: s.units.depot.stock,
          proven: !!s.quarries?.proven,
          source: truck.sourceId,
          destination: truck.destinationId,
          phase: truck.status,
          produced: s.units[order?.sourceId]?.produced?.regolith,
          paid: buildings.placedBuildings.filter((b: any) => b.replacesQuarryId).length,
          pending: s.quarryFreight?.length ?? 0,
          cuts: Object.keys(s.excavation?.patches ?? {}).length,
        };
      },
    };
    machines.openMachine('mine', 'excavator_01');
  });
  const screen = async (name: string) => {
    await page.screenshot({ path: info.outputPath(name + '.jpg'), quality: 96 });
    console.log(name, JSON.stringify(await status()));
  };
  const status = () => page.evaluate(() => (window as any).quarryQA.status());
  const run = (speed: number) => page.evaluate((n) => (window as any).quarryQA.run(n), speed);
  const ui = page.getByTestId('quarry-panel');
  const button = (id: string) => page.getByTestId('quarry-' + id);
  await expect(button('auto')).toHaveCount(0);
  await screen('01-review-mode');
  await button('enrol').click();
  await run(3);
  await page.getByTestId('machine-close-button').click();
  await expect(button('alert')).toBeVisible({ timeout: 45_000 });
  await button('alert').click();
  await expect(button('approve')).toBeEnabled({ timeout: 35_000 });
  await run(1);
  expect((await status()).paid).toBe(0);
  await screen('02-site');
  await page.setViewportSize({ width: 390, height: 844 });
  await ui.getByRole('button', { name: 'Mark site' }).tap();
  await expect(ui.getByText('Marked on map')).toBeVisible();
  await screen('03-phone');
  await button('approve').tap();
  await expect(button('next')).toBeVisible();
  expect(await status()).toMatchObject({ paid: 1, proven: false, stock: { iron: 6, wire: 4 } });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await button('next').click();
  await screen('04-delivering');
  await run(6);
  await expect(button('auto')).toBeVisible({ timeout: 55_000 });
  await run(1);
  await screen('05-earned');
  const second = await status();
  expect(second).toMatchObject({
    source: second.id,
    destination: 'depot',
    paid: 1,
    proven: true,
    pending: 0,
  });
  expect(second.haul).toBeGreaterThan(2);
  expect(second.cuts).toBeGreaterThan(0);
  await button('limit').selectOption('5');
  await expect(button('spend')).toContainText('15 Iron · 10 Wire · 10 Regolith');
  await button('limit').selectOption('1');
  await button('auto').click();
  await expect(button('review')).toBeVisible();
  await screen('06-armed');
  await page.getByTestId('machine-close-button').click();
  await page.evaluate(() => (window as any).quarryQA.nearEnd());
  await run(8);
  await expect.poll(async () => (await status()).paid, { timeout: 70_000 }).toBe(2);
  await expect.poll(async () => (await status()).pending, { timeout: 65_000 }).toBe(0);
  await run(1);
  const third = await status();
  expect(third.id).not.toBe(second.id);
  expect(third).toMatchObject({
    source: third.id,
    destination: 'depot',
    budget: 0,
    paid: 2,
    stock: { iron: 3, wire: 2 },
  });
  expect(third.produced).toBeGreaterThan(0);
  expect(third.stock.regolith).toBe(6 + third.haul - 4);
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    third.id
  );
  await expect(button('review')).toHaveCount(0);
  await screen('07-delivered');
  for (const id of [second.id, third.id]) {
    await expect
      .poll(() =>
        page.evaluate((id: string) => {
          const root = (window as any).scene.getTransformNodeByName('placed_' + id + '_root');
          return !!root?.isEnabled() && root.getChildMeshes().length > 0;
        }, id)
      )
      .toBe(true);
  }
  await page.getByTestId('world-from-machine').click();
  await expect(page.getByTestId('station-inspector').getByTestId('quarry-panel')).toBeVisible();
  await page.waitForTimeout(1250);
  await screen('08-drone');
  await button('cancel').click();
  await expect(button('enrol')).toBeVisible();
  expect(errors).toEqual([]);
});
