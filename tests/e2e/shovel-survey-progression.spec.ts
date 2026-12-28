import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
});
async function enter(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(() => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    w.shovelQA = {
      stores,
      inv: stores.get('inventory'),
      building: stores.get('building'),
      colony: stores.get('colony'),
      production: stores.get('production'),
    };
  });
}
async function aim(page: Page) {
  return page.evaluate(() => {
    const w = window as any,
      id =
        w.__GAME_DEBUG__.getState().playerId ??
        localStorage.getItem('terraform_together_player_id');
    const foot = w.scene.getMeshByName('playerFoot_' + id),
      root = w.scene.getMeshById('characterRoot_' + id);
    const hit = w.terrainManager.raycastTerrainFast(w.camera.babylonCamera.getForwardRay(40), 40);
    if (!foot || !hit) return null;
    const point = hit.point,
      reference = root?.position ?? foot.position;
    const horizontal = Math.hypot(point.x - foot.position.x, point.z - foot.position.z);
    const distance = Math.hypot(point.x - reference.x, point.z - reference.z),
      height = point.y - reference.y;
    return {
      horizontal,
      reachable:
        horizontal >= 0.6 &&
        horizontal <= 1.2 &&
        distance >= 0.42 &&
        distance <= 1.42 &&
        Math.hypot(distance - 0.36, height - 1.06) <=
          1.59 + (height < 0 ? Math.min(0.04, -height * 0.1) : 0),
    };
  });
}
async function aimShovel(page: Page) {
  for (let n = 0; n < 50; n++) {
    const point = await aim(page);
    if (point?.reachable) return;
    const dy = point && point.horizontal < 0.6 ? -4 : !point || point.horizontal > 2.5 ? 16 : 8;
    await page.mouse.move(140, 320);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(140, 320 + dy, { steps: 2 });
    await page.mouse.up({ button: 'right' });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
  }
  expect(
    await aim(page),
    'Actual native ray must reach the physical shovel envelope'
  ).toMatchObject({ reachable: true });
}
const regolith = (page: Page) =>
  page.evaluate(() => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    return inv.items
      .filter((i: any) => i.id === 'regolith')
      .reduce((sum: number, i: any) => sum + i.quantity, 0);
  });

