import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { chooseWorldTool } from './helpers/construction';
import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { chooseStructure, fundDesign } from './helpers/construction';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL) throw new Error('Drone controls require a Playwright baseURL.');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
});

async function launchByTouch(page: Page) {
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  await fly(page);
  await expect(page.getByTestId('structure-market')).toBeVisible();
}

async function spawn(page: Page) {
  // Keep this construction fixture in its saved surface scene.
  await seedLegacyTerrainLocation(page);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.locator('#canvas').focus();
}

async function state(page: Page) {
  return page.evaluate(async () => {
    const camera = window.scene.activeCamera;
    if (!camera) throw new Error('Expected an active camera');
    const path = '/src/stores/buildingStore.ts';
    const b = (await import(path)).useBuildingStore();
    const [x, y, z] = camera.globalPosition.asArray();
    const forward = camera.getForwardRay().direction;
    return {
      x,
      y,
      z,
      yaw: Math.atan2(forward.x, forward.z),
      pitch: forward.y,
      aim: b.worldAim,
      count: b.placedBuildings.length,
      active: camera.name,
      held: (window as any).__GAME_DEBUG__.getInputState(),
    };
  });
}

const drone = (page: Page) => page.getByTestId('world-build-view');
async function fly(page: Page) {
  await expect(drone(page)).toHaveAttribute('data-camera', 'drone');
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
}

