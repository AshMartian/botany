import { savedGameRecord } from './helpers/savedGame';
import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 674 } });

test('inspect a shift then enter the saved mission without importing demo residents', async ({
  page,
}, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const key = 'terraform-colony-v1';
  const original = JSON.stringify({ xp: 37, settlers: 0 });
  await page.addInitScript(([key, save]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, save);
  }, [key, original]);
  await page.goto('/');
  await page.screenshot({ path: info.outputPath('home.png') });
  await page.getByRole('link', { name: /Explore the habitat/ }).tap();
  await expect(page.getByRole('heading', { name: /Shift watch/ })).toBeVisible();
  await page.getByRole('button', { name: 'Crew log' }).tap();
  await expect(page.locator('aside summary')).toHaveCount(2);
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), key)).toBe(original);
  await page.screenshot({ path: info.outputPath('crew.png') });
  await page.getByRole('link', { name: /play mission/i }).tap();
  await expect(page.getByRole('button', { name: 'Open navigation', exact: true })).toBeVisible({
    timeout: 60000,
  });
  await expect(page.locator('#loading_overlay')).toBeHidden({ timeout: 60000 });
  await expect(page).toHaveURL(/\/$/);
  await expect
    .poll(() => savedGameRecord(page, key))
    .toMatchObject({ xp: 37, settlers: 0 });
  await page.screenshot({ path: info.outputPath('mission.png') });
  expect(errors).toEqual([]);
});
