import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true });

test('tablet settings can be changed, closed and reopened after reload', async ({ page }) => {
  await page.goto('./');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const high = page.getByRole('radio', { name: 'High' });
  const detail = page.getByRole('checkbox', { name: /Supersampling/ });
  await settings.tap();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeInViewport();
  await high.tap();
  await detail.tap();
  await page.getByRole('button', { name: 'Machine controls' }).tap();
  await page.getByRole('button', { name: 'Done' }).tap();
  await page.getByRole('button', { name: 'Back to main menu' }).tap();
  await expect(settings).toBeVisible();
  await page.reload();
  await page.setViewportSize({ width: 834, height: 1194 });
  await settings.tap();
  await expect(high).toBeChecked();
  await expect(detail).toBeChecked();
  await expect(page.getByRole('button', { name: 'Back to main menu' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
});
