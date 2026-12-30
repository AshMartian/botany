import { test, expect } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 906, height: 568 },
  reducedMotion: 'reduce',
});
test('pins and pickers share a live quote with exact shortages, storage and one save', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/mars/patch_*.raw', (r) =>
    r.fulfill({
      body: Buffer.alloc(128 * 128 * 2, 136),
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const debug = (window as any).__GAME_DEBUG__;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production');
    const source = debug.placeBuildingNearPlayer('storage_depot_01', -6, 6);
    const dest = debug.placeBuildingNearPlayer('replicator_01', 6, 6);
    const solar = debug.placeBuildingNearPlayer('solar_array_01', -6, -5);
    const pump = debug.placeBuildingNearPlayer('water_extractor_01', 6, -5);
    const tank = debug.placeBuildingNearPlayer('water_tank_01', 16, -5);
    const refinery = debug.placeBuildingNearPlayer('refinery_01', -4, 4);
    const refinery2 = debug.placeBuildingNearPlayer('refinery_01', 4, 4);
    await b.saveIrrigation([source, dest, solar, pump, tank, refinery, refinery2]);
    await p.load();
    await p.transact(({ production, items }: any) => {
      items.splice(0);
      production.units[source] = { stock: { iron: 2, wire: 1 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(source, 'storage_depot_01');
    return { source, dest, solar, pump, tank, refinery, refinery2 };
  });
  await page.getByRole('button', { name: 'Configure in 3D' }).tap();
  const world = page.getByTestId('world-build-view');
  const button = (name: string) => world.getByRole('button', { name, exact: true });
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  const source = world.getByLabel('Line source'),
    dest = world.getByLabel('Line destination');
  const quote = world.getByTestId('line-materials'),
    connect = world.getByTestId('world-connect');
  await button('Wire').tap();
  await expect(quote).toHaveCount(0);
  await pin(ids.solar).tap();
  await expect(source).toHaveAttribute('data-value', ids.solar);
  await expect(dest).toHaveAttribute('data-value', '');
  await pin(ids.pump).tap();
  await expect(dest).toHaveAttribute('data-value', ids.pump);
  await expect(world.getByTestId('line-length')).toContainText('12.0 / 24');
  await expect(quote).toContainText('Missing 1');
  await expect(quote.locator('img[data-item-id=wire]')).toBeVisible();
  await expect(connect).toBeDisabled();
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  await button('Clear source').tap();
  await expect(quote).toHaveCount(0);
  await expect(dest).toHaveAttribute('data-value', ids.pump);
  await chooseOption(source, ids.solar);
  await expect(quote).toContainText('Missing 1');
  await button('Conveyor').tap();
  await expect(world.getByLabel('Cargo')).toContainText('Auto');
  const routeEdit = world.getByTestId('edit-route');
  await expect(routeEdit).toHaveAttribute('aria-pressed', 'false');
  await routeEdit.tap();
  await expect(routeEdit).toHaveAttribute('aria-pressed', 'true');
  await routeEdit.tap();
  await pin(ids.source).dragTo(pin(ids.dest));
  if (process.env.CONVEYOR_CAPTURE_DIR) {
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/touch.png',
      timeout: 30000,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/desktop.png',
      timeout: 30000,
    });
    await page.setViewportSize({ width: 906, height: 568 });
  }
  await button('Cancel').tap();
  await expect(world.getByTestId('edit-route')).toHaveCount(0);
  await button('Conveyor').tap();
  await pin(ids.source).dragTo(pin(ids.dest));
  await expect(quote.locator('[data-material=iron]')).toContainText('Ready');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 1');
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = world.getByTestId('command-panel');
  await panel.evaluate((element) => { element.scrollTop = 0; });
  const checkout = world.getByTestId('line-checkout');
  for (const control of [quote, world.getByTestId('plan-run'), world.getByTestId('world-connect'), button('Cancel')]) {
    await expect(control).toBeInViewport();
    const bounds = await control.boundingBox();
    const panelBounds = await panel.boundingBox();
    expect(bounds && panelBounds && bounds.y >= panelBounds.y && bounds.y + bounds.height <= panelBounds.y + panelBounds.height).toBeTruthy();
  }
  await expect(checkout).toBeVisible();
  const hit = await world.getByTestId('plan-run').evaluate((element) => {
    const r = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit).toBe(true);
  const cargoBottomHit = await world.getByLabel('Cargo').evaluate((element) => {
    const r = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2));
  });
  expect(cargoBottomHit).toBe(true);
  await page.setViewportSize({ width: 906, height: 568 });
  await expect(world.getByTestId('plan-run')).toBeInViewport();
  await expect(world.getByTestId('line-direction')).toBeVisible();
  await button('How to supply').tap();
  await expect(world.getByLabel('Supply steps')).toBeInViewport();
  await button('Hide steps').tap();
  await quote.getByRole('checkbox').uncheck();
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 2');
  await chooseOption(source, ids.refinery);
  await chooseOption(dest, ids.refinery2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(world.getByTestId('belt-incompatible')).toBeInViewport();
  const reachable = async (control: typeof source) => {
    await expect(control).toBeInViewport();
    expect(await control.evaluate((element) => {
      const r = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2));
    })).toBe(true);
  };
  await reachable(world.getByLabel('Cargo'));
  await reachable(world.getByTestId('plan-run'));
  await button('Change endpoints').tap();
  await reachable(source);
  await reachable(dest);
  await reachable(world.getByTestId('plan-run'));
  await button('Back to cargo').tap();
  await expect(world.getByTestId('plan-run')).toBeDisabled();
  await expect(connect).toBeDisabled();
  await page.setViewportSize({ width: 906, height: 568 });
  await chooseOption(world.getByLabel('Cargo'), 'silica_ore');
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  await chooseOption(world.getByLabel('Cargo'), '__auto__');
  await expect(world.getByTestId('plan-run')).toBeDisabled();
  await chooseOption(dest, ids.dest);
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  const cargo = world.getByLabel('Cargo');
  await expect(cargo).toContainText('waiting for demand');
  const previousUnit = await page.evaluate((id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const unit = stores.get('production').data.units[id];
    const before = JSON.parse(JSON.stringify(unit));
    Object.assign(unit, { stock: {}, recipeId: 'craft_silicon_wafer', batches: 1 });
    return before;
  }, ids.dest);
  await expect(cargo).toContainText('compatible cargo');
  await cargo.tap();
  await expect(page.locator('[role="option"][data-value="silicon"]')).toContainText('requested');
  await page.keyboard.press('Escape');
  await page.evaluate(({ id, previous }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    stores.get('production').data.units[id] = previous;
  }, { id: ids.dest, previous: previousUnit });
  await expect(cargo).toContainText('waiting for demand');
  await button('Pipe').tap();
  await chooseOption(source, ids.pump);
  await chooseOption(dest, ids.tank);
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toHaveCount(0);
  await expect(connect).toBeDisabled();
  await quote.getByRole('checkbox').check();
  await expect(connect).toBeEnabled();
  await connect.tap();
  await expect(world.locator('[data-route]')).toHaveCount(1);
  await page.evaluate(async ({ source, dest }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    await stores.get('production').transact(({ production }: any) => {
      production.lines.push({
        id: 'test-auto-belt',
        kind: 'belt',
        from: source,
        to: dest,
        item: 'regolith',
        auto: true,
        reserve: 0,
        fast: false,
        bends: [],
        sections: 2,
        progress: 2,
        paused: true,
      });
      return '';
    });
  }, ids);
  await button('Conveyor').tap();
  await button('Manage').tap();
  await world.locator('[data-route="test-auto-belt"]').tap();
  await expect(world.getByLabel('Cargo')).toContainText('Auto');
  await world.getByLabel('Cargo').tap();
  await page.keyboard.press('Escape');
  await expect(world.getByLabel('Cargo')).toContainText('Auto');
  await chooseOption(world.getByLabel('Cargo'), 'wire');
  await expect(world.getByLabel('Cargo')).toContainText('Wire');
  await expect(world.getByTestId('world-connect')).toHaveCount(0);
  const beltState = () =>
    page.evaluate(() => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      return stores.get('production').data.lines.find((line: any) => line.id === 'test-auto-belt');
    });
  expect(await beltState()).toMatchObject({ auto: false, item: 'wire', progress: 2 });
  await button('Belt settings').tap();
  const reserve = world.getByRole('spinbutton', { name: 'Keep at A' });
  await reserve.fill('9');
  await reserve.press('Escape');
  await expect(reserve).toHaveValue('0');
  await expect(world.getByLabel('Cargo')).toBeVisible();
  await page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    (window as any).__beltOriginalTransact = p.transact;
    p.transact = async () => {
      p.message = 'Belt could not be saved';
      return false;
    };
  });
  await chooseOption(world.getByLabel('Rate'), true);
  await expect(world.getByTestId('belt-setting-error')).toContainText('Belt could not be saved');
  await expect(world.getByTestId('belt-setting-error')).toBeInViewport();
  expect(await beltState()).toMatchObject({ fast: false, progress: 2 });
  await page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    p.transact = (window as any).__beltOriginalTransact;
  });
  if (process.env.CONVEYOR_CAPTURE_DIR) {
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/installed-touch.png',
      timeout: 30000,
    });
  }
  await button('Resume').tap();
  await expect.poll(async () => (await beltState()).paused).toBe(false);
  await world.getByLabel('Cargo').tap();
  await page.keyboard.press('Escape');
  expect(await beltState()).toMatchObject({ auto: false, item: 'wire', paused: false });
  await chooseOption(world.getByLabel('Cargo'), '__auto__');
  const delivery = await page.evaluate(async ({ source, dest }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const p = stores.get('production');
    await p.transact(({ production }: any) => {
      production.units[source].stock = { iron: 2, wire: 2 };
      production.units[dest] = { stock: {}, batches: 0, progress: 0 };
      return '';
    });
    for (let i = 0; i < 16 && !(p.data.units[dest]?.stock.iron > 0); i++) {
      while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10));
      await p.tick();
    }
    return {
      from: p.data.units[source].stock,
      to: p.data.units[dest]?.stock,
      line: p.data.lines.find((line: any) => line.id === 'test-auto-belt'),
    };
  }, ids);
  expect(delivery.line).toMatchObject({ auto: true, paused: false });
  expect(delivery.to.iron, JSON.stringify(delivery)).toBeGreaterThan(0);
  expect(delivery.from.iron, JSON.stringify(delivery)).toBeLessThan(2);
  expect(errors).toEqual([]);
});
