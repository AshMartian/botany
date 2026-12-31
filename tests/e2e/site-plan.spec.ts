import { chooseWorldTool } from './helpers/construction';
import { test, expect } from '@playwright/test';
import { chooseOption } from './helpers/selection';
test('route, pay, reshape and restore a conveyor through the machine console', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  const start = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.goto('/?quality=low');
  await start();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore();
    const debug = (window as any).__GAME_DEBUG__;
    const a = debug.placeBuildingNearPlayer('storage_depot_01', -6, 7);
    const dest = debug.placeBuildingNearPlayer('replicator_01', 6, 7);
    const solar = debug.placeBuildingNearPlayer('solar_array_01', -6, -4);
    const pump = debug.placeBuildingNearPlayer('water_extractor_01', 6, -4);
    const tank = debug.placeBuildingNearPlayer('water_tank_01', 16, -4);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [a, dest, solar, pump, tank]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[a] = { stock: { regolith: 5, wire: 12, iron: 12 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(a, 'storage_depot_01');
    return { a, dest, solar, pump, tank };
  });
  await page.getByTestId('plan-from-machine').click();
  const plan = page.getByTestId('site-planner');
  const port = (id: string) => plan.locator('[data-port="' + id + '"] circle');
  await port(ids.a).dragTo(port(ids.dest));
  await expect(plan.getByLabel('B · To')).toHaveAttribute('data-value', ids.dest);
  await plan.getByRole('spinbutton', {name:'Keep at A',exact:true}).fill('2');
  await page.screenshot({ path: info.outputPath('planner.png') });
  const connect = plan.getByRole('button', { name: 'Connect ports' });
  await connect.click();
  await expect(plan).toContainText('Line connected.');
  await plan.getByRole('button', { name: 'Edit', exact: true }).click();
  const map = page.getByTestId('site-map');
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.5, y: box.height * 0.75 } });
  await expect(plan.getByText('Undo bend')).toBeEnabled();
  await plan.getByText('Save changes').click();
  await expect(plan).toContainText('Line updated.');
  await plan.getByRole('button', { name: 'Wire', exact: true }).click();
  await port(ids.solar).click();
  await port(ids.pump).click();
  await connect.click();
  await expect(plan).toContainText('Wire · Live');
  await plan.getByRole('button', { name: 'Pipe', exact: true }).click();
  await chooseOption(plan.getByLabel('A · From'), ids.pump);
  await chooseOption(plan.getByLabel('B · To'), ids.tank);
  await connect.click();
  await expect(plan).toContainText('Nearby lines · 3');
  await expect
    .poll(() =>
      page.evaluate(async (dest) => {
        const pp = '/src/stores/productionStore.ts';
        const p = (await import(pp)).useProductionStore();
        return p.data.units[dest]?.stock.regolith ?? 0;
      }, ids.dest)
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          !!(window as any).scene.getMeshByName('site-wire') &&
          !!(window as any).scene.getMeshByName('site-pipe')
      )
    )
    .toBe(true);
  await page.reload();
  await start();
  await page.locator('#canvas').focus();
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('tab-plan').click();
  await expect(plan).toContainText('Nearby lines · 3');
  await page.getByRole('button', { name: 'Close build menu' }).click();
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
    ids.dest
  );
  await page.getByRole('button', { name: /Feed \d+ \/ 2 Iron Ore/ }).click();
  const drone = page.getByTestId('world-build-view');
  const structure = drone.getByTestId('selected-structure');
  await expect(drone.getByLabel('Line source')).toHaveAttribute('data-value','');
  await expect(drone.getByLabel('Line destination')).toHaveAttribute('data-value',ids.dest);
  await expect(drone.locator(`[data-pin="${ids.dest}"] b`)).toHaveText('B');
  await expect(drone.getByLabel('Cargo', { exact: true })).toHaveAttribute('data-value','iron_ore');
  await chooseWorldTool(page, 'Site Plan');
  await expect(plan.getByLabel('B · To')).toHaveAttribute('data-value', ids.dest);
  await expect(plan.getByLabel('Cargo')).toHaveAttribute('data-value', 'iron_ore');
  await page.setViewportSize({ width: 390, height: 844 });
  await plan.getByRole('button', { name: 'Conveyor', exact: true }).click();
  await page.screenshot({ path: info.outputPath('mobile.png') });
  expect(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await plan.getByText('Shape terrain', { exact: false }).click();
  await expect(structure).toHaveAttribute('data-blueprint-id', 'terrain_pad_01');
  await chooseWorldTool(page, 'Craft');
  await page.getByTestId('tab-build').click();
  const pad = page.getByTestId('foundation-controls');
  await pad.getByText('12 × 8 yard').click();
  await expect(pad.getByLabel('Foundation width')).toHaveValue('12');
  const deck = pad.getByLabel('Drag to size the foundation');
  await deck.scrollIntoViewIfNeeded();
  const rect = (await deck.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * 0.64, rect.y + rect.height * 0.44);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.74, rect.y + rect.height * 0.64, { steps: 5 });
  await page.mouse.up();
  await expect(pad.getByLabel('Foundation width')).toHaveValue('14');
  await expect(pad.getByLabel('Foundation depth')).toHaveValue('12');
  await page.getByTestId('tab-plan').click();
  await plan.getByText('Plan rooms', { exact: false }).click();
  await expect(structure).toHaveAttribute('data-blueprint-id', 'habitat_dome_01');
  await drone.getByText('Plan rooms', { exact: true }).click();
  const bay = (i: number) => drone.locator('[data-bay="' + i + '"]');
  await bay(0).dragTo(bay(1));
  await expect(bay(1)).toContainText('Hydroponics');
  await chooseWorldTool(page, 'Site Plan');
  await plan.getByRole('button', { name: 'Dig tunnels ↗' }).click();
  await expect(page.getByTestId('excavation-panel')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a new colony can plan rooms and place the paid dome with a mouse click', async ({ page }) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore(),
      { productionItem } = await import(mp);
    for (const id of ['iron', 'silicon', 'regolith'])
      await inventory.addItem(inventory.currentPlayerId, productionItem(id, 40));
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('tab-plan').click();
  await expect(page.getByTestId('site-planner')).toContainText('Start with two stations');
  await page.getByText('Plan rooms ↗').click();
  const drone = page.getByTestId('world-build-view');
  await expect(drone.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'habitat_dome_01'
  );
  await drone.getByText('Plan rooms', { exact: true }).click();
  await page.locator('[data-bay="0"]').click();
  await page.locator('[data-bay="3"]').click();
  // The same draft must survive the explicit switch to shoulder placement.
  await chooseWorldTool(page, 'Craft');
  await page.getByTestId('tab-build').click();
  await page.getByText('Arrange living quarters').click();
  await expect(page.locator('[data-bay="3"]')).toContainText('Hydroponics');
  await page.getByTestId('foot-button-habitat_dome_01').click();
  await page.waitForFunction(() => !!document.pointerLockElement);
  // Reset Playwright's last pointer coordinate after the off-centre menu click.
  // Chromium otherwise emits a large mouse-look delta on the next button press.
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    const head = (window as any).scene.meshes.find((m: { name: string }) =>
      m.name.startsWith('playerHead_')
    );
    const movementY = (0.23 - head.rotation.x) / (0.004 * ((window as any).average || 1));
    window.dispatchEvent(new PointerEvent('pointermove', { movementY }));
  });
  // Wait for the active placement prompt, including the terrain fill quote.
  await expect(page.getByText(/Build.*or click/i)).toBeVisible();
  await page.waitForFunction(async () => {
    const bp = '/src/stores/buildingStore.ts';
    const buildings = (await import(bp)).useBuildingStore();
    if (!buildings.canPlace) return false;
    const preview = JSON.stringify(buildings.earthworksPreview);
    await new Promise((resolve) => setTimeout(resolve, 250));
    return buildings.canPlace && preview === JSON.stringify(buildings.earthworksPreview);
  });
  await page.mouse.click(0, 0);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const bp = '/src/stores/buildingStore.ts',
          cp = '/src/stores/colonyStore.ts';
        const sites = (await import(bp)).useBuildingStore().placedBuildings,
          colony = (await import(cp)).useColonyStore();
        return sites.length === 1 && colony.data.layouts[sites[0].id];
      })
    )
    .toBe('3120');
});