test('launch, pan and land from the keyboard without losing a placement', async ({ page }) => {
  await spawn(page);
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      items = '/src/models/inventory/items/index.ts',
      pp = '/src/stores/playerStore.ts';
    const { Regolith } = await import(items);
    await (await import(ip))
      .useInventoryStore()
      .addItem((await import(pp)).usePlayerStore().selfPlayerId, new Regolith(40));
    const heights: number[] = [];
    (window as any).heights = heights;
    window.scene.onAfterRenderObservable.add(() => {
      const cam = window.scene.activeCamera;
      if (cam?.name === 'construction-view') heights.push(cam.globalPosition.y);
    });
  });
  const start = await state(page);
  await page.keyboard.press('b');
  await fly(page);
  const market = page.getByTestId('structure-market');
  const factory = market.getByTestId('blueprint-industrial_factory_01');
  await factory.hover();
  const quote = page.getByTestId('blueprint-cost');
  await expect(quote).toHaveAttribute('data-blueprint-id', 'industrial_factory_01');
  await expect(quote).toContainText(/Iron\s*0 \/ 15/);
  await expect(quote).toContainText(/Regolith\s*40 \/ 18/);
  const canvas = factory.locator('canvas');
  await expect(canvas).toHaveAttribute('data-preview', 'ready');
  const frame = await canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await expect
    .poll(() =>
      canvas.evaluate((c, first) => (c as HTMLCanvasElement).toDataURL() !== first, frame)
    )
    .toBe(true);
  await chooseStructure(page, 'replicator_01');
  await expect(page.getByTestId('world-footprint')).toBeVisible();
  const ground = page.getByTestId('world-ground');
  await expect(ground).toBeFocused();
  const initial = await state(page);
  const ascent: number[] = await page.evaluate(() => (window as any).heights);
  expect(ascent.filter((h) => h > start.y + 0.25 && h < initial.y - 0.25).length).toBeGreaterThan(
    2
  );
  const delta = (v: typeof initial) => ({
    ahead: (v.x - initial.x) * Math.sin(initial.yaw) + (v.z - initial.z) * Math.cos(initial.yaw),
    right: (v.x - initial.x) * Math.cos(initial.yaw) - (v.z - initial.z) * Math.sin(initial.yaw),
  });
  // Framing a design leaves Terr-A still. A manual pan can then start a run.
  expect(initial.held.isMoving).toBe(false);
  await page.keyboard.down('w');
  await expect.poll(async () => delta(await state(page)).ahead).toBeGreaterThan(1);
  await page.keyboard.up('w');
  for (const [key, axis, sign] of [
    ['s', 'ahead', -1],
    ['a', 'right', -1],
    ['d', 'right', 1],
    ['ArrowUp', 'ahead', 1],
    ['ArrowDown', 'ahead', -1],
    ['ArrowLeft', 'right', -1],
    ['ArrowRight', 'right', 1],
  ] as const) {
    const before = delta(await state(page))[axis];
    await page.keyboard.press(key);
    await expect
      .poll(async () => sign * (delta(await state(page))[axis] - before))
      .toBeGreaterThan(0.04);
  }
  await page.keyboard.down('w');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(150);
  const paused = await state(page);
  expect(paused.held.isMoving).toBe(false);
  await page.waitForTimeout(200);
  expect((await state(page)).z).toBeCloseTo(paused.z, 3);
  await page.keyboard.up('w');
  const drag = async (button: 'right' | 'middle') => {
    await page.mouse.move(430, 370);
    await page.mouse.down({ button });
    await page.mouse.move(554, 411, { steps: 5 });
    await page.mouse.up({ button });
  };
  await drag('right');
  const pan = await state(page);
  expect(Math.hypot(pan.x - paused.x, pan.z - paused.z)).toBeGreaterThan(1);
  expect(pan.yaw).toBeCloseTo(initial.yaw, 3);
  await drag('middle');
  const orbit = await state(page);
  expect(Math.abs(orbit.yaw - pan.yaw)).toBeGreaterThan(0.5);
  expect(Math.abs(orbit.pitch - pan.pitch)).toBeGreaterThan(0.03);
  await page.mouse.wheel(0, -250);
  await expect.poll(async () => (await state(page)).y).toBeLessThan(orbit.y - 1);
  await page.mouse.wheel(0, 250);
  await expect.poll(async () => (await state(page)).y).toBeGreaterThan(orbit.y - 1);
  expect((await state(page)).aim).toEqual(initial.aim);
  await fundDesign(page, 'water_extractor_01');
  await chooseStructure(page, 'water_extractor_01');
  await expect(page.getByTestId('placement-survey')).toContainText('Scan nearby ground for water.');
  const atPump = await state(page);
  await chooseWorldTool(page, 'Craft');
  await page.getByRole('searchbox').fill('wire');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await expect(ground).toBeFocused();
  await expect(page.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'water_extractor_01'
  );
  expect((await state(page)).aim).toEqual(atPump.aim);
  expect((await state(page)).x).toBeCloseTo(atPump.x, 3);
  await chooseStructure(page, 'replicator_01');
  await page.getByTestId('place-on-foot').click();
  await expect.poll(async () => (await state(page)).active).toBe(start.active);
  await page.keyboard.press('n');
  await fly(page);
  await expect(page.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'replicator_01'
  );
  await drone(page).getByLabel('Center on player').click();
  await page.mouse.click(510, 340);
  await expect(page.getByTestId('world-place')).toBeEnabled();
  await page.getByTestId('world-place').click();
  await expect.poll(async () => (await state(page)).count).toBe(initial.count + 1);
  // The site appears in the store before construction unlocks the controls.
  await expect(drone(page).getByRole('button', { name: 'Place another' })).toBeEnabled();
  // Build can leave the pointer over a newly mounted inspector help button.
  await page.mouse.move(510, 340);
  await expect(page.locator('.command-tooltip')).toHaveCount(0);
  await drone(page).getByTestId('build-grid-mode').click();
  const help = page.locator('.icon-select-popup .camera-reference');
  await expect(help).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(drone(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await state(page)).active).toBe(start.active);
  await page.keyboard.press('n');
  await fly(page);
  await expect(drone(page).getByRole('button', { name: 'Manage', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.keyboard.press('n');
  await expect.poll(async () => (await state(page)).active).toBe(start.active);
});

test.describe('touch navigation', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('pinch, twist and pan cancel the single-finger edit without drawing a road or changing the preview', async ({
    page,
    context,
  }) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await spawn(page);
    await fundDesign(page, 'replicator_01');
    await launchByTouch(page);
    await chooseStructure(page, 'replicator_01');
    await expect(page.getByTestId('world-footprint')).toBeVisible();
    const move = async (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      ...points: [x: number, y: number, id?: number][]
    ) => {
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y, id], i) => ({ x, y, id: id ?? i + 1 })),
      });
    };
    const pinch = async () => {
      // Keep both contacts on the terrain, above the portrait site tools.
      await move('touchStart', [134, 225]);
      await move('touchMove', [149, 244]);
      await move('touchStart', [149, 244], [235, 244]);
      await move('touchMove', [106, 198], [276, 285]);
      await move('touchMove', [139, 210], [309, 297]);
      // Lift the second finger, then continue dragging with the first.
      await move('touchEnd', [309, 297, 2]);
      await move('touchMove', [144, 254]);
      await move('touchEnd');
    };
    const start = await state(page);
    await pinch();
    const after = await state(page);
    expect(after.aim).toEqual(start.aim);
    expect(after.y).toBeLessThan(start.y - 8);
    expect(Math.abs(after.yaw - start.yaw)).toBeGreaterThan(0.2);
    await page.getByTestId('world-ground').tap({ position: { x: 117, y: 240 } });
    await expect.poll(async () => (await state(page)).aim).not.toEqual(start.aim);
    await chooseWorldTool(page, 'Roads', true);
    const pins = drone(page).locator('[data-road-pin]');
    const count = await pins.count();
    await pinch();
    await expect(pins).toHaveCount(count);
    await move('touchStart', [147, 230]);
    await move('touchMove', [244, 233]);
    await move('touchCancel');
    await expect(pins).toHaveCount(count);
    expect((await state(page)).count).toBe(start.count);
    await drone(page).getByLabel('Minimize site tools').tap();
    await expect(drone(page).getByLabel('Show site tools')).toBeVisible();
    await page.getByTestId('world-ground').tap({ position: { x: 127, y: 245 } });
    await expect.poll(() => pins.count()).toBeGreaterThan(count);
  });
});

