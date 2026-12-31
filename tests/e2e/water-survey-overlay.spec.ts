import { test, expect } from '@playwright/test';

test('water menus and extractor placement show only recorded survey cells', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() =>
    localStorage.setItem(
      'terraform-personal-starship-v1',
      JSON.stringify({ version: 1, arrivalSeen: true })
    )
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const id = await page.evaluate(async () => {
    const buildingModule = '/src/stores/buildingStore.ts';
    const b = (await import(buildingModule)).useBuildingStore();
    const productionModule = '/src/stores/productionStore.ts';
    const p = (await import(productionModule)).useProductionStore();
    const colonyModule = '/src/stores/colonyStore.ts';
    const c = (await import(colonyModule)).useColonyStore();
    const coordinateModule = '/src/models/terrain/OreCoordinates.ts';
    const coordinates = await import(coordinateModule);
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', 8, 8);
    const site = b.placedBuildings.find((s: any) => s.id === id)!;
    const lens = c.surveyWater(site.position);
    const point = coordinates.engineToOre(site.position);
    const frame = coordinates.activeOreFrame();
    const equipmentModule = '/src/models/terrain/SurveyEquipment.ts';
    const equipment = await import(equipmentModule);
    await p.load();
    const saved = await p.transact(({ production }: any) => {
      production.surveyEquipment ??= equipment.newSurveyEquipment();
      production.surveyEquipment.waterSignals = {
        [frame + '/' + lens.key]: { key: lens.key, x: point.x, z: point.z, frame, left: lens.left },
      };
      return '';
    });
    if (!saved) throw Error(p.message);
    return id;
  });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'water_tank_01'),
    id
  );
  await expect(page.getByTestId('water-survey-legend')).toBeVisible();
  await page.waitForFunction(() => !!(window as any).scene.getMeshByName('Surveyed water cells'));
  expect(
    await page.evaluate(() =>
      (window as any).scene.getMeshByName('Surveyed water cells').getTotalVertices()
    )
  ).toBe(16);
  await page.getByRole('button', { name: 'Close building inspector' }).click();
  await expect(page.getByTestId('water-survey-legend')).toBeHidden();
  await page.evaluate(async () => {
    const inventoryModule = '/src/stores/inventoryStore.ts',
      playerModule = '/src/stores/playerStore.ts';
    const inventory = (await import(inventoryModule)).useInventoryStore();
    const player = (await import(playerModule)).usePlayerStore();
    const scanner = inventory.createItemFromId('scanner');
    if (!scanner || (await inventory.addItem(player.selfPlayerId, scanner)) !== 1)
      throw Error('Cannot equip test scanner');
    const item = inventory.getItemById('scanner');
    if (!item || !(await inventory.equipItem(player.selfPlayerId, item.stackId)))
      throw Error('Cannot equip test scanner');
  });
  await expect(page.getByTestId('water-survey-legend')).toBeVisible();
  await page.evaluate(async () => {
    const inventoryModule = '/src/stores/inventoryStore.ts';
    (await import(inventoryModule)).useInventoryStore().activeHotbarSlot = -1;
  });
  await expect(page.getByTestId('water-survey-legend')).toBeHidden();
  await page.evaluate(async () => {
    const buildingModule = '/src/stores/buildingStore.ts';
    const b = (await import(buildingModule)).useBuildingStore();
    const colonyModule = '/src/stores/colonyStore.ts';
    const c = (await import(colonyModule)).useColonyStore();
    const tank = b.placedBuildings.find((site: any) => site.blueprintId === 'water_tank_01');
    b.worldBuild = { focusId: '', blueprintId: 'water_extractor_01' };
    b.worldAim = { x: tank.position.x, z: tank.position.z };
    c.aim = { ...b.worldAim };
    b.isPlacing = true;
    b.selectedBlueprintId = 'water_extractor_01';
  });
  // The drone already renders an interactive ice key. Keep a single legend
  // above the surveyed cells and the real extractor intake outline.
  await expect(page.getByTestId('ice-map')).toBeVisible();
  await expect(page.getByTestId('water-survey-legend')).toBeHidden();
  await page.waitForFunction(
    () => !!(window as any).scene.getMeshByName('Extractor intake extent')
  );
});
