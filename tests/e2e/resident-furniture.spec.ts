import { test, expect, type Page } from '@playwright/test';

async function openRooms(page: Page, dome: boolean, stock: Record<string, number>) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const { id, depot } = await page.evaluate(
    async ({ dome, stock }) => {
      const bp = '/src/stores/buildingStore.ts',
        floor = '/src/models/building/FloorPlan.ts';
      const b = (await import(bp)).useBuildingStore();
      const preset = (await import(floor)).presetPlan();
      const debug = (window as any).__GAME_DEBUG__;
      const type = dome ? 'habitat_dome_01' : 'residential_tower_01';
      const id = debug.placeBuildingNearPlayer(type, 0, 14);
      if (!dome)
        b.placedBuildings.find((site: { id: string }) => site.id === id).floorPlan = preset;
      const depot = debug.placeBuildingNearPlayer('storage_depot_01', -15, 0);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [id, depot]);
      const path = '/src/stores/productionStore.ts',
        model = '/src/models/machines/Production.ts';
      const production = (await import(path)).useProductionStore(),
        { unitFor } = await import(model);
      if (
        !(await production.transact(({ production: p }: any) => {
          unitFor(p, depot).stock = stock;
          return 'Stocked';
        }))
      )
        throw Error(production.message);
      debug.openMachineMenu(id, type);
      return { id, depot };
    },
    { dome, stock }
  );
  await page.getByRole('button', { name: 'Configure in 3D', exact: true }).click();
  const ui = page.getByTestId('world-build-view');
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  await ui
    .getByRole('button', { name: dome ? 'Arrange rooms' : 'Configure in 3D', exact: true })
    .click();

  if (!dome) await ui.getByRole('button', { name: 'Floor 2' }).click();

  return { id, depot, ui };
}

test.describe('landscape room catalog', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 906, height: 568 } });
  test('returns to the same furniture after inspecting finishes on a small tablet', async ({
    page,
  }, info) => {
    const { ui } = await openRooms(page, false, { iron: 1, regolith: 1 });
    await ui.getByTestId('open-furniture').tap();
    const catalog = ui.getByTestId('furniture-catalog');
    const card = catalog.locator('[data-furnishing]').last();
    const panel = ui.locator('footer.command-panel');
    await card.scrollIntoViewIfNeeded();
    const before = await card.boundingBox();
    if (!before) throw Error('Missing furniture card');
    expect(before.x).toBeGreaterThan(450);
    await ui.getByRole('button', { name: 'Back to rooms' }).tap({ trial: true });
    await card.tap();
    const cancel = ui.getByRole('button', { name: 'Cancel furniture placement' });
    await expect(cancel).toBeInViewport();
    await page.screenshot({ path: info.outputPath('finishes.png') });
    await cancel.tap();
    await expect.poll(async () => (await card.boundingBox())?.y).toBeCloseTo(before.y, 0);
    await page.screenshot({ path: info.outputPath('catalog-restored.png') });
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await ui.getByRole('button', { name: 'Back to rooms' }).tap();
    await expect(ui.getByTestId('open-furniture')).toBeInViewport();
  });
});
for (const dome of [true, false])
  test(
    'drag furniture onto a ' + (dome ? 'habitat recess' : 'tower deck') + ' and undo it',
    async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      const { id, depot, ui } = await openRooms(page, dome, { iron: 1, regolith: 1 });
      const menu = ui.getByTestId('open-furniture');
      await menu.click();
      const catalog = ui.getByTestId('furniture-catalog');
      await expect(catalog.locator('[data-furnishing]')).toHaveCount(dome ? 5 : 14);
      const card = catalog.locator('[data-furnishing="seat"]');
      await card.scrollIntoViewIfNeeded();
      await expect(card.locator('canvas')).toHaveAttribute('data-preview', 'ready');
      // Take the target from the visible furniture view. Room labels from
      // the previous floor can still be moving when the menu is opened.
      const guide = ui.getByTestId('furniture-guide');
      const destination = await guide.evaluate((el, dome) => {
        const marks = Array.from(el.querySelectorAll(dome ? 'g circle' : 'svg > circle'), (dot) => {
          const box = dot.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        });
        if (!marks.length) throw Error('No visible furniture guides');
        if (dome) return marks[0];
        // Aim just above the bunk, in the open middle of its bay.
        const bunk = marks[0];
        return { x: bunk.x, y: bunk.y - (bunk.y - Math.min(...marks.map((p) => p.y))) / 8 };
      }, dome);
      await page.screenshot({ path: info.outputPath('catalog.png') });
      await card.dragTo(ui.getByTestId('world-ground'), { targetPosition: destination });
      await expect(ui.getByRole('status').filter({ hasText: 'Furniture saved' })).toBeVisible();
      const saved = () =>
        page.evaluate(
          async ({ id, dome }) => {
            const pkg = '/src/stores/buildingStore.ts';
            const site = (await import(pkg))
              .useBuildingStore()
              .placedBuildings.find((s: { id: string }) => s.id === id);
            return (dome ? site.domeFurniture : site.floorPlan.interiors?.[1].items) ?? [];
          },
          { id, dome }
        );
      expect(await saved()).toContainEqual(expect.objectContaining({ kind: 'seat' }));
      await page.screenshot({ path: info.outputPath('placed.png') });
      const before = await saved();
      await card.click();
      await page.mouse.click(destination.x, destination.y);
      await expect(ui.getByTestId('furniture-guide')).toContainText(/occupied|occupies/);
      expect(await saved()).toEqual(before);
      await page.keyboard.press('Escape');
      await expect(catalog).toBeVisible();
      await page.mouse.click(destination.x, destination.y);
      await expect(ui.getByRole('button', { name: 'Rotate furniture' })).toBeInViewport();
      await ui.getByRole('button', { name: 'Rotate furniture' }).click();
      await ui.getByRole('button', { name: 'Fabric · Jade', exact: true }).click();
      await ui.getByRole('button', { name: 'Apply furniture changes' }).click();
      await expect
        .poll(saved)
        .toContainEqual(
          expect.objectContaining({ kind: 'seat', turn: 1, settings: { color: 'jade' } })
        );
      await ui.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(saved).toContainEqual(expect.objectContaining({ kind: 'seat', turn: 0 }));
      await expect.poll(saved).toEqual(before);
      expect(
        await page.evaluate(async (depot) => {
          const path = '/src/stores/productionStore.ts';
          const stock = (await import(path)).useProductionStore().data.units[depot].stock;
          return [stock.iron ?? 0, stock.regolith ?? 0];
        }, depot)
      ).toEqual([0, 0]);
      expect(errors).toEqual([]);
    }
  );