test('inspect costs, search by material and resume a scrolled design without spending', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await spawn(page);
  const before = await state(page);
  await page.keyboard.press('b');
  await fly(page);
  const market = page.getByTestId('structure-market');
  const search = market.getByRole('searchbox');
  const rack = market.locator('.rack');
  const quote = page.getByTestId('blueprint-cost');
  const factory = market.getByTestId('blueprint-industrial_factory_01');
  const idle = await state(page);
  await search.fill('wire');
  await search.press('ArrowLeft');
  await search.press('w');
  await expect(factory).toBeHidden();
  await search.fill('wire');
  await expect(factory).toBeVisible();
  expect((await state(page)).x).toBeCloseTo(idle.x, 3);
  expect((await state(page)).z).toBeCloseTo(idle.z, 3);
  await factory.focus();
  await expect(quote.locator('.bill img')).toHaveCount(4);
  await expect(quote).toHaveAttribute('data-blueprint-id', 'industrial_factory_01');
  await expect(factory.locator('canvas')).toHaveAttribute('data-preview', 'ready');
  const still = await factory.locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.waitForTimeout(260);
  expect(
    await factory
      .locator('canvas')
      .evaluate((c: HTMLCanvasElement, previous) => c.toDataURL() === previous, still)
  ).toBe(true);
  await expect(factory).toBeEnabled();
  await expect(quote.getByTestId('plan-blueprint')).toBeEnabled();
  await expect(quote.getByTestId('preview-blueprint')).toHaveCount(0);
  await factory.press('Enter');
  await expect(market).toBeVisible();
  await expect(factory).toHaveAttribute('aria-pressed', 'false');
  await expect(factory).toHaveCSS('filter', 'saturate(0)');
  await market.getByLabel('In budget').check();
  await expect(factory).toBeHidden();
  await market.getByLabel('In budget').uncheck();
  await fundDesign(page, 'industrial_factory_01');
  await expect(factory).not.toHaveClass(/unfunded/);
  await factory.press('Enter');
  await expect(page.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'industrial_factory_01'
  );
  await page.getByTestId('back-to-market').click();
  await expect(search).toHaveValue('wire');
  await search.fill('zzzz');
  await market.getByRole('button', { name: 'Clear filters' }).click();
  const last = rack.getByRole('button').last();
  const lastId = (await last.getAttribute('data-testid'))?.slice('blueprint-'.length);
  if (!lastId) throw new Error('Expected a structure id');
  await fundDesign(page, lastId);
  await last.scrollIntoViewIfNeeded();
  const scroll = await rack.evaluate((el) => el.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await last.click();
  await expect(market).toBeHidden();
  await page.getByTestId('back-to-market').click();
  await expect(last).toBeInViewport();
  await last.hover();
  await expect(quote).toHaveAttribute('data-blueprint-id', lastId);
  await expect.poll(() => rack.evaluate((el) => el.scrollTop)).toBeCloseTo(scroll, 0);
  await page.keyboard.press('Escape');
  await expect(quote).toBeHidden();
  await expect(market).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('selected-structure')).toHaveAttribute('data-blueprint-id', lastId);
  expect((await state(page)).count).toBe(before.count);
});

test.describe('landscape marketplace', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });
  test('switch designs by touch and exit with the toolbar unobscured', async ({ page }) => {
    await spawn(page);
    await fundDesign(page, 'replicator_01');
    await launchByTouch(page);
    const market = page.getByTestId('structure-market');
    const done = drone(page).getByRole('button', { name: 'Done', exact: true });
    await done.tap({ trial: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await market.getByRole('button', { name: 'Filter by Vehicles' }).tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(market.getByTestId('blueprint-industrial_factory_01')).toBeHidden();
    await market.getByRole('button', { name: 'Show all' }).tap();
    const card = market.getByTestId('blueprint-industrial_factory_01');
    await expect(card).toHaveClass(/unfunded/);
    await card.tap();
    const quote = page.getByTestId('blueprint-cost');
    await expect(quote.getByTestId('plan-blueprint')).toBeEnabled();
    await expect(page.getByTestId('preview-blueprint')).toHaveCount(0);
    await fundDesign(page, 'industrial_factory_01');
    await expect(quote).toContainText('Power Core');
    await quote.getByTestId('preview-blueprint').tap();
    await expect(page.getByTestId('selected-structure')).toHaveAttribute(
      'data-blueprint-id',
      'industrial_factory_01'
    );
    await done.tap({ trial: true });
    await fly(page);
    const y = (await state(page)).y;
    await page.getByTestId('back-to-market').tap();
    await market.getByTestId('blueprint-replicator_01').tap();
    await quote.getByTestId('preview-blueprint').tap();
    await expect.poll(async () => (await state(page)).y).toBeLessThan(y - 5);
    await done.tap();
    await expect(drone(page)).toBeHidden();
  });
});

