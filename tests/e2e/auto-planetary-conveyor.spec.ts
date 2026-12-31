import { expect, test } from '@playwright/test';

test('Auto conveyor feeds a planetary receiver and leaves incompatible stock at its source', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/mars/patch_*.raw', (route) =>
    route.fulfill({
      body: Buffer.alloc(128 * 128 * 2, 136),
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();

  // Seed a real powered station, a mixed storage buffer and an Auto conveyor.
  // All movement and consumption below use normal persisted production ticks.
  const ids = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const buildings = stores.get('building'),
      production = stores.get('production');
    const game = (window as any).__GAME_DEBUG__;
    const source = game.placeBuildingNearPlayer('storage_depot_01', -8, 7);
    const receiver = game.placeBuildingNearPlayer('air_terminal_01', 5, 7);
    const generator = game.placeBuildingNearPlayer('wind_turbine_01', -8, -8);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [source, receiver, generator]);
    await production.load();
    const saved = await production.transact(({ production: state }: any) => {
      state.units[source] = { stock: { iron: 3, wire: 2 }, batches: 0, progress: 0 };
      state.units[receiver] = { stock: {}, batches: 0, progress: 0 };
      state.lines = [
        ...(state.lines ?? []),
        {
          id: 'test-planet-auto',
          kind: 'belt',
          from: source,
          to: receiver,
          item: 'wire',
          auto: true,
          reserve: 0,
          fast: false,
          sections: 1,
          bends: [],
          progress: 0,
          paused: false,
        },
      ];
      return '';
    });
    if (!saved) throw Error(production.message);
    return { source, receiver };
  });

  const moved = await page.evaluate(async ({ source, receiver }) => {
    const production = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    for (let i = 0; i < 16 && (production.data.units[source].stock.wire ?? 0) > 0; i++) {
      while (production.busy) await new Promise((resolve) => setTimeout(resolve, 10));
      await production.tick();
    }
    return {
      source: production.data.units[source].stock,
      receiver: production.data.units[receiver].stock,
      cycles: production.data.planetCycles?.[receiver] ?? 0,
      line: production.data.lines.find((line: any) => line.id === 'test-planet-auto'),
    };
  }, ids);
  expect(moved.line).toMatchObject({ auto: true, paused: false });
  expect(moved.source.iron).toBe(3);
  expect(moved.source.wire).toBe(0);
  expect(moved.receiver.iron ?? 0).toBe(0);
  expect((moved.receiver.wire ?? 0) + Number(moved.cycles > 0)).toBe(2);
  expect(moved.cycles).toBeGreaterThan(0);

  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  await page.waitForFunction(
    ({ source, receiver }) => {
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production');
      return (
        p.ready &&
        p.data.units[source]?.stock.iron === 3 &&
        (p.data.planetCycles?.[receiver] ?? 0) > 0
      );
    },
    ids,
    { timeout: 60_000 }
  );
  expect(errors).toEqual([]);
});
