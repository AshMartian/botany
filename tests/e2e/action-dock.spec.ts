import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
test('portrait tools flow above thumb actions while landscape follows the map', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inventory = stores.get('inventory');
    for (const id of ['shovel', 'auger', 'scanner']) {
      await inventory.addItem(inventory.currentPlayerId, inventory.createItemFromId(id));
    }
    await inventory.equipItem(inventory.currentPlayerId, inventory.getItemById('shovel').stackId);
    w.hudCheck = { inventory, stores };
    // Hold a representative two-action target steady while measuring responsive layout.
    // Normal target picking and activation are covered by tap-navigation and survey-tools.
    w.scene.onAfterRenderObservable.add(() =>
      stores.get('player').publishInteractions([
        { key: 'F', text: 'Open build menu', icon: 'console', priority: 999 },
        {
          key: 'E',
          text: 'Deposit from pack',
          detail: 'Finishing build',
          icon: 'transfer',
          priority: 999,
        },
      ])
    );
  });
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 375, height: 667 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', { name: 'Deposit from pack' })).toBeAttached();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const tool = document.querySelector('.tool-overlay')!;
          const actions = document.querySelector('.crosshair-tooltip')!;
          const dock = document.querySelector('.gameplay-action-dock')!;
          const t = tool.getBoundingClientRect(),
            a = actions.getBoundingClientRect(),
            d = dock.getBoundingClientRect();
          const menu = document.querySelector('.touch-hud-handle')!.getBoundingClientRect();
          const jump = document.querySelector('.touch-jump')!.getBoundingClientRect();
          const thumbs = document.querySelector('.touch-actions')!.getBoundingClientRect();
          const quest = document.querySelector('.guidance-hud')!.getBoundingClientRect();
          const overlaps = (r: DOMRect) =>
            d.left < r.right && d.right > r.left && d.top < r.bottom && d.bottom > r.top;
          const style = getComputedStyle(document.body);
          const mapBottom = parseFloat(style.getPropertyValue('--minimap-bottom'));
          const right = parseFloat(style.getPropertyValue('--minimap-right'));
          const map = {
            left: innerWidth - right - 72,
            right: innerWidth - right,
            top: mapBottom - 72,
            bottom: mapBottom,
          };
          const app = (window as any).hudCheck.stores.get('app');
          const mapMeetsMenu =
            app.miniMapExpanded &&
            map.left < menu.right &&
            map.right > menu.left &&
            map.top < menu.bottom &&
            map.bottom > menu.top;
          return {
            sameParent: tool.parentElement === actions.parentElement,
            flowing: a.top >= t.bottom + 6,
            inside: d.right <= innerWidth && d.left >= 0 && d.bottom <= innerHeight - 80,
            anchored:
              innerHeight > innerWidth
                ? Math.abs(thumbs.top - d.bottom - 8) < 1.5
                : d.top >= mapBottom + 6,
            mapMeetsMenu,
            clearThumb: !overlaps(jump),
            clearQuest: !overlaps(quest),
            compactHandle: menu.width <= 156 && menu.height >= 44 && menu.height <= 52,
          };
        })
      )
      .toEqual({
        sameParent: true,
        flowing: true,
        inside: true,
        anchored: true,
        mapMeetsMenu: false,
        clearThumb: true,
        clearQuest: true,
        compactHandle: true,
      });
    await page.getByRole('button', { name: 'Deposit from pack' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Deposit from pack' })).toBeInViewport();
    await page.screenshot({
      path: info.outputPath(`shovel-${viewport.width}x${viewport.height}.png`),
    });
    await page.getByRole('button', { name: /Survey Shovel/ }).scrollIntoViewIfNeeded();
  }
  await page.setViewportSize({ width: 390, height: 667 });
  for (const id of ['auger', 'scanner']) {
    await page.evaluate(async (id) => {
      const i = (window as any).hudCheck.inventory;
      await i.equipItem(i.currentPlayerId, i.getItemById(id).stackId);
    }, id);
    await page.getByRole('button', { name: 'Deposit from pack' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Deposit from pack' })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`${id}-390x667.png`) });
  }
  expect(errors).toEqual([]);
});
