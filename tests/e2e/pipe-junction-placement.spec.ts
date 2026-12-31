import { test, expect, type Page } from '@playwright/test';
import { aimFieldKit } from './helpers/placementAim';

async function setup(page: Page, mode: 'quick' | 'structure') {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  return page.evaluate(async (mode) => {
    const w = window as any,
      bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts',
      sp = '/src/stores/sitePlanStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      inv = (await import(ip)).useInventoryStore(),
      plan = (await import(sp)).useSitePlanStore();
    const source = w.__GAME_DEBUG__.placeBuildingNearPlayer('water_extractor_01', -8, 8);
    const target = w.__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', 8, 8);
    const crossA =
      mode === 'quick' ? w.__GAME_DEBUG__.placeBuildingNearPlayer('storage_depot_01', 2.4, -3) : '';
    const crossB =
      mode === 'quick' ? w.__GAME_DEBUG__.placeBuildingNearPlayer('storage_depot_01', 2.4, 19) : '';
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [source, target, crossA, crossB].filter(Boolean));
    await p.load();
    await inv.addItem(inv.currentPlayerId, (await import(mp)).productionItem('iron', 30));
    await inv.addItem(inv.currentPlayerId, (await import(mp)).productionItem('wire', 30));
    if (
      !(await plan.commitLine({
        kind: 'pipe',
        from: source,
        to: target,
        item: 'water',
        bends: [],
        reserve: 0,
        fast: false,
      }))
    )
      throw Error(plan.message);
    if (
      mode === 'quick' &&
      !(await plan.commitLine({
        kind: 'belt',
        from: crossA,
        to: crossB,
        item: 'regolith',
        bends: [],
        reserve: 0,
        fast: false,
      }))
    )
      throw Error(plan.message);
    const a = b.placedBuildings.find((s: any) => s.id === source).position;
    const z = b.placedBuildings.find((s: any) => s.id === target).position;
    const point = { x: a.x * 0.35 + z.x * 0.65, z: a.z * 0.35 + z.z * 0.65 };
    const clearPoint = { x: a.x * 0.6 + z.x * 0.4, z: a.z * 0.6 + z.z * 0.4 };
    const beltA = b.placedBuildings.find((s: any) => s.id === crossA)?.position;
    const beltB = b.placedBuildings.find((s: any) => s.id === crossB)?.position;
    const beltPoint =
      beltA && beltB
        ? { x: beltA.x * 0.75 + beltB.x * 0.25, z: beltA.z * 0.75 + beltB.z * 0.25 }
        : undefined;
    if (mode === 'quick') b.enterWorldBuild();
    else b.openConstruction('pipe_joint_01');
    return {
      source,
      target,
      line: plan.lines[0].id,
      point,
      clearPoint,
      beltPoint,
      lineCount: mode === 'quick' ? 3 : 2,
    };
  }, mode);
}

async function screenPoint(page: Page, point: { x: number; z: number }) {
  return page.evaluate((point) => {
    const w = window as any,
      scene = w.scene,
      camera = scene.activeCamera;
    const V = camera.position.constructor,
      M = camera.getWorldMatrix().constructor;
    const ground = w.terrainManager.sampleHeightAtEngine(point.x, point.z);
    const projected = V.Project(
      new V(point.x, ground.y + 0.24, point.z),
      M.Identity(),
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(innerWidth, innerHeight)
    );
    return { x: projected.x, y: projected.y };
  }, point);
}

