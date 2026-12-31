import { expect, test } from '@playwright/test';
test('roof lights and upstream warning change back to live cargo without opening Flow', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
  });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 45000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore();
    const w = window as any,
      debug = w.__GAME_DEBUG__,
      place = (key: string, x: number, z: number) => debug.placeBuildingNearPlayer(key, x, z);
    const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
    // Look above the conveyor, which now has its own reticle interaction.
    head.rotation.x = 0.013;
    const src = place('storage_depot_01', -8, 15),
      dst = place('replicator_01', 7, 12),
      solar = place('solar_array_01', 5, 27),
      store = place('storage_depot_01', -4, 30);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [src, dst, solar, store]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      production.units[src] = { stock: { regolith: 15 }, progress: 0, batches: 0 };
      production.units[dst] = { stock: {}, recipeId: 'refine_iron', progress: 0, batches: 2 };
      production.lines = [
        {
          id: 'haul',
          kind: 'belt',
          from: src,
          to: dst,
          bends: [{ x: 8, z: 2 }],
          reserve: 0,
          paused: false,
          progress: 0,
          sections: 3,
          item: 'regolith',
          fast: true,
        },
      ];
      return '';
    });
    if (!ok) throw Error(p.message);
    await m.toggleMachineEnabled(src);
    w.signals = { src, dst, solar, store, p, b, m, head };
  });
  const sample = () =>
    page.evaluate(() => {
      const w = window as any,
        { src, dst, solar, store } = w.signals,
        meshes = w.scene.meshes.filter((m: any) => m.metadata?.machineSignal);
      const light = (id: string) => meshes.find((m: any) => m.name === 'status-lens-' + id);
      return {
        lights: [src, dst, solar, store].map((id) => light(id)?.metadata.state),
        mounted: light(src)?.parent?.name === 'placed_' + src + '_root',
        interactive: meshes.some((m: any) => m.isPickable || m.checkCollisions),
        arrows: meshes.filter((m: any) => m.name === 'status-arrow-haul').length,
        warning: !!w.scene.getMeshByName('status-warning-' + src),
        cargo: !!w.scene.getMeshByName('route-signal-haul'),
        span: !!w.scene.getMeshByName('status-warning-haul'),
      };
    });
  await expect.poll(sample).toMatchObject({
    lights: ['paused', 'blocked', 'running', 'ready'],
    mounted: true,
    interactive: false,
    warning: true,
    cargo: false,
  });
  expect((await sample()).arrows).toBeGreaterThan(2);
  await expect(page.getByTestId('machine-glance')).toBeHidden();
  await page.waitForTimeout(600);
  await page.screenshot({ path: info.outputPath('lights-blocked.png') });
  // Trace a paused belt to the span itself, without blaming the far endpoint.
  await page.evaluate(async () => {
    const { p } = (window as any).signals;
    await p.transact(({ production }: any) => {
      production.lines[0].paused = true;
      return '';
    });
  });
  await expect.poll(sample).toMatchObject({ warning: false, span: true, cargo: false });
  await page.evaluate(async () => {
    const { p } = (window as any).signals;
    await p.transact(({ production }: any) => {
      production.lines[0].paused = false;
      return '';
    });
  });
  await expect.poll(sample).toMatchObject({ warning: true, span: false });
  await page.evaluate(async () => {
    const { m, src } = (window as any).signals;
    await m.toggleMachineEnabled(src);
  });
  await expect.poll(sample).toMatchObject({ warning: false, arrows: 0, cargo: true });
  await expect
    .poll(sample, { timeout: 25000 })
    .toMatchObject({ lights: ['ready', 'running', 'running', 'ready'] });
  await page.screenshot({ path: info.outputPath('lights-live.png') });
  expect(errors).toEqual([]);
});
