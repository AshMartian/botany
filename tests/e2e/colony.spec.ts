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
  await expect(panel).toContainText('Field upgrades');
  await panel.getByText('Robot workshop', { exact: false }).click();
  await panel.getByRole('button', { name: 'Atlas' }).click();
  await panel.getByLabel('Left arm').selectOption('Clamp');
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).scene.getMeshByName('Terr-A chassis').metadata.frame.width)
    )
    .toBe(120);
  await page.screenshot({ path: testInfo.outputPath('workshop.png') });
  await panel.getByText('Robot workshop', { exact: false }).click();
  await panel.getByText('Glacier').click();
  await page.screenshot({ path: testInfo.outputPath('console.png') });
  await panel.getByRole('button', { name: /Terrain Leveler/ }).click();
  // The shaft consumes 60 kJ. Reserve another 30 kJ for the first tunnel.
  await expect(panel).toContainText(/(?:9\d|1[01]\d|120) \/ 120 kJ/);
  await panel.getByText(/Excavate permanent/).click();
  await panel.getByText('Dig east').click();
  await expect(panel).toContainText('2 cells');
  await panel.getByText('Move west').click();
  await expect(panel).toContainText('Moved to 0,0');
  await page.screenshot({ path: testInfo.outputPath('mine.png') });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'landing_pad_01'),
    ids[3]
  );
  await panel.getByRole('button', { name: 'iron' }).click();
  await expect(panel).toContainText('Pause route');
  await panel.getByText('Pause route').click();
  await expect(panel).toContainText('Resume route');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: testInfo.outputPath('base.png') });
  expect(errors).toEqual([]);
});
