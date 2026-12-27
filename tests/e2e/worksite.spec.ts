import { test, expect } from '@playwright/test';
test('drop a blueprint and finish it with real Terr-D cargo across a reload', async ({
  page,
}, info) => {
  test.setTimeout(160000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  page.on('console', (m) => {
    if (/Unable to compile effect|Error compiling shader/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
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
    const place = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer;
    const ids = {
      source: place('storage_depot_01', -12, 7),
      truck: place('hauler_01', -2, -9),
      factory: place('replicator_01', 12, 7),
      grid: place('solar_array_01', -20, -8),
    };
    await b.saveIrrigation(Object.values(ids));
    await p.load();
    await inv.addItem(inv.currentPlayerId, (await import(files[3])).productionItem('regolith', 8));
    return ids;
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const world = page.getByTestId('world-build-view');
  await world.getByRole('button', { name: 'Structures', exact: true }).click();
  const market = world.getByTestId('structure-market');
  await market.getByTestId('blueprint-storage_depot_01').hover();
  await page.mouse.down();

  await page.mouse.move(626, 516, { steps: 7 });
  await page.mouse.up();
  await expect(world.getByTestId('world-plan')).toBeEnabled();
  await world.getByTestId('world-plan').click();
  const tracker = world.getByTestId('supply-tracker');
  await expect(tracker).toBeVisible();
  const pin = world.locator('[data-worksite]');
  await expect(pin).toHaveCount(1);
  const id = await pin.getAttribute('data-worksite');
  if (!id) throw Error('Missing blueprint id');
  await page.waitForFunction(() => window.scene.meshes.some((m) => m.metadata?.worksite));
  await page.screenshot({ path: info.outputPath('ghost.png') });
  const advance = async (until: string) =>
    page.evaluate(
      async ({ ids, id, until }) => {
        const pp = '/src/stores/productionStore.ts',
          rp = '/src/services/RoverService.ts';
        const p = (await import(pp)).useProductionStore();
        const { sceneGroundNavigation } = await import(rp);
        for (let i = 0; i < 180; i++) {
          const site = p.data.worksites?.[id],
            truck = p.data.units[ids.truck];
          if (
            !site ||
            (until === 'cargo' && truck?.destinationId === id && truck?.cargo) ||
            (until === 'partial' && Object.values<number>(site.delivered).some(Boolean)) ||
            (site.delivered.iron === 2 && site.delivered.regolith === 2)
          )
            break;
          while (p.busy) await new Promise((r) => setTimeout(r, 12));
          await p.tick(() => sceneGroundNavigation(window.scene));
        }
        return {
          site: p.data.worksites?.[id],
          truck: p.data.units[ids.truck],
          factory: p.data.units[ids.factory],
          depot: p.data.units[ids.source],
          hauled: p.data.hauled,
        };
      },
      { ids, id, until }
    );
  const loaded = await advance('cargo');
  expect(loaded.truck?.destinationId, JSON.stringify(loaded)).toBe(id);
  expect(loaded.truck.cargo).toBeTruthy();
  await page.screenshot({ path: info.outputPath('delivery.png') });
  const half = await advance('partial');
  expect(Object.values<number>(half.site.delivered).reduce((a, b) => a + b, 0)).toBe(2);
  await expect(tracker.getByRole('progressbar', { name: 'Site deliveries' })).toHaveAttribute(
    'value',
    '2'
  );
  await page.waitForFunction(() => {
    const parts = window.scene.meshes.filter(
      (m) => m.metadata?.worksite && m.getTotalVertices() && m.material
    );
    return (
      parts.some((m) => m.material?.name === 'construction-scan') &&
      parts.some((m) => m.material?.name !== 'construction-scan') &&
      parts.every((m) => m.isReady(true))
    );
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => window.scene.onAfterRenderObservable.addOnce(() => resolve()))
  );
  await page.screenshot({ path: info.outputPath('partial.png') });
  async function reload() {
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
  }
  await reload();
  await pin.click();
  await expect(tracker).toBeVisible();
  const done = await advance('done');
  expect(done.hauled, JSON.stringify(done)).toBe(10);
  const buildings = () =>
    page.evaluate(async (id) => {
      const bp = '/src/stores/buildingStore.ts',
        pp = '/src/stores/productionStore.ts';
      const b = (await import(bp)).useBuildingStore(),
        p = (await import(pp)).useProductionStore();
      return {
        count: b.placedBuildings.filter((s: { id: string }) => s.id === id).length,
        job: !!p.data.worksites?.[id],
        hauled: p.data.hauled,
      };
    }, id);
  await expect.poll(buildings).toEqual({ count: 1, job: false, hauled: 10 });
  await expect(pin).toHaveCount(0);
  await expect(tracker).toBeHidden();
  await page.waitForFunction(() => !window.scene.meshes.some((m) => m.metadata?.worksite));
  await page.screenshot({ path: info.outputPath('built.png') });
  await reload();
  await expect.poll(buildings).toEqual({ count: 1, job: false, hauled: 10 });
  expect(errors).toEqual([]);
});

test('a first site needs no rover or existing buildings and refunds partial deliveries', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.locator('#canvas').focus();
  await page.keyboard.press('b');
  const world = page.getByTestId('world-build-view'),
    pin = world.locator('[data-worksite]'),
    tracker = world.getByTestId('supply-tracker');
  const preview = async () => {
    await world.getByTestId('blueprint-replicator_01').hover();
    await page.mouse.down();
    await page.mouse.move(626, 516, { steps: 7 });
    await page.mouse.up();
  };
  await preview();
  await world.getByTestId('world-plan').click();
  await expect(tracker).toContainText('deliver by hand');
  await expect(pin).toHaveCount(1);
  const items = (n = 0) =>
    page.evaluate(async (n) => {
      const ip = '/src/stores/inventoryStore.ts',
        pp = '/src/models/machines/Production.ts';
      const inv = (await import(ip)).useInventoryStore();
      if (n)
        await inv.addItem(inv.currentPlayerId, (await import(pp)).productionItem('regolith', n));
      return inv.items
        .filter((i: { id: string }) => i.id === 'regolith')
        .reduce((s: number, i: { quantity: number }) => s + i.quantity, 0);
    }, n);
  expect(await items(2)).toBe(2);
  await tracker.getByRole('button', { name: 'Deliver now' }).click();
  await expect(tracker.getByRole('progressbar', { name: 'Site deliveries' })).toHaveAttribute(
    'value',
    '2'
  );
  expect(await items()).toBe(0);
  await tracker.getByRole('button', { name: 'Remove site' }).click();
  await tracker.getByRole('button', { name: 'Refund & remove' }).click();
  await expect(pin).toHaveCount(0);
  await expect(tracker).toBeHidden();
  expect(await items()).toBe(2);
  await world.getByRole('button', { name: 'Structures', exact: true }).click();
  await preview();
  await world.getByTestId('world-plan').click();
  await expect(pin).toHaveCount(1);
  const id = await pin.getAttribute('data-worksite');
  expect(await items(1)).toBe(3);
  await tracker.getByRole('button', { name: 'Deliver now' }).click();
  await expect(pin).toHaveCount(0);
  await expect(world.locator('[data-pin="' + id + '"]')).toBeVisible();
  expect(await items()).toBe(0);
  expect(errors).toEqual([]);
});