test('a selected extractor can join an existing pipe and cancellation preserves the draft', async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  const shortTouch = process.env.COMPACT_PIPE_SHORT === '1';
  if (shortTouch) await page.setViewportSize({ width: 820, height: 600 });
  const ids = await setup(page, 'quick');
  const second = await page.evaluate(async () => {
    const path = '/src/stores/buildingStore.ts';
    const b = (await import(path)).useBuildingStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_extractor_01', -7, 1);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    return id;
  });
  const ui = page.getByTestId('world-build-view');
  let tool = ui.getByRole('button', { name: 'Pipe', exact: true }).first();
  if (!(await tool.isVisible())) {
    await ui.getByRole('button', { name: /^Site tools/ }).click();
    tool = ui.getByRole('menuitem', { name: 'Pipe', exact: true });
  }
  await tool.click();
  const source = ui.getByLabel('Line source');
  await source.click();
  await page.locator(`[role="option"][data-value="${second}"]`).click();
  await expect(source).toHaveAttribute('data-value', second);
  await page.waitForTimeout(1000);
  let point = await screenPoint(page, ids.clearPoint);
  if (shortTouch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(page.getByTestId('junction-pipe-count')).toBeVisible();
  await expect(ui).toContainText('then review the cost');
  await expect(page.getByTestId('junction-branch-cost')).toContainText('paid separately');
  await ui.getByRole('button', { name: 'Cancel fitting' }).click();
  await expect(source).toHaveAttribute('data-value', second);
  point = await screenPoint(page, ids.clearPoint);
  if (shortTouch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(page.getByTestId('world-place')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('branch-preview.png') });
  await page.getByTestId('world-place').click();
  await expect(source).toHaveAttribute('data-value', second, { timeout: 20_000 });
  await expect(page.getByTestId('world-connect')).toBeEnabled();
  await page.getByTestId('world-connect').click();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const path = '/src/stores/sitePlanStore.ts';
          return (await import(path)).useSitePlanStore().lines.length;
        }),
      { timeout: 20_000 }
    )
    .toBe(4);
  const connected = await page.evaluate(async (id) => {
    const path = '/src/stores/sitePlanStore.ts';
    const plan = (await import(path)).useSitePlanStore();
    return plan.lines.some(
      (line: any) => line.kind === 'pipe' && (line.from === id || line.to === id)
    );
  }, second);
  expect(connected).toBe(true);
});

