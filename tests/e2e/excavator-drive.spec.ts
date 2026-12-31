import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

test('drive one Terr-C from both inspectors and restore its local work position with home unchanged', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  async function enterWorld() {
    await page.addInitScript(() =>
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: 3744 / 18432, z: 3744 / 9216 }, timestamp: Date.now() })
      )
    );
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
  const rig = await page.evaluate(async () => {
    const w = window as any;
    const stores = async (name: string) => import('/src/stores/' + name + 'Store.ts');
    const buildings = (await stores('building')).useBuildingStore();
    const models = async (name: string) => import('/src/models/' + name + '.ts');
    const origin = (await models('terrain/WorldManager')).default.getGlobalPlayerPosition();
    const { worldPosition } = await models('machines/Spatial');
    const { unitFor } = await models('machines/Production');
    const production = (await stores('production')).useProductionStore();
    const id = w.__GAME_DEBUG__.placeBuildingNearPlayer('excavator_01', -15, 4);
    const power = w.__GAME_DEBUG__.placeBuildingNearPlayer('solar_array_01', -6, 18);
    const rig = buildings.placedBuildings.find((s: any) => s.id === id);
    for (const s of buildings.placedBuildings.filter((s: any) => [id, power].includes(s.id))) {
      s.globalPosition = worldPosition(s, origin);
      s.anchorVersion = 2;
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [id, power]);
    await production.transact(({ production }: any) => {
      const u = unitFor(production, id);
      u.stock = { regolith: 32 };
      u.condition = 68;
      return '';
    });
    w.__GAME_DEBUG__.openMachineMenu(id, 'excavator_01');
    return { id, position: rig.position, global: rig.globalPosition };
  });
  const read = () =>
    page.evaluate(async (id) => {
      const w = window as any;
      const stores = async (name: string) => import('/src/stores/' + name + 'Store.ts');
      const buildings = (await stores('building')).useBuildingStore();
      const production = (await stores('production')).useProductionStore();
      const rigs = buildings.placedBuildings.filter((s: any) => s.id === id);
      const root = w.scene.getTransformNodeByName('placed_' + id + '_root');
      return {
        count: rigs.length,
        position: rigs[0]?.position,
        global: rigs[0]?.globalPosition,
        stock: production.data.units[id]?.stock,
        condition: production.data.units[id]?.condition,
        local: production.data.units[id]?.terrC,
        x: root?.position.x,
        z: root?.position.z,
        camera: w.scene.activeCamera?.name,
      };
    }, rig.id);
  const drive = page.getByTestId('drive-terr-c'),
    cab = page.getByTestId('excavator-cab');
  await expect(drive).toBeEnabled();
  await drive.click();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect(cab).toBeVisible();
  await page.keyboard.down('w');
  await expect.poll(async () => (await read()).z).toBeGreaterThan(rig.position.z + 1);
  await page.screenshot({ path: info.outputPath('drive.jpg'), quality: 94 });
  await page.keyboard.up('w');
  await page.keyboard.down('d');
  await page.waitForTimeout(300);
  await page.keyboard.up('d');
  await page.keyboard.press('Escape');
  await expect(cab).toBeHidden();
  await expect(drive).toBeVisible();
  expect((await read()).local).toBeTruthy();
  expect(await read()).toMatchObject({
    position: rig.position,
    global: rig.global,
  });
  await page.getByRole('button', { name: 'Configure in 3D', exact: true }).click();
  await expect(page.locator('.world .building-inspector')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await drive.tap();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).tap();
  await expect(cab).toBeVisible();
  const forward = cab.getByRole('button', { name: 'Forward' });
  const box = await forward.boundingBox();
  if (!box) throw Error('Forward control missing.');
  const pointer = await page.context().newCDPSession(page);
  await pointer.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  await expect.poll(async () => (await read()).z).toBeGreaterThan(rig.position.z + 1);
  await pointer.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByTestId('terr-c-drive-off')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('drive-touch.jpg'), quality: 94 });
  await page.getByTestId('terr-c-drive-off').tap();
  await expect(cab).toBeHidden();
  const saved = await read();
  expect(saved).toMatchObject({
    count: 1,
    stock: { regolith: 32 },
    condition: 68,
    camera: 'construction-view',
  });
  expect(saved.global).toEqual(rig.global);
  expect(saved.local.work.z).toBeGreaterThan(rig.global.z + 1);
  await enterWorld();
  await expect
    .poll(read)
    .toMatchObject({
      count: 1,
      global: saved.global,
      local: saved.local,
      stock: { regolith: 32 },
      condition: 68,
    });
  expect(errors).toEqual([]);
});
