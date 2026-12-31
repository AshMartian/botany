import { expect, test, type Page } from '@playwright/test';
import { fundDesign } from './helpers/construction';

async function open(page: Page, touch = false) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await fundDesign(page, 'replicator_01');
  if (touch) {
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  } else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('b');
  }
  await expect(page.getByTestId('world-build-view')).toHaveAttribute('data-camera', 'drone');
  await expect(page.getByTestId('structure-market')).toBeVisible();
}
async function stock(page: Page) {
  return page.evaluate(async () => {
    const buildingPath = '/src/stores/buildingStore.ts',
      inventoryPath = '/src/stores/inventoryStore.ts';
    const buildings = (await import(buildingPath)).useBuildingStore();
    const inventory = (await import(inventoryPath)).useInventoryStore();
    return {
      sites: buildings.placedBuildings.length,
      pack: inventory.items.map(({ id, quantity }: { id: string; quantity: number }) => [
        id,
        quantity,
      ]),
    };
  });
}
async function assertPreview(page: Page, id: string) {
  await expect(page.getByTestId('structure-market')).toBeHidden();
  await expect(page.getByTestId('selected-structure')).toHaveAttribute('data-blueprint-id', id);
  await expect(page.getByTestId('world-footprint')).toBeVisible();
}
test('drag a structure onto the terrain or cancel without spending materials', async ({ page }) => {
  await open(page);
  const before = await stock(page);
  const market = page.getByTestId('structure-market');
  const drag = async (id: string) => {
    const card = market.getByTestId('blueprint-' + id);
    await card.hover({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId('blueprint-cost')).toHaveAttribute('data-blueprint-id', id);
    await page.mouse.down();
    await page.mouse.move(360, 370, { steps: 5 });
    await expect(card).toHaveClass(/carrying/);
    await expect(page.getByTestId('world-footprint')).toBeVisible();
  };
  await drag('replicator_01');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(market).toBeVisible();
  await expect(page.getByTestId('world-footprint')).toBeHidden();
  for (const id of ['industrial_factory_01', 'replicator_01']) {
    await drag(id);
    await page.mouse.up();
    await assertPreview(page, id);
    expect(await stock(page)).toEqual(before);
    await page.getByTestId('back-to-market').click();
  }
  await market.getByTestId('blueprint-industrial_factory_01').hover();
  await expect(page.getByRole('button', { name: /^(Plan|Preview) in 3D$/ })).toHaveCount(0);
  await market.getByTestId('build-blueprint-industrial_factory_01').click();
  await assertPreview(page, 'industrial_factory_01');
  expect(await stock(page)).toEqual(before);
});
test.describe('touch catalog', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('landscape catalogs keep details and filters reachable beside the terrain', async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 906, height: 568 });
    await open(page, true);
    const market = page.getByTestId('structure-market');
    const quote = page.getByTestId('blueprint-cost');
    const rack = market.locator('.rack');
    const factory = market.getByTestId('blueprint-industrial_factory_01');
    for (const [width, height] of [
      [906, 568],
      [844, 390],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(async () => (await market.boundingBox())?.x)
        .toBeGreaterThan(width / 2 - 10);
      await expect.poll(async () => rack.evaluate((el) => el.clientHeight)).toBeGreaterThan(90);
      const filter = market.getByRole('button', { name: 'Structure filters' });
      if (await filter.isVisible()) await filter.tap();
      await market.getByRole('button', { name: 'Filter by Terrain' }).tap();
      await expect(factory).toBeHidden();
      if (await filter.isVisible()) await market.getByRole('button', { name: 'Show all' }).tap();
      else await market.getByRole('button', { name: 'Filter by All' }).tap();
      await factory.scrollIntoViewIfNeeded();
      const box = await factory.boundingBox();
      if (!box) throw Error('No visible factory');
      await page.touchscreen.tap(box.x + 8, box.y + 8);
      await expect(quote).toHaveAttribute('data-blueprint-id', 'industrial_factory_01');
      await expect(quote.getByRole('button', { name: /^(Plan|Preview) in 3D$/ })).toHaveCount(0);
      await market.getByTestId('build-blueprint-industrial_factory_01').tap({ trial: true });
      const firstMaterial = quote.locator('.bill > button').first();
      await expect(firstMaterial).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          firstMaterial.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            );
          })
        )
        .toBe(true);
      await page
        .getByRole('button', { name: 'Close Industrial Factory', exact: true })
        .tap({ trial: true });
      await page.screenshot({ path: info.outputPath('market-' + width + '.png') });
      await quote.getByRole('button', { name: 'How to supply' }).tap();
      await expect(quote).toContainText('Power Core');
      await expect
        .poll(() => quote.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await page.getByRole('button', { name: 'Close Industrial Factory', exact: true }).tap();
      await market.getByTestId('blueprint-replicator_01').tap({ position: { x: 8, y: 8 } });
      await expect(quote).toHaveAttribute('data-blueprint-id', 'replicator_01');
      await expect(market.getByTestId('build-blueprint-replicator_01')).toBeInViewport();
      await market.getByTestId('build-blueprint-replicator_01').tap({ trial: true });
      expect(await quote.evaluate((el) => el.scrollTop)).toEqual(0);
      await page.getByRole('button', { name: 'Close Replicator', exact: true }).tap();
    }
  });
  test('drag a design using the grip over the collapsed touch catalog', async ({ page }) => {
    await open(page, true);
    const before = await stock(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
      });
    for (const [id, width, height] of [
      ['replicator_01', 390, 844],
      ['industrial_factory_01', 390, 844],
      ['replicator_01', 844, 390],
      ['industrial_factory_01', 906, 568],
    ] as const) {
      await page.setViewportSize({ width, height });
      const card = page.getByTestId('blueprint-' + id);
      await card.scrollIntoViewIfNeeded();
      const grip = card.locator('.handle');
      const box = await grip.boundingBox();
      if (!box) throw Error('Missing grip');
      await touch('touchStart', box.x + box.width / 2, box.y + box.height / 2);
      const y = Math.min(285, height / 2);
      await touch('touchMove', 175, y);
      await expect(card).toHaveClass(/carrying/);
      await expect(page.locator('.market-frame')).toHaveCSS('opacity', '0');
      await touch('touchMove', 195, y + 25);
      await expect(page.getByTestId('world-footprint')).toBeVisible();
      await touch('touchEnd');
      await assertPreview(page, id);
      expect(await stock(page)).toEqual(before);
      await page.getByTestId('back-to-market').tap();
    }
  });
});
