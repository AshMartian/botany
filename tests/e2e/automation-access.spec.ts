import { chooseOption } from './helpers/selection';
import { chooseStructure, surfaceClick } from './helpers/construction';
import { test, expect } from '@playwright/test';

// The plot and camera clicks below use these CSS pixel coordinates.
test.use({ viewport: { width: 1280, height: 820 } });

test.beforeEach(async ({ page }) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
});
test('quote every design, build the first processor and collect a timed batch in 3D', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const catalog = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore();
    return {
      designs: b.availableBlueprints.map((d: any) => ({
        id: d.id,
        name: d.name,
        materials: Object.keys(b.configuredBlueprint(d).resourceCost),
      })),
      recipes: b.availableRecipes.filter(
        (r: { automationOnly?: string }) =>
          !r.automationOnly || r.automationOnly === 'replicator_01'
      ).length,
      items: (await import(pp)).productionItemIds().length,
    };
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const ui = page.getByTestId('world-build-view');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  await action('Structures').click();
  const market = ui.getByTestId('structure-market');
  await expect(market.locator('button[data-testid^="blueprint-"]')).toHaveCount(
    catalog.designs.length
  );
  for (const d of catalog.designs) {
    const card = market.getByTestId('blueprint-' + d.id);
    await card.focus();
    const quote = market.getByTestId('blueprint-cost');
    await expect(quote).toHaveAttribute('data-blueprint-id', d.id);
    for (const material of d.materials) await expect(quote).toContainText(material);
    if (await card.isDisabled()) {
      await card.press('Enter');
      await expect(market).toBeVisible();
      await quote.getByRole('button', { name: 'How to supply' }).press('Enter');
      await expect(quote.getByLabel('Supply steps')).toBeVisible();
      if (d.id === 'industrial_factory_01')
        await page.screenshot({ path: info.outputPath('supply.png') });
      await quote.getByRole('button', { name: 'Hide steps' }).press('Enter');
    }
  }
  console.log('3D catalog', catalog.designs.length, catalog.recipes, catalog.items);
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore();
    await inventory.addItem(
      inventory.currentPlayerId,
      (await import(mp)).productionItem('regolith', 50)
    );
  });
  await chooseStructure(page, 'replicator_01');
  await surfaceClick(page, 845, 350);
  await page.getByTestId('world-place').click();
  const recipe = ui.getByLabel('Automatic recipe');
  await expect(recipe).toHaveAttribute('data-value', 'refine_iron');
  await recipe.click();
  await expect(page.getByRole('listbox', {name:'Automatic recipe'}).getByRole('option')).toHaveCount(catalog.recipes);
  await page.keyboard.press('Escape');
  await expect(ui).toBeVisible();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await action('Load 3 Regolith').click();
  await expect(action('Feed 3 / 3 Regolith')).toBeVisible();
  await action('Save order').click();
  await expect(ui).toContainText('1 left');
  await page.screenshot({ path: info.outputPath('order.png') });
  await expect(action('Collect 1 Iron')).toBeVisible({ timeout: 50000 });
  await action('Collect 1 Iron').click();
  await expect(action('Collect 1 Iron')).toHaveCount(0);
  await action('Structures').click();
  const storeCard = market.getByTestId('blueprint-storage_depot_01');
  await storeCard.focus();
  await expect(storeCard).toBeDisabled();
  await market.getByRole('button', { name: 'How to supply' }).press('Enter');
  await market.getByRole('button', { name: 'Craft × 1' }).click();
  await expect(storeCard).toBeEnabled();
  await chooseStructure(page, 'storage_depot_01');
  await surfaceClick(page, 416, 410);
  await expect(page.getByTestId('world-place')).toBeEnabled();
  await page.getByTestId('world-place').click();
  await expect(ui.locator('[data-pin]')).toHaveCount(2);
  await action('Move items').click();
  await ui.getByRole('combobox',{name:'Transfer item',exact:true}).click();
  await expect(page.getByRole('listbox',{name:'Transfer item'}).getByRole('option')).toHaveCount(catalog.items);
  await page.keyboard.press('Escape');
  await chooseOption(ui.getByLabel('Transfer item'), 'regolith');
  await ui.getByRole('spinbutton', {name:'Quantity',exact:true}).fill('2');
  await action('Load from pack').click();
  await expect(ui).toContainText('Items loaded.');
  await action('Take to pack').click();
  await expect(ui).toContainText('Items collected.');
  await expect(action('Take to pack')).toBeDisabled();
  expect(errors).toEqual([]);
});

