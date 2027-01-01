import { test, expect, type Page } from '@playwright/test';
import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { chooseOption } from './helpers/selection';

async function spawn(page: Page, distance = 5) {
  await seedLegacyTerrainLocation(page);
  await page.goto('/?quality=low');
  const play = page.locator('.play .button').first();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await play.tap({ timeout: 45000 });
  else await play.click({ timeout: 45000 });
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 45000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async (distance) => {
    const pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts',
      bp = '/src/stores/buildingStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      model = '/src/models/machines/Production.ts';
    const w = window as any,
      b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore(),
      inv = (await import(ip)).useInventoryStore();
    const id = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -0.4, distance);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.load();
    if (
      !(await p.transact(({ production }: any) => {
        production.units[id] = {
          stock: { regolith: 1 },
          recipeId: 'craft_replicator_kit',
          progress: 0,
          batches: 2,
          condition: 87,
        };
        return '';
      }))
    )
      throw Error(p.message);
    await inv.addItem(inv.currentPlayerId, (await import(model)).productionItem('regolith', 4));
    const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')),
      foot = w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    w.bench = { head, foot, id, m, p };
  }, distance);
  await page.locator('#canvas').focus();
}
async function aim(page: Page, part: string) {
  await page.waitForFunction(
    (part) => {
      const w = window as any,
        { head, foot, id } = w.bench,
        cam = w.scene.activeCamera;
      const mesh = w.scene.getMeshByName('status-' + part + '-' + id);
      if (!mesh?.isVisible) return false;
      const d = mesh.getAbsolutePosition().subtract(cam.position);
      const yaw = Math.atan2(d.x, d.z) - cam.rotation.y,
        pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) - cam.rotation.x;
      // Test the physical target rather than demanding sub-pixel centering
      // from the touch camera, whose boom can hit terrain when looking up.
      if (
        cam.getForwardRay(22).intersectsMesh(mesh).hit &&
        Math.abs(yaw) + Math.abs(pitch) < (part === 'warning' ? 0.028 : 0.003)
      )
        return true;
      foot.rotation.y = cam.rotation.y + yaw * 1.6;
      head.rotation.x = cam.rotation.x + pitch * 1.65;
      return false;
    },
    part,
    { timeout: 15000 }
  );
  await expect(page.getByTestId('machine-glance')).toBeVisible();
}
test('inspect a pole, remap keys and use a held gamepad button once', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
  });
  await page.addInitScript(() => {
    const w = window as any;
    w.pad = {
      id: 'Standard controller',
      axes: [0, 0, 0, 0],
      timestamp: 1,
      index: 0,
      mapping: 'standard',
      connected: true,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.defineProperty(navigator, 'getGamepads', { value: () => [w.pad] });
  });
  await spawn(page);
  await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
  });
  await aim(page, 'lens');
  const card = page.getByTestId('machine-glance');
  const details = card.getByRole('button', { name: 'Show details' });
  await expect(card.locator('.stats')).toBeHidden();
  await details.focus();
  await page.keyboard.press('Enter');
  await expect(card).toContainText('87%');
  await expect(card).toContainText('1 / 64');
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
  await expect(card).toContainText('Load 2 Regolith');
  await page.screenshot({ path: info.outputPath('lamp-inspect.png') });
  await page.getByRole('button', { name: 'Open mission menu' }).click();
  await page.getByRole('button', { name: 'Machine controls' }).click();
  await chooseOption(page.getByLabel('Quick action key'), 'J');
  await chooseOption(page.getByLabel('Toggle standby gamepad'), 'RB');
  await chooseOption(page.getByLabel('Open console gamepad'), 'Y');
  await page.screenshot({ path: info.outputPath('controls.png') });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Resume mission' }).click();
  await page.locator('#canvas').focus();
  await aim(page, 'pole');
  await expect(card).toContainText('Standby');
  const state = () =>
    page.evaluate(() => {
      const { m, p, id } = (window as any).bench;
      return {
        off: !!m.disabledBuildingIds[id],
        count: p.data.units[id].stock.regolith,
        open: m.isOpen,
      };
    });
  const button = (index: number, pressed: boolean) =>
    page.evaluate(
      ({ index, pressed }) => {
        (window as any).pad.buttons[index].pressed = pressed;
      },
      { index, pressed }
    );
  const tool = page.getByRole('slider', { name: 'Dig radius' });
  await expect(tool).toBeVisible();
  await page.keyboard.press('KeyQ');
  await expect.poll(state).toMatchObject({ off: true });
  await expect(tool).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press('KeyQ');
  await expect.poll(state).toMatchObject({ off: false });
  await expect(tool).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press('KeyE');
  expect((await state()).count).toBe(1);
  await button(5, true);
  await expect.poll(state).toMatchObject({ off: true, open: false });
  await page.waitForTimeout(800);
  expect((await state()).off).toBe(true);
  await button(5, false);
  await page.waitForTimeout(150);
  await button(5, true);
  await expect.poll(state).toMatchObject({ off: false });
  await button(5, false);
  await page.waitForTimeout(700);
  await expect(page.getByTestId('open-quest-journal').locator('kbd')).toHaveCount(0);
  await page.keyboard.press('KeyJ');
  await expect(page.getByRole('dialog', { name: 'Quest journal' })).toBeHidden();
  await expect.poll(state).toMatchObject({ count: 3, open: false });
  await page.waitForTimeout(700);
  await button(3, true);
  await expect.poll(state).toMatchObject({ open: true });
  await button(3, false);
  await page.waitForTimeout(150);
  await button(3, true);
  await expect.poll(state).toMatchObject({ open: false });
  await button(3, false);
  await page.waitForTimeout(700);
  // Actual aimed-console entry and the unchanged initial dialog focus.
  await aim(page, 'pole');
  await page.keyboard.press('KeyF');
  await expect.poll(state).toMatchObject({ open: true });
  await page.keyboard.press('KeyF');
  await expect.poll(state).toMatchObject({ open: false });
  expect(errors).toEqual([]);
});
test('a distant indicator is read only and an obstruction hides it', async ({ page }) => {
  await spawn(page, 14);
  await aim(page, 'lens');
  const card = page.getByTestId('machine-glance');
  await expect(card).toContainText('Move closer');
  await card.getByRole('button', { name: 'Show details' }).click();
  await expect(card).toContainText('87%');
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyF');
  await expect(card).toContainText('Move closer');
  const state = await page.evaluate(() => {
    const w = window as any,
      { id, m, p } = w.bench;
    const lens = w.scene.getMeshByName('status-lens-' + id);
    const wall = lens.sourceMesh.clone('test-occluder');
    wall.isPickable = wall.isVisible = true;
    wall.scaling.setAll(9);
    wall.position.copyFrom(
      lens.getAbsolutePosition().add(w.scene.activeCamera.position).scale(0.5)
    );
    return { open: m.isOpen, count: p.data.units[id].stock.regolith };
  });
  expect(state).toEqual({ open: false, count: 1 });
  await expect(card).toBeHidden();
});
test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('inspect the warning and tap to supply', async ({ page }, info) => {
    // Keep the top of the sign within the phone camera boom's pitch range.
    await spawn(page, 7.2);
    await aim(page, 'warning');
    const card = page.getByTestId('machine-glance');
    await expect(card).toContainText('Need 2 Regolith');
    await page.screenshot({ path: info.outputPath('lamp-phone.png') });
    await card.getByRole('button', { name: 'Show details' }).tap();
    await expect(card).toContainText('Batches left');
    await page.screenshot({ path: info.outputPath('lamp-details.png') });
    await card.getByRole('button', { name: 'Hide details' }).tap();
    await expect(card.locator('.stats')).toBeHidden();
    await page.getByRole('button', { name: 'Load 2 Regolith' }).tap();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const { p, id } = (window as any).bench;
          return p.data.units[id].stock.regolith;
        })
      )
      .toBe(3);
  });
});
