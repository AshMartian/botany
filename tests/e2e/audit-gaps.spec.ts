import { chooseWorldTool } from './helpers/construction';
import { chooseOption } from './helpers/selection';
import { test, expect } from '@playwright/test';

test('water, funded trade, service, salvage and local playtest controls survive reload', async ({
  page,
  isMobile,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const enter = async () => {
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await enter();
  // Seeded integration fixture: the separate fresh-save runner acquires every resource through input.
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      pl = '/src/stores/playerStore.ts',
      mp = '/src/stores/machineStore.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      pr = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      i = (await import(ip)).useInventoryStore(),
      m = (await import(mp)).useMachineStore(),
      origin = (await import(wp)).default.getGlobalPlayerPosition(),
      debug = (window as any).__GAME_DEBUG__,
      item = (await import(pr)).productionItem;
    const tank = debug.placeBuildingNearPlayer('water_tank_01', 0, 8),
      truck = debug.placeBuildingNearPlayer('hauler_01', 3, 0),
      pad = debug.placeBuildingNearPlayer('landing_pad_01', -12, 12),
      source = debug.placeBuildingNearPlayer('storage_depot_01', 12, 12),
      dest = debug.placeBuildingNearPlayer('storage_depot_01', 12, -12),
      power = debug.placeBuildingNearPlayer('wind_turbine_01', -12, -12);
    for (const site of b.placedBuildings) {
      site.anchorVersion = 2;
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
      if (site.id === truck) site.paidMaterials = { Iron: 4, Wire: 2, 'Power Core': 1 };
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [tank, truck, pad, source, dest, power]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[source] = { stock: { iron: 3, regolith: 3 }, batches: 0, progress: 0 };
      production.units[truck] = { stock: {}, batches: 0, progress: 0, energyWh: 50, condition: 50 };
      return '';
    });
    await m.toggleMachineEnabled(truck);
    const player = (await import(pl)).usePlayerStore().selfPlayerId;
    for (const [id, q] of [
      ['water', 3],
      ['maintenance_kit', 1],
      ['power_core', 1],
    ] as const)
      await i.addItem(player, item(id, q));
    return { tank, truck, pad, source, dest };
  });
  const open = async (id: string, bp: string) => {
    await page.evaluate(({ id, bp }) => (window as any).__GAME_DEBUG__.openMachineMenu(id, bp), {
      id,
      bp,
    });
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
  };
  await open(ids.tank, 'water_tank_01');
  const utility = page.getByTestId('utility-panel');
  await utility.getByRole('spinbutton', { name: 'Litres' }).fill('2');
  await utility.getByRole('button', { name: 'Refill from bottles' }).click();
  await expect(utility).toContainText('Available · 2.00');
  await utility.getByRole('spinbutton', { name: 'Litres' }).fill('1');
  await utility.getByRole('button', { name: 'Bottle tank water' }).click();
  await expect(utility).toContainText('Available · 1.00');
  await open(ids.truck, 'hauler_01');
  const service = page.getByTestId('service-panel');
  await service.getByRole('button', { name: 'Repair +25' }).click();
  await expect(service).toContainText('Condition 75.0%');
  await service.getByRole('button', { name: 'Emergency battery' }).click();
  await expect(service).toContainText('200.0 / 200 Wh');
  await open(ids.pad, 'landing_pad_01');
  const trade = page.getByTestId('trade-panel');
  await chooseOption(trade.getByRole('combobox', { name: 'Export Storage Zone' }), ids.source);
  await chooseOption(trade.getByRole('combobox', { name: 'Import Storage Zone' }), ids.dest);
  await trade.getByRole('button', { name: 'Save paid trade' }).click();
  await expect(trade).toContainText('Reserved exports: 3 Iron');
  await trade.getByRole('button', { name: 'Pause trade', exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath('funded-trade.png') });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await open(ids.pad, 'landing_pad_01');
  await expect(trade).toContainText('Reserved exports: 3 Iron');
  await trade.getByRole('button', { name: 'Cancel and recover exports' }).click();
  await expect(trade).not.toContainText('Reserved exports');
  await open(ids.tank, 'water_tank_01');
  await expect(utility).toContainText('Available · 1.00');
  await open(ids.truck, 'hauler_01');
  await expect(service).toContainText('Condition 75.0%');
  await expect(service).toContainText('200.0 / 200 Wh');
  await page.locator('#machine-manage').click();
  await page.getByTestId('machine-action-dismantle').click();
  await page.getByRole('button', { name: 'Confirm dismantle' }).click();
  await expect(page.getByTestId('machine-menu-overlay')).toBeHidden();
  // Reopen another console to collect the durable world cache near Terr-A.
  await open(ids.tank, 'water_tank_01');
  await page.locator('#machine-manage').click();
  const recovery = page.getByTestId('recovery-panel');
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: 'Collect within 8 m' }).click();
  await expect(recovery).toBeHidden();
  const balances = await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts';
    return Object.fromEntries(
      (await import(ip)).useInventoryStore().items.map((i: any) => [i.id, i.quantity])
    );
  });
  expect(balances).toMatchObject({ iron: 5, wire: 1, water: 2 });
  expect(balances.maintenance_kit).toBeUndefined();
  expect(balances.power_core).toBeUndefined();
  await page.getByTestId('machine-close-button').click();
  const openHub = async () => {
    if (isMobile) {
      await page.getByRole('button', { name: 'Build', exact: true }).click();
      await chooseWorldTool(page, 'Craft');
    } else {
      await page.locator('#canvas').focus();
      await page.keyboard.press('Shift+KeyB');
    }
  };
  await openHub();
  await page.getByTestId('tab-build').click();
  await expect(page.getByRole('checkbox', { name: /Use Storage Zones within/ })).toHaveCount(0);
  const repCard = page.getByTestId('blueprint-card-replicator_01');
  await expect(repCard).toContainText('Regolith: 3/3');
  await expect(page.getByTestId('place-button-replicator_01')).toBeEnabled();
  await page.getByTestId('place-button-replicator_01').click();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  if (isMobile) await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  else await page.keyboard.press('KeyX');
  await openHub();
  await page.getByTestId('tab-build').click();
  await page.getByTestId('quest-guide-toggle').click();
  await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  const metrics = page.getByTestId('local-playtest');
  await metrics.getByText('Local playtest record', { exact: true }).click();
  await metrics
    .getByRole('textbox', { name: 'What was unclear?' })
    .fill('Audit fixture: controls exercised.');
  await metrics.getByRole('textbox').blur();
  const download = page.waitForEvent('download');
  await metrics.getByRole('button', { name: 'Export playtest JSON' }).click();
  expect((await download).suggestedFilename()).toMatch(/^terraform-playtest-/);
  await page.screenshot({ path: testInfo.outputPath('local-playtest.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
