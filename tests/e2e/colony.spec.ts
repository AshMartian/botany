import { test, expect } from '@playwright/test';
test('Terr-A surveys, operates machinery, excavates and orders cargo', async ({
  page,
}, testInfo) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log(e.stack);
  });
  await page.goto('/');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.keyboard.press('KeyV');
  await expect(page.getByTestId('field-survey')).toContainText('ICE LENS');
  await page.screenshot({ path: testInfo.outputPath('survey.png') });
  expect(await page.evaluate(() => !!(window as any).scene.getMeshByName('Terr-A chassis'))).toBe(
    true
  );
  const ids = await page.evaluate(() => {
    const dbg = (window as any).__GAME_DEBUG__;
    return [
      'wind_turbine_01',
      'wind_turbine_01',
      'terrain_pad_01',
      'landing_pad_01',
      'water_extractor_01',
      'pipe_joint_01',
      'water_tank_01',
      'hydroponics_01',
      'commons_01',
    ].map((type, i) =>
      dbg.placeBuildingNearPlayer(type, ((i % 3) - 1) * 10, 6 + Math.floor(i / 3) * 11)
    );
  });
  await page.keyboard.press('KeyT');
  const panel = page.getByTestId('colony-ops');
  await expect(page.getByTestId('excavation-panel')).toHaveCount(0);
  await panel.locator('#terr-a-width').fill('120');
  await panel.locator('[data-edit=hand]').click();
  await panel.getByLabel('Left arm').selectOption('Clamp');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).scene.getMeshByName('Terr-A chassis').metadata.frame.width
      )
    )
    .toBe(120);
  await page.screenshot({ path: testInfo.outputPath('workshop.png') });
  await page.getByRole('button', { name: 'Colony', exact: true }).click();
  await expect(panel).toContainText('Field upgrades');
  await panel.getByText('Glacier').click();
  await page.screenshot({ path: testInfo.outputPath('console.png') });
  await panel.getByRole('button', { name: /Terrain Leveler/ }).click();
  await expect(page.getByTestId('excavation-panel')).toContainText('Craft at a Replicator');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('slider', { name: 'Dig radius' })).toHaveCount(0);
  await page.evaluate(async () => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
  });
  const radius = page.getByRole('slider', { name: 'Dig radius' });
  await expect(radius).toBeVisible();
  await radius.click({ position: { x: 32, y: 10 } });
  await expect(radius).not.toHaveValue('1.5');
  await radius.fill('1.5');
  await page.locator('#canvas').focus();
  await page.screenshot({ path: testInfo.outputPath('auger.png') });
  const excavation = () =>
    page.evaluate(() => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      return {
        volume: stores.get('production').data.excavation?.removedVolume ?? 0,
        stock: stores
          .get('inventory')
          .items.reduce((n: number, item: { quantity: number }) => n + item.quantity, 0),
      };
    });
  const before = await excavation();
  await page.evaluate(() => {
    const s = (window as any).scene;
    s.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.84;
  });
  await expect(page.getByText(/Excavate ·/).first()).toBeVisible();
  // The prompt can appear mid-turn. A grazing cut at that angle can earn
  // only fractional material. Wait for the requested aim before testing stock.
  await page.waitForFunction(
    () => Math.abs((window as any).scene.activeCamera.rotation.x - 0.84) < 0.01
  );
  await page.keyboard.press('KeyF');
  await expect.poll(async () => (await excavation()).volume).toBeGreaterThan(before.volume);
  await expect.poll(async () => (await excavation()).stock).toBeGreaterThan(before.stock);
  await page.screenshot({ path: testInfo.outputPath('mine.png') });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'landing_pad_01'),
    ids[3]
  );
  await panel.getByRole('button', { name: 'iron', exact: true }).click();
  await expect(panel).toContainText('Pause route');
  await panel.getByText('Pause route').click();
  await expect(panel).toContainText('Resume route');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: testInfo.outputPath('base.png') });
  expect(errors).toEqual([]);
});
