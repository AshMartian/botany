import { test, expect } from '@playwright/test';

test('water menus and extractor placement show only recorded survey cells', async ({ page }) => {
  test.setTimeout(240_000);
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
    const buildingModule = '/src/stores/buildingStore.ts';
    const b = (await import(buildingModule)).useBuildingStore();
    b.isPlacing = true;
    b.selectedBlueprintId = 'water_extractor_01';
  });
  await expect(page.getByTestId('water-survey-legend')).toBeVisible();
});