test('dispatch four Iron Ore to Terr-B, refine two paid batches and preserve custody through reload', async ({
  page,
}, info) => {
  // Physical delivery, two real 20s cycles and two reloads share this functional budget.
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore();
    const debug = (window as any).__GAME_DEBUG__;
    const a = debug.placeBuildingNearPlayer('storage_depot_01', -8, 7);
    const dest = debug.placeBuildingNearPlayer('replicator_01', 8, 7);
    const rover = debug.placeBuildingNearPlayer('hauler_01', -7, -3);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [a, dest, rover]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[a] = { stock: { iron_ore: 4 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(rover, 'hauler_01');
    return { a, dest, rover, items: new Set((await import(mp)).productionItemIds()).size };
  });
  await page.getByRole('button', { name: 'Configure in 3D', exact: true }).click();
  const ui = page.getByTestId('world-build-view');
  const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  await action('Center on player').click();
  await expect(pin(ids.rover)).toBeVisible();
  await action('Set route').click();
  await expect(action('Save route')).toBeDisabled();
  await pin(ids.a).dragTo(pin(ids.dest));
  await expect(ui.getByLabel('Rover cargo')).toHaveAttribute('data-value', 'iron_ore');
  await ui.getByRole('combobox', { name: 'Rover cargo', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Rover cargo' }).getByRole('option')).toHaveCount(
    ids.items
  );
  await page.keyboard.press('Escape');
  await expect(ui.getByLabel('Pickup')).toHaveAttribute('data-value', ids.a);
  await expect(ui.getByLabel('Delivery')).toHaveAttribute('data-value', ids.dest);
  await expect(ui.getByTestId('haul-order')).toHaveAttribute('d', /^M.*L/);
  await expect(ui.getByTestId('haul-path')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('dispatch.png') });
  await action('Save route').click();
  await expect(ui).toContainText('Route saved');
  await expect(ui.getByLabel('Hauler dispatch')).toContainText('Iron Ore');
  await expect(pin(ids.a)).toHaveClass(/pickup/);
  await expect(pin(ids.dest)).toHaveClass(/delivery/);
  await expect
    .poll(
      () =>
        page.evaluate(async (id) => {
          const path = '/src/stores/productionStore.ts';
          const data = (await import(path)).useProductionStore().data;
          return data.units[id]?.stock.iron_ore ?? 0;
        }, ids.dest),
      { timeout: 50000 }
    )
    .toBe(4);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await pin(ids.rover).click();
  await action('Edit route').click();
  await expect(ui.getByLabel('Pickup')).toHaveAttribute('data-value', ids.a);
  await expect(ui.getByLabel('Delivery')).toHaveAttribute('data-value', ids.dest);
  await expect(ui.getByLabel('Rover cargo')).toHaveAttribute('data-value', 'iron_ore');
  // Setup explicitly seeds four raw units in storage; all subsequent freight
  // and refining use live rover motion, real orders and the current ore price.
  await action('Manage').click();
  await pin(ids.dest).click();
  await chooseOption(ui.getByLabel('Automatic recipe'), 'refine_iron_ore');
  await ui.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('2');
  await action('Save order').click();
  const custody = () =>
    page.evaluate(async ({ a, dest, rover }) => {
      const path = '/src/stores/productionStore.ts';
      const p = (await import(path)).useProductionStore().data;
      const stock = (id: string) =>
        Object.fromEntries(
          Object.entries(p.units[id]?.stock ?? {}).filter(([, count]) => Number(count) > 0)
        );
      return {
        source: stock(a),
        processor: stock(dest),
        cargo: p.units[rover]?.cargo ?? null,
        batches: p.completed.refine_iron_ore ?? 0,
        ore: p.ore,
      };
    }, ids);
  await expect.poll(async () => (await custody()).batches, { timeout: 50000 }).toBe(2);
  const finished = await custody();
  expect(finished.source.iron_ore ?? 0).toBe(0);
  expect(finished.processor.iron_ore ?? 0).toBe(0);
  expect(finished.processor.iron).toBe(2);
  expect(finished.cargo).toBeNull();
  await page.screenshot({ path: info.outputPath('refined.png') });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await expect.poll(custody).toEqual(finished);
  expect(errors).toEqual([]);
});

