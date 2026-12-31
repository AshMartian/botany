import { chooseOption } from './helpers/selection';
import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });
async function roadSite(page: Page) {
  test.setTimeout(210000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const start = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  // A reproducible level survey. All paving uses paid construction.
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  await page.goto('/?quality=low');
  await start();
  const world = page.getByTestId('world-build-view');
  const press = (name: string) => world.getByRole('button', { name, exact: true }).click();
  const open = async () => {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
    await press('Roads');
    await press('Zoom out');
  };
  const pos = (x: number, z: number) =>
    page.evaluate(
      ([x, z]) => {
        const c = window.scene.activeCamera;
        if (!c) throw Error('No camera');
        const V = (c as any).position.constructor;
        const y = window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
        if (y === undefined) throw Error('Missing ground');
        const p = V.Project(
          new V(x, y, z),
          (c.getViewMatrix().constructor as any).Identity(),
          c.getTransformationMatrix(),
          c.viewport.toGlobal(innerWidth, innerHeight)
        );
        return { x: p.x as number, y: p.y as number };
      },
      [x, z]
    );
  const tap = async (x: number, z: number) => {
    const p = await pos(x, z);
    await page.mouse.click(p.x, p.y);
  };

  return { errors, start, world, press, open, pos, tap };
}

test('grow one roundabout from three to six uneven approaches and reload it', async ({
  page,
}, info) => {
  const { errors, start, world, press, open, tap } = await roadSite(page);
  await page.evaluate(async () => {
    const inventory = '/src/stores/inventoryStore.ts',
      machines = '/src/models/machines/Production.ts';
    const inv = (await import(inventory)).useInventoryStore();
    const { productionItem } = await import(machines);
    for (const id of ['iron', 'concrete'])
      if ((await inv.addItem(inv.currentPlayerId, productionItem(id, 46))) !== 46) throw Error(id);
  });
  await open();
  for (const [index, angle] of [0, 54, 119, 180, 240, 302].entries()) {
    const t = (angle * Math.PI) / 180;
    // The last three starts deliberately hit the apron away from the hub.
    await tap(0, index >= 3 ? 8 : 0);
    await tap(23 * Math.cos(t), 23 * Math.sin(t));
    await expect(world.getByTestId('build-road')).toBeEnabled({ timeout: 5000 });
    await press('Build road');
    await expect(world.locator('.roads')).toContainText(
      index === 2 ? 'Roundabout connected' : 'Road built'
    );
    if (index >= 2)
      await expect(world.locator('.roads')).toContainText(index + 1 + ' sections · 1 roundabout');
  }
  await press('Done');
  await page.reload();
  await start();
  await open();
  await expect(world.locator('.roads')).toContainText('6 sections · 1 roundabout');
  await page.screenshot({ path: info.outputPath('junction.png') });
  expect(errors).toEqual([]);
});

test('reshape a paid bridge, restore the waypoints and deliver in both directions', async ({
  page,
}, info) => {
  const { errors, start, world, press, open, pos, tap } = await roadSite(page);
  const ids = await page.evaluate(async () => {
    const files = [
      '/src/stores/buildingStore.ts',
      '/src/stores/productionStore.ts',
      '/src/stores/inventoryStore.ts',
      '/src/models/machines/Production.ts',
    ];
    const b = (await import(files[0])).useBuildingStore(),
      p = (await import(files[1])).useProductionStore(),
      inv = (await import(files[2])).useInventoryStore();
    const { productionItem } = await import(files[3]);
    const place = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer;
    const docks = [place('storage_depot_01', -35, 14), place('storage_depot_01', 35, 14)];
    const trucks = [place('hauler_01', -30, 11.9), place('hauler_01', 30, 16.1)];
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [...docks, ...trucks]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[docks[0]] = { progress: 0, batches: 0, stock: { regolith: 12 } };
      production.units[docks[1]] = { progress: 0, batches: 0, stock: { wire: 12 } };
      return '';
    });
    for (const item of ['iron', 'concrete']) {
      if ((await inv.addItem(inv.currentPlayerId, productionItem(item, 45))) !== 45)
        throw Error(item);
    }
    return { docks, trucks };
  });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
  };
  await open();
  await drag(await pos(-24, 14), await pos(24, 14));
  await press('Waypoint');
  const pin = world.getByRole('button', { name: /^Road point 1 / });
  const handle = await pin.boundingBox();
  if (!handle) throw Error('Missing waypoint');
  await drag({ x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, await pos(0, 21));
  const slider = world.getByLabel('Point 1 rise');
  await slider.fill('8');
  await expect(world.getByTestId('build-road')).toBeDisabled();
  await slider.fill('3.2');
  await press('Straight');
  await expect(world.getByRole('button', { name: 'Straight' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await press('Curved');
  await expect(world.getByTestId('build-road')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('curve.png') });
  await press('Build road');
  await expect(world.locator('.roads')).toContainText('Road built');
  await press('Edit road');
  await tap(0, 21);
  await expect(slider).toHaveValue('3.2');
  await tap(-12, 17.5);
  await press('Waypoint 1');
  await slider.fill('1.8');
  await press('Remove waypoint');
  await press('Undo');
  await expect(slider).toHaveValue('1.8');
  await press('Waypoint 2');
  await world.getByLabel('Point 2 rise').fill('3.3');
  await expect(world.getByTestId('build-road')).toBeEnabled();
  await press('Save road');
  await expect(world.locator('.roads')).toContainText('Road built');
  await press('Done');
  await page.reload();
  await start();
  await open();
  await press('Edit road');
  await tap(0, 21);
  await expect(slider).toHaveValue('1.8');
  await press('Waypoint 2');
  await expect(world.getByLabel('Point 2 rise')).toHaveValue('3.3');
  await page.screenshot({ path: info.outputPath('reloaded.png') });
  await press('Manage');
  for (const i of [0, 1]) {
    await world.locator('[data-pin="' + ids.trucks[i] + '"]').press('Enter');
    await press('Set route');
    await chooseOption(world.getByLabel('Pickup', { exact: true }), ids.docks[i]);
    await chooseOption(world.getByLabel('Delivery', { exact: true }), ids.docks[1 - i]);
    await chooseOption(world.getByLabel('Rover cargo'), i ? 'wire' : 'regolith');
    await press('Save route');
    await expect(world.getByRole('button', { name: 'Save route' })).toBeHidden();
    await expect(world.getByTestId('haul-order')).toHaveAttribute('d', /^M.*L/);
  }
  const result = await page.evaluate(async ({ trucks, docks }) => {
    const store = '/src/stores/productionStore.ts',
      service = '/src/services/RoverService.ts';
    const production = (await import(store)).useProductionStore();
    const { sceneGroundNavigation } = await import(service);
    const y = production.data.roads.nodes[0].y;
    const elevated = [false, false];
    let traced = false;
    for (let i = 0; i < 100; i++) {
      while (production.busy) await new Promise((r) => setTimeout(r, 15));
      await production.tick(() => sceneGroundNavigation(window.scene));
      const u = production.data.units;
      for (const [k, id] of trucks.entries()) {
        if (u[id].motion?.position.y > y + 2.5 && u[id].status.includes('on road'))
          elevated[k] = true;
      }
      // Keep the selected truck's live inspector open. A curved lane has multiple segments.
      if (elevated[1] && !traced) {
        const d = document.querySelector('[data-testid="haul-path"]')?.getAttribute('d');
        traced = !!d && d.split('L').length > 3;
      }
      if (u[docks[0]].stock.wire && u[docks[1]].stock.regolith)
        return { elevated, traced, delivered: true };
    }
    return {
      elevated,
      delivered: false,
      status: trucks.map((id) => production.data.units[id].status),
    };
  }, ids);
  expect(result).toEqual({ elevated: [true, true], traced: true, delivered: true });
  await press('Done');
  expect(errors).toEqual([]);
});
