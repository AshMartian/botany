import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

test('operate a bucket and advance an angled voxel bore one powered stroke at a time', async ({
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
    const buildings = (await use('building')).useBuildingStore(),
      production = (await use('production')).useProductionStore();
    const model = async (name: string) => import('/src/models/' + name + '.ts');
    const origin = (await model('terrain/WorldManager')).default.getGlobalPlayerPosition();
    const { worldPosition } = await model('machines/Spatial');
    const id = w.__GAME_DEBUG__.placeBuildingNearPlayer('excavator_01', -15, 4);
    const solar = w.__GAME_DEBUG__.placeBuildingNearPlayer('solar_array_01', -6, 18);
    for (const s of buildings.placedBuildings.filter((s: any) => [id, solar].includes(s.id))) {
      s.globalPosition = worldPosition(s, origin);
      s.anchorVersion = 2;
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [id, solar]);
    w.readArm = () => ({
      stock: production.data.units[id]?.stock?.regolith ?? 0,
      cuts: Object.values(production.data.excavation?.patches ?? {})
        .flatMap((p: any) => p.cuts)
        .map((c: any) => ({ id: c.id, y: c.center.y })),
      spent: Object.values(production.data.groundSpent).reduce((s: any, q: any) => s + q, 0),
      volume: production.data.excavation?.removedVolume ?? 0,
      camera: w.scene.activeCamera?.name,
    });
    w.__GAME_DEBUG__.openMachineMenu(id, 'excavator_01');
  });
  const read = () => page.evaluate(() => (window as any).readArm());
  const shot = async (name: string) =>
    page.screenshot({ path: info.outputPath(name + '.jpg'), quality: 95 });
  const ui = (name: string) => page.getByTestId('arm-' + name);
  const first = await read();
  await ui('enter').click();
  await expect(ui('fire')).toBeVisible();
  await page.keyboard.press('w');
  await page.waitForTimeout(780);
  await shot('arm');
  await page.keyboard.press('Space');
  await expect(ui('result')).toContainText('removed');
  const dug = await read();
  expect(dug.volume).toBeGreaterThan(first.volume);
  expect(dug.stock).toBe(first.stock + 1);
  expect(dug.spent).toBe(first.spent + 1);
  await shot('scoop');
  await ui('bore').click();
  await ui('heading').fill('270');
  for (let i = 1; i <= 3; i++) {
    await ui('fire').click();
    await expect
      .poll(
        async () =>
          new Set(
            (await read()).cuts.map((c: any) => c.id).filter((id: string) => id.startsWith('feed:'))
          ).size
      )
      .toBe(i);
  }
  await page.waitForTimeout(700);
  await shot('drill');
  const drilled = await read();
  expect(drilled.spent).toBe(drilled.stock);
  expect(drilled.volume).toBeGreaterThan(dug.volume);
  const depth = drilled.cuts.filter((c: any) => c.id.startsWith('feed:')).map((c: any) => c.y);
  expect(Math.max(...depth) - Math.min(...depth)).toBeCloseTo(1.25);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(620);
  await shot('drill-touch');
  await ui('exit').tap();
  await expect(ui('enter')).toBeVisible();
  expect((await read()).camera).toEqual(first.camera);
  expect(errors).toEqual([]);
});
