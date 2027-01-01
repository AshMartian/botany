import { expectRightInspector, inspectorBounds } from './helpers/inspector';
import { chooseStructure } from './helpers/construction';
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const evidence = path.resolve('test-results/command-inspector');
async function loadWorld(page: Page) {
  fs.mkdirSync(evidence, { recursive: true });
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
}

async function start(page: Page) {
  await loadWorld(page);
  const processor = await page.evaluate(async () => {
    const bUrl = '/src/stores/buildingStore.ts',
      pUrl = '/src/stores/productionStore.ts',
      mUrl = '/src/stores/machineStore.ts';
    const b = (await import(/* @vite-ignore */ bUrl)).useBuildingStore(),
      p = (await import(/* @vite-ignore */ pUrl)).useProductionStore(),
      m = (await import(/* @vite-ignore */ mUrl)).useMachineStore();
    const debug = (window as any).__GAME_DEBUG__;
    const processor = debug.placeBuildingNearPlayer('replicator_01', -7, 12);
    const storage = debug.placeBuildingNearPlayer('storage_depot_01', 7, 12);
    if (!(await m.toggleMachineEnabled(processor, false))) throw Error('Standby setup failed');
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [processor, storage]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[processor] = {
        stock: { iron_ore: 4, iron: 2 },
        recipeId: 'refine_iron_ore',
        batches: 2,
        progress: 8,
        status: 'Paused · standby or no power',
      };
      production.units[storage] = {
        stock: { regolith: 80 },
        batches: 0,
        progress: 0,
        status: 'Storage ready',
      };
      return '';
    });
    debug.openMachineMenu(processor, 'replicator_01');
    return processor;
  });
  await page.getByTestId('world-from-machine').click();
  await expect(page.getByTestId('station-inspector')).toBeVisible();
  return processor;
}

