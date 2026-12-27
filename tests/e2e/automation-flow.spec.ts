import { expect, test } from '@playwright/test';
test.use({ viewport: { width: 1280, height: 820 } });
test('trace a starved recipe in the world, restart its supply and see the actual transfer', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore();
    const debug = (window as any).__GAME_DEBUG__,
      build = (type: string, x: number, z: number) => debug.placeBuildingNearPlayer(type, x, z);
    const source = build('storage_depot_01', -9, 6),
      dest = build('replicator_01', 9, 6),
      solar = build('solar_array_01', -9, -5),
      mine = build('excavator_01', 8, -5);
    await b.saveIrrigation([source, dest, solar, mine]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      production.units[source] = { stock: { regolith: 24 }, batches: 0, progress: 0 };
      production.units[dest] = { stock: {}, recipeId: 'refine_iron', batches: 2, progress: 0 };
      const common = {
        reserve: 0,
        sections: 3,
        fast: false,
        item: 'regolith',
        paused: false,
        progress: 0,
      };
      production.lines = [
        { ...common, id: 'feed', from: source, to: dest, kind: 'belt', bends: [{ x: 9, z: -3 }] },
        { ...common, id: 'power', from: solar, to: mine, kind: 'wire', bends: [] },
      ];
      return '';
    });
    if (!ok) throw Error(p.message);
    m.toggleMachineEnabled(source);
    return { source, dest, solar, mine };
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const world = page.getByTestId('world-build-view'),
    flow = page.getByTestId('flow-layer');
  const pin = (id: string) => flow.locator('[data-flow="' + id + '"]');
  const button = (name: string | RegExp) => flow.getByRole('button', { name });
  const signal = () =>
    page.evaluate(() => {
      const mesh = (window as any).scene.getMeshByName('route-signal-feed');
      return mesh?.position.x ?? null;
    });
  await page.getByTestId('world-flow').click();
  await expect(pin(ids.dest)).toContainText('Need 3 Regolith');
  await expect(pin('feed')).toContainText('Source off');
  await expect(pin('power')).toContainText('Live');
  await expect(world.locator('[data-pin]').first()).toBeHidden();
  expect(await signal()).toBeNull();
  await pin(ids.dest).click();
  await expect(flow).toContainText('Feed conveyor · Source off');
  await page.screenshot({ path: info.outputPath('blocked.png') });
  await button(/Trace → Regolith belt/).click();
  await button(/Trace →/).click();
  await button('Enable').click();
  await world.getByRole('button', { name: 'Center on player' }).click();
  await expect(pin('feed')).toHaveAttribute('data-state', 'running');
  await expect.poll(signal).not.toBeNull();
  const before = await signal();
  await expect.poll(async () => Math.abs((await signal()) - before)).toBeGreaterThan(0.3);
  await expect(pin(ids.dest)).toContainText('Iron ·', { timeout: 23000 });
  await pin('feed').click();
  await page.screenshot({ path: info.outputPath('flow.png') });
  await button('Edit line').click();
  await world.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(signal).toBeNull();
  await world.getByRole('button', { name: 'Manage', exact: true }).click();
  await page.getByTestId('world-flow').click();
  await expect(pin('feed')).toHaveAttribute('data-state', 'paused');
  await page.setViewportSize({ width: 390, height: 844 });
  await button(/1 paused/).click();
  await expect(button('Resume line')).toBeVisible();
  await page.screenshot({ path: info.outputPath('mobile-flow.png') });
  const clashes = await flow.locator('[data-flow]').evaluateAll((nodes) => {
    const bounds = nodes.map((n) => n.getBoundingClientRect());
    return bounds.some(
      (r, i) =>
        r.left < 0 ||
        r.right > innerWidth ||
        bounds
          .slice(i + 1)
          .some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
    );
  });
  expect(clashes).toBe(false);
  await button('Resume line').click();
  await expect.poll(signal).not.toBeNull();
  await button('Close flow').click();
  await expect(flow).toBeHidden();
  await world.getByRole('button', { name: 'Done', exact: true }).click();
  await expect.poll(signal).not.toBeNull();
  expect(errors).toEqual([]);
});

test('water indicators follow tank discharge against the drawn direction and stop on lost demand', async ({
  page,
}) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      c = (await import(cp)).useColonyStore();
    const debug = (window as any).__GAME_DEBUG__,
      build = (type: string, x: number, z: number) => debug.placeBuildingNearPlayer(type, x, z);
    const joint = build('pipe_joint_01', -6, 4),
      tank = build('water_tank_01', 8, 4),
      solar = build('solar_array_01', 9, -6),
      farm = build('hydroponics_01', -6, -5);
    await b.saveIrrigation([joint, tank, solar, farm]);
    await p.load();
    c.data.stored[tank] = 10;
    c.data.food = 0;
    const ok = await p.transact(({ production }: any) => {
      const base = {
        kind: 'pipe',
        reserve: 0,
        sections: 2,
        fast: false,
        item: 'regolith',
        paused: false,
        progress: 0,
        bends: [],
      };
      production.lines = [
        { ...base, id: 'reverse', from: joint, to: tank },
        { ...base, id: 'bed', from: joint, to: farm },
      ];
      return '';
    });
    if (!ok) throw Error(p.message);
    return { joint, tank, farm };
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await page.getByTestId('world-flow').click();
  const direction = () =>
    page.evaluate(
      () => (window as any).scene.getMeshByName('route-signal-reverse')?.metadata.direction ?? 0
    );
  const flow = page.getByTestId('flow-layer'),
    pipe = flow.locator('[data-flow="reverse"]');
  await expect(pipe).toContainText('1 L/min');
  await expect.poll(direction).toBe(-1);
  await pipe.click();
  await expect(flow).toContainText('Water is moving back');
  await page.evaluate(async (id) => {
    const path = '/src/stores/machineStore.ts';
    (await import(path)).useMachineStore().toggleMachineEnabled(id);
  }, ids.farm);
  await expect(pipe).toContainText('No flow');
  await expect.poll(direction).toBe(0);
});
