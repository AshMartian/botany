import { writeFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
for (const kind of ['pipe', 'wire'] as const)
  test('split and merge a paid ' + kind + ' in the world', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?quality=high');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    const ids = await page.evaluate(async (kind) => {
      const w = window as any,
        bp = '/src/stores/buildingStore.ts',
        pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        mp = '/src/models/machines/Production.ts',
        lp = '/src/stores/sitePlanStore.ts';
      const b = (await import(bp)).useBuildingStore(),
        p = (await import(pp)).useProductionStore(),
        inventory = (await import(ip)).useInventoryStore(),
        plan = (await import(lp)).useSitePlanStore(),
        { productionItem } = await import(mp);
      const place = (id: string, x: number, z: number) =>
        w.__GAME_DEBUG__.placeBuildingNearPlayer(id, x, z);
      const water = kind === 'pipe';
      const from = place(water ? 'water_extractor_01' : 'solar_array_01', -8, 6);
      const to = place(water ? 'water_tank_01' : 'excavator_01', 8, 6);
      const supply = place(water ? 'water_extractor_01' : 'wind_turbine_01', 0, -7);
      const outlet = place(water ? 'moss_seeder_01' : 'water_extractor_01', 6, 13);
      if (water) place('wind_turbine_01', 8, -7);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, b.placedBuildings.map((s: any) => s.id));
      await p.load();
      for (const id of ['iron', 'wire', 'regolith'])
        await inventory.addItem(inventory.currentPlayerId, productionItem(id, 40));
      if (
        !(await plan.commitLine({
          kind,
          from,
          to,
          item: 'regolith',
          reserve: 0,
          fast: false,
          bends: [],
        }))
      )
        throw Error(plan.message);
      b.enterWorldBuild();
      w.branchTest = { b, p, plan };
      return { from, to, supply, outlet, line: plan.lines[0].id };
    }, kind);
    const ui = page.getByTestId('world-build-view');
    const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
    const trunk = ui.locator('[data-route="' + ids.line + '"]');
    const connect = page.getByTestId('world-connect');
    const wide = await page.evaluate(
      () => matchMedia('(orientation: landscape), (pointer: fine) and (min-width: 821px)').matches
    );
    await trunk.click();
    const mergeFirst = kind === 'wire';
    await page.getByTestId(mergeFirst ? 'merge-run' : 'split-run').click();
    const build = page.getByTestId('world-place');
    await expect(build).toBeEnabled({ timeout: 5500 });
    await page.screenshot({ path: info.outputPath(kind + '-fitting.png') });
    await build.click();
    const fixedPort = ui.getByLabel(mergeFirst ? 'Line destination' : 'Line source');
    await expect(fixedPort).toBeVisible({ timeout: 7000 });
    await expect(connect).toHaveCount(0);
    const hub = await page.evaluate(() => (window as any).branchTest.plan.lines[0].to);
    expect(hub).not.toBe(ids.to);
    await expect(fixedPort).toHaveAttribute('data-value', hub);
    await expect(fixedPort).toBeDisabled();
    async function addBranch(merge: boolean) {
      if (!merge) {
        const bend = await page.evaluate((hub) => {
          const w = window as any,
            scene = w.scene,
            camera = scene.activeCamera;
          const { x, z } = w.branchTest.b.placedBuildings.find((s: any) => s.id === hub).position;
          const V = camera.position.constructor,
            M = camera.getWorldMatrix().constructor;
          const target = new V(x, w.terrainManager.sampleHeightAtEngine(x, z + 7).y, z + 7);
          const point = V.Project(
            target,
            M.Identity(),
            scene.getTransformMatrix(),
            camera.viewport.toGlobal(innerWidth, innerHeight)
          );
          return { x: point.x, y: point.y };
        }, hub);
        await page.mouse.click(bend.x, bend.y);
        await expect(ui.locator('[data-bend]')).toHaveCount(1, { timeout: 3500 });
      }
      await pin(merge ? ids.supply : ids.outlet).click({ timeout: 6000 });
      await expect(connect).toBeEnabled();
      await connect.click();
    }
    await addBranch(mergeFirst);
    if (wide) await trunk.click({ timeout: 6000 });
    await ui
      .getByRole('button', { name: mergeFirst ? 'Add outlet' : 'Add supply', exact: true })
      .click();
    await addBranch(!mergeFirst);
    if (wide) await expect(ui.locator('[data-route]')).toHaveCount(4);
    else await expect(ui.locator('[data-route]')).toHaveCount(0);
    const ports = ui.getByLabel('Junction connections');
    await expect(ports.locator('[data-branch]')).toHaveCount(4, { timeout: 5000 });
    await ports.locator('summary').click();
    const first = ports.locator('[data-branch="' + ids.line + '"]');
    await first.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(ports.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(3);
    await first.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(ports.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(4);
    await page.waitForTimeout(1300);
    await page.screenshot({ path: info.outputPath(kind + '-branches.png') });
    const edges = [
      [ids.from, hub],
      [hub, ids.to],
      [hub, ids.outlet],
      [ids.supply, hub],
    ];
    if (mergeFirst) [edges[2], edges[3]] = [edges[3], edges[2]];
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as any).scene.meshes.filter(
              (m: any) => m.metadata?.siteLineId && m.name.startsWith('couplings-')
            ).length
        )
      )
      .toBe(4);
    // Capture the real scene after the pointer workflow, before reloading the save.
    for (const view of ['hub', 'elbow', 'port']) {
      const photo = await page.evaluate(
        async ({ hub, view }) => {
          const w = window as any,
            scene = w.scene,
            cam = scene.activeCamera;
          const { x, y, z } = w.branchTest.b.placedBuildings.find(
            (s: any) => s.id === hub
          ).position;
          const V = cam.position.constructor;
          const point =
            view === 'hub'
              ? new V(x, y + 0.5, z)
              : view === 'port'
                ? new V(x + 6, y + 0.5, z)
                : new V(x + 1, y + 0.3, z + 6);
          cam.position.copyFrom(
            point.add(
              view === 'hub'
                ? new V(3.2, 2.65, -3.4)
                : view === 'port'
                  ? new V(-2.8, 1.6, -2.7)
                  : new V(-2.2, 2.4, 2.3)
            )
          );
          cam.viewport.width = 1;
          cam.getProjectionMatrix(true);
          cam.setTarget(point);
          return new Promise<string>((resolve) =>
            scene.onAfterRenderObservable.addOnce(() =>
              scene.onAfterRenderObservable.addOnce(() =>
                resolve(scene.getEngine().getRenderingCanvas().toDataURL())
              )
            )
          );
        },
        { hub, view }
      );
      writeFileSync(
        info.outputPath(kind + '-' + view + '.png'),
        Buffer.from(photo.split(',')[1], 'base64')
      );
    }
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const pp = '/src/stores/productionStore.ts';
          return (await import(pp))
            .useProductionStore()
            .data.lines?.map((l: any) => [l.from, l.to]);
        })
      )
      .toEqual(edges);
    expect(errors).toEqual([]);
  });
