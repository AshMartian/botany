import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 1000 }, hasTouch: true });

test('a reviewed Terr-C proves the route, then a capped unattended replacement supplies the same storage', async ({
  page,
}, info) => {
  test.setTimeout(2_400_000);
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
  // Startup can expose the player before all neighbouring dock tiles finish streaming.
  await page.waitForFunction(
    () => {
      const w = window as any;
      const foot = w.scene?.meshes.find((mesh: any) => mesh.name.startsWith('playerFoot_'));
      if (!foot || !w.terrainManager) return false;
      const points = [
        [-15, 4],
        [12, 6],
        [-5, -3],
        [-8, 20],
        [15, -14],
      ];
      return points.every(([x, z]) =>
        [-8, 0, 8].every((dx) =>
          [-8, 0, 8].every(
            (dz) =>
              !!w.terrainManager.sampleHeightAtEngine(
                foot.position.x + x + dx,
                foot.position.z + z + dz
              )
          )
        )
      );
    },
    null,
    { timeout: 120_000 }
  );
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
    const { rubbleWorkKey } = await models('terrain/BackhoeWorkPlan');
    const { activeOreFrame } = await models('terrain/OreCoordinates');
    const { newExcavation, REGOLITH_VOLUME } = await models('terrain/ExcavationState');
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
    if (!(await colony.edit((d: any) => {
      d.names.depot = 'Foundry Stores';
      d.names.truck = 'Terr-D 01';
    }))) throw Error(colony.message);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, Object.keys(rig));
    const seeded = await p.transact(({ production }: any) => {
      const cell = groundDeposit(rig.mine, {});
      production.groundSpent[cell.key] = cell.capacity - 2;
      production.groundCapacity[cell.key] = cell.capacity;
      // Near depletion, the prior workface has two items of saved loose spoil.
      // Processing it still uses powered cycles, followed by real physical haul.
      production.excavation ??= newExcavation();
      production.excavation.removedVolume = 2 * REGOLITH_VOLUME;
      (production.excavation.autoRemainder ??= {})[
        rubbleWorkKey(rig.mine.globalPosition, activeOreFrame())
      ] = 2 * REGOLITH_VOLUME;
      unitFor(production, 'depot').stock = { iron: 9, wire: 6, regolith: 6 };
      return '';
    });
    if (!seeded) throw new Error('Could not save quarry fixture: ' + p.message);
    if (!(await p.configureRoute('truck', 'mine', 'depot', 'regolith')))
      throw new Error('Could not save quarry route: ' + p.message);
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
          handoff: s.quarryFreight,
          cargo: truck.cargo,
          truckPosition: truck.motion?.position,
          cuts: Object.keys(s.excavation?.patches ?? {}).length,
          loose: s.excavation?.autoRemainder,
          currentStatus: s.units[order?.sourceId]?.status,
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
  await page
    .getByTestId('machine-building-inspector')
    .getByRole('button', { name: 'Close building inspector' })
    .click();
  await expect(button('alert')).toBeVisible({ timeout: 45_000 });
  await expect
    .poll(async () => {
      const alert = await button('alert').boundingBox();
      const guidance = await page.getByTestId('guidance-hud').boundingBox();
      return !!alert && !!guidance && alert.y >= guidance.y + guidance.height;
    })
    .toBe(true);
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
  const replacementId = await page.evaluate(async () => {
    const storePath = '/src/stores/buildingStore.ts';
    const { useBuildingStore } = await import(storePath);
    return useBuildingStore().placedBuildings.find((site: any) => site.replacesQuarryId === 'mine')
      ?.id;
  });
  expect(replacementId).toBeTruthy();
  await button('next').click();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const storePath = '/src/stores/machineStore.ts';
        const { useMachineStore } = await import(storePath);
        return useMachineStore().activeBuildingId;
      })
    )
    .toBe(replacementId);
  await expect(
    page.getByTestId('machine-building-inspector').getByTestId('quarry-panel')
  ).toBeVisible();
  await screen('04-delivering');
  await run(6);
  try {
    await expect(button('auto')).toBeVisible({ timeout: 900_000 });
  } catch (error) {
    console.error('First successor delivery did not complete:', await status());
    throw error;
  }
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
  await page
    .getByTestId('machine-building-inspector')
    .getByRole('button', { name: 'Close building inspector' })
    .click();
  await page.evaluate(() => (window as any).quarryQA.nearEnd());
  await run(8);
  await expect.poll(async () => (await status()).paid, { timeout: 240_000 }).toBe(2);
  try {
    await expect.poll(async () => (await status()).pending, { timeout: 900_000 }).toBe(0);
  } catch (error) {
    console.error('Second successor delivery did not complete:', await status());
    throw error;
  }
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
  await page
    .getByTestId('machine-building-inspector')
    .getByRole('button', { name: 'Configure in 3D' })
    .click();
  await expect(page.getByTestId('station-inspector').getByTestId('quarry-panel')).toBeVisible();
  await page.waitForTimeout(1250);
  await screen('08-drone');
  await button('cancel').click();
  await expect(button('enrol')).toBeVisible();
  expect(errors).toEqual([]);
});
