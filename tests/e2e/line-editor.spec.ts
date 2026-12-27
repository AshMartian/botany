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
}, info) => {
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
    await b.saveIrrigation([source, dest, solar, pump, tank]);
    await p.load();
    await p.transact(({ production, items }: any) => {
      items.splice(0);
      production.units[source] = { stock: { iron: 2, wire: 1 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(source, 'storage_depot_01');
    return { source, dest, solar, pump, tank };
  });
  await page.getByTestId('world-from-machine').tap();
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
  await page.screenshot({ path: info.outputPath('wire.png') });
  await button('Clear source').tap();
  await expect(quote).toHaveCount(0);
  await expect(dest).toHaveAttribute('data-value', ids.pump);
  await chooseOption(source, ids.solar);
  await expect(quote).toContainText('Missing 1');
  await button('Conveyor').tap();
  await pin(ids.source).dragTo(pin(ids.dest));
  await expect(quote.locator('[data-material=iron]')).toContainText('Ready');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 1');
  await expect(world.getByTestId('plan-run')).toBeInViewport();
  await expect(world.getByTestId('line-direction')).toBeVisible();
  await page.screenshot({ path: info.outputPath('conveyor.png') });
  await button('How to supply').tap();
  await expect(world.getByLabel('Supply steps')).toBeInViewport();
  await button('Hide steps').tap();
  await quote.getByRole('checkbox').uncheck();
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 2');
  await button('Pipe').tap();
  await chooseOption(source, ids.pump);
  await chooseOption(dest, ids.tank);
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toHaveCount(0);
  await expect(connect).toBeDisabled();
  await quote.getByRole('checkbox').check();
  await expect(connect).toBeEnabled();
  await page.screenshot({ path: info.outputPath('pipe.png') });
  await connect.tap();
  await expect(world.locator('[data-route]')).toHaveCount(1);
  expect(errors).toEqual([]);
});