test('place and inspect each catalog building on clear ground', async ({ page }) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const catalog: string[] = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts';
    return (await import(bp)).useBuildingStore().availableBlueprints.map((d: any) => d.id);
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const ui = page.getByTestId('world-build-view');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  for (const id of catalog)
    await test.step(id, async () => {
      await page.evaluate(async (id) => {
        const bp = '/src/stores/buildingStore.ts',
          ip = '/src/stores/inventoryStore.ts',
          mp = '/src/models/machines/Production.ts',
          ap = '/src/models/machines/MaterialAccess.ts';
        const b = (await import(bp)).useBuildingStore(),
          inventory = (await import(ip)).useInventoryStore();
        const { materialId } = await import(ap),
          { productionItem } = await import(mp);
        const cost = b.configuredBlueprint(
          b.availableBlueprints.find((d: any) => d.id === id)
        ).resourceCost;
        for (const [name, q] of Object.entries(cost))
          if (
            (await inventory.addItem(
              inventory.currentPlayerId,
              productionItem(materialId(name), q)
            )) !== q
          )
            throw Error('Could not stage ' + name + ' for ' + id);
        if (
          inventory.items.reduce(
            (n: number, item: any) => n + (item.id === 'regolith' ? item.quantity : 0),
            0
          ) < 40
        )
          await inventory.addItem(inventory.currentPlayerId, productionItem('regolith', 80));
      }, id);
      await chooseStructure(page,id);
      await surfaceClick(page, 965, 410);
      await expect(page.getByTestId('world-place'), id).toBeEnabled({ timeout: 5000 });
      await page.getByTestId('world-place').click();
      await expect(action('Full console ↗'), id).toBeVisible();
      await expect(ui.locator('[data-pin]')).toHaveCount(1);
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const pin = document.querySelector('[data-pin]')?.getAttribute('data-pin');
              return !!(window as any).scene.getTransformNodeByName('placed_' + pin + '_root');
            }),
          { message: id }
        )
        .toBe(true);
      if (id === 'industrial_factory_01') {
        await expect(ui.getByTestId('factory-bays')).toContainText('0 / 6 fitted');
        await expect(ui.getByTestId('factory-install')).toBeVisible();
      }
      await action('Full console ↗').click();
      await page.getByTestId('world-from-machine').click();
      await expect(action('Full console ↗'), id).toBeVisible();
      // Clear this fixture site only. Every next placement uses the same open plot.
      await page.evaluate(async (id) => {
        const bp = '/src/stores/buildingStore.ts';
        const b = (await import(bp)).useBuildingStore();
        const placed = b.placedBuildings.find((d: any) => d.blueprintId === id);
        if (!placed?.paidMaterials || !(await b.removeBuilding(placed.id)))
          throw Error('Failed to reset ' + id);
      }, id);
      await expect(ui.locator('[data-pin]')).toHaveCount(0);
      await action('Center on player').click();
      expect(errors).toEqual([]);
    });
});

