import {
  chooseStructure,
  constructionPoint,
  surfaceClick,
  surfaceMove,
} from './helpers/construction';
import { test, expect } from '@playwright/test';
test('route and manage buildings on the live scene', async ({ page }, info) => {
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
    const dome = debug.placeBuildingNearPlayer('habitat_dome_01', 0, 14);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [a, dest, solar, pump, tank, dome]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[a] = { stock: { regolith: 5, wire: 12, iron: 12 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(a, 'storage_depot_01');
    return { a, dest, solar, pump, tank, dome };
  });
  await page.getByTestId('world-from-machine').click();
  const ui = page.getByTestId('world-build-view');
  const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  await expect(ui).toBeVisible();
  await action('Center on player').click();
  await ui.locator('summary').filter({ hasText: 'Route stock' }).click();
  await ui.getByRole('button', { name: /Wire →/ }).click();
  await expect(ui.getByRole('combobox', { name: 'Cargo', exact: true })).toHaveAttribute('data-value', 'wire');
  await action('Conveyor').click();
  await pin(ids.a).dragTo(pin(ids.dest));
  const connect = page.getByTestId('world-connect');
  await expect(connect).toBeEnabled();
  await surfaceClick(page, 640, 395);
  const bend = ui.locator('[data-bend="0"]');
  await expect(bend).toBeVisible();
  await bend.dragTo(page.getByTestId('world-ground'), {
    targetPosition: await constructionPoint(page, 654, 337),
  });
  await ui.getByRole('button',{name:'Belt settings'}).click();
  await ui.getByRole('spinbutton',{name:'Keep at A',exact:true}).fill('2');
  await action('Site Plan').click();
  await expect(page.getByTestId('site-planner').getByRole('spinbutton',{name:'Keep at A',exact:true})).toHaveValue('2');
  await page.getByText('Continue in 3D').click();
  await expect(bend).toBeVisible();
  await expect(ui.getByRole('spinbutton',{name:'Keep at A',exact:true})).toHaveValue('2');
  await action('Center on player').click();
  await page.screenshot({ path: info.outputPath('live.png') });
  await connect.click();
  await ui.locator('[data-route]').first().click();
  await action('Pause').click();
  await expect(action('Resume')).toBeVisible();
  await action('Wire').click();
  await pin(ids.solar).click();
  await pin(ids.pump).click();
  await connect.click();
  await expect(ui.locator('[data-route]')).toHaveCount(2);
  await action('Pipe').click();
  await pin(ids.pump).dragTo(pin(ids.tank));
  await connect.click();
  await expect(ui.locator('[data-route]')).toHaveCount(3);
  await page.screenshot({ path: info.outputPath('overview.png') });
  await pin(ids.dest).click();
  await ui.getByRole('spinbutton',{name:'Batches',exact:true}).fill('3');
  await action('Save order').click();
  await expect(ui).toContainText('3 left');
  await action('Pause production').click();
  await action('Resume production').click();
  await page.screenshot({ path: info.outputPath('station.png') });
  // Inspection centers the selected processor; zoom out normally to uncover the northern pin below the toolbar.
  await action('Zoom out').click();
  await pin(ids.dome).click();
  await action('Arrange rooms').click();
  const room = (i: number) => ui.locator('[data-room="' + i + '"]');
  await room(0).dragTo(room(1));
  await expect(room(1)).toContainText('Hydroponics');
  await page.screenshot({ path: info.outputPath('rooms.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await room(1).click();
  await room(2).click();
  await expect(room(2)).toContainText('Hydroponics');
  await surfaceMove(page, 150, 400);
  await page.mouse.down({ button: 'right' });
  await surfaceMove(page, 205, 400, { steps: 4 });
  await page.mouse.up({ button: 'right' });
  // Return from the deliberate pan before tapping projected room labels.
  await action('Center on player').click();
  await room(2).click();
  await room(1).click();
  await expect(room(1)).toContainText('Hydroponics');
  await page.screenshot({ path: info.outputPath('mobile.png') });
  await action('Done').click();
  await expect(ui).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => (window as any).scene.activeCamera.name))
    .not.toBe('construction-view');
  expect(errors).toEqual([]);
});
test('shape, pay for and place structures with the 3D camera', async ({ page }, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore(),
      { productionItem } = await import(mp);
    for (const id of ['iron', 'silicon', 'regolith', 'wire', 'water'])
      await inventory.addItem(inventory.currentPlayerId, productionItem(id, 40));
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const ui = page.getByTestId('world-build-view');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  await action('Terrain').click();
  await surfaceClick(page, 1040, 405);
  await ui.getByRole('button', { name: 'Tool information', exact: true }).click();
  await expect(page.getByRole('tooltip', { name: /dashed/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('world-place')).toBeDisabled();
  await action('Oval ⇄').click();
  await surfaceMove(page, 790, 300);
  await page.mouse.down();
  await surfaceMove(page, 960, 425, { steps: 6 });
  await page.mouse.up();
  const build = page.getByTestId('world-place');
  await expect(build).toBeDisabled();
  await action('Mix concrete').click();
  await expect(build).toBeEnabled();
  await action('Rotate right').click();
  await expect(build).toBeEnabled();
  await page.screenshot({ path: info.outputPath('pad.png') });
  await build.click();
  await expect(ui.locator('[data-pin]')).toHaveCount(1);
  await chooseStructure(page, 'habitat_dome_01');
  await surfaceClick(page, 418, 410);
  await expect(build).toBeEnabled();
  await build.click();
  await expect(ui.locator('[data-pin]')).toHaveCount(2);
  await expect(action('Arrange rooms')).toBeVisible();
  // Start a line without any compatible buildings and follow both in-world suggestions.
  await action('Conveyor').click();
  await action('Place Storage Zone').click();
  await surfaceClick(page, 640, 265);
  await build.click();
  await action('Place Replicator').click();
  await surfaceClick(page, 640, 578);
  await build.click();
  await page.getByTestId('world-connect').click();
  await expect(ui.locator('[data-route]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(ui).toBeHidden();
});

test('cast a concave concrete foundation and restore its outline after reload', async ({
  page,
}, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore(),
      { productionItem } = await import(mp);
    for (const id of ['iron', 'silicon', 'regolith', 'wire', 'water'])
      await inventory.addItem(inventory.currentPlayerId, productionItem(id, 40));
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('tab-build').click();
  await page.getByRole('button', { name: 'Draw polygon in 3D' }).click();
  const ui = page.getByTestId('world-build-view');
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  await expect(action('Close outline')).toBeDisabled();
  const point = (i: number) => ui.locator('[data-corner="' + i + '"]');
  // Cross opposite edges, then undo and finish the two wings.
  for (const [x, y] of [
    [769, 296],
    [923, 296],
    [776, 446],
    [942, 446],
  ])
    await surfaceClick(page, x, y);
  await expect(ui).toContainText('Edges cross');
  await expect(action('Close outline')).toBeDisabled();
  await action('Undo').click();
  await action('Undo').click();
  for (const [x, y] of [
    [940, 359],
    [867, 359],
    [881, 450],
    [787, 450],
  ])
    await surfaceClick(page, x, y);
  await expect(point(5)).toBeVisible();
  await point(3).dragTo(page.getByTestId('world-ground'), { targetPosition: { x: 850, y: 352 } });
  const area = await ui.getByTestId('pad-area').innerText();
  await page.screenshot({ path: info.outputPath('outline.png') });
  await point(0).click();
  await expect(ui.getByTestId('pad-area')).toHaveText(area);
  const build = page.getByTestId('world-place');
  await expect(build).toBeDisabled();
  await action('Mix concrete').click();
  await expect(build).toBeEnabled();
  await action('Edit outline').click();
  await expect(point(5)).toBeVisible();
  await action('Close outline').click();
  await expect(build).toBeEnabled();
  await page.screenshot({ path: info.outputPath('slab-preview.png') });
  await build.click();
  await expect(ui.locator('[data-pin]')).toHaveCount(1);
  const read = () =>
    page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts';
      const b = (await import(bp)).useBuildingStore();
      const pad = b.placedBuildings.find((s: any) => s.blueprintId === 'terrain_pad_01');
      return {
        shape: pad?.foundationFootprint,
        cost: pad?.paidMaterials,
        concrete: b.getResourceCount('Concrete'),
      };
    });
  const saved = await read();
  expect(saved.shape.shape).toBe('polygon');
  expect(saved.shape.points).toHaveLength(6);
  expect(saved.cost.Concrete).toBe(Math.ceil(parseFloat(area) / 16));
  expect(saved.concrete).toBe(4 - saved.cost.Concrete);
  await action('Done').click();
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await expect.poll(read).toEqual(saved);
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await expect(ui.locator('[data-pin]')).toHaveCount(1);
  await ui.locator('[data-pin]').click();
  await expect(ui).toContainText('6 corners');
  await expect(ui).toContainText(area);
  await expect(ui).toContainText(saved.cost.Concrete + ' Concrete');
  await page.screenshot({ path: info.outputPath('slab.png') });
});
