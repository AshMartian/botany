import { test, expect } from '@playwright/test';
import { chooseStructure, surfaceClick } from './helpers/construction';
test.use({ viewport: { width: 1280, height: 820 } });

test('furnish a paid tower, redraw its partition, save and restore the interior', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  async function launch() {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  }
  const world = page.getByTestId('world-build-view');
  const dialog = page.getByRole('dialog', { name: 'Tower floor plan' });
  const press = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
  const grid = page.getByTestId('interior-plan');
  const screen = (x: number, z: number) =>
    grid.evaluate(
      (target, [u, v]) => {
        const matrix = (target as unknown as SVGSVGElement).getScreenCTM();
        if (!matrix) throw Error('Missing plan');
        const p = new DOMPoint(u, v).matrixTransform(matrix);
        return { x: p.x, y: p.y };
      },
      [x, z]
    );
  async function tap(x: number, z: number) {
    const p = await screen(x, z);
    await page.mouse.click(p.x, p.y);
  }
  async function drag(x: number, z: number, toX: number, toZ: number) {
    const a = await screen(x, z),
      b = await screen(toX, toZ);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
  }
  const read = () =>
    page.evaluate(async () => {
      const path = '/src/stores/buildingStore.ts';
      const tower = (await import(path)).useBuildingStore().placedBuildings[0];
      return { plan: tower.floorPlan, materials: tower.paidMaterials };
    });
  await page.goto('/?quality=high');
  await launch();
  // Supply a single plot. The UI pays and modifies it through the normal ledger.
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore();
    const { productionItem } = await import(mp);
    for (const [id, n] of Object.entries({
      iron: 38,
      wire: 26,
      regolith: 65,
      power_core: 4,
      water: 5,
      silicon_wafer: 4,
      alloy_frame: 1,
      fiber_roll: 2,
    })) {
      if ((await inventory.addItem(inventory.currentPlayerId, productionItem(id, n))) !== n)
        throw Error(id);
    }
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await chooseStructure(page, 'residential_tower_01');
  await world.getByRole('button', { name: 'Design floors' }).click();
  await press('Interiors');
  await expect(grid).toBeVisible();
  await press('Room kits');
  await press('Lounge');
  await tap(-4, -4);
  await press('Objects');
  await press('Table');
  await tap(-4, -4);
  await expect(dialog).toContainText('striped area');
  await expect(dialog.getByRole('button', { name: 'Use floor plan →' })).toBeDisabled();
  await page.screenshot({ path: info.outputPath('blocked.png') });
  await press('Undo');
  await press('Undo');
  await press('Open plan');
  await press('Clear objects');
  await expect(grid.locator('[data-item]')).toHaveCount(0);
  await press('Room kits');
  await press('Lounge');
  await tap(-4, -4);
  await expect(grid.locator('[data-item]')).toHaveCount(3);
  await press('Wall');
  await drag(2, 2, 6, 2);
  await expect(grid.locator('[data-wall]')).toHaveCount(1);
  await press('Move');
  await drag(4, 2, 4, 3);
  await expect(grid.locator('[data-wall]')).toHaveAttribute('transform', /translate\(2 3\)/);
  await drag(2, 3, 1, 3);
  await expect(grid.locator('[data-wall]')).toHaveAttribute('transform', /translate\(1 3\)/);
  await page.keyboard.press('Control+z');
  await expect(grid.locator('[data-wall]')).toHaveAttribute('transform', /translate\(2 3\)/);
  await page.keyboard.press('Control+Shift+z');
  await expect(grid.locator('[data-wall]')).toHaveAttribute('transform', /translate\(1 3\)/);
  await page.keyboard.press('Control+z');
  await expect(grid.locator('[data-wall]')).toHaveAttribute('transform', /translate\(2 3\)/);
  await tap(4, 3);
  await press('Add door');
  await press('Undo');
  await press('Redo');
  await press('Use floor plan →');
  await surfaceClick(page, 298, 410);
  await expect(world.getByTestId('world-place')).toBeEnabled();
  await world.getByTestId('world-place').click();
  await expect(world.locator('[data-pin]')).toHaveCount(1);
  const before = await read();
  await world.getByTestId('open-resident-plan').click();
  const rooms = page.getByTestId('spatial-editor');
  await rooms.getByRole('button', { name: 'Floor 2' }).click();
  await world.locator('[data-spatial-hit="7"]').click();
  await rooms.getByRole('button', { name: 'Garden', exact: true }).click();
  await expect(rooms).toContainText('Room saved');
  expect((await read()).plan.floors[1][7]).toBe('G');
  await page.screenshot({ path: info.outputPath('tower-refit.png') });
  await rooms.getByRole('button', { name: 'Undo' }).click();
  await expect(rooms).toContainText('Refit undone');
  expect((await read()).plan).toEqual(before.plan);
  await rooms.getByRole('button', { name: 'Back to machine' }).click();
  expect(before.plan.interiors[0].walls).toEqual([{ x: 2, z: 3, axis: 'x', length: 4, door: 2 }]);
  await world.getByRole('button', { name: 'Edit floor plan' }).click();
  await press('Interiors');
  await press('Chair');
  await tap(0, 0);
  await expect(dialog).toContainText('clear of the lift');
  await tap(4, 4.75);
  await expect(grid.locator('[data-item]')).toHaveCount(4);
  await drag(4, 4.75, -3, 4.25);
  await press('Rotate');
  await expect(grid.locator('[data-item="3"]')).toHaveAttribute(
    'transform',
    /translate\(-3 4.25\) rotate\(-270\)/
  );
  await press('Delete');
  await expect(grid.locator('[data-item]')).toHaveCount(3);
  await press('Undo');
  await press('Save rooms →');
  await expect(dialog).toBeHidden();
  const saved = await read();
  expect(saved.materials).toEqual({ ...before.materials, Iron: before.materials.Iron + 1 });
  expect(saved.plan.interiors[0].items[3]).toEqual({ kind: 'seat', x: -3, z: 4.25, turn: 3 });
  await world.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await launch();
  await expect.poll(read).toEqual(saved);
  // Approach the saved wall using the same player collider as ordinary travel.
  const start = await page.evaluate(async () => {
    const path = '/src/stores/buildingStore.ts';
    const tower = (await import(path)).useBuildingStore().placedBuildings[0];
    const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    if (!foot) throw Error('No player');
    const yaw = 2 * Math.atan2(tower.rotation.y, tower.rotation.w);
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const { x, y, z } = tower.position;
    foot.position.set(x + 4 * c + 0.5 * s, y + 1.06, z - 4 * s + 0.5 * c);
    foot.rotation.y = yaw;
    foot.computeWorldMatrix(true);
    return { x, z, c, s };
  });
  await page.locator('#canvas').focus();
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(
      () =>
        window.scene.meshes.some((m) => {
          const pivot = m.parent as any;
          return (
            m.metadata?.slidingDoor === 'internal' &&
            pivot?.parent?.position.z === 3 &&
            pivot.parent.position.x === 4 &&
            pivot.position.x > 0.7
          );
        }),
      null,
      { timeout: 10000 }
    );
    await page.waitForFunction(
      ({ x, z, c, s }) => {
        const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
        return foot && (foot.position.x - x) * s + (foot.position.z - z) * c > 4.35;
      },
      start,
      { timeout: 8000 }
    );
  } finally {
    await page.keyboard.up('KeyW');
  }
  await page.screenshot({ path: info.outputPath('walkthrough.png') });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await world.locator('[data-pin]').click();
  await world.getByRole('button', { name: 'Edit floor plan' }).click();
  await press('Interiors');
  await expect(grid.locator('[data-item]')).toHaveCount(4);
  await expect(grid.locator('[data-wall]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('remodel.png') });
  await press('Floor 2');
  await expect(grid.locator('[data-item]')).toHaveCount(8);
  await page.screenshot({ path: info.outputPath('upstairs.png') });
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    if (width === 390) {
      await press('Chair');
      await tap(-4, -4);
      await expect(dialog.locator('.completion .info')).toHaveText('1 Iron');
      const rotate = dialog.getByRole('button', { name: 'Rotate' });
      // Leave a full tap target even when the selection label shares a row.
      expect(await rotate.evaluate((el) => el.clientWidth)).toBeGreaterThan(44);
      await rotate.click();
      await expect(grid.locator('[data-item="8"]')).toHaveAttribute('transform', /rotate\(-270\)/);
    }
    await page.screenshot({ path: info.outputPath('layout-' + width + '.png') });
  }
  expect(errors).toEqual([]);
});