test.describe('touch dispatch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('pick and retarget excavator, storage and factory stops by tapping the map', async ({
    page,
  }) => {
    const ids = await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts',
        pp = '/src/stores/productionStore.ts';
      const b = (await import(bp)).useBuildingStore(),
        p = (await import(pp)).useProductionStore();
      const debug = (window as any).__GAME_DEBUG__;
      const mine = debug.placeBuildingNearPlayer('excavator_01', -15, 4);
      const depot = debug.placeBuildingNearPlayer('storage_depot_01', 0, 4);
      const factory = debug.placeBuildingNearPlayer('industrial_factory_01', 15, 4);
      const truck = debug.placeBuildingNearPlayer('hauler_01', -4, -2);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [mine, depot, factory, truck]);
      await p.load();
      debug.openMachineMenu(truck, 'hauler_01');
      return { mine, depot, factory };
    });
    await page.getByTestId('world-from-machine').tap();
    const ui = page.getByTestId('world-build-view');
    const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
    const action = (name: string) => ui.getByRole('button', { name, exact: true });
    await action('Set route').tap();
    await pin(ids.depot).tap();
    await pin(ids.factory).tap();
    await expect(ui.getByLabel('Delivery')).toHaveAttribute('data-value', ids.factory);
    await action('Choose source A on map').tap();
    await pin(ids.mine).tap();
    await expect(ui.getByLabel('Pickup')).toHaveAttribute('data-value', ids.mine);
    await expect(ui.getByLabel('Delivery')).toHaveAttribute('data-value', ids.factory);
    await action('Choose destination B on map').tap();
    await pin(ids.depot).tap();
    await expect(ui.getByLabel('Delivery')).toHaveAttribute('data-value', ids.depot);
    await action('Save route').tap();
    await expect(pin(ids.mine)).toHaveClass(/pickup/);
    await expect(pin(ids.depot)).toHaveClass(/delivery/);
    await expect(ui.getByTestId('haul-order')).toHaveAttribute('d', /^M.*L/);
  });
});

test('queue shortages from Structures, locate the producer and use the finished material', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore();
    await inventory.addItem(
      inventory.currentPlayerId,
      (await import(mp)).productionItem('regolith', 20)
    );
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const ui = page.getByTestId('world-build-view');
  await chooseStructure(page, 'replicator_01');
  await surfaceClick(page, 845, 350);
  await ui.getByTestId('world-place').click();
  await expect(ui.getByLabel('Automatic recipe')).toBeVisible();
  const market = ui.getByTestId('structure-market');
  const structure = market.getByTestId('blueprint-storage_depot_01');
  await ui.getByRole('button', { name: 'Structures', exact: true }).click();
  await structure.hover();
  await page.mouse.down();
  await page.mouse.up();
  await expect(structure).toBeDisabled();
  await page.screenshot({ path: info.outputPath('queue.png') });
  const submit = market.getByRole('button', { name: 'Queue missing materials' });
  const box = await submit.boundingBox();
  if (!box) throw Error('No queue action');
  await page.mouse.move(box.x + 20, box.y + 20, { steps: 20 });
  await expect(market.getByTestId('blueprint-cost')).toHaveAttribute(
    'data-blueprint-id',
    'storage_depot_01'
  );
  await submit.click();
  const report = ui.getByTestId('supply-tracker');
  await expect(report).toContainText('Needs 6 Regolith');
  await expect(report).toContainText('Replicator');
  const row = report.locator('[data-supply-site]').first();
  const pin = ui.locator('[data-pin]').first();
  await row.hover();
  await expect(pin).toHaveClass(/lit/);
  await pin.hover();
  await expect(row).toHaveClass(/lit/);
  await page.screenshot({ path: info.outputPath('shortage.png') });
  await report.getByRole('button', { name: 'Load 6 Regolith' }).click();
  await expect(report.getByRole('progressbar')).toBeVisible();
  await page.screenshot({ path: info.outputPath('processing.png') });
  await report.getByRole('button', { name: 'Back to Structures' }).click();
  await expect(structure).toBeDisabled();
  await expect(market.getByRole('button', { name: 'Queue missing materials' })).toHaveCount(0);
  await market.getByRole('button', { name: 'Track in 3D' }).click();
  await report.getByRole('button', { name: 'Collect 2 Iron' }).click({ timeout: 80000 });
  await report.getByRole('button', { name: 'Ready to place' }).click();
  await expect(ui.getByTestId('world-place')).toBeVisible();
  expect(errors).toEqual([]);
});
