import { test, expect } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 920, height: 576 } });

test('tablet switches between touch and hardware without losing the look gesture', async ({
  page,
}) => {
  test.setTimeout(100_000);
  await page.goto('/');
  await page.getByRole('button', { name: /^play\s*↗$/i }).tap();
  const stick = page.getByLabel('Movement joystick');
  const jump = page.getByRole('button', { name: 'Jump', exact: true });
  const look = page.getByLabel('Drag to look around');
  await expect(stick).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('w');
  await expect(stick).toBeHidden();
  await expect(jump).toBeHidden();
  await expect(look).toBeVisible();
  await page.touchscreen.tap(470, 290);
  await expect(stick).toBeVisible();
  await expect(jump).toBeVisible();
  await page.mouse.move(470, 200);
  await page.mouse.down();
  await page.mouse.move(470, 445, { steps: 5 });
  await page.mouse.up();
  await expect(stick).toBeHidden();
  await expect(page.locator('.touch-actions')).toBeHidden();
  await expect(page.locator('.crosshair-tooltip')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Open mission menu' })).toBeVisible();
  await page.touchscreen.tap(470, 290);
  await expect(stick).toBeVisible();
  await expect(jump).toBeVisible();
});