test('double-clicking a pipe or conveyor opens its editor', async ({ page }, info) => {
  test.setTimeout(240_000);
  const ids = await setup(page, 'quick');
  const ui = page.getByTestId('world-build-view');
  let tool = ui.getByRole('button', { name: 'Pipe', exact: true }).first();
  if (!(await tool.isVisible())) {
    await ui.getByRole('button', { name: 'Site tools', exact: true }).click();
    tool = ui.getByRole('menuitem', { name: 'Pipe', exact: true });
  }
  await tool.click();
  await page.waitForTimeout(1000);
  const before = await page.evaluate(async (id) => {
    const path = '/src/stores/sitePlanStore.ts';
    return JSON.stringify((await import(path)).useSitePlanStore().lines.find((line: any) => line.id === id));
  }, ids.line);
  const point = await screenPoint(page, ids.clearPoint);
  await page.mouse.dblclick(point.x, point.y, { delay: 100 });
  await expect(ui.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await expect(page.getByTestId('world-connect')).toHaveCount(0);
  expect(await page.evaluate(async (id) => {
    const path = '/src/stores/sitePlanStore.ts';
    return JSON.stringify((await import(path)).useSitePlanStore().lines.find((line: any) => line.id === id));
  }, ids.line)).toBe(before);
  await page.screenshot({ path: info.outputPath('double-click-editor.png') });
  let conveyor = ui.getByRole('button', { name: 'Conveyor', exact: true }).first();
  if (!(await conveyor.isVisible())) {
    await ui.getByRole('button', { name: /^Site tools/ }).click();
    conveyor = ui.getByRole('menuitem', { name: 'Conveyor', exact: true });
  }
  await conveyor.click();
  if (!ids.beltPoint) throw Error('Missing conveyor fixture');
  const belt = await screenPoint(page, ids.beltPoint);
  await page.mouse.dblclick(belt.x, belt.y, { delay: 100 });
  await expect(ui.getByRole('button', { name: 'Remove', exact: true })).toBeVisible();
  await expect(ui).toContainText('Conveyor');
  await page.screenshot({ path: info.outputPath('double-click-conveyor.png') });
});

for (const entry of [
  { name: 'quick pipe tap', mode: 'quick' as const, touch: false },
  { name: 'quick pipe touch', mode: 'quick' as const, touch: true },
  { name: 'junction placement on a pipe', mode: 'structure' as const, touch: true },
  { name: 'junction placement short touch', mode: 'structure' as const, touch: true, height: 600 },
])
  test.describe(entry.name, () => {
    test.use({ hasTouch: entry.touch });
    test('connects and persists', async ({ page }, info) => {
      test.setTimeout(240_000);
      if (entry.touch)
        await page.setViewportSize({
          width: 820,
          height: 'height' in entry ? (entry.height ?? 1180) : 1180,
        });
      const ids = await setup(page, entry.mode);
      const ui = page.getByTestId('world-build-view');
      await expect(ui).toBeVisible();
      if (entry.mode === 'quick') {
        let tool = ui.getByRole('button', { name: 'Pipe', exact: true }).first();
        if (!(await tool.isVisible())) {
          const tools = ui.getByRole('button', { name: 'Site tools', exact: true });
          if (entry.touch) {
            const rect = await tools.boundingBox();
            if (!rect) throw Error('Missing Site tools');
            await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
          } else await tools.click();
          tool = ui.getByRole('menuitem', { name: 'Pipe', exact: true });
        }
        if (entry.touch) {
          const rect = await tool.boundingBox();
          if (!rect) throw Error('Missing Pipe tool');
          await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
        } else await tool.click();
      }
      await page.waitForTimeout(1500);
      let point = await screenPoint(page, ids.point);
      const inventoryBefore = await page.evaluate(async () => {
        const ip = '/src/stores/inventoryStore.ts';
        return (await import(ip))
          .useInventoryStore()
          .items.map((item: any) => [item.stackId, item.quantity]);
      });
      await page.screenshot({ path: info.outputPath('before.png') });
      if (entry.touch && entry.mode === 'quick') {
        await page.touchscreen.tap(point.x, point.y + 48);
        await expect(page.getByTestId('junction-pipe-count')).toHaveCount(0);
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: point.x, y: point.y + 12 }],
        });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: point.x + 55, y: point.y + 12 }],
        });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(page.getByTestId('junction-pipe-count')).toHaveCount(0);
        await cdp.detach();
        point = await screenPoint(page, ids.point);
        await page.touchscreen.tap(point.x, point.y + 14);
      } else if (entry.touch) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await expect(page.getByTestId('junction-pipe-count')).toBeVisible({ timeout: 20_000 });
      if (entry.mode === 'quick') {
        await expect(page.getByTestId('world-place')).toBeDisabled();
        expect(
          await page.evaluate(async () => {
            const ip = '/src/stores/inventoryStore.ts';
            return (await import(ip))
              .useInventoryStore()
              .items.map((item: any) => [item.stackId, item.quantity]);
          })
        ).toEqual(inventoryBefore);
        await page.screenshot({ path: info.outputPath('conveyor-blocked.png') });
        const clear = await screenPoint(page, ids.clearPoint);
        if (entry.touch) await page.touchscreen.tap(clear.x, clear.y);
        else await page.mouse.click(clear.x, clear.y);
      }
      await expect(page.getByTestId('world-place')).toBeEnabled({ timeout: 20_000 });
      await page.screenshot({ path: info.outputPath('preview.png') });
      if (entry.touch) {
        const rect = await page.getByTestId('world-place').boundingBox();
        if (!rect) throw Error('Missing Build button');
        await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2);
      } else await page.getByTestId('world-place').click();
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const sp = '/src/stores/sitePlanStore.ts';
              return (await import(sp)).useSitePlanStore().lines.length;
            }),
          { timeout: 20_000 }
        )
        .toBe(ids.lineCount);
      if (entry.mode === 'structure') {
        await expect(ui.locator('.building-inspector.collapsed')).toBeVisible({ timeout: 20_000 });
        const target = await screenPoint(page, ids.point);
        const panel = await ui.locator('.building-inspector.collapsed').boundingBox();
        expect(target.x).toBeGreaterThan(0);
        expect(target.x).toBeLessThan(page.viewportSize()!.width);
        expect(target.y).toBeGreaterThan(0);
        expect(target.y).toBeLessThan(page.viewportSize()!.height);
        if (panel)
          expect(
            target.x < panel.x ||
              target.x > panel.x + panel.width ||
              target.y < panel.y ||
              target.y > panel.y + panel.height
          ).toBe(true);
      }
      await page.screenshot({ path: info.outputPath('connected.png') });
      await page.reload();
      await page.locator('.play .button').first().click();
      await page.waitForFunction(
        () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
        null,
        { timeout: 180_000 }
      );
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const pp = '/src/stores/productionStore.ts';
              return (await import(pp)).useProductionStore().data.lines?.length;
            }),
          { timeout: 20_000 }
        )
        .toBe(ids.lineCount);
    });
  });

