import { test, expect } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test('schedule an inter-base shipment in the landing pad editor', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts';
    const buildings = (await import(bp)).useBuildingStore(),
      store = (await import(pp)).useProductionStore(),
      colony = (await import(cp)).useColonyStore();
    const debug = (window as any).__GAME_DEBUG__,
      place = debug.placeBuildingNearPlayer;
    const origin = place('landing_pad_01', -6, 7),
      source = place('storage_depot_01', 6, 7),
      pad = place('landing_pad_01', 810, 7),
      destination = place('storage_depot_01', 825, 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [
      origin,
      source,
      pad,
      destination,
      place('solar_array_01', 15, 5),
      place('solar_array_01', 830, 5),
    ]);
    await store.load();
    if (!(await colony.edit((d: any) => {
      Object.assign(d.names, {
        [source]: 'West foundry',
        [pad]: 'East colony',
        [destination]: 'East warehouse',
      });
    }))) throw Error(colony.message);
    await store.transact(({ production }: any) => {
      production.units[source] = { stock: { wire: 9 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(origin, 'landing_pad_01');
    return { origin, source, pad, destination };
  });
  await page.getByTestId('machine-building-inspector').getByRole('button', {name:'Configure in 3D',exact:true}).click();
  await page.getByTestId('world-build-view').getByRole('button', {name:'Configure in 3D',exact:true}).click();
  await page.locator('[data-spatial-row="trade"]').click();
  const panel = page.getByTestId('trade-panel');
  const choose = (name: string, id: string) =>
    chooseOption(panel.getByRole('combobox', { name, exact: true }), id);
  await panel.getByRole('button', { name: 'Ship to another base' }).click();
  await choose('Receiving pad', ids.pad);
  await choose('Ship cargo', 'wire');
  await panel.getByRole('button', { name: 'Increase Units per flight by 5' }).first().click();
  await choose('Export Storage Zone', ids.source);
  await choose('Import Storage Zone', ids.destination);
  await expect(panel.getByTestId('trade-offer-summary')).toContainText('9 Wire');
  await page.screenshot({ path: info.outputPath('shipment.png') });
  await panel.getByRole('button', { name: 'Schedule shipment' }).click();
  await expect(page.getByTestId('trade-job-state')).toBeVisible({ timeout: 6000 });
  await expect(page.getByTestId('trade-job-status')).toContainText(/In flight|launching/, {
    timeout: 10000,
  });
  const result = await page.evaluate(async (ids) => {
    const pp = '/src/stores/productionStore.ts',
      store = (await import(pp)).useProductionStore();
    for (let i = 0; i < 120 && store.data.trades[ids.origin].phase !== 'complete'; i++) {
      while (store.busy) await new Promise((r) => setTimeout(r, 10));
      await store.tick();
    }
    const { trades, units } = store.data;
    return {
      job: trades[ids.origin],
      sent: units[ids.source]?.stock.wire,
      received: units[ids.destination]?.stock.wire,
    };
  }, ids);
  expect(result).toMatchObject({ job: { completed: 1, phase: 'complete' }, sent: 0, received: 9 });
  expect(errors).toEqual([]);
});
