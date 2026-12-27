import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const RENDERS_DIR = path.resolve(process.cwd(), 'test-results/renders');

test.describe('Terraform Together E2E Gameplay & Render Audit', () => {
  test.beforeAll(() => {
    fs.mkdirSync(RENDERS_DIR, { recursive: true });
  });

  test('loads terrain before spawning, renders 3D world, and supports movement without falling', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      console.error('[PAGEERROR]', err.message);
      pageErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        console.log(`[BROWSER ${msg.type()}]`, msg.text());
      }
    });

    await page.goto('/');
    await expect(page.locator('.mission-home')).toBeVisible();
    await page.screenshot({ path: path.join(RENDERS_DIR, '01-main-menu.png') });

    // Click Play to enter LevelPage
    await page.locator('.play .button').first().click();
    await expect(page.locator('#canvas')).toBeVisible();

    // Wait for world loading to complete and player to be spawned on terrain
    await page.waitForFunction(
      () => {
        const dbg = (window as any).__GAME_DEBUG__;
        if (!dbg) return false;
        const s = dbg.getState();
        return s.isWorldLoading === false && s.isPlayerSpawned === true && s.loadedChunkCount >= 1;
      },
      null,
      { timeout: 60_000 }
    );

    // Loading overlay must be gone once spawned
    await expect(page.locator('#loading_overlay')).toBeHidden();

    // Let a few frames render
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(RENDERS_DIR, '02-spawned-on-terrain.png') });

    // Verify WebGL canvas has non-zero size
    const canvasBox = await page.locator('#canvas').boundingBox();
    expect(canvasBox).not.toBeNull();
    expect(canvasBox!.width).toBeGreaterThan(300);
    expect(canvasBox!.height).toBeGreaterThan(200);

    // Read initial player state and wait 1.5s to ensure player does NOT fall into the void
    const initialState = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState());
    expect(initialState.loadedChunkCount).toBeGreaterThanOrEqual(1);
    expect(initialState.characterRootCount).toBe(1);
    expect(initialState.ikState?.enabled).toBe(true);
    expect(initialState.playerPosition).not.toBeNull();
    expect(Number.isFinite(initialState.playerPosition.y)).toBe(true);

    await page.waitForTimeout(1500);
    const settledState = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState());
    expect(settledState.characterRootCount).toBe(1);
    expect(settledState.ikState?.hasGroundContact).toBe(true);
    expect(settledState.playerPosition.y).toBeGreaterThan(-20);
    expect(Math.abs(settledState.playerPosition.y - initialState.playerPosition.y)).toBeLessThan(
      15
    );

    // Focus the Babylon canvas so keyboard observable receives movement events
    await page.locator('#canvas').click({ position: { x: 640, y: 360 } });

    // Simulate walking forward (W) and check position changes while staying grounded
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(300);

    const movedState = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState());
    const horizontalDist = Math.hypot(
      movedState.playerPosition.x - settledState.playerPosition.x,
      movedState.playerPosition.z - settledState.playerPosition.z
    );
    expect(horizontalDist).toBeGreaterThan(0.1);
    expect(movedState.playerPosition.y).toBeGreaterThan(-20);

    await page.screenshot({ path: path.join(RENDERS_DIR, '03-after-movement.png') });

    // Collect regolith in front of the player and verify terrain mesh actually deforms downwards
    const beforeCollectCount = movedState.inventoryItemCount ?? 0;
    const collectResult = await page.evaluate(() =>
      (window as any).__GAME_DEBUG__.collectRegolithAt(-3, 5)
    );
    expect(collectResult).not.toBeNull();
    expect(collectResult.deltaY).toBeLessThan(-0.2);

    const afterCollectState = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState());
    expect(afterCollectState.inventoryItemCount).toBeGreaterThan(beforeCollectCount);

    // Dynamically paint moss onto the terrain next to the player
    const painted = await page.evaluate(() => (window as any).__GAME_DEBUG__.paintMossAt(3, 5, 6));
    expect(painted).toBe(true);

    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(RENDERS_DIR, '05-sculpted-and-painted-terrain.png') });

    // Toggle inventory UI via keyboard ('KeyI') and capture render
    await page.keyboard.press('KeyI');
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(RENDERS_DIR, '04-inventory-ui.png') });
    await page.keyboard.press('KeyI');
    await page.waitForTimeout(200);

    // Open the catalog shortcut and capture both Build & Craft tabs.
    await page.locator('#canvas').focus();
    await page.keyboard.press('Shift+KeyB');
    await expect(page.locator('.build-menu-overlay')).toBeVisible();
    await page.getByTestId('tab-build').click();
    await expect(
      page.getByTestId('build-grid').getByRole('heading', { name: 'Replicator', exact: true })
    ).toBeVisible();
    await expect(
      page.getByTestId('build-grid').getByRole('heading', { name: 'Wind Turbine', exact: true })
    ).toBeVisible();
    await page.screenshot({ path: path.join(RENDERS_DIR, '06-build-menu.png') });
    await page.getByTestId('tab-craft').click();
    await expect(page.getByTestId('craft-grid')).toBeVisible();
    for (const gear of [
      'pickaxe',
      'shovel',
      'jetpack',
      'nutrient_can',
      'glide_wings',
      'jetpack_mk2',
      'impact_armor',
    ])
      await expect(page.getByTestId('recipe-card-craft_' + gear)).toBeVisible();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(RENDERS_DIR, '06b-craft-menu.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('.build-menu-overlay')).toBeHidden();

    // Grant a crafted Wind Turbine Kit, open Inventory, select it, and verify the Build / Place bar
    await page.evaluate(() => (window as any).__GAME_DEBUG__.grantWindTurbineKit());
    await page.keyboard.press('KeyI');
    await expect(page.locator('.inventory-panel')).toBeVisible();
    await page.locator('.inventory-slot.placeable-slot').first().click();
    await expect(page.getByTestId('inventory-place-bar')).toBeVisible();
    await expect(page.getByTestId('inventory-build-place-btn')).toBeVisible();
    await page.screenshot({ path: path.join(RENDERS_DIR, '07-inventory-kit-build-bar.png') });

    // A turbine kit transfers from the inventory directly to the drone.
    await page.getByTestId('inventory-build-place-btn').click();
    const drone = page.getByTestId('world-build-view');
    await expect(drone.getByTestId('selected-structure')).toHaveAttribute(
      'data-blueprint-id',
      'wind_turbine_01'
    );
    await expect(drone).toContainText('Using 1 kit from your pack');
    const placingState = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState());
    expect(placingState.isPlacing).toBe(true);
    await drone.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(drone).toBeHidden();

    // Spawn a lone Replicator first and verify Auxiliary RTG bootstrap mode (no power deadlock)
    const replicatorId = await page.evaluate(() =>
      (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 2.5, 6.0)
    );
    expect(replicatorId).toBeTruthy();
    await page.waitForTimeout(300);

    await page.evaluate(
      ({ id }) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
      { id: replicatorId }
    );
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
    await page.locator('#machine-manage').click();
    await expect(page.getByTestId('machine-status-badge')).toContainText('AUX POWER');
    await page.locator('#machine-craft').click();
    await expect(page.getByTestId('station-aux-banner')).toBeVisible();
    await page.screenshot({ path: path.join(RENDERS_DIR, '09a-machine-menu-aux.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('machine-menu-overlay')).toBeHidden();

    // Now deploy a Wind Turbine and verify Replicator transitions to full Grid Power + 18 kW gen
    const turbineId = await page.evaluate(() =>
      (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('wind_turbine_01', -3.5, 6.5)
    );
    expect(turbineId).toBeTruthy();
    await page.waitForTimeout(600);
    await page.screenshot({
      path: path.join(RENDERS_DIR, '08-placed-wind-turbine-and-replicator.png'),
    });

    await page.evaluate(
      ({ id }) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
      { id: replicatorId }
    );
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
    await page.locator('#machine-manage').click();
    await expect(page.getByTestId('machine-status-badge')).toContainText('ONLINE');
    await page.getByTestId('widget-power-grid-panel').locator('summary').click();
    await expect(page.getByTestId('grid-total-generation')).toContainText('18 kW');
    await expect(page.getByTestId('widget-automation-ports')).toBeVisible();
    await page.screenshot({ path: path.join(RENDERS_DIR, '09-machine-menu-sdk.png') });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('machine-menu-overlay')).toBeHidden();

    expect(pageErrors).toEqual([]);
  });
});
