import { expect, test } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test.use({ viewport: { width: 1600, height: 940 } });
test('set up both ends of a freight pipeline, dispatch a truck and follow it through reload', async ({
  page,
}, info) => {
  test.setTimeout(210000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const start = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  await page.goto('/?quality=low');
  await start();
  // Seed the buildings and construction budget. Every unit of freight
  // must come from a committed terrain cut made by the live excavator.
  const ids = await page.evaluate(async () => {
    const files = [
      '/src/stores/buildingStore.ts',
      '/src/stores/productionStore.ts',
      '/src/stores/inventoryStore.ts',
      '/src/models/machines/Production.ts',
    ];
    const b = (await import(files[0])).useBuildingStore(),
      p = (await import(files[1])).useProductionStore(),
      inv = (await import(files[2])).useInventoryStore();
    const { productionItem } = await import(files[3]);
    const place = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer;
    const ids = {
      pit: place('excavator_01', -28, 7),
      source: place('storage_depot_01', -15, 7),
      truck: place('hauler_01', -2, -9),
      target: place('storage_depot_01', 15, 7),
      factory: place('industrial_factory_01', 28, 7),
      supply: place('solar_array_01', 28, -8),
      grid: place('solar_array_01', -28, -8),
    };
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, Object.values(ids));
    await p.load();
    for (const item of ['iron', 'wire']) {
      if ((await inv.addItem(inv.currentPlayerId, productionItem(item, 20))) !== 20)
        throw Error(item);
    }
    return ids;
  });
  const world = page.getByTestId('world-build-view');
  const press = (name: string) =>
    world.getByRole('button', { name, exact: true }).click({ timeout: 9000 });
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  const open = async () => {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
    await press('Roads');
    await press('Manage');
  };
  const check = async (name: string) => page.screenshot({ path: info.outputPath(name + '.png') });
  const link = async (from: string, to: string, n: number, keep?: number) => {
    await press(keep === undefined ? 'Wire' : 'Conveyor');
    await pin(from).click({ timeout: 8000 });
    await pin(to).click({ timeout: 8000 });
    if (keep !== undefined) {
      await chooseOption(world.getByLabel('Cargo', { exact: true }), 'regolith');
      await world.getByRole('button',{name:'Belt settings'}).click();
      await world.getByRole('spinbutton', {name:'Keep at A',exact:true}).fill(String(keep));
    }
    await world.getByTestId('world-connect').click({ timeout: 7000 });
    await expect(world.locator('[data-route]')).toHaveCount(n, { timeout: 7000 });
  };
  const tick = (until: 'supply' | 'cargo' | 'done') =>
    page.evaluate(
      async ({ ids, until }) => {
        const modules = [
          '/src/stores/productionStore.ts',
          '/src/services/RoverService.ts',
          '/src/services/ExcavationService.ts',
        ];
        const p = (await import(modules[0])).useProductionStore();
        const { sceneGroundNavigation } = await import(modules[1]);
        const service = (await import(modules[2])).excavationService(window.scene);
        for (let i = 0; i < 130; i++) {
          const u = p.data.units;
          if (
            (until === 'supply' && u[ids.source]?.stock.regolith >= 6) ||
            (until === 'cargo' && u[ids.truck]?.cargo && u[ids.truck].motion.path.length) ||
            (until === 'done' && p.data.completed.refine_iron === 2)
          )
            break;
          while (p.busy) await new Promise((r) => setTimeout(r, 15));
          await p.tick(() => ({
            ...sceneGroundNavigation(window.scene),
            excavate: (site: unknown, state: unknown) => service.automate(site, state),
          }));
        }
        const u = p.data.units;
        return {
          truck: u[ids.truck],
          pit: u[ids.pit],
          supply: u[ids.source],
          target: u[ids.target],
          mill: u[ids.factory],
          hauled: p.data.hauled,
          cuts: Object.values(p.data.groundSpent as Record<string, number>).reduce(
            (a, b) => a + b,
            0
          ),
          message: p.message,
        };
      },
      { ids, until }
    );
  await page.reload();
  await start();
  await open();
  await link(ids.supply, ids.factory, 1);
  await link(ids.pit, ids.source, 2, 2);
  await link(ids.target, ids.factory, 3, 0);
  await press('Manage');
  await pin(ids.factory).click();
  const control = (name: string) => page.getByTestId('factory-' + name);
  await control('install').click({ timeout: 8000 });
  await control('batches').fill('2');
  await control('order').click();
  const ready = await tick('supply');
  expect(ready, JSON.stringify(ready)).toMatchObject({
    pit: { stock: { regolith: expect.any(Number) } },
    supply: { stock: { regolith: expect.any(Number) } },
  });
  expect(ready.supply.stock.regolith).toBeGreaterThanOrEqual(6);
  await check('factory');
  await pin(ids.truck).click();
  await press('Autopilot');
  const loaded = await tick('cargo');
  expect(loaded.truck, JSON.stringify(loaded)).toMatchObject({
    autopilot: true,
    sourceId: ids.source,
    destinationId: ids.target,
    cargo: { quantity: 4, itemId: 'regolith' },
  });
  await expect(world.getByTestId('haul-order')).toBeVisible();
  await expect(world.getByTestId('haul-path')).toBeVisible();
  await press('Stop after delivery');
  await press('Keep autopilot on');
  await press('Fit route');
  await check('dispatch');
  await page.reload();
  await start();
  await open();
  await pin(ids.truck).click({ timeout: 10000 });
  await expect(world.getByTestId('haul-path')).toBeVisible();
  await expect(world.getByLabel('Hauler dispatch')).toContainText('4 on board');
  await check('restored');
  await world.getByTestId('world-flow').click();
  const flow = world.getByTestId('flow-layer');
  const viewport = () => world.evaluate((root) =>
    parseFloat(root.getAttribute('data-ground-width') || '') / innerWidth
  );
  await expect.poll(viewport).toBe(1);
  await expect(world.getByTestId('haul-path')).toBeHidden();
  await chooseOption(flow.getByLabel('Find machine or route'), ids.factory);
  await expect(flow.locator('.report')).toContainText('Incoming 4 Regolith');
  await flow.getByRole('button', { name: /Trace → Regolith belt/ }).click();
  await expect(flow.locator('.report')).toContainText('Terr-D is delivering');
  await flow.getByRole('button', { name: /Trace → Terr-D/ }).click();
  await expect(flow.getByLabel('Find machine or route')).toHaveAttribute('data-value', ids.truck);
  await check('traced');
  await press('Manage station');
  await expect.poll(viewport).toBeLessThan(1);
  await expect.poll(()=>page.evaluate(()=>window.scene.activeCamera?.viewport.width)).toBe(1);
  await expect
    .poll(() =>
      page.evaluate(() => Math.abs(window.scene.activeCamera?.getProjectionMatrix().m[8] ?? 0))
    )
    .toBeGreaterThan(0);
  await expect(world.getByTestId('haul-order')).toBeVisible();
  const result = await tick('done');
  expect(result, JSON.stringify(result)).toMatchObject({
    hauled: 6,
    mill: { stock: { iron: 2 } },
    truck: { autopilot: true },
  });
  expect(result.pit.stock.regolith).toBeGreaterThanOrEqual(2);
  expect(result.pit.produced.regolith).toBe(result.cuts);
  expect(result.cuts).toBe(6 + result.pit.stock.regolith + result.supply.stock.regolith);
  expect(result.truck.cargo).toBeUndefined();
  expect(result.truck.sourceId).toBeUndefined();
  await check('complete');
  await press('Stop autopilot');
  await expect(world.getByLabel('Hauler dispatch')).toContainText('No route');
  await press('Full console ↗');
  const toggle = page.getByTestId('console-autopilot');
  await toggle.click();
  await expect(toggle).toHaveText('Turn off autopilot');
  await check('console');
  await toggle.click();
  await expect(page.getByLabel('Pickup buffer')).toBeVisible();
  await page.getByTestId('world-from-machine').click();
  await expect(world.getByLabel('Hauler dispatch')).toContainText('No route');
  expect(errors).toEqual([]);
});
