import { expect, test } from '@playwright/test';
import { startAtConstructionSite } from './helpers/construction';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
});

test('paid regolith-only aluminium funds first wind power and Terr-C with no silicon or water', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  await startAtConstructionSite(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory'),
      building = stores.get('building'),
      machine = stores.get('machine');
    w.windQA = { inv, building, machine, stores };
    // Isolated gathering fixture. Every craft and structure below pays its real recipe.
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 11));
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 46));
  });
  async function place(id: string, x: number) {
    return test.step(
      'Pay for ' + id,
      () =>
        page.evaluate(
          async ({ id, x }) => {
            const w = window as any,
              { inv, building } = w.windQA;
            const foot = w.scene.getMeshByName('playerFoot_' + inv.currentPlayerId);
            const position = foot.position.clone();
            position.x += x;
            position.y = w.terrainManager.sampleHeightAtEngine(position.x, position.z).y;
            const rotation = w.camera.babylonCamera.absoluteRotation.clone();
            rotation.set(0, 0, 0, 1);
            building.selectBlueprintToBuild(id);
            building.setPlacementStatus(true);
            const ok = await building.confirmPlacement(position, rotation);
            if (!ok) throw Error(building.placementError || 'Paid placement failed: ' + id);
            return building.placedBuildings.at(-1).id;
          },
          { id, x }
        ),
      { timeout: 25000 }
    );
  }
  await place('replicator_01', -8);
  const refinery = await place('refinery_01', 7);
  await page.evaluate(async (id) => {
    const production = (window as any).windQA.stores.get('production');
    if (
      !(await production.configureRefinery(id, { goal: 'aluminium' })) ||
      !(await production.transfer(id, 'regolith', 32, 'deposit'))
    )
      throw Error(production.message);
  }, refinery);
  // Four paid, dry, 20-second cycles at the Refinery before the Replicator crafts parts.
  await page.waitForFunction(
    (id) => (window as any).windQA.stores.get('production').data.units[id]?.stock.aluminium === 4,
    refinery,
    { timeout: 150000 }
  );
  await page.evaluate(async (id) => {
    const production = (window as any).windQA.stores.get('production');
    if (!(await production.transfer(id, 'aluminium', 4, 'withdraw')))
      throw Error(production.message);
  }, refinery);
  for (const [id, batches] of [
    ['craft_rotor_blade', 2],
    ['craft_wire', 2],
    ['craft_alternator', 1],
  ] as const) {
    const result = await test.step(
      'Pay for ' + id,
      () =>
        page.evaluate(
          ({ id, batches }) => (window as any).windQA.building.craftRecipe(id, batches),
          { id, batches }
        ),
      { timeout: 25000 }
    );
    expect(result, id).toMatchObject({ success: true });
  }
  await page.evaluate(() => {
    const { building } = (window as any).windQA;
    building.enterBuildMode();
    building.activeTab = 'build';
    building.activeCategory = 'all';
    building.searchQuery = 'Wind Turbine';
  });
  await expect(page.getByTestId('place-button-wind_turbine_01')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('wind-ready-alternator.png') });
  await page.evaluate(() => (window as any).windQA.building.exitBuildMode());
  const turbine = await place('wind_turbine_01', -20);
  const excavator = await place('excavator_01', 14);
  const state = await page.evaluate(
    ({ id, turbine }) => {
      const { building, machine, stores } = (window as any).windQA;
      return {
        generation: machine.powerDispatch.generatedKw,
        factor: machine.renewableFactors.get(turbine),
        load: machine.powerDispatch.demandKw,
        efficiency: machine.powerGridStats.efficiency,
        powered: machine.isMachinePowered(id),
        silicon: building.getResourceCount('Silicon'),
        water: building.getResourceCount('Water'),
        core: building.getResourceCount('Power Core'),
        alternator: building.getResourceCount('Alternator'),
        lesson: stores.get('quests').objectives.find((q: any) => q.id === 'power')?.complete,
      };
    },
    { id: excavator, turbine }
  );
  expect(state.factor).toBeGreaterThan(0);
  expect(state.factor).toBeLessThanOrEqual(1);
  expect(state.generation).toBeCloseTo(18 * state.factor);
  expect(state.efficiency).toBeCloseTo(Math.min(1, state.generation / state.load));
  expect(state).toMatchObject({
    powered: true,
    silicon: 0,
    water: 0,
    core: 0,
    alternator: 0,
    lesson: true,
  });
  await page.screenshot({ path: info.outputPath('wind-powered-terrc.png') });
  expect(errors).toEqual([]);
});
