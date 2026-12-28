import { expect, test } from '@playwright/test';
test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 1024, height: 768 },
});

test('touching an overflow ore pile walks to it and collects only that pile with a shovel equipped', async ({
  page,
}) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const w = window as any,
      s = w.scene;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inventory = stores.get('inventory');
    await inventory.addItem(inventory.currentPlayerId, inventory.createItemFromId('shovel'));
    await inventory.equipItem(inventory.currentPlayerId, inventory.getItemById('shovel').stackId);
    const modulePath = '/src/services/WorldDropService.ts';
    const drops = (await import(/* @vite-ignore */ modulePath)).default;
    const foot = s.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    const p = foot.position.clone();
    p.x += 4;
    p.z += 6;
    const root = drops.spawnOreDrop(s, p, 'iron_ore', 3);
    const terrain = () =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(stores.get('terrain').chunks)
            .filter(([, c]: any) => c.vertexData.length)
            .map(([id, c]: any) => [id, c.vertexData])
        )
      );
    w.oreTap = {
      inventory,
      root,
      foot,
      terrain,
      before: terrain(),
      x: foot.position.x,
      z: foot.position.z,
    };
  });
  await page.waitForTimeout(750);
  const point = await page.evaluate(() => {
    const s = (window as any).scene;
    const mesh = (window as any).oreTap.root.getChildMeshes()[0];
    mesh.computeWorldMatrix(true);
    const center = mesh.getBoundingInfo().boundingBox.centerWorld;
    const V = center.constructor,
      M = s.getTransformMatrix().constructor;
    const p = V.Project(
      center,
      M.Identity(),
      s.getTransformMatrix(),
      s.activeCamera.viewport.toGlobal(innerWidth, innerHeight)
    );
    const hit = s.pick(p.x, p.y);
    return { x: p.x, y: p.y, drop: hit?.pickedMesh?.metadata?.isWorldDrop === true };
  });
  expect(point.drop).toBe(true);
  await page.touchscreen.tap(point.x, point.y);
  await expect
    .poll(
      () => page.evaluate(() => (window as any).oreTap.inventory.getItemById('iron_ore')?.quantity),
      { timeout: 30000 }
    )
    .toBe(3);
  expect(
    await page.evaluate(() => {
      const t = (window as any).oreTap;
      return {
        disposed: t.root.isDisposed(),
        terrain: t.terrain() === t.before,
        held: t.inventory.loadout.hand?.id,
        walked: Math.hypot(t.foot.position.x - t.x, t.foot.position.z - t.z) > 0.5,
      };
    })
  ).toEqual({ disposed: true, terrain: true, held: 'shovel', walked: true });
});
test('touching an off-center replicator walks there and opens that exact building without a shovel stroke', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const w = window as any,
      s = w.scene,
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
    const target = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 5, 9);
    const decoy = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -6, 9);
    const modulePath = '/src/services/TapNavigation.ts';
    const nav = (await import(/* @vite-ignore */ modulePath)).tapNavigation(s);
    w.tapCheck = {
      target,
      decoy,
      stores,
      nav,
      foot: s.meshes.find((m: any) => m.name.startsWith('playerFoot_')),
    };
  });
  await page.waitForTimeout(750);
  const point = await page.evaluate(() => {
    const w = window as any,
      s = w.scene,
      t = w.tapCheck;
    const m = s.meshes.find(
      (m: any) =>
        (m.metadata?.station ?? m.metadata)?.buildingId === t.target && m.getTotalVertices() > 0
    );
    if (!m) throw Error('Target mesh missing');
    m.computeWorldMatrix(true);
    const center = m.getBoundingInfo().boundingBox.centerWorld.clone();
    const V = center.constructor,
      M = s.getTransformMatrix().constructor,
      p = V.Project(
        center,
        M.Identity(),
        s.getTransformMatrix(),
        s.activeCamera.viewport.toGlobal(innerWidth, innerHeight)
      );
    t.before = {
      stock: JSON.stringify(t.stores.get('inventory').items),
      terrain: JSON.stringify(
        Object.fromEntries(
          Object.entries(t.stores.get('terrain').chunks)
            .filter(([, c]: any) => c.vertexData.length > 0)
            .map(([id, c]: any) => [id, c.vertexData])
        )
      ),
      x: t.foot.position.x,
      z: t.foot.position.z,
    };
    return { x: p.x, y: p.y };
  });

  await page.screenshot({ path: info.outputPath('before-tap.png') });
  expect(point.x).toBeGreaterThan(512 + 20);
  expect(point.y).toBeGreaterThan(70);
  expect(point.y).toBeLessThan(680);
  await page.touchscreen.tap(point.x, point.y);
  await expect
    .poll(() => page.evaluate(() => (window as any).tapCheck.nav.state), {
      timeout: 30000,
    })
    .toMatchObject({ active: true });
  await expect
    .poll(
      () => page.evaluate(() => (window as any).tapCheck.stores.get('machine').activeBuildingId),
      { timeout: 30000 }
    )
    .toBe(await page.evaluate(() => (window as any).tapCheck.target));
  const after = await page.evaluate(() => {
    const t = (window as any).tapCheck;
    return {
      moved: Math.hypot(t.foot.position.x - t.before.x, t.foot.position.z - t.before.z),
      stock: JSON.stringify(t.stores.get('inventory').items) === t.before.stock,
      terrain:
        JSON.stringify(
          Object.fromEntries(
            Object.entries(t.stores.get('terrain').chunks)
              .filter(([, c]: any) => c.vertexData.length > 0)
              .map(([id, c]: any) => [id, c.vertexData])
          )
        ) === t.before.terrain,
    };
  });
  expect(after.moved).toBeGreaterThan(2);
  expect(after.stock).toBe(true);
  expect(after.terrain).toBe(true);
  await page.screenshot({
    path: info.outputPath('clicked-replicator-open.png'),
  });
  await page.keyboard.press('Escape');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 600, y: 450, id: 9 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 670, y: 460, id: 9 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  expect(await page.evaluate(() => (window as any).tapCheck.nav.state.active)).toBe(false);
  expect(errors).toEqual([]);
});