test('shovel-first crafting, physical held excavation and paid scanner readouts', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page);
  const initial = await page.evaluate(async () => {
    const { inv, building, colony, stores } = (window as any).shovelQA;
    const count = (id: string) =>
      inv.items.filter((i: any) => i.id === id).reduce((n: number, i: any) => n + i.quantity, 0);
    const before = count('regolith');
    // Empty hands cannot bypass the first craft.
    await (window as any).__GAME_DEBUG__.collectRegolithAt(0, 1);
    const unchanged = before === count('regolith');
    // Only loose feedstock is seeded; all subsequent tools use the real paid craft.
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 2));
    building.enterBuildMode();
    building.activeTab = 'craft';
    building.searchQuery = 'Survey Shovel';
    building.activeCategory = 'all';
    return {
      unchanged,
      level: colony.level,
      first: stores.get('quests').next?.id,
      auger: building.canCraftRecipe('assemble_field_auger'),
    };
  });
  expect(initial).toMatchObject({
    unchanged: true,
    level: 1,
    first: 'starter-shovel',
    auger: { ok: false, reason: 'Requires colony level 3.' },
  });
  await expect(page.getByTestId('craft-button-craft_shovel')).toBeEnabled();
  await page.getByTestId('craft-button-craft_shovel').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).shovelQA.inv.getItemById('shovel')?.quantity ?? 0)
    )
    .toBe(1);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const w = window as any,
      { inv } = w.shovelQA;
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
    w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.65;
  });
  await aimShovel(page);
  await page.locator('#canvas').focus();
  await page.keyboard.down('KeyF');
  try {
    await expect.poll(() => regolith(page)).toBeGreaterThanOrEqual(2);
  } finally {
    await page.keyboard.up('KeyF');
  }
  // A shovel has physical reach. Turn to fresh ground rather than strike below its envelope.
  await page.evaluate(() => {
    const head = (window as any).scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
    head.rotation.y += 0.9;
    head.rotation.x = 0.65;
  });
  await page.waitForTimeout(400);
  await aimShovel(page);
  await page.keyboard.down('KeyF');
  try {
    await expect.poll(() => regolith(page)).toBeGreaterThanOrEqual(3);
  } finally {
    await page.keyboard.up('KeyF');
  }
  await page.screenshot({ path: info.outputPath('starter-shovel.png') });
  const paid = await page.evaluate(async () => {
    const w = window as any,
      { inv, building, stores } = w.shovelQA;
    const foot = w.scene.getMeshByName('playerFoot_' + inv.currentPlayerId);
    const position = foot.position.clone();
    position.x -= 8;
    position.y = w.terrainManager.sampleHeightAtEngine(position.x, position.z).y;
    const rotation = w.camera.babylonCamera.absoluteRotation.clone();
    rotation.set(0, 0, 0, 1);
    const before = building.getResourceCount('Regolith');
    building.selectBlueprintToBuild('replicator_01');
    building.setPlacementStatus(true);
    const placed = await building.confirmPlacement(position, rotation);
    if (!placed) throw Error('Paid Terr-B placement failed');
    const debit = before - building.getResourceCount('Regolith');
    // More loose starter feedstock, not a granted scanner/discovery/charge.
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 4));
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 2));
    const wire = await building.craftRecipe('craft_wire');
    const scanner = await building.craftRecipe('craft_scanner');
    if (!wire.success || !scanner.success) throw Error('Paid scanner craft failed');
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
    return { debit, placed, next: stores.get('quests').next?.id };
  });
  expect(paid).toMatchObject({ debit: 3, placed: true, next: 'ore-survey' });
  await page.waitForTimeout(800);
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyF');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).shovelQA.production.data.surveyEquipment?.history.length ?? 0
      )
    )
    .toBe(1);
  const survey = await page.evaluate(() => {
    const { inv, production } = (window as any).shovelQA;
    return {
      charge: production.data.surveyEquipment.devices[inv.getItemById('scanner').stackId].charge,
      deposits: Object.keys(production.data.ore.deposits).length,
      waters: Object.keys(production.data.surveyEquipment.waterSignals).length,
    };
  });
  expect(survey.charge).toBe(7);
  expect(survey.deposits).toBeGreaterThan(0);
  expect(survey.waters).toBeGreaterThan(0);
  const readout = page.getByTestId('resource-inspection');
  await expect(readout).toContainText('Subsurface water');
  await expect(readout).toContainText('L remaining');
  await page.screenshot({ path: info.outputPath('water-inspection-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(readout).toBeVisible();
  const bounds = await readout.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('water-inspection-portrait.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const w = window as any;
    const p = w.camera.babylonCamera.globalPosition;
    const roots = w.scene.transformNodes.filter(
      (n: any) => n.metadata?.oreBeacon && !n.isDisposed()
    );
    const forward = w.camera.babylonCamera.getForwardRay(1).direction;
    const score = (n: any) => {
      const d = n.position.subtract(p);
      return d.length() + 30 * (1 - d.normalize().dot(forward));
    };
    roots.sort((a: any, b: any) => score(a) - score(b));
    if (!roots.length) throw Error('Paid survey has no grounded flags');
    w.shovelQA.flag = roots[0];
  });
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const w = window as any,
        { flag } = w.shovelQA,
        cam = w.camera.babylonCamera;
      const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
      const point = flag.position.clone();
      point.y += 0.76;
      const delta = point.subtract(cam.globalPosition);
      head.rotation.y = Math.atan2(delta.x, delta.z);
      head.rotation.x = -Math.atan2(delta.y, Math.hypot(delta.x, delta.z));
    });
    await page.waitForTimeout(200);
    if ((await readout.allTextContents()).join(' ').includes('survey flag')) break;
  }
  await expect(readout).toContainText('survey flag');
  await expect(readout).toContainText('units remaining');
  await expect(readout).toContainText('m below survey surface');
  await page.screenshot({ path: info.outputPath('flag-inspection.png') });
  expect(errors).toEqual([]);
});
