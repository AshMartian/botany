import { test, expect } from '@playwright/test';
import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';

async function tap(page: import('@playwright/test').Page, index: number) {
  await page.evaluate((i) => {
    (window as any).__pad.buttons[i].pressed = true;
  }, index);
  await page.waitForTimeout(80);
  await page.evaluate((i) => {
    (window as any).__pad.buttons[i].pressed = false;
  }, index);
  await page.waitForTimeout(80);
}
async function focusWithPad(page: import('@playwright/test').Page, name: string) {
  for (let i = 0; i < 90; i++) {
    const match = await page.evaluate((label) => {
      const e = document.activeElement as HTMLElement;
      return (
        (label.startsWith('#') && e?.matches(label)) ||
        e?.getAttribute('aria-label')?.toLowerCase() === label.toLowerCase() ||
        e?.textContent?.replace(/[↗+]/g, '').trim().toLowerCase() === label.toLowerCase()
      );
    }, name);
    if (match) return;
    await tap(page, 5);
  }
  throw Error('Controller could not reach ' + name);
}
for (const viewport of [
  { width: 1280, height: 820 },
  { width: 390, height: 844 },
]) {
  test(`controller home, settings, text entry, movement and symmetric console close ${viewport.width}`, async ({
    page,
  }, info) => {
    test.setTimeout(240000);
    await page.setViewportSize(viewport);
    await seedLegacyTerrainLocation(page);
    await page.addInitScript(() => {
      const pad = {
        index: 0,
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
      };
      (window as any).__pad = pad;
      Object.defineProperty(navigator, 'getGamepads', { value: () => [pad] });
    });
    await page.goto('/?quality=low');
    await page.waitForTimeout(300);
    await tap(page, 13);
    await focusWithPad(page, 'Settings');
    await tap(page, 0);
    await expect(page.locator('#settings_page')).toBeVisible();
    await focusWithPad(page, 'Machine controls');
    await tap(page, 0);
    await captureUi(page, info, `gamepad-settings-${viewport.width}.png`);
    await tap(page, 1);
    await tap(page, 1);
    await expect(page.locator('.mission-home')).toBeVisible();
    await focusWithPad(page, 'Play with friends');
    await tap(page, 0);
    await focusWithPad(page, '#colony-callsign');
    await tap(page, 0);
    await expect(page.getByRole('dialog', { name: 'Controller text entry' })).toBeVisible();
    await focusWithPad(page, 'm');
    await tap(page, 0);
    await captureUi(page, info, `gamepad-keyboard-${viewport.width}.png`);
    await focusWithPad(page, 'Done');
    await tap(page, 0);
    await expect(page.locator('#colony-callsign')).toHaveValue('Explorerm');
    await tap(page, 1);
    // Controller-only traversal from home to mission. Prepared terrain is fixture assistance.
    await focusWithPad(page, 'Play');
    await tap(page, 0);
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.waitForFunction(() => !document.querySelector('.arrival'));
    const before = await page.evaluate(
      () => (window as any).__GAME_DEBUG__.getState().playerPosition
    );
    await page.evaluate(() => {
      (window as any).__pad.axes[1] = -1;
    });
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      (window as any).__pad.axes[1] = 0;
    });
    const after = await page.evaluate(
      () => (window as any).__GAME_DEBUG__.getState().playerPosition
    );
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.1);
    await tap(page, 8);
    await expect(page.locator('.inventory-panel')).toBeVisible();
    await tap(page, 8);
    await expect(page.locator('.inventory-panel')).toBeHidden();
    await tap(page, 9);
    await expect(page.locator('.mission-menu')).toBeVisible();
    await focusWithPad(page, 'Settings');
    await tap(page, 0);
    await tap(page, 13);
    await captureUi(page, info, `gamepad-mission-${viewport.width}.png`);
    await tap(page, 1);
    await tap(page, 9);
    await expect(page.locator('.mission-menu')).toBeHidden();
    // A prepared console isolates the original F-close regression from aiming/terrain.
    await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts',
        mp = '/src/stores/machineStore.ts',
        seed = '/scripts/qa/seed-sites.ts';
      const b = (await import(bp)).useBuildingStore(),
        m = (await import(mp)).useMachineStore();
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
      await (await import(seed)).seedSites(b, [id]);
      m.openMachine(id, 'replicator_01');
      (window as any).__consoleId = id;
    });
    await expect(page.getByTestId('machine-building-inspector')).toBeVisible();
    await page.keyboard.press('f');
    await expect(page.getByTestId('machine-building-inspector')).toBeHidden();
    await page.evaluate(async () => {
      const p = '/src/stores/machineStore.ts';
      (await import(p)).useMachineStore().openMachine((window as any).__consoleId, 'replicator_01');
    });
    await tap(page, 7);
    await expect(page.getByTestId('machine-building-inspector')).toBeHidden();
    expect(
      await page.evaluate(async () => {
        const p = '/src/stores/playerStore.ts';
        return (await import(p)).usePlayerStore().selfPlayer.move.forward.isMoving;
      })
    ).toBe(false);
  });
}