test('walking junction shows the full price and connects the pipe after payment', async ({
  page,
}, info) => {
  test.setTimeout(240_000);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      bp = '/src/stores/buildingStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inv = (await import(ip)).useInventoryStore(),
      b = (await import(bp)).useBuildingStore();
    for (const item of [...inv.items])
      if (item.id === 'iron') await inv.removeItem(inv.currentPlayerId, item.stackId);
    await inv.addItem(inv.currentPlayerId, (await import(mp)).productionItem('iron', 3));
    b.selectBlueprintToBuild('pipe_joint_01');
  });
  await aimFieldKit(page);
  await page.waitForFunction(
    async () => {
      const cp = '/src/stores/colonyStore.ts';
      return !!(await import(cp)).useColonyStore().aim;
    },
    null,
    { timeout: 30_000 }
  );
  const ids = await page.evaluate(async () => {
    const w = window as any,
      bp = '/src/stores/buildingStore.ts',
      cp = '/src/stores/colonyStore.ts',
      pp = '/src/stores/productionStore.ts',
      sp = '/src/stores/sitePlanStore.ts',
      pl = '/src/stores/playerStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      c = (await import(cp)).useColonyStore(),
      p = (await import(pp)).useProductionStore(),
      plan = (await import(sp)).useSitePlanStore(),
      player = (await import(pl)).usePlayerStore();
    const foot = w.scene.getMeshByName('playerFoot_' + player.selfPlayerId).position,
      aim = c.aim;
    const x = aim.x - foot.x,
      z = aim.z - foot.z;
    const a = w.__GAME_DEBUG__.placeBuildingNearPlayer('water_extractor_01', x - 8, z);
    const d = w.__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', x + 10, z);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [a, d]);
    await p.load();
    if (
      !(await plan.commitLine({
        kind: 'pipe',
        from: a,
        to: d,
        item: 'water',
        bends: [],
        reserve: 0,
        fast: false,
      }))
    )
      throw Error(plan.message);
    return { a, d };
  });
  const controls = page.getByRole('status', { name: 'Placement controls' });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const ip = '/src/stores/inventoryStore.ts';
        return (await import(ip))
          .useInventoryStore()
          .items.filter((item: any) => item.id === 'iron')
          .reduce((sum: number, item: any) => sum + item.quantity, 0);
      })
    )
    .toBe(1);
  await expect(controls.getByRole('button', { name: /Need 1 more Iron/i })).toBeDisabled({
    timeout: 30_000,
  });
  await page.screenshot({ path: info.outputPath('walking-shortage.png') });
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inv = (await import(ip)).useInventoryStore();
    await inv.addItem(inv.currentPlayerId, (await import(mp)).productionItem('iron', 1));
  });
  await expect(controls.getByRole('button', { name: /^Build Pipe Junction/i })).toBeEnabled({
    timeout: 30_000,
  });
  await expect(controls).toContainText('2 Iron');
  await page.screenshot({ path: info.outputPath('walking-ready.png') });
  await page.keyboard.press('f');
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const sp = '/src/stores/sitePlanStore.ts';
          return (await import(sp)).useSitePlanStore().lines.length;
        }),
      { timeout: 30_000 }
    )
    .toBe(2);
  expect(
    await page.evaluate(async () => {
      const ip = '/src/stores/inventoryStore.ts';
      return (await import(ip))
        .useInventoryStore()
        .items.filter((item: any) => item.id === 'iron')
        .reduce((sum: number, item: any) => sum + item.quantity, 0);
    })
  ).toBe(0);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 180_000 }
  );
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const pp = '/src/stores/productionStore.ts';
          return (await import(pp)).useProductionStore().data.lines?.length;
        }),
      { timeout: 30_000 }
    )
    .toBe(2);
  expect(ids.a).not.toBe(ids.d);
});
