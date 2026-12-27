import { test, expect } from '@playwright/test';
import { chooseStructure, surfaceClick } from './helpers/construction';

test.use({ viewport: { width: 1280, height: 820 } });

for (const crossing of ['tube', 'bridge', 'basement'] as const) {
  const basement = crossing === 'basement';
  const link = basement ? 'tube' : crossing;
  test(`paid custom towers retain rooms and allow a crossing through both ${crossing} doors`, async ({
    page,
  }, info) => {
    test.setTimeout(180000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const launch = async () => {
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
    };
    // An offline colony can reconnect to a completely different base grid.
    // A graded tile must retain its original terrain on the first reload.
    let offline = true;
    if (basement)
      await page.route('**/mars/patch_29_29.raw', (route) =>
        offline
          ? route.abort()
          : route.fulfill({
              contentType: 'application/octet-stream',
              headers: { 'access-control-allow-origin': '*' },
              body: Buffer.alloc(128 * 128 * 2, 210),
            })
      );
    await page.goto('/?quality=high');
    await launch();
    // Supply the pack once. Construction, payment and changes go through the UI.
    await page.evaluate(async () => {
      const ip = '/src/stores/inventoryStore.ts',
        mp = '/src/models/machines/Production.ts';
      const inv = (await import(ip)).useInventoryStore();
      const { productionItem } = await import(mp);
      for (const [id, n] of Object.entries({ iron: 48, wire: 40, regolith: 130, power_core: 8 })) {
        if ((await inv.addItem(inv.currentPlayerId, productionItem(id, n))) !== n) throw Error(id);
      }
    });
    const world = page.getByTestId('world-build-view');
    const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
    for (const right of [false, true]) {
      await chooseStructure(page, 'residential_tower_01');
      await world.getByRole('button', { name: /Design floors|floors · Edit plan/ }).click();
      await press(right ? 'Court' : 'Spire');
      if (!right) {
        if (link === 'tube') await press('Transport tube');
        // Editing a support column is reversible across the entire stack.
        await press('Erase');
        await page.locator('[data-bay="2"]').click();
        await press('Floor 4');
        const bay = page.locator('[data-bay="2"]');
        await expect(bay).toHaveAccessibleName('Bay 3 · Empty');
        await page.getByRole('button', { name: /Undo/ }).click();
        await expect(bay).toHaveAccessibleName('Bay 3 · Bunks');
        await press('Floor 3');
        await press('Workshop');
        await page.locator('[data-bay="16"]').click();
        await page.screenshot({ path: info.outputPath('plan.png') });
      }
      await press('Use floor plan →');
      // Offset the basement alignment to skirt the live silica vein below the spawn corridor.
      await surfaceClick(page, right ? 982 : 298, basement ? 518 : 410);
      const build = world.getByTestId('world-place');
      await expect(build).toBeEnabled();
      await build.click();
      await expect(world.locator('[data-pin]')).toHaveCount(right ? 2 : 1);
      if (!right) {
        await press('Edit floor plan');
        await press('Add floor');
        await press('Save rooms →');
        await expect(page.getByRole('dialog', { name: 'Tower floor plan' })).toBeHidden();
      }
    }
    if (basement) {
      await press('Passages & roads');
      const profile = world.getByRole('img', { name: /Side profile/ });
      await expect(profile).toHaveAccessibleName(/[1-9]\d* passage supports/);
      await press('B1 tube');
      await expect(profile).toHaveAccessibleName(/0 passage supports and 0 road supports/);
      await expect(world.getByText(/excavation is permanent/i)).toBeVisible();
      await press('Excavate & connect B1');
      await expect(world.getByText(/B1 connected/)).toBeVisible();
    }
    await press('Done');
    offline = false;
    await page.reload();
    await launch();
    await page.waitForFunction(
      () => window.scene.getMeshByName('District transit')?.metadata?.links === 1
    );
    const restored = await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts';
      const sites = (await import(bp)).useBuildingStore().placedBuildings;
      const [a, b] = [...sites].sort((left, right) => left.position.x - right.position.x);
      const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
      if (!foot) throw new Error('Missing local character');
      // Position at the first lift, then use the real controller and collider.
      foot.position.set(a.position.x, a.position.y + 1.06, a.position.z);
      foot.rotation.y = Math.PI / 2;
      foot.computeWorldMatrix(true);
      return {
        count: a.floorPlan.floors.length,
        room: a.floorPlan.floors[2][16],
        link: a.floorPlan.link,
        iron: a.paidMaterials.Iron,
        goal: b.position,
      };
    });
    expect(restored).toMatchObject({ count: 6, room: 'W', link, iron: 24 });
    await expect(page.getByRole('button', { name: '1 · Street' })).toBeDisabled();
    const floor = basement ? 'B1' : '2';
    await page.keyboard.press(basement ? 'PageDown' : 'PageUp');
    await expect(page.getByRole('button', { name: floor + ' · Transit' })).toBeDisabled();
    await expect(page.getByLabel('Indoor map')).toContainText(floor + ' · Lift');
    await page.locator('#canvas').focus();
    await page.keyboard.down('KeyW');
    try {
      await page.waitForFunction(
        (link) =>
          window.scene.meshes.some(
            (m) =>
              m.metadata?.slidingDoor === link && m.parent && (m.parent as any).position.x > 0.7
          ),
        link
      );
      await page.waitForFunction(
        () =>
          Math.abs(
            window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'))?.position.x ??
              Infinity
          ) < 2
      );
      if (basement) await expect(page.getByLabel('Underground passage')).toBeVisible();
      await page.screenshot({ path: info.outputPath(crossing + '.png') });
      await page.waitForFunction(
        (x) =>
          (window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'))?.position.x ??
            -Infinity) >
          x - 1,
        restored.goal.x
      );
    } finally {
      await page.keyboard.up('KeyW');
    }
    const foot = await page.evaluate(() =>
      window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'))?.position.asArray()
    );
    if (!foot) throw new Error('Missing local character');
    expect(foot[1] - restored.goal.y).toBeCloseTo(basement ? -5 : 6.4, 0);
    if (basement) {
      // The entire B1 lift bay is within the gate's approach range. Leave
      // the bay via the destination lift before expecting the seal to close.
      await expect(page.getByRole('button', { name: 'B1 · Transit' })).toBeDisabled();
      await press('1 · Street');
      await expect(page.getByLabel('Indoor map')).toContainText('1 · Lift');
    }
    await page.waitForFunction(
      (link) =>
        window.scene.meshes.every(
          (m) => m.metadata?.slidingDoor !== link || (m.parent as any).position.x === 0
        ),
      link
    );
    expect(errors).toEqual([]);
  });
}
