import { chooseOption } from './helpers/selection';
import { test, expect } from '@playwright/test';

test('Terr-D drives around a building, retains cargo through travel/reload, and water depletion keeps its address', async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  const fixture = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      cp = '/src/stores/colonyStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      tp = '/src/models/terrain/TerrainModificationManager.ts';
    const buildings = (await import(bp)).useBuildingStore(),
      colony = (await import(cp)).useColonyStore(),
      production = (await import(pp)).useProductionStore(),
      machines = (await import(mp)).useMachineStore(),
      World = (await import(wp)).default,
      Terrain = (await import(tp)).default;
    const origin = World.getGlobalPlayerPosition(),
      sample = (window as any).terrainManager.sampleHeightAtEngine(0, 12);
    Terrain.getInstance().flattenTerrainAtPoint(sample.chunkId, 0, 12, sample.y, 34, 38);
    const debug = (window as any).__GAME_DEBUG__;
    const source = debug.placeBuildingNearPlayer('storage_depot_01', -12, 12),
      destination = debug.placeBuildingNearPlayer('storage_depot_01', 12, 12),
      truck = debug.placeBuildingNearPlayer('hauler_01', -24, 12),
      blocker = debug.placeBuildingNearPlayer('commons_01', 0, 12),
      power = debug.placeBuildingNearPlayer('wind_turbine_01', -24, -12),
      pump = debug.placeBuildingNearPlayer('water_extractor_01', 12, -8),
      tank = debug.placeBuildingNearPlayer('water_tank_01', 18, -8),
      quarry = debug.placeBuildingNearPlayer('excavator_01', 24, -20);
    const ids = [source, destination, truck, blocker, power, pump, tank, quarry];
    for (const site of buildings.placedBuildings.filter((b: any) => ids.includes(b.id))) {
      site.anchorVersion = 2;
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, ids);
    await production.load();
    await production.transact(({ production: data }: any) => {
      data.units[source] = { stock: { iron: 8 }, batches: 0, progress: 0 };
      return '';
    });
    const well = buildings.placedBuildings.find((b: any) => b.id === pump),
      lens = colony.surveyWater(well.position);
    if (!(await colony.edit((d: any) => { d.spent[lens.key] = lens.capacity - 3; }))) throw Error(colony.message);
    await machines.toggleMachineEnabled(pump);
    return {
      source,
      destination,
      truck,
      pump,
      lensKey: lens.key,
      quarryKey: `regolith-v1:${Math.floor((origin.x + 24) / 12)}:${Math.floor((origin.z - 20) / 12)}`,
      spent: lens.capacity - 3,
      origin: { x: origin.x, y: origin.y, z: origin.z },
    };
  });
  await page.evaluate(
    ({ truck }) => (window as any).__GAME_DEBUG__.openMachineMenu(truck, 'hauler_01'),
    fixture
  );
  const panel = page.getByTestId('production-panel');
  await expect(panel).toBeVisible();
  await chooseOption(panel
    .getByRole('combobox', { name: 'Pickup buffer', exact: true }), fixture.source);
  await chooseOption(panel
    .getByRole('combobox', { name: 'Drop-off buffer', exact: true }), fixture.destination);
  await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), 'iron');
  await panel.getByRole('button', { name: 'Save transport route' }).click();
  await expect
    .poll(
      () =>
        page.evaluate(async (id) => {
          const path = '/src/stores/productionStore.ts';
          return (await import(path)).useProductionStore().data.units[id]?.cargo?.quantity ?? 0;
        }, fixture.truck),
      { timeout: 40_000 }
    )
    .toBe(4);
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  const paused = await page.evaluate(async (id) => {
    const path = '/src/stores/productionStore.ts';
    return JSON.parse(JSON.stringify((await import(path)).useProductionStore().data.units[id]));
  }, fixture.truck);
  await page.screenshot({ path: testInfo.outputPath('physical-rover-console.png') });
  await page.evaluate(async ({ origin }) => {
    const wp = '/src/models/terrain/WorldManager.ts';
    const World = (await import(wp)).default;
    const point = World.getGlobalPlayerPosition();
    point.x = origin.x + 128;
    point.z = origin.z + 128;
    return (window as any).game.teleportToVirtualPosition(point);
  }, fixture);
  expect(
    await page.evaluate(async ({ pump }) => {
      const cp = '/src/stores/colonyStore.ts',
        bp = '/src/stores/buildingStore.ts';
      const colony = (await import(cp)).useColonyStore();
      const site = (await import(bp))
        .useBuildingStore()
        .placedBuildings.find((b: any) => b.id === pump);
      return colony.surveyWater(site.position).key;
    }, fixture)
  ).toBe(fixture.lensKey);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  const restored = await page.evaluate(async ({ truck, pump, quarryKey }) => {
    const pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts',
      bp = '/src/stores/buildingStore.ts';
    const production = (await import(pp)).useProductionStore();
    if (!production.ready) await production.load();
    const colony = (await import(cp)).useColonyStore(),
      site = (await import(bp)).useBuildingStore().placedBuildings.find((b: any) => b.id === pump);
    return {
      quarryCapacity: production.data.groundCapacity?.[quarryKey],
      motion: production.data.units[truck].motion,
      cargo: production.data.units[truck].cargo,
      lens: colony.surveyWater(site.position),
    };
  }, fixture);
  expect(restored.quarryCapacity).toBe(360);
  expect(restored.motion.position).toEqual(paused.motion.position);
  expect(restored.cargo.quantity).toBe(4);
  expect(restored.lens.key).toBe(fixture.lensKey);
  expect(restored.lens.left).toBeCloseTo(3);
  await page.evaluate(async ({ origin }) => {
    const wp = '/src/models/terrain/WorldManager.ts';
    const World = (await import(wp)).default;
    const point = World.getGlobalPlayerPosition();
    point.x = origin.x;
    point.z = origin.z;
    return (window as any).game.teleportToVirtualPosition(point);
  }, fixture);
  await page.evaluate(
    ({ truck }) => (window as any).__GAME_DEBUG__.openMachineMenu(truck, 'hauler_01'),
    fixture
  );
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  await expect
    .poll(
      () =>
        page.evaluate(async ({ destination }) => {
          const pp = '/src/stores/productionStore.ts';
          return (await import(pp)).useProductionStore().data.units[destination]?.stock.iron ?? 0;
        }, fixture),
      { timeout: 65_000 }
    )
    .toBeGreaterThanOrEqual(4);
  const final = await page.evaluate(async ({ truck, source, destination }) => {
    const pp = '/src/stores/productionStore.ts';
    const data = (await import(pp)).useProductionStore().data;
    const root = (window as any).scene.getTransformNodeByName(`placed_${truck}_root`);
    return {
      motion: data.units[truck].motion,
      root: { x: root.position.x, y: root.position.y, z: root.position.z },
      total:
        (data.units[source].stock.iron ?? 0) +
        (data.units[destination].stock.iron ?? 0) +
        (data.units[truck].cargo?.quantity ?? 0),
    };
  }, fixture);
  expect(final.total).toBe(8);
  expect(final.motion.odometer).toBeGreaterThan(25);
  expect(errors).toEqual([]);
  await testInfo.attach('physical-logistics.json', {
    body: JSON.stringify({ fixture, paused, restored, final }, null, 2),
    contentType: 'application/json',
  });
});
