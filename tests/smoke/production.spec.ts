import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('compiled app also mounts under the native Content Security Policy', async ({ page }) => {
  const { app } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
  const nativeCsp = Object.entries(app.security.csp)
    .map(([directive, sources]) => `${directive} ${sources}`)
    .join('; ');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.route('**/*', async (route) => {
    if (!route.request().isNavigationRequest()) return route.continue();
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'content-security-policy': nativeCsp },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A world worth building.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^play\s*↗$/i })).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#settings_page')).toBeVisible();
  expect(errors).toEqual([]);
});

test('compiled app loads its menu and assets, navigates and survives reload', async ({ page }) => {
  const pageErrors: string[] = [];
  const failedResources: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) failedResources.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', (request) => {
    failedResources.push(`${request.failure()?.errorText} ${request.url()}`);
  });

  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);
  await expect(page).toHaveTitle('Terraform Together');
  await expect(page.getByRole('heading', { name: 'A world worth building.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^play\s*↗$/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Explore the habitat/i })).toBeHidden();
  const scripts = await page
    .locator('script[type="module"][src]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src')));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.every((src) => src?.includes('/assets/') && !src.includes('/src/'))).toBe(true);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#settings_page')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'A world worth building.' })).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(failedResources).toEqual([]);
});

test('production menu controls fit desktop and phone widths', async ({ page }) => {
  await page.goto('/');
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeInViewport();
    const play = page.getByRole('button', { name: /^play\s*↗$/i });
    await play.scrollIntoViewIfNeeded();
    await expect(play).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width
    );
  }
});
