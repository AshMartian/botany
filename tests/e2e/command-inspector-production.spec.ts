import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const output = path.resolve('test-results/command-inspector');
async function inspect(page: Page) {
  fs.mkdirSync(output, { recursive: true });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const state = (window as any).__GAME_DEBUG__?.getState();
    return state?.isPlayerSpawned && !state.isWorldLoading;
  });
  await page.evaluate(() => {
    const debug = (window as any).__GAME_DEBUG__;
    const id = debug.placeBuildingNearPlayer('replicator_01', -6, 9);
    debug.openMachineMenu(id, 'replicator_01');
  });
  await page.getByTestId('world-from-machine').click();
  await expect(page.getByTestId('production-flow')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByTestId('production-flow')
        .locator('img')
        .evaluateAll((nodes) => nodes.every((node) => (node as HTMLImageElement).naturalWidth > 0))
    )
    .toBe(true);
}

test('built desktop inspector renders item assets and restores the player camera', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await inspect(page);
  const panel = page.getByTestId('command-panel'),
    box = await panel.boundingBox();
  expect(box!.x).toBeGreaterThan(800);
  expect(box!.width).toBeLessThanOrEqual(400);
  const orbitLines = await page
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Orbit', exact: true })
    .evaluate((button) => {
      const text = [...button.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() === 'Orbit'
      );
      if (!text) return 0;
      const range = document.createRange();
      range.selectNode(text);
      return range.getClientRects().length;
    });
  expect(orbitLines).toBe(1);
  await panel.getByRole('button', { name: 'Station information', exact: true }).focus();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  await panel.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.screenshot({ path: path.join(output, 'production-desktop.png') });
  await page
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Done', exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.scene.activeCamera?.name))
    .not.toBe('construction-view');
  expect(errors).toEqual([]);
});

test.describe('built touch inspector', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('expands the command dock and keeps its tooltip and pause control usable', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await inspect(page);
    const panel = page.getByTestId('command-panel');
    expect((await panel.boundingBox())!.y).toBeGreaterThan(300);
    await panel.getByRole('button', { name: 'Expand command dock', exact: true }).tap();
    await expect(page.getByTestId('production-flow')).toBeInViewport();
    await panel.getByRole('button', { name: 'Station information', exact: true }).tap();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    const pause = panel.getByRole('button', { name: 'Pause production', exact: true });
    await pause.tap();
    await expect(
      panel.getByRole('button', { name: 'Resume production', exact: true })
    ).toBeVisible();
    await panel.evaluate((element) => {
      element.scrollTop = 0;
    });
    await panel.locator('.station-heading').tap({ position: { x: 10, y: 10 } });
    await page.screenshot({ path: path.join(output, 'production-touch.png') });
    await panel.getByRole('button', { name: 'Collapse command dock', exact: true }).tap();
    await expect(
      page.getByTestId('world-build-view').getByRole('button', { name: 'Done', exact: true })
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
