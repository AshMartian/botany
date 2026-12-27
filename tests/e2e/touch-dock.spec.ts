import { test, expect } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 674 } });

test('phone dock stays in one row, clears the avatar and leaves room for a survey', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await page.locator('.play .button').first().tap();
  const dock = page.getByRole('navigation', { name: 'Touch shortcuts' });
  const scan = dock.getByRole('button', { name: 'Ice survey' });
  const readout = page.getByTestId('field-survey').locator('.readout');
  await expect(scan).toBeVisible({ timeout: 60_000 });
  const buttons = dock.getByRole('button');
  await expect(buttons).toHaveCount(7);
  for (const [width, height] of [
    [390, 674],
    [320, 568],
    [568, 320],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    const rects = await buttons.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().toJSON())
    );
    for (const r of rects) {
      expect(r.width).toBeGreaterThanOrEqual(44);
      expect(r.height).toBeGreaterThanOrEqual(44);
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(width);
      expect(r.top).toBe(rects[0].top);
    }
    await expect
      .poll(() => page.evaluate(() => (window.miniMap as any)?.advancedTexture.idealWidth))
      .toBe(width);
    await expect(page.getByRole('button', { name: 'Jump', exact: true })).toBeInViewport();
    await expect(page.getByLabel('Movement joystick')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('dock-' + width + '.png') });
    await scan.tap();
    await expect(readout).toContainText('ICE LENS');
    const box = await readout.boundingBox();
    if (!box) throw new Error('Missing survey readout');
    expect(box.y).toBeGreaterThanOrEqual(rects[0].bottom);
    expect(box.y + box.height).toBeLessThan(height / 2);
    expect(box.x + box.width).toBeLessThan(width - 84);
    await scan.tap();
    await expect(readout).not.toContainText('ICE LENS');
  }
});
