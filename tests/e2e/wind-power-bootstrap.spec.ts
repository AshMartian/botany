import { expect, test } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
});

test('paid regolith-only aluminium funds first wind power and Terr-C with no silicon or water', async ({
  page,
}, info) => {
  test.setTimeout(120000);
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
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 41));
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
  for (const [id, batches] of [
    ['recover_aluminium', 4],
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
  await place('wind_turbine_01', -20);
  const excavator = await place('excavator_01', 14);
  const state = await page.evaluate((id) => {
    const { building, machine, stores } = (window as any).windQA;
    return {
      generation: machine.powerGridStats.totalGenerationKw,
      efficiency: machine.powerGridStats.efficiency,
      powered: machine.isMachinePowered(id),
      silicon: building.getResourceCount('Silicon'),
      water: building.getResourceCount('Water'),
      core: building.getResourceCount('Power Core'),
      alternator: building.getResourceCount('Alternator'),
      lesson: stores.get('quests').objectives.find((q: any) => q.id === 'power')?.complete,
    };
  }, excavator);
  expect(state).toMatchObject({
    generation: 18,
    efficiency: 1,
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
