import { test, expect } from '@playwright/test';
test('powered irrigation grows, pauses and persists', async ({ page }) => {
  await page.goto('/');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const id = await page.evaluate(() => {
    const dbg = (window as any).__GAME_DEBUG__;
    dbg.placeBuildingNearPlayer('solar_array_01', -6, 7);
    dbg.placeBuildingNearPlayer('water_extractor_01', -3, 5);
    const id = dbg.placeBuildingNearPlayer('moss_seeder_01', 3, 5);
    dbg.openMachineMenu(id, 'moss_seeder_01');
    return id;
  });
  const panel = page.getByTestId('irrigation');
  await expect(panel).toContainText('2.00 L/min');
  await panel.getByRole('combobox').selectOption({ index: 1 });
  await expect(panel).toContainText('2.00 L/min');
  await panel.getByRole('combobox').selectOption({ index: 0 });
  await expect
    .poll(() => panel.locator('progress').evaluate((el: any) => el.value))
    .toBeGreaterThan(0);
  await expect
    .poll(() => page.evaluate(() => !!(window as any).scene.getMeshByName('irrigation-hose')))
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from((window as any).terrainManager.loadedChunks.values()).some((chunk: any) =>
          chunk.splatBuffer?.some((v: number, i: number) => i % 4 === 0 && v > 0)
        )
      )
    )
    .toBe(true);
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  await expect(panel).toContainText('Standby');
  const value = await panel.locator('progress').evaluate((el: any) => el.value);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'moss_seeder_01'),
    id
  );
  await expect(panel).toContainText('Standby');
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  await expect(panel).toContainText('No pump in range');
  expect(await panel.locator('progress').evaluate((el: any) => el.value)).toBe(value);
});
