import { expect, test } from '@playwright/test';
import { chooseStructure, surfaceClick } from './helpers/construction';

test.use({ viewport: { width: 1280, height: 820 }, hasTouch: true });
test('pack a paid truck, collect and place it again, then reclaim the quoted parts once', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const enter = async () => {
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await enter();
  // Seed only the initial bill and earthworks. Construction and both recoveries use player controls.
  await page.evaluate(async () => {
    const items = '/src/stores/inventoryStore.ts',
      helpers = '/src/models/machines/Production.ts';
    const pack = (await import(items)).useInventoryStore();
    const { productionItem } = await import(helpers);
    for (const [id, count] of [
      ['iron', 4],
      ['wire', 2],
      ['power_core', 1],
      ['regolith', 20],
    ])
      await pack.addItem(pack.currentPlayerId, productionItem(id, count));
  });
  const read = () =>
    page.evaluate(async () => {
      const items = '/src/stores/inventoryStore.ts',
        sites = '/src/stores/buildingStore.ts';
      const pack = (await import(items)).useInventoryStore();
      return {
        trucks: (await import(sites))
          .useBuildingStore()
          .placedBuildings.filter((s: any) => s.blueprintId === 'hauler_01'),
        balances: Object.fromEntries(pack.items.map((i: any) => [i.id, i.quantity])),
      };
    });
  const key = async (code: string) => {
    await page.locator('#canvas').focus();
    await page.keyboard.press(code);
  };
  const ui = page.getByTestId('world-build-view');
  const done = ui.getByRole('button', { name: 'Done', exact: true });
  const station = page.getByTestId('station-inspector');
  const build = async (x: number, capture = false) => {
    await surfaceClick(page, x, 410);
    await expect(ui.getByTestId('world-place')).toBeEnabled({ timeout: 7000 });
    if (capture) await page.screenshot({ path: info.outputPath('pack.jpg'), quality: 94 });
    await ui.getByTestId('world-place').click();
    await expect(station).toBeVisible();
  };
  const collect = async (id: string) => {
    await done.click();
    await expect(ui).toBeHidden();
    await key('KeyT');
    const panel = page.getByTestId('recovery-panel');
    await expect(panel.getByTestId(id)).toBeEnabled({ timeout: 7000 });
    await panel.getByTestId(id).click();
    await expect(panel).toBeHidden();
    await page.getByTestId('machine-close-button').click();
  };
  await key('KeyN');
  await chooseStructure(page, 'hauler_01');
  await build(535);
  const first = await read();
  expect(first.trucks).toHaveLength(1);
  expect(first.balances.iron).toBeUndefined();
  await page.setViewportSize({ width: 390, height: 844 });
  await station.getByTestId('machine-action-pack').tap();
  await expect(station.getByTestId('confirm-pack')).toBeEnabled();
  await station.getByTestId('confirm-pack').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('pack-touch.jpg'), quality: 94 });
  await station.getByTestId('confirm-pack').tap();
  await expect(station).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 820 });
  await collect('collect-packed');
  expect((await read()).trucks).toHaveLength(0);
  await enter();
  await key('KeyI');
  await page
    .locator('.inventory-slot.placeable-slot')
    .filter({ has: page.getByAltText(/Packed Terr-D/) })
    .click();
  await expect(page.getByTestId('inventory-place-bar')).toContainText('Packed Terr-D');
  await page.getByTestId('inventory-build-place-btn').click();
  await expect(ui).toContainText('Using 1 kit from your pack');
  await build(745, true);
  const redeployed = await read();
  expect(redeployed.trucks).toHaveLength(1);
  expect(redeployed.trucks[0].paidMaterials).toEqual(first.trucks[0].paidMaterials);
  expect(redeployed.trucks[0].globalPosition.x).not.toBeCloseTo(first.trucks[0].globalPosition.x);
  expect(Object.keys(redeployed.balances).some((id) => id.startsWith('packed:'))).toBe(false);
  await station.getByTestId('machine-action-dismantle').click();
  await expect(station.getByTestId('salvage-quote')).toContainText('2 Iron · 1 Wire');
  await station.getByTestId('confirm-salvage').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('scrap.jpg'), quality: 94 });
  await station.getByTestId('confirm-salvage').click();
  await expect(station).toBeHidden();
  await collect('collect-parts');
  await enter();
  const settled = await read();
  expect(settled.trucks).toHaveLength(0);
  expect(settled.balances).toMatchObject({ iron: 2, wire: 1 });
  expect(settled.balances.power_core).toBeUndefined();
  await key('KeyT');
  await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
  await expect(page.getByTestId('recovery-panel')).toHaveCount(0);
  expect(errors).toEqual([]);
});
