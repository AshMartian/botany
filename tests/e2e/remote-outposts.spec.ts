import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

test('manage two colonies on the far side of Mars without streaming their meshes', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  async function enterWorld() {
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click({ timeout: 60000 });
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  }
  await enterWorld();
  await page.evaluate(async () => {
    const w = window as any;
    const use = async (name: string) => import('/src/stores/' + name + 'Store.ts');
    const model = async (name: string) => import('/src/models/' + name + '.ts');
    const world = (await model('terrain/WorldManager')).default;
    const { unitFor, groundDeposit } = await model('machines/Production');
    const pin = (await use('terrain')).useTerrainStore();
    const buildings = (await use('building')).useBuildingStore(),
      production = (await use('production')).useProductionStore();
    const machine = (await use('machine')).useMachineStore();
    const colony = (await use('colony')).useColonyStore();
    const player = (await use('player')).usePlayerStore();
    const api = 'RemoteTerrain';
    const { remoteHeight, warmRemoteTerrain } = await import('/src/services/' + api + '.ts');
    const origin = world.getGlobalPlayerPosition();
    const camps = [
      { id: 'west', name: 'Chryse Stores', cx: 98, cz: 12 },
      { id: 'east', name: 'Elysium Works', cx: 108, cz: 53 },
    ];
    let speed = 0,
      running = false;
    const tick = production.tick;
    production.tick = async (nav: any) => {
      if (running) return;
      running = true;
      try {
        for (let i = 0; i < speed; i++) await tick(nav);
      } finally {
        running = false;
      }
    };
    for (const { cx, cz, id, name } of camps) {
      const x = Math.floor((cx * 128 + 64) / 12) * 12 + 6,
        z = Math.floor((cz * 128 + 64) / 12) * 12 + 6;
      if (Math.hypot(origin.x - x, origin.z - z) < 7000)
        throw Error('Fixture conflicts with landing site');
      // Continue the fixture slope into neighbouring tiles. A lone synthetic
      // tile against the real elevation map would create a cliff on arrival.
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const grid = Float32Array.from(
            { length: 128 ** 2 },
            (_, i) =>
              (cx + (127 * dx + (i % 128)) * 0.015 + (127 * dz + Math.floor(i / 128)) * 0.009) / 512
          );
          await pin.pinTerrainBase(cx + dx + '_' + (cz + dz), grid);
        }
      }
      await warmRemoteTerrain(x, z);
      for (const [suffix, blueprintId, dx, dz] of [
        ['', 'excavator_01', 0, 0],
        ['-truck', 'hauler_01', 14, 10],
        ['-depot', 'storage_depot_01', 28, 0],
        ['-power', 'solar_array_01', 16, -22],
        ['-pad', 'rover_pad_01', -12, 16],
      ] as const) {
        const globalPosition = { x: x + dx, y: remoteHeight(x + dx, z + dz), z: z + dz };
        const position = { x: x + dx - origin.x, y: globalPosition.y, z: z + dz - origin.z };
        buildings.placedBuildings.push({
          id: id + suffix,
          blueprintId,
          globalPosition,
          position,
          anchorVersion: 2,
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          placedByPlayerId: player.selfPlayerId,
        });
      }
      if (!(await colony.edit((d: any) => {
        d.names[id + '-depot'] = name;
        d.names[id + '-truck'] = id === 'east' ? 'Terr-D 02' : 'Terr-D 01';
      }))) throw Error(colony.message);
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, buildings.placedBuildings.map((s: any) => s.id));
    await production.transact(({ production: p }: any) => {
      p.quarries = { orders: [], proven: true };
      for (const { id } of camps) {
        const cell = groundDeposit(
          buildings.placedBuildings.find((s: any) => s.id === id),
          p.groundSpent
        );
        p.groundSpent[cell.key] = cell.capacity - 2;
        p.groundCapacity[cell.key] = cell.capacity;
        unitFor(p, id + '-depot').stock = { iron: 3, wire: 2, regolith: 2 };
      }
      return '';
    });
    const q = (await use('quarry')).useQuarryStore();
    for (const { id } of camps) {
      await production.configureRoute(id + '-truck', id, id + '-depot', 'regolith');
      if (!(await q.configure(id, [id + '-truck'], 1))) throw Error(q.message);
    }
    w.camps = {
      run: (n: number) => {
        speed = n;
      },
      network: () => machine.openMachine('terr_a', 'terr_a'),
      visit: async () => {
        const next = buildings.placedBuildings.find((s: any) => s.replacesQuarryId === 'west');
        const pos = world.getGlobalPlayerPosition();
        pos.x = next.globalPosition.x - 12;
        pos.z = next.globalPosition.z - 14;
        return w.game.teleportToVirtualPosition(pos);
      },
      arrival: () => {
        const next = buildings.placedBuildings.find((s: any) => s.replacesQuarryId === 'west');
        const rig = w.scene.getTransformNodeByName('placed_' + next.id + '_root');
        const here = world.getGlobalPlayerPosition();
        const error = rig
          ? Math.hypot(
              here.x + rig.position.x - next.globalPosition.x,
              here.z + rig.position.z - next.globalPosition.z
            )
          : null;
        const surfaces = w.scene.meshes
          .filter((m: any) => m.metadata?.volumetricTerrain && m.isEnabled() && m.isVisible)
          .map((m: any) => m.name);
        const y = w.terrainManager.sampleHeightAtEngine(
          next.globalPosition.x - here.x,
          next.globalPosition.z - here.z
        )?.y;
        return {
          error,
          surfaces,
          difference: y === undefined ? null : Math.abs(next.globalPosition.y - y),
        };
      },
      state: () =>
        camps.map(({ cx, cz, id }) => {
          const p = production.data;
          const next = buildings.placedBuildings.find((s: any) => s.replacesQuarryId === id);
          const o = p.quarries.orders.find((o: any) => o.sourceId === (next?.id ?? id));
          const truck = p.units[id + '-truck'];
          const stock = p.units[id + '-depot'].stock;
          const cell = next ? groundDeposit(next, p.groundSpent, p.groundCapacity) : undefined;
          return {
            id,
            loaded: w.terrainManager.loadedChunks.has(cx + '_' + cz),
            base: origin.toString(),
            hold: o?.hold,
            found: !!o?.candidate,
            budget: o?.budget,
            spent: !machine.isMachineEnabled(id),
            paid: next?.paidMaterials,
            stock,
            remaining: cell?.left,
            rerouted: !!next && truck.sourceId === next.id && truck.destinationId === id + '-depot',
            delivered:
              !!next &&
              !p.quarryFreight?.some((h: any) => h.replacementId === next.id) &&
              stock.regolith > 2,
            status: truck.status,
          };
        }),
    };
    w.camps.network();
  });
  const get = () => page.evaluate(() => (window as any).camps.state());
  const speed = (n: number) => page.evaluate((n) => (window as any).camps.run(n), n);
  const board = page.getByTestId('outposts');
  await board.locator('summary').click();
  await expect(board.locator('section')).toHaveCount(2);
  await speed(9);
  await expect
    .poll(async () => (await get()).every((s: any) => s.found || s.paid), {
      intervals: [100, 150, 200],
    })
    .toBe(true);
  await speed(0);
  console.log('Scouted', await get());
  await page.screenshot({ path: info.outputPath('survey.jpg'), quality: 95 });
  await page.getByTestId('machine-close-button').click();
  await speed(12);
  try {
    await expect
      .poll(async () => (await get()).every((s: any) => s.delivered), { timeout: 45000 })
      .toBe(true);
  } finally {
    await speed(0);
    console.log('Handoffs', await get());
  }
  for (const s of await get()) {
    expect(s).toMatchObject({
      loaded: false,
      spent: true,
      budget: 0,
      rerouted: true,
      delivered: true,
      paid: { Iron: 3, Wire: 2, Regolith: 2 },
    });
    expect(s.remaining).toBeLessThan(360);
    expect(s.stock.iron ?? 0).toBe(0);
  }
  await page.evaluate(() => (window as any).camps.network());
  await board.locator('summary').click();
  await board.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('delivery.jpg'), quality: 95 });
  const mark = board.getByRole('button', { name: 'Mark rig' }).first();
  await mark.click();
  await expect(board.getByRole('button', { name: 'Marked' })).toBeVisible();
  await board.locator('button').first().click();
  await expect(page.getByTestId('quarry-panel')).toBeVisible();
  await page.getByTestId('machine-close-button').click();
  const prior = (await get())[1].remaining;
  expect(await page.evaluate(() => (window as any).camps.visit())).toBe(true);
  const inspect = () => page.evaluate(() => (window as any).camps.arrival());
  await expect.poll(async () => (await inspect()).surfaces.length).toBeGreaterThan(0);
  const arrival = await inspect();
  console.log('After travel', arrival);
  expect(arrival.error).toBeLessThan(0.01);
  expect(arrival.difference).toBeLessThan(0.001);
  expect((await get()).map((s: any) => s.loaded)).toEqual([true, false]);
  await speed(5);
  await expect.poll(async () => (await get())[1].remaining).toBeLessThan(prior);
  await speed(0);
  await expect(page.locator('.travel-waypoint')).toBeVisible();
  for (const [width, height] of [
    [1280, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const hud = page.locator('.field .readout');
    await expect(hud).toBeVisible();
    const fits = await hud.evaluate((node) => {
      const waypoint = node.querySelector('.travel-waypoint')?.getBoundingClientRect();
      return (
        !!waypoint &&
        waypoint.top > node.getBoundingClientRect().bottom &&
        waypoint.right <= innerWidth &&
        waypoint.bottom <= innerHeight
      );
    });
    expect(fits).toBe(true);
  }
  await page.getByRole('button', { name: 'Clear waypoint' }).tap({ timeout: 8000 });
  await expect(page.locator('.travel-waypoint')).toBeHidden();
  expect(errors).toEqual([]);
});
