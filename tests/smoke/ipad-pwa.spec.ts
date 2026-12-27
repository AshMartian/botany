import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true });

test('the installed game opens at the deployment root with its icon and worker', async ({
  page,
  request,
}) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: /^play\s*↗$/i })).toBeVisible();
  const home = page.url();
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifestURL = new URL(href!, home);
  const response = await request.get(manifestURL.href);
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest.display).toBe('standalone');
  for (const key of ['start_url', 'scope', 'id']) {
    expect(new URL(manifest[key], manifestURL).href).toBe(home);
  }
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
    'content',
    'yes'
  );
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  const apple = await request.get(new URL(appleIcon!, home).href);
  expect(apple.headers()['content-type']).toContain('image/png');
  const icon = await apple.body();
  expect(icon.readUInt32BE(16)).toBeGreaterThanOrEqual(180);
  expect(icon.readUInt32BE(20)).toEqual(icon.readUInt32BE(16));
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(home);
  await page.reload();
  await expect(page.getByRole('button', { name: /^play\s*↗$/i })).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(
    new URL('game-sw.js', home).href
  );
});