test('the marketplace keeps a held kit in budget and resumes it without consuming the stack', async ({
  page,
}) => {
  await spawn(page);
  const stack = await page.evaluate(async () => {
    const items = '/src/models/inventory/items/index.ts',
      inventory = '/src/stores/inventoryStore.ts',
      buildings = '/src/stores/buildingStore.ts';
    const { WindTurbineKit } = await import(items);
    const pack = (await import(inventory)).useInventoryStore();
    const kit = new WindTurbineKit(2);
    await pack.addItem(pack.currentPlayerId, kit);
    const item = pack.items.find((i: { id: string }) => i.id === kit.id);
    if (
      !item ||
      !(await import(buildings))
        .useBuildingStore()
        .startPlacementFromInventory(item.stackId, 'wind_turbine_01')
    )
      throw new Error('Kit missing');
    return item.stackId;
  });
  await fly(page);
  await page.getByTestId('back-to-market').click();
  const market = page.getByTestId('structure-market');
  await market.getByLabel('In budget').check();
  await expect(market.getByTestId('blueprint-wind_turbine_01')).toBeVisible();
  await market.getByTestId('blueprint-wind_turbine_01').hover();
  await expect(page.getByTestId('blueprint-cost')).toContainText('1 kit from pack');
  await chooseStructure(page, 'wind_turbine_01');
  await expect(drone(page).getByText('Using 1 kit from your pack')).toBeVisible();
  await page.keyboard.press('Escape');
  const qty = await page.evaluate(async (stackId) => {
    const inventory = '/src/stores/inventoryStore.ts';
    return (await import(inventory))
      .useInventoryStore()
      .items.find((i: { stackId: string }) => i.stackId === stackId)?.quantity;
  }, stack);
  expect(qty).toBe(2);
});

test('tall structures view keeps a small dock, five SVG tabs and a live budget gate', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1205, height: 1269 });
  await spawn(page);
  await page.keyboard.press('b');
  await fly(page);
  const market = page.getByTestId('structure-market');
  const dock = drone(page).getByLabel('Drone controls', { exact: true });
  await expect(market.locator('nav button svg')).toHaveCount(5);
  const rect = await dock.boundingBox();
  expect(rect?.height).toBeLessThanOrEqual(60);
  expect(rect?.y).toBeGreaterThan(1180);
  const card = market.getByTestId('blueprint-polar_harvester_01');
  await expect(card).toHaveClass(/unfunded/);
  await expect(card).toHaveCSS('filter', 'saturate(0)');
  await card.hover();
  const box = await card.boundingBox();
  if (!box) throw Error('Missing harvester');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(card).toHaveAttribute('aria-pressed', 'false');
  await expect(market).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Polar Harvester/ })).toBeVisible();
  await expect(page.getByTestId('plan-blueprint')).toBeEnabled();
  await page.keyboard.press('Escape');
  await fundDesign(page, 'replicator_01');
  await expect(market.getByTestId('blueprint-replicator_01')).not.toHaveClass(/unfunded/);
  await expect(card.locator('canvas')).toHaveAttribute('data-preview', 'ready');
  await expect(market.getByTestId('blueprint-storage_depot_01').locator('canvas')).toHaveAttribute(
    'data-preview',
    'ready'
  );
  await expect
    .poll(() => market.locator('canvas[data-preview="ready"]').count())
    .toBeGreaterThanOrEqual(15);
  // The turntable can report ready while only the arm's accent materials are visible.
  const replicator = market.getByTestId('blueprint-replicator_01').locator('canvas');
  await expect
    .poll(() =>
      replicator.evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const pixels = canvas.getContext('2d')?.getImageData(0, 0, width, height).data;
        if (!pixels) return 0;
        let solid = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 240) solid++;
        return solid / (width * height);
      })
    )
    .toBeGreaterThan(0.08);
  await page.screenshot({ path: info.outputPath('structures.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(market.locator('nav button svg')).toHaveCount(5);
  // A quest notice must not intercept the second toolbar row in portrait.
  await drone(page)
    .getByRole('button', { name: /^Site tools/ })
    .click({ trial: true });
  expect(await market.locator('nav').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
    true
  );
  await page.screenshot({ path: info.outputPath('structures-portrait.png') });
});
