import { expect, test } from '@playwright/test';

test('Auto conveyor sends refinery silicon to a wafer Replicator without moving refinery feed', async ({
  page,
}) => {
  test.setTimeout(300_000);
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
  const ids = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const buildings = stores.get('building'),
      p = stores.get('production');
    const game = (window as any).__GAME_DEBUG__;
    const mill = game.placeBuildingNearPlayer('refinery_01', -7, 8);
    const bench = game.placeBuildingNearPlayer('replicator_01', 7, 8);
    const wind = game.placeBuildingNearPlayer('wind_turbine_01', -7, -7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [mill, bench, wind]);
    await p.load();
    const saved = await p.transact(({ production: state }: any) => {
      state.units[mill] = {
        stock: { silica_ore: 2, regolith: 15, water: 1 },
        batches: 0,
        progress: 0,
        refinery: { goal: 'silicon', auto: true, allowRegolith: true },
      };
      state.units[bench] = { stock: {}, recipeId: 'craft_silicon_wafer', batches: 1, progress: 0 };
      state.lines = [
        ...(state.lines ?? []),
        {
          id: 'test-auto-silicon',
          kind: 'belt',
          from: mill,
          to: bench,
          item: 'regolith',
          auto: true,
          reserve: 0,
          fast: false,
          sections: 2,
          bends: [],
          progress: 0,
          paused: false,
        },
      ];
      return '';
    });
    if (!saved) throw Error(p.message);
    return { mill, bench };
  });
  const result = await page.evaluate(async ({ mill, bench }) => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    let phase = 'ore';
    let ticks = 0,
      maxTickMs = 0;
    const details = () =>
      JSON.stringify({
        phase,
        ticks,
        busy: p.busy,
        message: p.message,
        mill: p.data.units[mill],
        bench: p.data.units[bench],
        completed: p.data.completed,
        line: p.data.lines.find((l: any) => l.id === 'test-auto-silicon'),
      });
    const tick = async () => {
      const waiting = Date.now();
      while (p.busy) {
        if (Date.now() - waiting > 15_000) throw Error('Production remained busy: ' + details());
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const start = Date.now();
      await Promise.race([
        p.tick(),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error('Production tick timed out: ' + details())), 15_000)
        ),
      ]);
      ticks++;
      maxTickMs = Math.max(maxTickMs, Date.now() - start);
    };
    for (let i = 0; i < 80 && !(p.data.completed.refine_silica_ore > 0); i++) await tick();
    if (!(p.data.completed.refine_silica_ore > 0))
      throw Error('Ore phase did not finish: ' + details());
    const first = { ...p.data.units[mill].stock };
    phase = 'wet-start';
    for (
      let i = 0;
      i < 30 &&
      !(p.data.units[mill].recipeId === 'refine_silicon' && p.data.units[mill].progress > 0);
      i++
    )
      await tick();
    const partial = { recipe: p.data.units[mill].recipeId, progress: p.data.units[mill].progress };
    if (partial.recipe !== 'refine_silicon' || !partial.progress)
      throw Error('Wet phase did not start: ' + details());
    phase = 'reload';
    const waitStart = Date.now();
    while (p.busy) {
      if (Date.now() - waitStart > 15_000) throw Error('Busy before reload: ' + details());
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await Promise.race([
      p.load().then((ok: boolean) => {
        if (!ok) throw Error(p.message);
      }),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error('Reload timed out: ' + details())), 15_000)
      ),
    ]);
    phase = 'wafer';
    for (let i = 0; i < 100 && !(p.data.completed.craft_silicon_wafer > 0); i++) await tick();
    if (!(p.data.completed.craft_silicon_wafer > 0))
      throw Error('Wafer phase did not finish: ' + details());
    return {
      first,
      partial,
      source: p.data.units[mill].stock,
      dest: p.data.units[bench].stock,
      completed: p.data.completed,
      line: p.data.lines.find((l: any) => l.id === 'test-auto-silicon'),
      ticks,
      maxTickMs,
    };
  }, ids);
  console.log('Wafer chain tick timings:', { ticks: result.ticks, maxTickMs: result.maxTickMs });
  expect(result.first).toMatchObject({ silica_ore: 0, regolith: 15, water: 1 });
  expect(result.partial.recipe).toBe('refine_silicon');
  expect(result.partial.progress).toBeGreaterThan(0);
  expect(result.source).toMatchObject({ silica_ore: 0, regolith: 0, water: 0 });
  expect(result.dest).toMatchObject({ silicon: 0, silicon_wafer: 2 });
  expect(result.dest.silica_ore ?? 0).toBe(0);
  expect(result.dest.regolith ?? 0).toBe(0);
  expect(result.dest.water ?? 0).toBe(0);
  expect(result.completed).toMatchObject({
    refine_silica_ore: 1,
    refine_silicon: 1,
    craft_silicon_wafer: 1,
  });
  expect(result.line.auto).toBe(true);
});
