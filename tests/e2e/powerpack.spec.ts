import { expect, test } from '@playwright/test';
import { startAtConstructionSite, chooseStructure, surfaceClick } from './helpers/construction';
import { captureUi } from './helpers/uiAudit';

test.use({ hasTouch: true, viewport: { width: 1280, height: 820 } });
test('snap a paid Powerpack onto an existing one, expand it and survive a power loss', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 86);
  await startAtConstructionSite(page);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const game = (window as any).__GAME_DEBUG__,
      base = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(base + 'productionStore.ts')).useProductionStore();
    const sun = game.placeBuildingNearPlayer('solar_array_01', 7, 7),
      store = game.placeBuildingNearPlayer('storage_depot_01', -7, -8),
      pump = game.placeBuildingNearPlayer('water_extractor_01', 8, -7);
    await b.saveIrrigation([sun, store, pump]);
    await p.load();
    const { unitFor } = await import(model);
    if (
      !(await p.transact(({ production: s }: any) => {
        unitFor(s, store).stock = { battery: 36, aluminium: 24, iron: 18 };
        return 'Ready';
      }))
    )
      throw Error(p.message);
    return { sun, store };
  });
  const state = () =>
    page.evaluate(async ({ store }) => {
      const base = '/src/stores/';
      const m = (await import(base + 'machineStore.ts')).useMachineStore();
      const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
      const p = (await import(base + 'productionStore.ts')).useProductionStore();
      const sites = b.placedBuildings.filter((s: any) => s.blueprintId === 'powerpack_01');
      const id = sites[0]?.id;
      const unit = p.data.units[id];
      const root = window.scene.getTransformNodeByName('placed_' + id + '_root');
      return {
        id,
        position: sites[0]?.position,
        total: sites.length,
        modules: unit?.powerpackModules,
        rendered: root?.metadata?.powerpackModules,
        energy: unit?.reserveKwh,
        kw: m.powerDispatch?.batteryKw?.get(id),
        stock: p.data.units[store].stock,
        aim: b.worldAim,
        snap: b.powerpackTarget?.id,
      };
    }, ids);
  await page.locator('#canvas').focus();
  await page.keyboard.press('n');
  const world = page.getByTestId('world-build-view');
  const build = world.getByTestId('world-place');
  await chooseStructure(page, 'powerpack_01');
  await surfaceClick(page, 365, 400);
  await expect(build).toBeEnabled();
  await shot('place');
  await build.click();
  await expect.poll(async () => (await state()).energy).toBeGreaterThan(0);
  const start = await state();
  expect(start.stock.battery).toBe(24);
  await shot('receipt');
  await chooseStructure(page, 'powerpack_01');
  await surfaceClick(page, 365, 400);
  expect((await state()).snap).toBe(start.id);
  await expect(build).toHaveText(/Stack \+120 kWh/);
  await expect(build).toBeEnabled();
  await shot('snap');
  expect((await state()).stock.battery).toBe(24);
  await surfaceClick(page, 617, 256);
  await expect(build).toHaveText(/Build/);
  expect((await state()).stock.battery).toBe(24);
  await surfaceClick(page, 365, 400);
  await expect(build).toHaveText(/Stack \+120 kWh/);
  await build.click();
  await expect
    .poll(state)
    .toMatchObject({ total: 1, modules: 2, rendered: 2, stock: { battery: 12 } });
  await shot('two');
  await world.getByRole('button', { name: 'Manage', exact: true }).click();
  const pin = world.locator('[data-pin="' + start.id + '"]');
  await pin.click();
  const panel = page.getByTestId('grid-battery');
  await expect(panel).toContainText('240 kWh');
  await shot('panel');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(pin).toBeInViewport();
  await shot('mobile');
  await page.getByTestId('stack-module').tap();
  await expect.poll(state).toMatchObject({
    total: 1,
    modules: 3,
    rendered: 3,
    stock: { battery: 0, iron: 0, aluminium: 0 },
  });
  await expect(page.getByTestId('stack-module')).toBeDisabled();
  await shot('shortage');
  await page.setViewportSize({ width: 1280, height: 820 });
  const before = (await state()).energy;
  await page.evaluate(async (id) => {
    const path = '/src/stores/machineStore.ts';
    (await import(path)).useMachineStore().toggleMachineEnabled(id);
  }, ids.sun);
  await expect.poll(async () => (await state()).kw).toBeGreaterThan(0);
  await expect.poll(async () => (await state()).energy).toBeLessThan(before);
  await shot('backup');
  await page.evaluate(async () => {
    const path = '/src/stores/productionStore.ts';
    await (await import(path)).useProductionStore().load();
  });
  expect(await state()).toMatchObject({ total: 1, modules: 3, rendered: 3, stock: { battery: 0 } });
  const manage = world.getByRole('tab', { name: /Manage/ });
  await manage.click();
  await world.getByText('Recover and dismantle').click();
  await world.getByTestId('machine-action-dismantle').click();
  await expect(world.getByText('Dismantling removes all modules and stored charge.')).toBeVisible();
  await shot('recover');
  await world.getByRole('button', { name: 'Cancel', exact: true }).click();
  await world.getByText('Recover and dismantle').click();
  await world.getByTestId('move-structure').click();
  await surfaceClick(page, 460, 310);
  await expect(build).toHaveText(/Place here/);
  await shot('move');
  await world.getByRole('button', { name: 'Cancel move' }).click();
  await expect
    .poll(state)
    .toMatchObject({ total: 1, modules: 3, rendered: 3, stock: { battery: 0 } });
  await shot('cancel');
  await chooseStructure(page, 'powerpack_01');
  await surfaceClick(page, 640, 410);
  await expect(build).toHaveText(/Stack \+120 kWh/);
  await expect(build).toBeDisabled();
  await shot('short-snap');
  await page.evaluate(async (id) => {
    const path = '/src/stores/productionStore.ts';
    const p = (await import(path)).useProductionStore();
    if (
      !(await p.transact(({ production: s }: any) => {
        s.units[id].stock = { battery: 12, aluminium: 8, iron: 6, regolith: 8 };
        return 'Restocked';
      }))
    )
      throw Error(p.message);
  }, ids.store);
  await expect(build).toBeEnabled();
  await build.click();
  await expect
    .poll(state)
    .toMatchObject({ total: 1, modules: 4, rendered: 4, stock: { battery: 0 } });
  await expect(build).toBeHidden();
  await expect(world.getByTestId('placement-reason')).toContainText('Stack full');
  await shot('full');
  await world.getByRole('button', { name: 'Inspect', exact: true }).click();
  await manage.click();
  const undo = world.getByTestId('construction-undo');
  await undo.click();
  await expect(world.getByText(/Choose Move instead/).first()).toBeVisible();
  await shot('locked-undo');
  await world.getByTestId('move-structure').click();
  await surfaceClick(page, 460, 310);
  await expect(world.getByTestId('placement-reason')).toContainText('Outside reach');
  await surfaceClick(page, 765, 323);
  await expect(build).toBeEnabled();
  await build.click();
  await expect(world.getByTestId('site-receipt')).toBeVisible();
  const moved = await state();
  expect(moved.position).not.toEqual(start.position);
  expect(moved).toMatchObject({ id: start.id, modules: 4, rendered: 4 });
  await undo.click();
  await expect.poll(state).toMatchObject({ id: start.id, modules: 4, position: start.position });
  await world.getByTestId('construction-redo').click();
  // Reprojection between global and local terrain coordinates introduces sub-micron roundoff.
  await expect.poll(state).toMatchObject({
    id: start.id,
    modules: 4,
    position: { x: expect.closeTo(moved.position.x, 6), z: expect.closeTo(moved.position.z, 6) },
  });
  await shot('redo');
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await expect
    .poll(state)
    .toMatchObject({ id: start.id, modules: 4, rendered: 4, stock: { battery: 0 } });
  expect(errors).toEqual([]);
});
