import { expect, test } from '@playwright/test';

test('shared storage feeds each Replicator only for its current order and stops when idle', async ({ page }) => {
  test.setTimeout(180_000);
  await page.route('**/mars/patch_*.raw', (route) => route.fulfill({
    body: Buffer.alloc(128 * 128 * 2, 136), contentType: 'application/octet-stream',
    headers: { 'access-control-allow-origin': '*' },
  }));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned, null, { timeout: 90_000 });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const buildings = stores.get('building'), p = stores.get('production');
    const game = (window as any).__GAME_DEBUG__;
    const source = game.placeBuildingNearPlayer('storage_depot_01', 0, 8);
    const wire = game.placeBuildingNearPlayer('replicator_01', -10, 8);
    const wafer = game.placeBuildingNearPlayer('replicator_01', 10, 8);
    const wind = game.placeBuildingNearPlayer('wind_turbine_01', -8, -8);
    await buildings.saveIrrigation([source, wire, wafer, wind]);
    await p.load();
    const saved = await p.transact(({ production: state }: any) => {
      state.units[source] = { stock: { iron: 4, silicon: 4, regolith: 8 }, batches: 0, progress: 0 };
      state.units[wire] = { stock: {}, recipeId: 'craft_wire', batches: 1, progress: 0 };
      state.units[wafer] = { stock: {}, recipeId: 'craft_silicon_wafer', batches: 1, progress: 0 };
      const line = (id: string, to: string) => ({ id, kind: 'belt', from: source, to, item: 'regolith',
        auto: true, reserve: 0, fast: false, sections: 2, bends: [], progress: 0, paused: false });
      state.lines = [...(state.lines ?? []), line('test-demand-wire', wire), line('test-demand-wafer', wafer)];
      return '';
    });
    if (!saved) throw Error(p.message);
    return { source, wire, wafer };
  });
  const result = await page.evaluate(async ({ source, wire, wafer }) => {
    const p = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get('production');
    const tick = async () => { while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10)); await p.tick(); };
    for (let i = 0; i < 16 && ((p.data.units[wire].stock.iron ?? 0) < 2 || (p.data.units[wafer].stock.silicon ?? 0) < 2); i++) await tick();
    const first = { source: { ...p.data.units[source].stock }, wire: { ...p.data.units[wire].stock }, wafer: { ...p.data.units[wafer].stock } };
    while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10));
    if (!(await p.configureProcessor(wire, 'craft_rotor_blade', 1))) throw Error(p.message);
    for (let i = 0; i < 16 && (p.data.units[wire].stock.regolith ?? 0) < 2; i++) await tick();
    const changed = { source: { ...p.data.units[source].stock }, wire: { ...p.data.units[wire].stock } };
    while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10));
    if (!(await p.configureProcessor(wire, 'craft_rotor_blade', 0))) throw Error(p.message);
    const beforeIdle = { ...p.data.units[source].stock };
    for (let i = 0; i < 12; i++) await tick();
    const afterIdle = { ...p.data.units[source].stock };
    while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10));
    if (!(await p.load())) throw Error(p.message);
    return { first, changed, beforeIdle, afterIdle, restored: { ...p.data.units[source].stock },
      wire: { ...p.data.units[wire].stock }, wafer: { ...p.data.units[wafer].stock } };
  }, ids);
  expect(result.first.wire).toMatchObject({ iron: 2 });
  expect(result.first.wafer).toMatchObject({ silicon: 2 });
  expect(result.first.wire.silicon ?? 0).toBe(0);
  expect(result.first.wire.regolith ?? 0).toBe(0);
  expect(result.first.wafer.iron ?? 0).toBe(0);
  expect(result.first.wafer.regolith ?? 0).toBe(0);
  expect(result.first.source).toEqual({ iron: 2, silicon: 2, regolith: 8 });
  expect(result.changed.wire).toMatchObject({ iron: 2, regolith: 2 });
  expect(result.changed.source).toEqual({ iron: 2, silicon: 2, regolith: 6 });
  expect(result.afterIdle).toEqual(result.beforeIdle);
  expect(result.restored).toEqual(result.beforeIdle);
});
