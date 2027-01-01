import { test, expect } from '@playwright/test';
import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';

async function tap(page: import('@playwright/test').Page, index: number) {
  await page.evaluate((i) => {
    (window as any).__pad.buttons[i].pressed = true;
  }, index);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  await page.evaluate((i) => {
    (window as any).__pad.buttons[i].pressed = false;
  }, index);
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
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
        id: 'QA standard controller',
        timestamp: 0,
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
    await focusWithPad(page, 'Open console gamepad');
    await tap(page, 0);
    await expect(page.getByRole('searchbox', { name: 'Search Gamepad' })).toBeFocused();
    await tap(page, 0);
    const keyboard = page.getByRole('dialog', { name: 'Controller text entry' });
    await expect(keyboard).toBeVisible();
    await page.keyboard.press('Tab');
    expect(await keyboard.evaluate((e) => e.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await keyboard.evaluate((e) => e.contains(document.activeElement))).toBe(true);
    await focusWithPad(page, 'r');
    await tap(page, 0);
    await captureUi(page, info, `gamepad-search-${viewport.width}.png`);
    if (viewport.width === 390) {
      await page.setViewportSize({ width: 320, height: 640 });
      await captureUi(page, info, 'gamepad-keyboard-compact.png');
      await page.setViewportSize(viewport);
    }
    await focusWithPad(page, 'Done');
    await tap(page, 0);
    await expect(page.getByRole('searchbox', { name: 'Search Gamepad' })).toHaveValue('r');
    await tap(page, 1);
    await expect(page.getByRole('combobox', { name: 'Open console gamepad' })).toHaveAttribute(
      'data-value',
      'RT'
    );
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
    // Prepared tool isolates controller adjustment from crafting progression.
    await page.evaluate(async () => {
      const path = '/src/stores/inventoryStore.ts',
        inv = (await import(path)).useInventoryStore();
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
      const tool = inv.items.find((i: any) => i.id === 'auger');
      await inv.moveItem(inv.currentPlayerId, tool.stackId, { type: 'hotbar', index: 0 });
      inv.setActiveHotbarSlot(0);
    });
    await expect(page.locator('.tool-title')).toBeVisible();
    await expect(page.locator('.tool-title [data-button=Right]')).toBeVisible();
    await expect(page.getByText('F · Bore into ground or walls', { exact: true })).toBeHidden();
    await captureUi(page, info, `gamepad-tool-entry-${viewport.width}.png`);
    await tap(page, 15);
    await page.waitForFunction(() => !!document.activeElement?.closest('.tool-overlay'));
    await focusWithPad(page, 'Dig radius');
    const radius = page.getByRole('slider', { name: 'Dig radius' }),
      oldRadius = await radius.inputValue();
    await tap(page, 15);
    expect(await radius.inputValue()).not.toBe(oldRadius);
    await expect(page.locator('.gamepad-hint')).toBeHidden();
    await captureUi(page, info, `gamepad-tool-${viewport.width}.png`);
    await tap(page, 1);
    await expect(page.locator('.tool-title')).toHaveAttribute('aria-expanded', 'false');
    await tap(page, 15);
    await tap(page, 15);
    await expect(page.locator('.tool-title')).toHaveAttribute('aria-expanded', 'false');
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
      const cameraPath = '/src/stores/playerCameraStore.ts';
      await (await import(cameraPath)).usePlayerCameraStore().setMode('first-person');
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
    if (viewport.width === 1280) {
      // Distinct unfinished-site fixture. Position/aim assistance prepares the
      // target; F and RT exercise the real worksite interaction and inspector.
      await page.evaluate(async () => {
        const cameraPath = '/src/stores/playerCameraStore.ts';
        await (await import(cameraPath)).usePlayerCameraStore().setMode('first-person');
        const bp = '/src/stores/buildingStore.ts',
          pp = '/src/stores/productionStore.ts',
          rp = '/src/models/building/BuildRegistry.ts',
          wp = '/src/models/terrain/WorldManager.ts',
          cp = '/src/models/machines/MaterialAccess.ts';
        const b = (await import(bp)).useBuildingStore(),
          p = (await import(pp)).useProductionStore();
        const source = b.placedBuildings[0],
          design = (await import(rp)).BuildRegistry.getById('storage_depot_01');
        const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'))!;
        const position = { x: foot.position.x - 0.4, y: foot.position.y, z: foot.position.z + 4 };
        position.y = window.terrainManager!.sampleHeightAtEngine(position.x, position.z)!.y;
        const global = (await import(wp)).default.toGlobal(
          foot.position.clone().copyFromFloats(position.x, position.y, position.z)
        );
        const required = (await import(cp)).normalizedMaterialCost(design.resourceCost);
        const id = 'site_storage_depot_01_' + Date.now();
        (window as any).__worksiteId = id;
        const building = {
          ...source,
          id,
          blueprintId: 'storage_depot_01',
          position,
          paidMaterials: { ...design.resourceCost },
          anchorVersion: 2,
          surfaceFrameVersion: 2,
          globalPosition: { x: global.x, y: global.y, z: global.z },
        };
        await p.load();
        if (
          !(await p.transact(({ production }: any) => {
            production.worksites ??= {};
            production.worksites[id] = {
              building,
              required,
              delivered: {},
              fill: 0,
            };
            return '';
          }))
        )
          throw Error(p.message);
      });
      const aimWorksite = async () =>
        page.waitForFunction(
          () => {
            const w = window as any,
              id = w.__worksiteId;
            const mesh = w.scene.meshes
              .filter(
                (m: any) =>
                  m.metadata?.worksite &&
                  m.metadata.buildingId === id &&
                  m.isEnabled() &&
                  m.getTotalVertices() > 0 &&
                  !m.name.startsWith('installed_')
              )
              .sort((a: any, b: any) => b.getTotalVertices() - a.getTotalVertices())[0];
            if (!mesh) return false;
            const stores = (document.querySelector('#app') as any).__vue_app__.config
              .globalProperties.$pinia._s;
            if (stores.get('player').interactions.some((a: any) => a.text === 'Open build menu'))
              return true;
            const cam = w.scene.activeCamera,
              d = mesh.getBoundingInfo().boundingSphere.centerWorld.subtract(cam.position);
            const yaw = Math.atan2(d.x, d.z),
              pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
            w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_')).rotation.y = yaw;
            w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = pitch;
            return false;
          },
          null,
          { timeout: 15000 }
        );
      await aimWorksite();
      await page.keyboard.press('f');
      await expect(page.getByTestId('world-build-view')).toBeVisible();
      await page.keyboard.press('f');
      await expect(page.getByTestId('world-build-view')).toBeHidden();
      await page.waitForTimeout(650);
      await aimWorksite();
      await tap(page, 7);
      await expect(page.getByTestId('world-build-view')).toBeVisible();
      await tap(page, 7);
      await expect(page.getByTestId('world-build-view')).toBeHidden();
    }
    expect(
      await page.evaluate(async () => {
        const p = '/src/stores/playerStore.ts';
        return (await import(p)).usePlayerStore().selfPlayer.move.forward.isMoving;
      })
    ).toBe(false);
  });
}
