import { test, expect } from '@playwright/test';
import { chooseStructure, surfaceClick } from './helpers/construction';
test.use({ viewport: { width: 1280, height: 820 } });
test('preview and place a two-tone tower, restore its paints on reload', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  const launch = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.goto('/?quality=low');
  await launch();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore();
    const { productionItem } = await import(mp);
    for (const [id, n] of Object.entries({ iron: 24, wire: 20, regolith: 65, power_core: 4 })) {
      if ((await inventory.addItem(inventory.currentPlayerId, productionItem(id, n))) !== n)
        throw Error(id);
    }
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const ui = page.getByTestId('world-build-view');
  await chooseStructure(page, 'residential_tower_01');
  await ui.getByRole('button', { name: 'Design floors' }).click();
  const dialog = page.getByRole('dialog', { name: 'Tower floor plan' });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  await button('Tower colors').click();
  await button('Cladding · Jade').click();
  await button('Frame · Iris').click();
  await button('Undo').click();
  await expect(button('Frame · Original')).toHaveAttribute('aria-pressed', 'true');
  await button('Redo').click();
  await expect(button('Frame · Iris')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.model canvas')).toHaveAttribute('data-preview', 'ready');
  await page.screenshot({ path: info.outputPath('paints.png') });
  await button('Interiors').click();
  const first = dialog.getByTestId('interior-plan').locator('[data-item="0"]');
  await first.click();
  const coral = dialog.getByRole('button', { name: / · Coral$/ });
  await coral.click();
  await expect(coral).toHaveAttribute('aria-pressed', 'true');
  await expect(first.locator('g').first()).toHaveAttribute('fill', '#e9635a');
  await page.screenshot({ path: info.outputPath('furniture.png') });
  await button('Use floor plan →').click();
  await surfaceClick(page, 298, 410);
  await ui.getByTestId('world-place').click();
  await expect(ui.locator('[data-pin]')).toHaveCount(1);
  async function read() {
    return page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts';
      const b = (await import(bp)).useBuildingStore().placedBuildings[0];
      if (!b) return;
      const root = window.scene.getTransformNodeByName('placed_' + b.id + '_root');
      return {
        settings: b.floorPlan.settings,
        furniture: b.floorPlan.interiors?.[0]?.items[0]?.settings,
        paint: root
          ?.getChildMeshes()
          .filter((m) => m.material?.name.includes('_custom_'))
          .map((m) => m.material?.name),
      };
    });
  }
  for (let i = 0; i < 2; i++) {
    if (i) {
      await page.reload();
      await launch();
    }
    await expect
      .poll(read)
      .toMatchObject({
        settings: { color: 'jade', frame: 'iris' },
        furniture: { color: 'coral' },
        paint: expect.arrayContaining([
          expect.stringContaining('_porcelain_custom_'),
          expect.stringContaining('_graphite_custom_'),
        ]),
      });
  }
  expect(errors).toEqual([]);
});
