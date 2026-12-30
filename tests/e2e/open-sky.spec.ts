import { expect, test } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test('opens atmospheric projects from the Exchange, feeds all three and repeats a press order', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const sites = await page.evaluate(async () => {
    const dbg = (window as any).__GAME_DEBUG__;
    const giveFile = '/src/models/machines/Production.ts',
      bagFile = '/src/stores/inventoryStore.ts';
    const { productionItem } = await import(giveFile);
    const inventory = (await import(bagFile)).useInventoryStore();
    for (const item of ['wire', 'regolith', 'silicon_wafer'])
      await inventory.addItem(inventory.currentPlayerId, productionItem(item, 1));
    for (let i = 0; i < 5; i++) dbg.placeBuildingNearPlayer('solar_array_01', -18 + i * 9, -16);
    return Object.fromEntries(
      [
        'atmosphere_exchange_01',
        'air_terminal_01',
        'carbon_vault_01',
        'solar_mirror_01',
        'replicator_01',
      ].map((id, i) => [id, dbg.placeBuildingNearPlayer(id, -18 + i * 9, 9)])
    );
  });
  const inspect = async (id: string) =>
    page.evaluate(({ id, site }) => (window as any).__GAME_DEBUG__.openMachineMenu(site, id), {
      id,
      site: sites[id],
    });
  const climate = page.getByTestId('climate-panel');
  const inspector = page.getByTestId('machine-building-inspector');
  for (const id of ['air_terminal_01', 'carbon_vault_01', 'solar_mirror_01']) {
    await inspect('atmosphere_exchange_01');
    await expect(climate.getByTestId('outside-status')).toContainText('Helmets required');
    const project = climate.getByTestId('climate-' + id);
    await expect
      .poll(() => project.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth))
      .toBeGreaterThan(10);
    await project.click();
    const supply = inspector.getByTestId('planet-supply');
    await expect(supply).toContainText('1 in pack');
    await supply.getByRole('button', { name: 'Load 1 from pack' }).click();
    await expect(supply).toContainText('0 in pack');
    await expect(supply.getByRole('progressbar')).not.toHaveAttribute('value', '0');
    await page.keyboard.press('Escape');
    await expect(inspector).toBeHidden();
  }
  await inspect('replicator_01');
  const orders = inspector.getByTestId('replicator-orders');
  await chooseOption(orders.getByLabel('Automatic recipe'), 'craft_silicon_wafer');
  await orders.getByRole('button', { name: 'Repeat when idle' }).click();
  await expect(orders).toContainText('Repeating when idle');
  await expect.poll(() => page.evaluate(async (id) => {
    const path = '/src/stores/productionStore.ts';
    return (await import(path)).useProductionStore().data.units[id]?.repeatRecipe;
  }, sites.replicator_01)).toBe('craft_silicon_wafer');
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const f = '/src/stores/colonyStore.ts';
        const { imported, sequestered, solarHeat } = (await import(f)).useColonyStore().data
          .atmosphere;
        return Math.min(imported, sequestered, solarHeat);
      })
    )
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test.describe('touch climate access', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('the field alert opens the Exchange and a missing station starts a placement preview', async ({
    page,
  }) => {
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().tap();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.evaluate(async () => {
      const f = '/src/stores/colonyStore.ts';
      (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('atmosphere_exchange_01', 9, 2);
      (await import(f)).useColonyStore().data.atmosphere.awards = 3;
    });
    await page.getByTestId('sky-monitor').tap();
    const climate = page.getByTestId('climate-panel');
    await expect(climate).toContainText('Open sky');
    await climate.getByTestId('climate-solar_mirror_01').tap();
    await expect(page.getByTestId('selected-structure')).toHaveAttribute(
      'data-blueprint-id',
      'solar_mirror_01'
    );
  });
});
