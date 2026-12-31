import { test, expect } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { writeFile } from 'node:fs/promises';

for (const screen of [
  { name: 'tablet', width: 1280, height: 800, touch: true },
  { name: 'desktop', width: 1280, height: 720, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'landscape phone', width: 844, height: 390, touch: true },
]) {
  test(`unselected Manage dashboard frees terrain and restores building controls on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(150000);
    const context = await browser.newContext({
      viewport: screen,
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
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
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.keyboard.press('KeyN');
    const world = page.getByTestId('world-build-view');
    const panel = page.getByTestId('command-panel');
    await expect(panel).toHaveClass(/colony-overview/);
    await expect(panel.getByText('Colony overview', { exact: true })).toBeVisible();
    await expect(panel.getByText('Generation', { exact: true })).toBeVisible();
    await expect(panel.getByText('Demand', { exact: true })).toBeVisible();
    await expect(panel.getByText('Choose Structures to begin.', { exact: true })).toBeVisible();
    await expect(world).toHaveAttribute('data-ground-width', screen.width + 'px');
    const bounds = await panel.boundingBox();
    if (!bounds) throw Error('Missing colony dashboard');
    expect(bounds.height).toBeLessThan(250);
    expect(bounds.width).toBeLessThanOrEqual(360);
    expect(bounds.y).toBeGreaterThan(50);
    if (screen.width < screen.height) {
      expect(Math.abs(bounds.x + bounds.width / 2 - screen.width / 2)).toBeLessThan(1);
    }
    expect(bounds.y + bounds.height).toBeLessThan(screen.height - 40);
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
    await captureUi(page, info, 'colony-dashboard.png');
    // Select a real world pin and return through the building inspector close action.
    const id = await page.evaluate(async () => {
      const bUrl = '/src/stores/buildingStore.ts';
      const b = (await import(/* @vite-ignore */ bUrl)).useBuildingStore();
      const debug = (window as any).__GAME_DEBUG__;
      const id = debug.placeBuildingNearPlayer('replicator_01', -4, 8);
      const solar = debug.placeBuildingNearPlayer('solar_array_01', 6, 8);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [id, solar]);
      return id;
    });
    await expect(panel.locator('.power-metric').first()).not.toContainText('0.0 kW');
    await captureUi(page, info, 'colony-dashboard-busy.png');
    const clicks = await countUiClicks(page);
    const pin = world.locator(`button.pin[data-pin="${id}"]`);
    if (screen.touch) await pin.tap();
    else await pin.click();
    await expect(world.getByTestId('building-inspector')).toBeVisible();
    await expect(panel).not.toHaveClass(/colony-overview/);
    await captureUi(page, info, 'selected-building.png');
    const close = world.getByRole('button', { name: 'Close building inspector', exact: true });
    if (screen.touch) await close.tap();
    else await close.click();
    await expect(panel).toHaveClass(/colony-overview/);
    await expect(world).toHaveAttribute('data-ground-width', screen.width + 'px');
    expect(await clicks.count()).toBe(2);
    await writeFile(
      info.outputPath('dashboard-actions.json'),
      JSON.stringify(
        {
          device: screen.name,
          entryKeys: ['N'],
          repeatedPath: ['select building pin', 'close inspector'],
          clicks: await clicks.count(),
          scrolls: 0,
          drags: 0,
          saveCommands: 0,
          errors,
        },
        null,
        2
      )
    );
    await clicks.stop();
    await captureUi(page, info, 'colony-dashboard-return.png');
    await expect(
      panel.getByText('Select a building or line to manage it.', { exact: true })
    ).toHaveCount(0);
    // Seed distant colony sites to exercise global totals without adding nearby pins.
    await page.evaluate(async () => {
      const bUrl = '/src/stores/buildingStore.ts',
        pUrl = '/src/stores/productionStore.ts';
      const b = (await import(/* @vite-ignore */ bUrl)).useBuildingStore();
      const p = (await import(/* @vite-ignore */ pUrl)).useProductionStore();
      const sample = b.placedBuildings[0];
      const make = (id: string, blueprintId: string) => ({
        ...sample,
        id,
        blueprintId,
        position: { ...sample.position, x: sample.position.x + 2000 },
      });
      for (let i = 0; i < 99; i++)
        b.placedBuildings.push(make('scale-solar-' + i, 'solar_array_01'));
      for (let i = 0; i < 250; i++)
        b.placedBuildings.push(make('scale-load-' + i, 'replicator_01'));
      b.placedBuildings.push({
        ...make('battery-fixture', 'industrial_factory_01'),
        factoryLayout: 1,
      });
      p.data.units['battery-fixture'] = {
        stock: {},
        batches: 0,
        progress: 0,
        meter: {
          chargeKwh: 0.125,
          usedKwh: 0,
          inputKw: 0,
          demandKw: 0,
          drawKw: 0,
          connected: false,
          powered: [],
          runningBelts: [],
          runningLines: [],
        },
      };
    });
    await expect(panel.locator('.generation b')).toContainText('1200.0 kW');
    await expect(panel.getByText('Power shortfall', { exact: true })).toBeVisible();
    await expect(panel.getByText(/off grid · Connect Wire/)).toBeVisible();
    const geometry = await panel.evaluate((node) => {
      const metrics = [...node.querySelectorAll('.power-metric')].map((el) => ({
        width: el.clientWidth,
        overflow: el.scrollWidth - el.clientWidth,
      }));
      const box = node.getBoundingClientRect();
      const warningNode = node.querySelector('strong.short');
      if (!warningNode) throw Error('Missing factory warning');
      const warning = warningNode.getBoundingClientRect();
      return {
        metrics,
        panelOverflow: node.scrollWidth - node.clientWidth,
        warningVisible: warning.top >= box.top && warning.bottom <= box.bottom,
      };
    });
    expect(geometry.panelOverflow).toBeLessThan(2);
    for (const metric of geometry.metrics) expect(metric.overflow).toBeLessThan(2);
    expect(geometry.warningVisible).toBe(true);
    await captureUi(page, info, 'colony-dashboard-batteries-shortfall.png');
    await writeFile(info.outputPath('battery-geometry.json'), JSON.stringify(geometry, null, 2));
    expect(errors).toEqual([]);
    await context.close();
  });
}