test('install a paid cinema from local storage and undo it', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { id, depot, ui } = await openRooms(page, false, {
    iron: 2,
    regolith: 3,
    wire: 3,
    silicon_wafer: 2,
  });
  const rooms = ui.getByTestId('spatial-editor');
  await ui.locator('[data-spatial-hit="6"]').click();
  await rooms.getByText('Furnished rooms', { exact: true }).click();
  await rooms.getByRole('button', { name: 'Cinema', exact: true }).click();
  await expect(rooms.getByTestId('fab-cost')).toContainText('Storage');
  await page.screenshot({ path: info.outputPath('cinema-price.png') });
  await rooms.getByRole('button', { name: 'Replace furnishings' }).click();
  await expect(rooms).toContainText('Room saved');
  await page.screenshot({ path: info.outputPath('cinema.png') });
  const stock = await page.evaluate(
    async ({ id, depot }) => {
      const path = '/src/stores/productionStore.ts',
        bp = '/src/stores/buildingStore.ts';
      const unit = (await import(path)).useProductionStore().data.units[depot];
      const site = (await import(bp))
        .useBuildingStore()
        .placedBuildings.find((s: any) => s.id === id);
      return {
        stock: unit.stock,
        kinds: site.floorPlan.interiors[1].items.map((i: any) => i.kind),
      };
    },
    { id, depot }
  );
  expect(stock.kinds).toEqual(expect.arrayContaining(['screen', 'seat', 'footstool']));
  expect(stock.stock.silicon_wafer ?? 0).toBe(0);
  await rooms.getByRole('button', { name: 'Undo' }).click();
  await expect(rooms).toContainText('Refit undone');
  expect(errors).toEqual([]);
});

test.describe('furniture material choice', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('switches the building price immediately and leaves existing materials untouched', async ({ page }, info) => {
    test.setTimeout(180_000);
    const { id, depot, ui } = await openRooms(page, false, { iron: 20, regolith: 20, wire: 10, alloy_frame: 5, fiber_roll: 5 });
    const stock = () => page.evaluate(async (depot) => {
      const path = '/src/stores/productionStore.ts';
      return { ...(await import(path)).useProductionStore().data.units[depot].stock };
    }, depot);
    const before = await stock();
    await ui.getByTestId('open-furniture').tap();
    const pricing = ui.getByTestId('furniture-pricing');
    await expect(pricing).toContainText('Basic materials');
    const sofa = ui.getByTestId('furniture-catalog').locator('[data-furnishing="sofa"]');
    await sofa.scrollIntoViewIfNeeded();
    await sofa.tap();
    await expect(ui.getByTestId('fab-cost').locator('[aria-label^="Iron ·"]')).toBeVisible();
    await pricing.locator('summary').tap();
    await pricing.getByRole('button', { name: /Components/ }).tap();
    await expect(pricing).toContainText('Furniture materials · Components');
    await expect(ui.getByTestId('fab-cost').locator('[aria-label^="Alloy Frame ·"]')).toBeVisible();
    await expect.poll(() => page.evaluate(async (id) => {
      const path = '/src/stores/buildingStore.ts';
      return (await import(path)).useBuildingStore().placedBuildings.find((site: { id: string }) => site.id === id)?.fabPricing;
    }, id)).toBe('components');
    expect(await stock()).toEqual(before);
    await page.screenshot({ path: info.outputPath('furniture-pricing-phone.png') });
    if (process.env.FURNITURE_AUDIT_DIR) await page.screenshot({ path: process.env.FURNITURE_AUDIT_DIR + '/furniture-pricing-phone.png' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: info.outputPath('furniture-pricing-desktop.png') });
    if (process.env.FURNITURE_AUDIT_DIR) await page.screenshot({ path: process.env.FURNITURE_AUDIT_DIR + '/furniture-pricing-desktop.png' });
    await pricing.locator('summary').click();
    await pricing.getByRole('button', { name: /Basic materials/ }).click();
    await expect(ui.getByTestId('fab-cost').locator('[aria-label^="Iron ·"]')).toBeVisible();
    expect(await stock()).toEqual(before);
  });
});