test('desktop inspector uses real item icons and standby, collection and supply retain game transactions', async ({
  page,
}) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const processor = await start(page);
  const panel = page.getByTestId('command-panel'),
    station = page.getByTestId('station-inspector');
  const rect = await inspectorBounds(panel);
  expect(rect.x).toBeGreaterThan(800);
  expect(rect.width).toBeLessThanOrEqual(400);
  const pause = station.getByRole('button', { name: 'Resume production', exact: true });
  const geometry = await page.getByTestId('station-controls').evaluate((node) => {
    const row = node.getBoundingClientRect(),
      button = node.children[1].querySelector('button')?.getBoundingClientRect();
    if (!button) throw Error('Missing centered pause control');
    return {
      error: Math.abs(button.x + button.width / 2 - (row.x + row.width / 2)),
      text: node.children[1].textContent?.trim(),
    };
  });
  expect(geometry.error).toBeLessThan(1);
  expect(geometry.text).toBe('');
  await pause.click();
  // The sticky action can scroll into focus. Only visible diagrams animate.
  await page.getByTestId('production-flow').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('production-flow')).toHaveClass(/is-running/);
  expect(
    await page
      .getByTestId('production-flow')
      .locator('.flow-link path')
      .first()
      .evaluate((node) => getComputedStyle(node).animationName)
  ).toMatch(/^production-flow/);
  const icons = await station.locator('img[data-item-id]').evaluateAll((nodes) =>
    nodes.map((node) => ({
      id: node.getAttribute('data-item-id'),
      src: node.getAttribute('src'),
      loaded: (node as HTMLImageElement).naturalWidth > 0,
    }))
  );
  const definitions = await page.evaluate(async () => {
    const url = '/src/models/machines/Production.ts';
    const { productionItem } = await import(/* @vite-ignore */ url);
    return Object.fromEntries(['iron_ore', 'iron'].map((id) => [id, productionItem(id).iconPath]));
  });
  expect(icons.length).toBeGreaterThan(1);
  for (const icon of icons) {
    if (!icon.id) throw Error('Missing item ID');
    expect(icon.src).toBe(definitions[icon.id]);
    expect(icon.loaded).toBe(true);
  }
  await panel.evaluate((element) => {
    element.scrollTop = 0;
  });
  await station.locator('.station-heading').click({ position: { x: 10, y: 10 } });
  await page.screenshot({
    path: path.join(evidence, 'desktop-running.png'),
    animations: 'disabled',
  });
  await station.getByRole('button', { name: 'Pause production', exact: true }).click();
  await page.getByTestId('production-flow').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('production-flow')).not.toHaveClass(/is-running/);
  const state = async () =>
    page.evaluate(async (id) => {
      const url = '/src/stores/productionStore.ts';
      return (await import(/* @vite-ignore */ url)).useProductionStore().data.units[id];
    }, processor);
  const before = await state();
  await page.waitForTimeout(1250);
  const after = await state();
  expect(after.progress).toBe(before.progress);
  expect(after.batches).toBe(before.batches);
  expect(after.stock).toEqual(before.stock);
  // Tooltip is outside the scrolling inspector and Escape must not close the world view.
  await station.getByRole('button', { name: 'Station information', exact: true }).focus();
  await expect(page.getByRole('tooltip', { name: /Molecular fabricator/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip', { name: /Molecular fabricator/i })).toHaveCount(0);
  await expect(panel).toBeVisible();
  await station.getByRole('button', { name: 'Collect 2 Iron', exact: true }).click();
  await expect(station.getByRole('button', { name: 'Collect 0 Iron', exact: true })).toBeDisabled();
  expect((await state()).stock.iron ?? 0).toBe(0);
  await station.getByRole('button', { name: 'Move items' }).click();
  const quantity = station.getByRole('spinbutton', { name: 'Quantity' });
  const pack = station.getByTestId('stock-pack-iron');
  const buffer = station.getByTestId('stock-here-iron');
  await pack.click();
  expect((await state()).stock.iron ?? 0).toBe(0);
  await quantity.fill('10');
  await pack.dragTo(station.locator('[data-shelf="here"]'));
  await expect(buffer).toHaveAccessibleName('Iron · 2');
  await expect(quantity).toHaveValue('2');
  await expect(station.getByRole('status')).toContainText('Items loaded. 2 Iron');
  await buffer.dragTo(station.locator('[data-shelf="pack"]'));
  await expect(pack).toHaveAccessibleName('Iron · 2');
  await expect(station.getByRole('status')).toContainText('Items collected. 2 Iron');
  expect((await state()).stock.iron ?? 0).toBe(0);
  await chooseStructure(page, 'replicator_01');
  await page.getByRole('button', { name: /^Materials/ }).click();
  const material = page.locator('.supply-material[data-resource="Regolith"]');
  await expect(material).toContainText('80 available');
  await expect(material).toContainText('Storage · 3 allocated');
  await expect(material).toContainText('Pack · 0 allocated');
  await page.screenshot({ path: path.join(evidence, 'desktop-supply.png') });
  await expect(page.getByRole('checkbox', { name: /Nearby storage/ })).toHaveCount(0);
  // Simulate the supplying zone going offline while the preview is open.
  const setAvailable = (available: boolean) =>
    page.evaluate(async (available) => {
      const bp = '/src/stores/buildingStore.ts',
        cp = '/src/stores/colonyStore.ts';
      const zone = (await import(bp))
        .useBuildingStore()
        .placedBuildings.find((b: { blueprintId: string }) => b.blueprintId === 'storage_depot_01');
      (await import(cp)).useColonyStore().data.disabled[zone.id] = !available;
    }, available);
  await setAvailable(false);
  await expect(material).toContainText('Missing 3 Regolith');
  await expect(page.getByTestId('world-place')).toBeDisabled();
  await page.screenshot({ path: path.join(evidence, 'desktop-shortage.png') });
  await setAvailable(true);
  await expect(material).toContainText('80 available');
  fs.writeFileSync(
    path.join(evidence, 'desktop.json'),
    JSON.stringify(
      {
        geometry,
        icons,
        preserved: { progress: before.progress, batches: before.batches, stock: before.stock },
        errors,
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
});

test.describe('touch command dock', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 1024, height: 768 },
    reducedMotion: 'reduce',
  });
  test('keeps factory bays, rover dispatch and connection pickers in the landscape inspector', async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 906, height: 568 });
    await loadWorld(page);
    const truck = await page.evaluate(async () => {
      const bUrl = '/src/stores/buildingStore.ts',
        pUrl = '/src/stores/productionStore.ts';
      const buildings = (await import(bUrl)).useBuildingStore();
      const production = (await import(pUrl)).useProductionStore();
      const debug = (window as any).__GAME_DEBUG__;
      const factory = debug.placeBuildingNearPlayer('industrial_factory_01', -5, 6);
      const rover = debug.placeBuildingNearPlayer('hauler_01', 6, 6);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(buildings, [factory, rover]);
      await production.load();
      debug.openMachineMenu(factory, 'industrial_factory_01');
      return rover;
    });
    await page.getByTestId('world-from-machine').tap();
    const ui = page.getByTestId('world-build-view');
    const panel = ui.getByTestId('command-panel');
    const verify = async (name: string) => {
      await expectRightInspector(panel, 906, 568);
      await page.screenshot({ path: info.outputPath(name + '.png') });
    };
    await panel.getByTestId('factory-vacant').locator('summary').tap();
    await panel.getByTestId('factory-bay-4').tap();
    await panel.getByTestId('factory-kind-press').tap();
    await expect(panel.getByTestId('factory-kind-press')).toHaveAttribute('aria-pressed', 'true');
    await verify('factory-choices');
    await panel.getByTestId('factory-floor-toggle').tap();
    await expect(panel.getByTestId('factory-floor-toggle')).toHaveAttribute('aria-pressed', 'true');
    await verify('factory-floor');
    await ui.locator('[data-pin="' + truck + '"]').tap();
    await panel.getByRole('button', { name: 'Set route' }).tap();
    await expect(panel.getByRole('combobox', { name: 'Rover cargo' })).toBeVisible();
    await verify('rover');
    for (const name of ['Wire', 'Pipe', 'Conveyor']) {
      await ui.locator('.world-toolbar').getByRole('button', { name, exact: true }).tap();
      await expect(panel.getByRole('combobox', { name: 'Line source' })).toBeVisible();
      await expect(panel.getByRole('combobox', { name: 'Line destination' })).toBeVisible();
      await verify(name);
    }
    expect(errors).toEqual([]);
  });

  test('tablet, portrait phone and landscape keep actions and information reachable', async ({
    page,
  }) => {
    test.setTimeout(150000);
    await start(page);
    const panel = page.getByTestId('command-panel');
    for (const [width, height] of [
      [1024, 768],
      [906, 568],
      [390, 844],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height });
      if (width > height) {
        await expectRightInspector(panel, width, height);
      } else {
        await expect
          .poll(async () => (await inspectorBounds(panel))?.y)
          .toBeGreaterThan(height * 0.45);
        await page.screenshot({ path: path.join(evidence, `touch-collapsed-${width}.png`) });
        await panel.getByRole('button', { name: 'Expand command dock', exact: true }).tap();
      }
      await page.getByTestId('production-flow').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('production-flow')).toBeInViewport();
      const chart = await inspectorBounds(page.getByTestId('production-flow'));
      const controls = await inspectorBounds(page.getByTestId('station-controls'));
      expect(chart.y + chart.height).toBeLessThanOrEqual(controls.y + 1);
      const pause = panel.getByRole('button', {
        name: /Resume production|Pause production/,
        exact: true,
      });
      await pause.scrollIntoViewIfNeeded();
      await expect(pause).toBeInViewport();
      const size = await inspectorBounds(pause);
      expect(size.width).toBeGreaterThanOrEqual(44);
      expect(size.height).toBeGreaterThanOrEqual(44);
      await page
        .getByTestId('station-controls')
        .screenshot({ path: path.join(evidence, `touch-controls-${width}.png`) });
      await panel
        .getByRole('button', { name: 'Station information', exact: true })
        .scrollIntoViewIfNeeded();
      await panel.getByRole('button', { name: 'Station information', exact: true }).tap();
      await expect(page.getByRole('tooltip', { name: /Molecular fabricator/i })).toBeVisible();
      const tooltip = await inspectorBounds(page.getByRole('tooltip', { name: /Molecular fabricator/i }));
      expect(tooltip.x).toBeGreaterThanOrEqual(0);
      expect(tooltip.x + tooltip.width).toBeLessThanOrEqual(width);
      expect(tooltip.y + tooltip.height).toBeLessThanOrEqual(height);
      await page.keyboard.press('Escape');
      // Reduced motion must also work while the real station is processing, not just paused.
      await panel.getByRole('button', { name: 'Resume production', exact: true }).click();
      await page.getByTestId('production-flow').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('production-flow')).toHaveClass(/is-running/);
      expect(
        await page
          .getByTestId('production-flow')
          .locator('.flow-link path')
          .first()
          .evaluate((node) => getComputedStyle(node).animationName)
      ).toBe('none');
      await panel.getByRole('button', { name: 'Pause production', exact: true }).click();
      await panel.evaluate((element) => {
        element.scrollTop = 0;
      });
      await panel.locator('.station-heading').click({ position: { x: 10, y: 10 } });
      await page.screenshot({ path: path.join(evidence, `touch-dock-${width}.png`) });
      if (width < height)
        await panel.getByRole('button', { name: 'Collapse command dock', exact: true }).tap();
    }
  });
});
