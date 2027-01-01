import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { chooseWorldTool } from './helpers/construction';
import { test, expect } from '@playwright/test';
for (const kind of ['gas', 'belt', 'wire', 'water'] as const)
  test('live ' + kind + ' outlet shares and priority persist', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    // Saved-location engineering fixture; this does not test a fresh Pioneer arrival.
    await seedLegacyTerrainLocation(page);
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
        { unitFor, productionItem } = await import(mp);
      const place = (id: string, x: number, z: number) =>
        w.__GAME_DEBUG__.placeBuildingNearPlayer(id, x, z);
      const store = 'storage_depot_01',
        wire = kind === 'wire',
        water = kind === 'water',
        belt = kind === 'belt',
        gas = kind === 'gas';
      const src = place(wire ? 'solar_array_01' : water ? 'water_extractor_01' : store, -10, 4);
      const hub = belt ? src : place(wire ? 'power_pylon_01' : 'pipe_joint_01', 0, 4);
      const outlet = wire ? 'residential_tower_01' : water ? 'water_tank_01' : store;
      const a = place(outlet, 9, 4),
        c = place(outlet, 0, -6);
      if (!wire) place('wind_turbine_01', 10, -6);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, b.placedBuildings.map((s: any) => s.id));
      await p.load();
      for (const id of ['iron', 'wire'])
        await inventory.addItem(inventory.currentPlayerId, productionItem(id, 35));
      const item = gas ? 'oxygen' : belt ? 'regolith' : 'water';
      if (belt || gas)
        await p.transact(({ production }: any) => {
          unitFor(production, src).stock[item] = 40;
          return '';
        });
      const setup = async (from: string, to: string) => {
        if (
          !(await plan.commitLine({
            kind: wire ? 'wire' : belt ? 'belt' : 'pipe',
            from,
            to,
            item,
            fast: false,
            reserve: 0,
            bends: [],
          }))
        )
          throw Error(plan.message);
      };
      if (!belt) await setup(src, hub);
      await setup(hub, a);
      if (!gas) await setup(hub, c);
      w.splitTest = { plan, b, p };
      b.enterWorldBuild(hub);
      return { hub, c, src };
    }, kind);
    const ui = page.getByTestId('world-build-view');
    if (kind === 'gas') {
      await chooseWorldTool(page, 'Pipe');
      await ui.getByRole('combobox', { name: 'Pipe fluid' }).click();
      await page.screenshot({ path: info.outputPath('fluid-picker.png') });
      await page.getByRole('option', { name: /Oxygen/ }).click();
      for (const id of [ids.hub, ids.c])
        await ui.locator('[data-pin="' + id + '"]').click({ timeout: 5000 });
      await page.getByTestId('world-connect').click();
    }
    await ui.getByRole('tab', { name: 'Connections', exact: true }).click();
    const panel = page.getByTestId('branch-controls');
    await expect(panel).toBeVisible({ timeout: 7000 });
    await expect
      .poll(() => page.evaluate(() => (window as any).scene.activeCamera.viewport.width))
      .toBe(1);
    await expect(ui).toHaveAttribute('data-camera', 'drone');
    const controls = ui.getByLabel('Drone controls');
    const dock = await controls.boundingBox();
    const size = page.viewportSize();
    if (!dock || !size) throw Error('Missing camera controls');
    expect(dock.y + dock.height).toBeGreaterThan(size.height - 30);
    const infoButton = controls.getByTestId('build-grid-mode');
    await infoButton.click();
    await expect(page.locator('.icon-select-popup .camera-reference')).toContainText('pinch');
    await page.keyboard.press('Escape');
    await expect(page.locator('.icon-select-popup')).toHaveCount(0);
    const slider = panel.getByRole('slider').first();
    await slider.scrollIntoViewIfNeeded();
    const rect = await slider.boundingBox();
    if (!rect) throw Error('No slider');
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width * 0.73, rect.y + rect.height / 2, { steps: 6 });
    await expect(panel.getByText('Preview')).toBeVisible({ timeout: 3000 });
    const reading = panel.locator('output').first();
    const preview = await reading.innerText();
    await page.mouse.up();
    await expect(panel.getByText('Custom')).toBeVisible({ timeout: 3500 });
    const n = Number(await slider.inputValue());
    expect(n).toBeGreaterThan(65);
    expect(n).toBeLessThan(85);
    await expect(reading).toHaveText(preview);
    if (kind === 'belt' || kind === 'gas') expect(parseFloat(preview)).toBeCloseTo((15 * n) / 100);
    await page.screenshot({ path: info.outputPath(kind + '-adjusted.png') });
    await panel.getByRole('combobox').nth(1).selectOption('2');
    await expect
      .poll(() => page.evaluate(() => (window as any).splitTest.plan.lines.at(-1).split.priority))
      .toBe(2);
    if (kind !== 'wire') await expect(reading).toHaveText(/^0 /);
    await page.screenshot({ path: info.outputPath(kind + '-priority.png') });
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const pp = '/src/stores/productionStore.ts';
          return (await import(pp))
            .useProductionStore()
            .data.lines?.slice(-2)
            .map((l: any) => l.split);
        })
      )
      .toEqual([
        { weight: n, priority: 1 },
        { weight: 100 - n, priority: 2 },
      ]);
    expect(errors).toEqual([]);
  });
