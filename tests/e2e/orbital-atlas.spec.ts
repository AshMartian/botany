import { test, expect } from '@playwright/test';

test('atlas selects structures, previews flooding, saves waypoints and restores gameplay', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A world worth building.' })).toBeVisible();
  await page.screenshot({ path: 'test-results/atlas-main-menu.png' });
  // Seed through the same save database the game restores, including a planet anchor.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-buildings', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('placed-structures'))
          request.result.createObjectStore('placed-structures', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('placed-structures', 'readwrite');
      tx.objectStore('placed-structures').put({
        id: 'atlas-fixture',
        blueprintId: 'habitat_dome_01',
        position: { x: 4, y: 250, z: 4 },
        globalPosition: { x: 34, y: 250, z: 34 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'atlas-e2e',
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading && !!window.globalMap;
    },
    null,
    { timeout: 60_000 }
  );
  await page.getByRole('button', { name: 'Open orbital atlas' }).click();
  const atlas = page.getByRole('dialog', { name: 'Mars orbital atlas' });
  await expect(atlas).toBeVisible();
  await expect(page.getByText('The 3D globe could not start on this device.')).not.toBeVisible();
  await page.getByRole('button', { name: /◇.*Habitat|◇.*habitat_dome_01/ }).click();
  await page.getByRole('button', { name: 'Set waypoint' }).click();
  await expect(page.getByRole('button', { name: 'Waypoint saved ✓' })).toBeVisible();
  await page.screenshot({ path: 'test-results/atlas-globe.png' });
  await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
  await expect(
    page.getByLabel('Surface survey. Drag to pan, scroll to zoom, click to select a destination.')
  ).toBeVisible();
  // Wide entry preserves globe scale. Zoom to local detail before asking for edited ground elevation.
  for (
    let step = 0;
    step < 20 &&
    Number(await page.locator('.surface-survey').getAttribute('data-detail-span')) > 192;
    step++
  )
    await page.getByLabel('Zoom in on surface').click();
  await expect(page.locator('.risk')).not.toContainText('Elevation unverified', {
    timeout: 15_000,
  });
  await page.getByLabel('Zoom in on surface').click();
  await page.getByLabel('Zoom in on surface').click();
  await page.screenshot({ path: 'test-results/atlas-surface-detail.png' });
  await page.locator('.water-settings > summary').click();
  await page.getByRole('checkbox', { name: 'Show potential inundation' }).check();
  await page.getByLabel('Planning level').focus();
  await page.getByLabel('Planning level').press('End');
  await expect(page.locator('.risk')).toContainText('Below planning water level');
  await expect(
    page.getByRole('button', { name: 'Fly shuttle to destination' })
  ).toBeDisabled();
  await page.getByLabel('Accept future flood exposure').check();
  await expect(
    page.getByRole('button', { name: 'Fly shuttle to destination' })
  ).toBeEnabled();
  await page.screenshot({ path: 'test-results/atlas-surface.png' });
  await page.keyboard.press('Escape');
  await expect(atlas).not.toBeVisible();
  await expect(page.getByTestId('guidance-hud').getByTestId('guidance-waypoint')).toBeVisible();
  await page.keyboard.press('m');
  await expect(atlas).toBeVisible();
  await page.keyboard.press('m');
  await expect(atlas).not.toBeVisible();
  expect(errors).toEqual([]);
});
