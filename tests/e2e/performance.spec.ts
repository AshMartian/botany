import { test, expect } from '@playwright/test';

test('tablet performance capture, live quality, export and atlas scopes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading;
    },
    null,
    { timeout: 120_000 }
  );
  await page.getByLabel('Open performance panel').click();
  const panel = page.getByRole('dialog', { name: 'Performance', exact: true });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('combobox')).toHaveValue('auto');
  const initial = await page.evaluate(() => ({
    scale: window.scene.getEngine().getHardwareScalingLevel(),
    shadows: window.scene.shadowsEnabled,
    chunks: window.terrainManager?.loadedChunks.size,
  }));
  expect(initial.scale).toBe(1.5);
  expect(initial.shadows).toBe(false);
  await panel.getByRole('button', { name: 'Start capture', exact: true }).click();
  await panel.getByLabel('Close performance panel').click();
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).summary.samples), {
      timeout: 30_000,
    })
    .toBeGreaterThan(5);
  await page.getByLabel('Open performance panel').click();
  await panel.getByRole('combobox').selectOption('high');
  await expect
    .poll(() => page.evaluate(() => window.scene.getEngine().getHardwareScalingLevel()))
    .toBe(1);
  await panel.getByRole('combobox').selectOption('low');
  await expect
    .poll(() => page.evaluate(() => window.scene.getEngine().getHardwareScalingLevel()))
    .toBe(1.5);
  await panel.getByLabel('Close performance panel').click();
  await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).scope))
    .toBe('globe');
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).summary.samples))
    .toBeGreaterThan(2);
  await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).scope))
    .toBe('survey');
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).summary.samples))
    .toBeGreaterThan(2);
  await page.getByRole('button', { name: /Return.*M \/ Esc/ }).click();
  await page.getByLabel('Open performance panel').click();
  await expect
    .poll(() => page.evaluate(() => window.__GAME_PERF__!.snapshot(true).summary.samples))
    .toBeGreaterThan(0);
  await panel.getByRole('button', { name: 'Stop capture', exact: true }).click();
  const report = (await page.evaluate(() => window.__GAME_PERF__!.report())) as any;
  expect(report.snapshot.enabled).toBe(false);
  expect(report.snapshot.scene.gpuMs === null || report.snapshot.scene.gpuMs >= 0).toBe(true);
  expect(report.scopes.globe.samples).toBeGreaterThan(2);
  expect(report.scopes.survey.samples).toBeGreaterThan(2);
  expect(Object.keys(report.snapshot.zones)).toContain('interaction.pick');
  expect(report.frames.length).toBeLessThanOrEqual(600);
  expect(JSON.stringify(report)).not.toContain('playerId');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download report' }).click();
  expect((await download).suggestedFilename()).toMatch(/^terraform-performance-.*\.json$/);
  await panel.getByText('Subsystem timings and report', { exact: true }).click();
  await panel.getByRole('button', { name: 'Show report text' }).click();
  await expect(panel.getByLabel('Performance report JSON')).toHaveValue(/schemaVersion/);
  await page.screenshot({ path: 'docs/performance/tablet-panel.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate((element) => element.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'docs/performance/phone-panel.png' });
  expect(errors).toEqual([]);
});
