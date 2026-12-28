import { expect, test, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
}

async function expectBelowMap(page: Page) {
  await expect
    .poll(() =>
      page.locator('.gameplay-action-dock').evaluate((el) => {
        const panel = el.getBoundingClientRect();
        const style = getComputedStyle(document.body);
        const bottom = parseFloat(style.getPropertyValue('--minimap-bottom'));
        const right = innerWidth - parseFloat(style.getPropertyValue('--minimap-right'));
        const thumbs = document.querySelector('.touch-actions')?.getBoundingClientRect();
        if (
          innerHeight > innerWidth &&
          thumbs?.height &&
          document.querySelector('.gameplay-action-dock.portrait-actions')
        )
          return Math.abs(panel.bottom - thumbs.top + 8) < 3;
        return (
          panel.left > innerWidth / 2 &&
          Math.abs(panel.right - right) < 3 &&
          Math.abs(panel.top - bottom - 8) < 3
        );
      })
    )
    .toBe(true);
}

test('a paid auger follows hotbar selection, shares the cursor and leaves walking active', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await start(page);
  const panel = page.getByRole('complementary', { name: 'Tool settings' });
  await expect(panel).toHaveCount(0);
  const purchase = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 5, 5);
    for (const [id, amount] of Object.entries({ iron: 3, silicon: 1, wire: 1 })) {
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id, amount));
    }
    const result = await stores.get('building').craftRecipe('craft_auger');
    return { result, stock: inv.items.map((i: { id: string }) => i.id) };
  });
  expect(purchase.result).toMatchObject({ success: true });
  expect(purchase.stock).toEqual(['auger']);
  await expect(panel).toHaveCount(0);
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyI');
  await expect(page.locator('.inventory-panel')).toBeVisible();
  await page.locator('.inventory-slot img[alt="Field Auger"]').click();
  await page.locator('.gear-action button').click();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Escape');
  const radius = panel.getByRole('slider');
  await expect(panel.getByText('Q · Show cursor')).toBeVisible();
  await page.keyboard.press('KeyQ');
  await expect(panel.getByText('Q · Show cursor')).toBeHidden();
  await expectBelowMap(page);
  await radius.click({ position: { x: 30, y: 10 } });
  const value = await radius.inputValue();
  expect(Number(value)).toBeLessThan(1.5);
  await page.keyboard.down('KeyW');
  await expect
    .poll(() => page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState().front))
    .toBeTruthy();
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyQ');
  await expect(radius).toBeHidden();
  await panel.getByRole('button').click();
  await expect(radius).toHaveValue(value);
  await page.keyboard.press('Digit2');
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Digit1');
  await expect(radius).toHaveValue(value);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).scene.getMeshByName('Terr-A chassis').metadata.frame.gear.hand
      )
    )
    .toEqual('auger');
  await page.keyboard.press('KeyT');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('#terr-a-bevel')).toBeVisible();
  await page.screenshot({ path: info.outputPath('equipped.png') });
  expect(errors).toEqual([]);
});

test.describe('touch tool controls', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  test('tap to change mode without touching the joystick or covering the survey', async ({
    page,
  }) => {
    await start(page);
    await page.evaluate(async () => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const inv = stores.get('inventory');
      stores.get('colony').scan = true;
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'));
      await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
    });
    const panel = page.locator('.tool-overlay');
    await panel.locator('.tool-title').tap();
    for (const [width, height, mode] of [
      [390, 844, 'Smooth'],
      [844, 390, 'Raise'],
      [1024, 768, 'Flatten'],
    ] as const) {
      await page.setViewportSize({ width, height });
      const button = panel.getByRole('button', { name: mode, exact: true });
      await button.tap();
      await expectBelowMap(page);
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await expect
        .poll(() =>
          page.locator('.gameplay-action-dock').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [
              ...document.querySelectorAll(
                '.readout,.guidance-hud,.touch-actions,#controller_box_move,.touch-dock,.hotbar-container'
              ),
            ].some((other) => {
              const a = other.getBoundingClientRect();
              return (
                a.height > 0 &&
                r.left < a.right &&
                a.left < r.right &&
                r.bottom > a.top &&
                a.bottom > r.top
              );
            });
          })
        )
        .toBe(false);
    }
  });
});
