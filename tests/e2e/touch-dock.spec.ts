import { test, expect } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 674 } });

test('phone navigation collapses to a map/menu handle and retains eight reachable shortcuts', async ({
  page,
}, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const handle = page.locator('.touch-hud-handle');
  const dock = page.getByRole('navigation', { name: 'Touch shortcuts' });
  for (const [width, height] of [
    [390, 674],
    [320, 568],
    [568, 320],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(dock).toHaveCount(0);
    await expect(handle.getByRole('button')).toHaveCount(2);
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await expect(dock.getByRole('button')).toHaveCount(8);
    for (const r of await dock
      .getByRole('button')
      .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()))) {
      expect(r.width).toBeGreaterThanOrEqual(44);
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(width);
      expect(r.bottom).toBeLessThan(height);
    }
    await expect
      .poll(() => page.evaluate(() => (window.miniMap as any)?.advancedTexture.idealWidth))
      .toBe(width);
    await expect(page.getByRole('button', { name: 'Jump', exact: true })).toBeInViewport();
    await expect(page.getByLabel('Movement joystick')).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`navigation-${width}.png`) });
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  }
});
