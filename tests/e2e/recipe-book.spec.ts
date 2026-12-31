import { test, expect, type Page } from '@playwright/test';

async function marketplace(page: Page, processor = false) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async (processor) => {
    const inv = '/src/stores/inventoryStore.ts',
      machine = '/src/models/machines/Production.ts';
    const inventory = (await import(inv)).useInventoryStore();
    const { productionItem } = await import(machine);
    const give = (id: string, n: number) =>
      inventory.addItem(inventory.currentPlayerId, productionItem(id, n));
    if (processor) {
      (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -6, 5);
      await give('water', 1);
    }
    await give('regolith', processor ? 3 : 12);
  }, processor);
  await page.locator('#canvas').focus();
  await page.keyboard.press('b');
  await expect(page.getByTestId('world-build-view')).toHaveAttribute('data-camera', 'drone');
  await expect(page.getByTestId('structure-market')).toBeVisible();
}

test('fund a pylon from raw regolith, navigate ingredient history, preview, place and persist without leaving the market', async ({
  page,
}) => {
  await marketplace(page);
  const ui = page.getByTestId('structure-market');
  const id = (s: string) => ui.getByTestId(s);
  await ui.getByRole('searchbox').fill('Power Pylon');
  await id('blueprint-power_pylon_01').hover();
  await id('supply-wire').click();
  await expect(id('book-craft')).toBeDisabled();
  await id('ingredient-iron').click();
  await id('ingredient-regolith').click();
  await expect(ui).toContainText('Surface collection');
  await page.keyboard.press('Escape');
  await expect(id('book-item')).toHaveText('Iron');
  await id('book-craft').click();
  await expect(ui.getByRole('status')).toContainText('Crafted 2x Iron');
  await id('recipe-back').click();
  await id('book-craft').click();
  await expect(ui.getByRole('status')).toContainText('Crafted 3x Wire');
  await id('book-next').click();
  await expect(id('book-item')).toHaveText('Iron');
  await id('book-craft').click();
  await expect(id('book-ready')).toContainText('Power Pylon materials ready');
  await expect(id('book-ready')).toContainText('3 Wire');
  await expect(id('recipe-book').getByText(/Gather [0-9]+ Regolith/)).toHaveCount(0);
  await expect(id('book-preview')).toHaveText('Preview Power Pylon');
  await id('book-preview').click();
  await expect(page.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'power_pylon_01'
  );
  await page.mouse.click(510, 340);
  await page.getByTestId('world-place').click();
  const pylons = () =>
    page.evaluate(async () => {
      const file = '/src/stores/buildingStore.ts';
      return (await import(file))
        .useBuildingStore()
        .placedBuildings.filter((s: { blueprintId: string }) => s.blueprintId === 'power_pylon_01')
        .length;
    });
  await expect.poll(pylons).toBe(1);
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect.poll(pylons).toBe(1);
});

test.describe('touch fabrication', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('see the fitted factory dependency, run a powered Replicator in the book and collect the output once', async ({
    page,
  }) => {
    await marketplace(page, true);
    const ui = page.getByTestId('structure-market');
    const id = (s: string) => ui.getByTestId(s);
    await id('open-recipe-book').tap();
    await ui.getByRole('searchbox').fill('assembly cell');
    await id('book-laminate_membrane').tap();
    await expect(id('book-craft')).toHaveCount(0);
    await id('machine-bill-industrial_factory_01').tap();
    await expect(id('book-item')).toHaveText('Industrial Factory');
    await id('recipe-back').tap();
    await id('ingredient-fiber_roll').tap();
    await expect(id('book-craft')).toHaveCount(0);
    const q = id('queue-replicator_01'),
      load = id('load-replicator_01'),
      collect = id('collect-replicator_01');
    await q.tap();
    await load.tap();
    await expect(load).toHaveCount(0);
    await expect(collect).toHaveText('Collect 2', { timeout: 95000 });
    await collect.tap();
    await expect(collect).toHaveCount(0);
    await expect(id('recipe-book')).toContainText('2 available');
    await id('recipe-back').tap();
    await expect(id('ingredient-fiber_roll')).toContainText('2 / 2');
    await id('recipe-back').tap();
    await expect(ui.getByRole('searchbox')).toHaveValue('assembly cell');
    await id('recipe-back').tap();
    await expect(ui.getByRole('searchbox')).toHaveValue('');
  });
});

test('combines vein ore with regolith and shows the same sofa bill in the craft drawer', async ({
  page,
}) => {
  await marketplace(page);
  await page.evaluate(async () => {
    const inv = '/src/stores/inventoryStore.ts',
      machine = '/src/models/machines/Production.ts';
    const inventory = (await import(inv)).useInventoryStore();
    await inventory.addItem(
      inventory.currentPlayerId,
      (await import(machine)).productionItem('iron_ore', 2)
    );
  });
  const market = page.getByTestId('structure-market');
  await market.getByRole('searchbox').fill('Power Pylon');
  await market.getByTestId('supply-iron').click();
  await expect(market.getByTestId('ingredient-iron_ore')).toHaveText(/2 \/ 2/);
  await market.getByTestId('book-craft').click();
  await expect(market.getByTestId('ingredient-regolith')).toHaveText(/12 \/ 3/);
  await market.getByTestId('book-craft').click();
  await expect(market.getByTestId('book-next')).toHaveText(/3 Wire/);
  await page.keyboard.press('Escape');
  await expect(market.getByTestId('supply-iron')).toContainText('2 / 2');
  await page.getByTestId('craft-guide').click();
  const drawer = page.getByTestId('build-menu-overlay');
  await drawer.getByTestId('catalog-recipes').click();
  await drawer.getByRole('searchbox').fill('couch');
  await drawer.getByTestId('decor-sofa').click();
  await expect(drawer.getByTestId('ingredient-alloy_frame')).toBeInViewport();
  await drawer.getByTestId('ingredient-fiber_roll').click();
  await expect(drawer.getByTestId('machine-bill-replicator_01')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer.getByTestId('book-item')).toHaveText('Sofa');
});
