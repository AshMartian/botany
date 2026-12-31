import { expect, test } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';
test.use({ viewport: { width: 1280, height: 820 } });
test('trace a starved recipe in the world, restart its supply and see the actual transfer', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ground = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 ** 2; i++) ground.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: ground, contentType: 'application/octet-stream' })
  );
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
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [source, dest, solar, mine]);
    await p.load();
    // Exercise a three-unit shortage whatever the recipe costs this season.
    const recipes = '/src/models/machines/Production.ts';
    const stock = (await import(recipes)).recipeInputs('refine_iron');
    stock.regolith -= 3;
    const ok = await p.transact(({ production }: any) => {
      production.units[source] = { stock: { regolith: 24 }, batches: 0, progress: 0 };
      production.units[dest] = { stock, recipeId: 'refine_iron', batches: 2, progress: 0 };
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
    await m.toggleMachineEnabled(source);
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
  // Six pins start hidden. Hit the actual machine, follow the belt to its
  // stopped source and check the same explanation from keyboard focus.
  await expect(world).toHaveAttribute('data-camera', 'drone');
  const target = (id: string) => world.locator('[data-pin="' + id + '"]');
  const tip = world.locator('#drone-blockage');
  const point = await page.evaluate((id) => {
    const scene = window.scene,
      camera = scene.activeCamera!;
    const V = camera.position.constructor as any,
      M = camera.getWorldMatrix().constructor as any;
    for (const m of scene.meshes) {
      if (!m.isEnabled() || !m.geometry || m.metadata?.buildingId !== id) continue;
      const p = V.Project(
        m.getBoundingInfo().boundingBox.centerWorld,
        M.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(innerWidth, innerHeight)
      );
      if (document.elementFromPoint(p.x, p.y)?.matches('.surface')) return { x: p.x, y: p.y };
    }
    throw Error('Missing visible replicator');
  }, ids.dest);
  await page.mouse.move(point.x, point.y);
  await expect(tip).toContainText('Need 3 Regolith');
  const missing = tip.locator('.resource-item-icon');
  await expect(missing).toHaveAttribute('data-item-id', 'regolith');
  await expect
    .poll(() => missing.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(tip).toContainText('Source off');
  await expect(tip).toContainText('Enable Storage Zone');
  await expect(tip).toHaveCSS('pointer-events', 'none');
  await expect(target(ids.dest)).toHaveAttribute('aria-describedby', 'drone-blockage');
  await captureUi(page, info, 'blocked-model.jpg', 94);
  await target(ids.source).hover();
  await expect(tip).toContainText('Regolith belt · Source off');
  await expect(missing).toHaveCount(0);
  await expect(target(ids.source)).toHaveAccessibleDescription(/Enable Storage Zone/);
  await captureUi(page, info, 'blocked-link.jpg', 94);
  await page.mouse.move(3, 3);
  await expect(tip).toBeHidden();
  await target(ids.dest).focus();
  await expect(tip).toContainText('Need 3 Regolith');
  await target(ids.solar).focus();
  await expect(tip).toBeHidden();
  await page.getByTestId('world-flow').click();
  await expect(pin(ids.dest)).toContainText('Need 3 Regolith');
  await expect(pin('feed')).toContainText('Source off');
  await expect(pin('power')).toHaveAttribute('data-state', 'running');
  await expect(world.locator('[data-pin]').first()).toBeHidden();
  expect(await signal()).toBeNull();
  await pin('feed').hover();
  await expect(tip).toContainText('Enable Storage Zone');
  await expect(tip).not.toContainText('Regolith belt');
  await captureUi(page, info, 'blocked-belt.jpg', 94);
  await pin(ids.dest).hover();
  await expect(tip).toContainText('Source off');
  await expect(missing).toHaveAttribute('data-item-id', 'regolith');
  await captureUi(page, info, 'blocked-flow.jpg', 94);
  await pin(ids.dest).click();
  await expect(flow).toContainText('Feed conveyor · Source off');
  await page.screenshot({ path: info.outputPath('blocked.png') });
  await button(/Trace → Regolith belt/).click();
  await button(/Trace →/).click();
  await button('Enable').click();
  await world.getByRole('button', { name: 'Center on player' }).click();
  await expect(pin('feed')).toHaveAttribute('data-state', 'running');
  await pin('feed').hover();
  await expect(tip).toBeHidden();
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
  await expect
    .poll(() =>
      flow.locator('[data-flow]').evaluateAll((nodes) =>
        nodes.every((node) => {
          const r = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })
      )
    )
    .toBe(true);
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
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [joint, tank, solar, farm]);
    await p.load();
    if (!(await c.edit((d: any) => {
      d.stored[tank] = 10;
      d.food = 0;
    }))) throw Error(c.message);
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
    await (await import(path)).useMachineStore().toggleMachineEnabled(id);
  }, ids.farm);
  await expect(pipe).toContainText('No flow');
  await expect.poll(direction).toBe(0);
});
