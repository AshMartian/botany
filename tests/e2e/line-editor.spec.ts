import { test, expect, type Page } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 906, height: 568 },
  reducedMotion: 'reduce',
});
async function wireDraft(page: Page, auto = false) {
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
  const ids = await page.evaluate(async (auto) => {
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
    const truck = auto ? debug.placeBuildingNearPlayer('hauler_01', 0, 14) : '';
    await b.saveIrrigation([source, dest, solar, pump, tank, truck].filter(Boolean));
    await p.load();
    await p.transact(({ production, items }: any) => {
      items.splice(0);
      production.units[source] = { stock: { iron: 2, wire: 1 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(source, 'storage_depot_01');
    return { source, dest, solar, pump, tank, truck };
  }, auto);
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

  return { errors, ids, world, button, pin, source, dest, quote, connect };
}
test('pins and pickers share a live quote with exact shortages, storage and one save', async ({
  page,
}, info) => {
  const { errors, ids, world, button, pin, source, dest, quote, connect } = await wireDraft(page);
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
  await quote.locator('[data-material=wire]').tap();
  await expect(world.getByTestId('line-dispatch')).toContainText('No free Terr-D');
  await button('Close supply preview').tap();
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

test('tap a shortage to make one batch and auto-connect with a real rover', async ({
  page,
}, info) => {
  const { errors, ids, world, quote } = await wireDraft(page, true);
  await quote.locator('[data-material=wire]').tap();
  const preview = world.getByTestId('line-dispatch');
  await expect(preview).toContainText('1 Wire');
  await expect(preview).toContainText('Make 3 Wire');
  await expect(preview).toContainText('Terr-D');
  await expect(preview).toContainText('2 extra');
  await page.screenshot({ path: info.outputPath('dispatch.png') });
  await preview.getByTestId('dispatch-line').tap();
  await expect(world.getByTestId('supply-tracker')).toBeVisible();
  const step = async (phase: string) =>
    page.evaluate(
      async ({ phase, ids }) => {
        const r = '/src/services/RoverService.ts';
        const { sceneGroundNavigation } = await import(r);
        const prod = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('production');
        for (let i = 0; i < 180; i++) {
          const rover = prod.data.units[ids.truck];
          if (
            prod.data.lines?.length ||
            phase === 'start' ||
            (phase === 'cargo' &&
              rover?.cargo?.itemId === 'wire' &&
              rover.motion?.path[rover.motion.waypoint])
          )
            break;
          while (prod.busy) await new Promise((resolve) => setTimeout(resolve, 8));
          await prod.tick(() => sceneGroundNavigation(window.scene));
          if (i % 8 === 7) await new Promise((resolve) => setTimeout(resolve, 96));
        }
        return {
          line: prod.data.lines,
          ghosts: Object.values(prod.data.lineSites ?? {}),
          truck: prod.data.units[ids.truck],
          machine: prod.data.units[ids.dest],
          depot: prod.data.units[ids.source],
          hauled: prod.data.hauled,
        };
      },
      { phase, ids }
    );
  const start = await step('start');
  expect(start.ghosts).toHaveLength(1);
  expect(start.machine).toMatchObject({ recipeId: 'craft_wire', batches: 1 });
  await world.getByRole('button', { name: /Review delivery for Wire/ }).tap();
  await expect(preview).toContainText('Queued 3 Wire');
  await preview.getByTestId('dispatch-line').tap();
  await expect(preview).toHaveCount(0);
  const refreshed = await step('start');
  expect(refreshed.ghosts).toHaveLength(1);
  expect(refreshed.machine.upcoming ?? []).toHaveLength(0);
  const trip = await step('cargo');
  expect(trip.truck.cargo, JSON.stringify(trip)).toMatchObject({ itemId: 'wire' });
  await expect(world.locator('path.supply-trail')).toBeVisible();
  await page.screenshot({ path: info.outputPath('delivery.png') });
  const done = await step('done');
  expect(done.line, JSON.stringify(done)).toMatchObject([
    { kind: 'wire', from: ids.solar, to: ids.pump, sections: 2 },
  ]);
  expect(done.ghosts).toHaveLength(0);
  expect((done.machine.stock.wire ?? 0) + (done.depot.stock.wire ?? 0)).toBe(2);
  await expect(world.locator('[data-route]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('auto-connected.png') });
  expect(errors).toEqual([]);
});

test('moving a wired Solar Array checks the paid length and keeps the same cable', async ({
  page,
}, info) => {
  const { errors, world, ids, pin, button, connect } = await wireDraft(page);
  const stock = () =>
    page.evaluate((id) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const p = stores.get('production').data;
      return { stock: p.units[id].stock, lines: p.lines };
    }, ids.source);
  await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    await stores.get('production').transact(({ production }: any) => {
      Object.assign(production.units[id].stock, { wire: 2, regolith: 1 });
      return '';
    });
  }, ids.source);
  await connect.tap();
  await expect(world.locator('[data-route]')).toHaveCount(1);
  const before = await stock();
  await button('Manage').tap();
  await pin(ids.solar).tap();
  await world.getByTestId('move-structure').tap();
  await page.touchscreen.tap(55, 262);
  const confirm = button('Confirm move');
  await expect(world.getByTestId('next-build-step')).toContainText('Move closer', {
    timeout: 4500,
  });
  await expect(confirm).toBeDisabled();
  expect((await stock()).stock.regolith).toBe(1);
  await page.screenshot({ path: info.outputPath('move-too-far.png') });
  await page.touchscreen.tap(192, 276);
  await expect(confirm).toBeEnabled({ timeout: 4500 });
  await confirm.tap();
  await expect(world.getByTestId('move-structure')).toBeVisible({ timeout: 6000 });
  const after = await stock();
  expect(after.stock.regolith ?? 0).toBe(0);
  expect(after.lines.map((l: any) => l.id)).toEqual(before.lines.map((l: any) => l.id));
  expect(after.lines[0]).toMatchObject({ from: ids.solar, to: ids.pump, sections: 2 });
  expect(errors).toEqual([]);
});
