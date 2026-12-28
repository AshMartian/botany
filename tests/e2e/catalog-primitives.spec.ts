import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
test('grid and anchored popover retain geometry, scrolling, Escape and focus', async ({
  page,
}, info) => {
  await page.goto('/tests/fixtures/catalog-primitives.html');
  const tiles = page.locator('[data-catalog-tile]');
  await expect(tiles).toHaveCount(12);
  if (page.viewportSize()!.width === 320) {
    const widths = await tiles.evaluateAll((els) =>
      els.slice(0, 3).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width };
      })
    );
    expect(new Set(widths.map((r) => r.y)).size).toBe(1);
    for (const r of widths) {
      expect(r.w).toBeGreaterThanOrEqual(90);
      expect(r.w).toBeLessThanOrEqual(100);
    }
  }
  const records: any[] = [];
  async function geometry(label: string) {
    const panel = page.getByRole('dialog', { name: 'Catalog details' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(8);
    expect(box!.y).toBeGreaterThanOrEqual(8);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width - 8 + 0.01);
    expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height - 8 + 0.01);
    const close = panel.getByRole('button', { name: 'Close Catalog details' }),
      r = await close.boundingBox();
    expect(r!.width).toBeGreaterThanOrEqual(44);
    expect(r!.height).toBeGreaterThanOrEqual(44);
    expect(await close.locator('svg').evaluate((el) => el.getBoundingClientRect().width)).toBe(16);
    records.push({ label, ...box, placement: await panel.getAttribute('data-placement') });
    return panel;
  }
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    await page.locator('.' + corner).click();
    await geometry(corner);
    await page.keyboard.press('Escape');
    await expect(page.locator('.' + corner)).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.locator('.center').evaluate((el) => ((el as HTMLElement).style.zIndex = '2'));
  await page.getByRole('button', { name: 'Tall details' }).click();
  const panel = await geometry('Tall');
  const body = panel.locator('.catalog-popover-body');
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  if (page.viewportSize()!.width === 1280)
    expect(await panel.getAttribute('data-placement')).toBe('right');
  await panel.getByRole('button', { name: 'Craft selected' }).scrollIntoViewIfNeeded();
  await expect(panel.getByRole('button', { name: 'Close Catalog details' })).toBeInViewport();
  await geometry('Tall body scrolled');
  await page.screenshot({ path: info.outputPath('popover.png') });
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => (window as any).catalogFixture.parentEscapes)).toBe(0);
  // Reposition follows actual nested page scroll, not an initial fixed pixel snapshot.
  await tiles.nth(3).click();
  const before = await geometry('before scroll');
  const old = (await before.boundingBox())!.y;
  await page.evaluate(() => window.scrollBy(0, 40));
  await expect.poll(async () => (await page.getByRole('dialog').boundingBox())!.y).not.toBe(old);
  await geometry('after scroll');
  await page.setViewportSize({ width: 320, height: 390 });
  await expect
    .poll(async () => (await page.getByRole('dialog').boundingBox())!.width)
    .toBeLessThanOrEqual(304);
  await geometry('after live resize');
  writeFileSync(info.outputPath('geometry.json'), JSON.stringify(records, null, 2));
});
