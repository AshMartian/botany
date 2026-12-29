import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 906, height: 566 }, hasTouch: true });
test('Terr-C drains reachable veins of one selected resource without another order', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading;
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Seed two almost depleted surveyed seams, one exhausted and exactly 6 m³
  // of exposed iron. The rig still needs live power and the real work timer.
  const fixture = await page.evaluate(async () => {
    const base = '/src/stores/',
      terrain = '/src/models/terrain/';
    const debug = (window as any).__GAME_DEBUG__,
      b = (await import(base + 'buildingStore.ts')).useBuildingStore(),
      p = (await import(base + 'productionStore.ts')).useProductionStore(),
      m = (await import(base + 'machineStore.ts')).useMachineStore(),
      player = (await import(base + 'playerStore.ts')).usePlayerStore(),
      core = await import(terrain + 'UndergroundOre.ts'),
      coord = await import(terrain + 'OreCoordinates.ts');
    const foot = (window as any).scene.getMeshByName('playerFoot_' + player.selfPlayerId).position;
    const point = coord.engineToOre(foot);
    const local = { x: point.x, y: point.y, z: point.z };
    const seams = core
      .candidatesNear(local, 60, () => local.y, coord.activeOreFrame())
      .filter((d: any) => d.itemId === 'iron_ore')
      .map((d: any) => ({ d, point: coord.oreToEngine(d) }));
    const pairs = [];
    for (const a of seams)
      for (const b of seams) {
        const length = Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z);
        if (length < 20 || length > 40) continue;
        const x = a.point.x * 0.55 + b.point.x * 0.45 - foot.x,
          z = a.point.z * 0.55 + b.point.z * 0.45 - foot.z;
        pairs.push({ a, b, x, z, distance: Math.hypot(x, z) });
      }
    const {
      a,
      b: second,
      x,
      z,
    } = pairs.filter((pair) => pair.distance > 4).sort((a, b) => a.distance - b.distance)[0];
    const spent = seams.find((row: any) => row !== a && row !== second);
    const id = debug.placeBuildingNearPlayer('excavator_01', x, z);
    m.toggleMachineEnabled(id);
    const wind = [-1, 1].map((sign) =>
      debug.placeBuildingNearPlayer('wind_turbine_01', x + sign * 10, z - 6)
    );
    await b.saveIrrigation([id, ...wind]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      const ore = core.discoverOre(core.newOreState(), [a.d, second.d, spent.d]);
      for (const [row, left] of [
        [a, 1],
        [second, 2],
        [spent, 0],
      ] as const) {
        ore.deposits[row.d.id].spent = core.ORE_CAPACITY - left;
        ore.loose[row.d.id] = left * core.ORE_VOLUME_PER_UNIT;
      }
      production.ore = ore;
      return '';
    });
    if (!ok) throw Error(p.message);
    m.openMachine(id, 'excavator_01');
    return { id, first: a.d.id, second: second.d.id };
  });
  const read = () =>
    page.evaluate(async ({ id, first, second }) => {
      const path = '/src/stores/productionStore.ts';
      const state = (await import(path)).useProductionStore().data;
      const unit = state.units[id];
      return {
        target: unit?.oreDepositId,
        stock: unit?.stock.iron_ore ?? 0,
        first: state.ore.deposits[first].spent,
        second: state.ore.deposits[second].spent,
        status: unit?.status,
      };
    }, fixture);
  const panel = page.getByTestId('excavator-work-panel');
  const target = panel.getByRole('combobox', { name: 'Collection target' });
  await target.tap();
  const rows = page.getByRole('option', { name: /Iron Ore/ });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('3 left · 2 reachable veins');
  await page.screenshot({ path: info.outputPath('grouped-ore.png') });
  await rows.tap();
  await panel.getByTestId('save-excavator-resource-target').tap();
  await expect.poll(read).toMatchObject({ target: fixture.first, stock: 0 });
  await page.getByRole('button', { name: 'Resume building', exact: true }).tap();
  await expect
    .poll(read, { timeout: 30000 })
    .toMatchObject({ target: fixture.second, stock: 1, first: 48, second: 46 });
  await expect(target).toContainText('2 left · 1 reachable vein');
  await page.screenshot({ path: info.outputPath('next-vein.png') });
  await expect.poll(read, { timeout: 45000 }).toMatchObject({ stock: 3, first: 48, second: 48 });
  await expect(panel.getByTestId('excavator-target-hint')).toContainText('exhausted');
  expect(errors).toEqual([]);
});
