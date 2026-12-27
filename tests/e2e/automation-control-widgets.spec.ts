import { test, expect } from '@playwright/test';
import { chooseOption } from './helpers/selection';
for (const width of [320, 390, 1280])
  test(`icon pickers and quantity shortcuts stay usable at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?quality=low');
    await page.evaluate(async () => {
      const path = '/tests/e2e/fixtures/automation-controls.ts';
      (await import(path)).mount();
    });
    const trigger = page.getByRole('combobox', { name: 'Resource', exact: true });
    await expect(trigger.locator('[data-item-id="iron_ore"]')).toBeVisible();
    await chooseOption(trigger, '1');
    await expect(trigger).toContainText('Silica Ore');
    for (const n of [5, 10, 100])
      await page.getByRole('button', { name: `Increase Quantity by ${n}`, exact: true }).click();
    await expect(page.getByRole('spinbutton', { name: 'Quantity' })).toHaveValue('116');
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    const search = page.getByRole('searchbox', { name: 'Search Resource' });
    await expect(search).toBeFocused();
    await search.fill('Precision component 2');
    await expect(
      page.getByRole('option', { name: /Precision component 2 Unlocks/ })
    ).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await expect(trigger).toContainText('Precision component 20');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Decrease Quantity by 1' })).toBeFocused();
    await page.getByRole('button', { name: 'Save order', exact: true }).click();
    await expect(page.getByLabel('Saved order')).toHaveText('20:116');
    const low = page.getByRole('combobox', { name: 'Low picker' });
    await low.scrollIntoViewIfNeeded();
    await low.click();
    const popup = page.locator('.icon-select-popup');
    await expect(popup).toBeVisible();
    const rect = await popup.boundingBox();
    expect(rect).not.toBeNull();
    if (rect) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(width);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.height).toBeLessThanOrEqual(820);
    }
    await page.screenshot({ path: info.outputPath(`picker-${width}.png`) });
    await page.keyboard.press('Escape');
    await expect(low).toBeFocused();
    expect(
      await page
        .locator('#automation-controls-fixture')
        .evaluate((el) => el.scrollWidth <= el.clientWidth)
    ).toBe(true);
    const tooSmall = await page.locator('#automation-controls-fixture button:visible').evaluateAll(
      (els) =>
        els.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.height < 44 || r.width < 44;
        }).length
    );
    expect(tooSmall).toBe(0);
    expect(errors).toEqual([]);
  });
