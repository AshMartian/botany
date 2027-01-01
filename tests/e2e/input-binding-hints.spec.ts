import { test, expect } from '@playwright/test';
import { GamepadDriver } from '../../scripts/qa/gamepad-driver.mjs';
import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';

for (const width of [1280, 390]) {
  test(`action keycaps and Xbox/PlayStation glyphs stay beside Build at ${width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await seedLegacyTerrainLocation(page);
    const pad = new GamepadDriver(page);
    await pad.install();
    await page.goto('/?quality=low');
    await pad.activate(page.locator('.play .button').first());
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      {
        timeout: 90_000,
      }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
    // Declared UI fixture funding. No progression or fresh-save economy claim.
    await page.evaluate(async () => {
      const path = '/src/stores/inventoryStore.ts';
      const inv = (await import(path)).useInventoryStore();
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 3));
    });
    await pad.tap(12);
    const ui = page.getByTestId('world-build-view');
    await pad.activate(ui.getByRole('button', { name: 'Structures', exact: true }));
    await pad.activate(ui.getByTestId('blueprint-replicator_01'));
    const build = ui.getByTestId('build-blueprint-replicator_01');
    await pad.focus(build);
    const hint = build.locator('.input-binding-hint');
    async function fits() {
      const action = await build.boundingBox(),
        badge = await hint.boundingBox();
      expect(action).not.toBeNull();
      expect(badge).not.toBeNull();
      expect(badge!.x).toBeGreaterThanOrEqual(action!.x);
      expect(badge!.x + badge!.width).toBeLessThanOrEqual(action!.x + action!.width + 1);
      expect(action!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(hint).toHaveAttribute('data-label', 'A');
    await fits();
    await captureUi(page, info, `binding-xbox-build-${width}.png`);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(build).toBeFocused();
    await expect(hint).toHaveAttribute('data-label', 'Enter');
    await fits();
    await expect(hint.locator('kbd')).toHaveAttribute('data-key', '↵');
    await captureUi(page, info, `binding-keyboard-build-${width}.png`);
    await pad.reconnect('playstation');
    await pad.tap(10);
    await expect(hint).toHaveAttribute('data-label', 'Cross');
    await fits();
    await captureUi(page, info, `binding-playstation-build-${width}.png`);
    await pad.tap(1);
    await pad.activate(ui.getByRole('button', { name: 'Done', exact: true }));
    await pad.tap(9);
    await pad.activate(
      page.locator('.mission-menu').getByRole('button', { name: 'Machine controls', exact: true })
    );
    await pad.choose(
      page.getByRole('combobox', { name: 'Open console gamepad', exact: true }),
      'A'
    );
    await expect(
      page.getByRole('combobox', { name: 'Open console gamepad', exact: true })
    ).toHaveAttribute('data-value', 'A');
    await expect(page.locator('.bindings > p .input-binding-hint')).toHaveAttribute(
      'data-label',
      'Cross'
    );
    const mapped = page.getByRole('combobox', { name: 'Open console gamepad', exact: true });
    await expect(mapped.locator('.input-binding-hint')).toHaveAttribute('data-label', 'Cross');
    expect((await mapped.boundingBox())!.height).toBeLessThanOrEqual(52);
    await captureUi(page, info, `binding-remapped-playstation-${width}.png`);
  });
}
