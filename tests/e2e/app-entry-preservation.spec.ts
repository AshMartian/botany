import { expect, test } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 674 } });
test('production entry loads the saved mission without demo residents or rewards', async ({ page, context, baseURL }, info) => {
  if (!baseURL) throw Error('Frozen app artifact required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  // Install before the app first reads its Pinia state; never overwrite a save.
  await context.addInitScript(({ origin }) => {
    if (location.origin === origin && localStorage.getItem('terraform-colony-v1') === null)
      localStorage.setItem('terraform-colony-v1', JSON.stringify({ xp: 37, settlers: 0 }));
  }, { origin: new URL(baseURL).origin });
  await page.goto('/?quality=low');
  await expect(page.getByRole('link', { name: /Explore the habitat/ })).toHaveCount(0);
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading;
  }, null, { timeout: 90_000 });
  await expect(page.getByRole('navigation', { name: 'Touch shortcuts' })).toBeVisible();
  await expect(page.getByTestId('tracked-quest')).toBeVisible();
  // Ordinary look input focuses gameplay without tapping a world structure.
  await page.mouse.move(230, 330);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(234, 330);
  await page.mouse.up({ button: 'right' });
  await page.keyboard.press('v');
  const console = page.getByRole('dialog', { name: 'Terr-A', exact: true });
  await expect(console).toBeVisible();
  await console.getByRole('button', { name: 'Colony', exact: true }).click();
  await expect(console.getByText('37 XP available', { exact: true })).toBeVisible();
  await expect(console.getByText(/Settlement · 0 residents/)).toBeVisible();
  await page.getByRole('button', { name: 'Close machine console' }).click();
  await page.screenshot({ path: info.outputPath('saved-mission.png') });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('terraform-colony-v1') ?? '{}'))).toMatchObject({ xp: 37, settlers: 0 });
  expect(errors).toEqual([]);
});
