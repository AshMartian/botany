import { test, expect, type Page } from '@playwright/test';

async function arrive(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      model = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore(),
      inv = (await import(ip)).useInventoryStore(),
      { productionItem } = await import(model);
    const w = window as any,
      debug = w.__GAME_DEBUG__;
    const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
    head.rotation.x = navigator.maxTouchPoints ? 0.32 : 0.37;
    head.rotation.y = 0;
    const id = debug.placeBuildingNearPlayer('replicator_01', -0.5, 5),
      far = debug.placeBuildingNearPlayer('replicator_01', 14, 0.5),
      solar = debug.placeBuildingNearPlayer('solar_array_01', -10, -4);
    await b.saveIrrigation([id, far, solar]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      for (const key of [id, far])
        production.units[key] = {
          stock: { regolith: 1 },
          recipeId: 'refine_iron',
          batches: 1,
          progress: 0,
        };
      return '';
    });
    if (!ok) throw Error(p.message);
    await inv.addItem(inv.currentPlayerId, productionItem('regolith', 6));
    w.walk = {
      foot: w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_')),
      head,
      id,
      far,
      p,
      m,
      inv,
      stock: () => [
        p.data.units[id].stock.regolith,
        p.data.units[far].stock.regolith,
        inv.items
          .filter((i: any) => i.id === 'regolith')
          .reduce((n: number, i: any) => n + i.quantity, 0),
      ],
    };
  });
  await page.locator('#canvas').focus();
}

test('aim, load the actual shortage, look away and open the same machine', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await arrive(page);
  const card = page.getByTestId('machine-glance');
  const stock = () => page.evaluate(() => (window as any).walk.stock());
  const before = await stock();
  await expect(card).toContainText('Need 2 Regolith');
  await expect(card).toContainText('Load 2 Regolith');
  await page.screenshot({ path: info.outputPath('walking-blocked.png') });
  // The empty space between the upper arm and work surface is still part of Terr-B.
  await page.evaluate(() => {
    (window as any).walk.head.rotation.x = 0.2;
  });
  await expect
    .poll(() => page.evaluate(() => Math.abs((window as any).scene.activeCamera.rotation.x - 0.2)))
    .toBeLessThan(0.005);
  await expect(card).toContainText('Load 2 Regolith');
  await page.evaluate(() => {
    // Aim at the lower quarter of the distant model, allowing for different terrain heights.
    const w = window as any,
      { head, foot, far } = w.walk;
    const boxes = w.scene.meshes
      .filter((m: any) => m.metadata?.buildingId === far && m.getTotalVertices())
      .map((m: any) => m.getBoundingInfo().boundingBox);
    const bottom = Math.min(...boxes.map((b: any) => b.minimumWorld.y)),
      top = Math.max(...boxes.map((b: any) => b.maximumWorld.y));
    head.rotation.x = Math.atan2(head.position.y - 0.2 - (bottom + (top - bottom) * 0.25), 14);
    foot.rotation.y = Math.PI / 2;
  });
  await expect(card).toContainText('Move closer');
  await page.keyboard.press('KeyE');
  await page.keyboard.press('KeyF');
  expect(await stock()).toEqual(before);
  await expect(card).toContainText('Move closer');
  await page.evaluate(() => {
    (window as any).walk.foot.rotation.y = -Math.PI / 2;
  });
  await expect(card).toBeHidden();
  await page.keyboard.press('KeyE');
  expect(await stock()).toEqual(before);
  await page.evaluate(() => {
    (window as any).walk.head.rotation.x = 0.37;
    (window as any).walk.foot.rotation.y = 0;
  });
  await expect(card).toContainText('Load 2 Regolith');
  await page.keyboard.press('KeyE');
  await expect(card).toHaveAttribute('data-state', 'running');
  expect(await stock()).toEqual([3, 1, before[2] - 2]);
  await expect
    .poll(() => card.locator('progress').evaluate((p: HTMLProgressElement) => p.value))
    .toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('walking-running.png') });
  await expect(card).toContainText('Take 1 Iron', { timeout: 45000 });
  await page.keyboard.press('KeyE');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { p, id, inv } = (window as any).walk;
        return [p.data.units[id].stock.iron, inv.getItemById('iron')?.quantity];
      })
    )
    .toEqual([0, 1]);
  await page.waitForTimeout(650);
  await page.keyboard.press('KeyF');
  await expect(card).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { m, id } = (window as any).walk;
        return m.isOpen && m.activeBuildingId === id;
      })
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('enable and supply without opening a console', async ({ page }, info) => {
    await arrive(page);
    const card = page.getByTestId('machine-glance');
    await expect(card).toContainText('Need 2 Regolith');
    await page.evaluate(() => {
      const { id, m } = (window as any).walk;
      m.toggleMachineEnabled(id);
    });
    await expect(card).toContainText('Standby');
    const action = page.locator('.touch-interact').filter({ hasText: 'Enable' });
    await action.tap();
    await expect(card).toContainText('Need 2 Regolith');
    await page.screenshot({ path: info.outputPath('walking-touch.png') });
    const load = page.locator('.touch-interact').filter({ hasText: 'Load 2 Regolith' });
    await expect
      .poll(() => load.evaluate((b) => b.getBoundingClientRect().height))
      .toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(750);
    await load.tap();
    await expect(card).toHaveAttribute('data-state', 'running');
    expect(await page.evaluate(() => (window as any).walk.m.isOpen)).toBe(false);
  });
});
