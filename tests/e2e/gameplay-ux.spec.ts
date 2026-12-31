import { chooseWorldTool } from './helpers/construction';
import { chooseOption } from './helpers/selection';
import { test, expect, type Locator } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

test('expanded guidance, catalog and machine controls remain reachable without clipping', async ({
  page,
  isMobile,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const evidence = path.resolve('playtest-results/ux-audit');
  mkdirSync(evidence, { recursive: true });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Babylon GUI measurements are in render pixels; the HUD must retain its
  // intended CSS size when the low preset renders the world below screen size.
  await expect
    .poll(() =>
      page.evaluate(
        (expected) => {
          const map = (window as any).miniMap,
            engine = (window as any).scene.getEngine();
          const measure = map?.mapContainer?._currentMeasure;
          const cssScale = engine.getRenderingCanvas().clientWidth / engine.getRenderWidth();
          return Math.abs(measure?.width * cssScale - expected) <= cssScale + 0.01;
        },
        isMobile ? 72 : 152
      )
    )
    .toBe(true);
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-hud-minimap.png`) });
  // Deliberately seeded UI stress fixture; no progression/economy timing is inferred from it.
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts',
      qp = '/src/stores/questStore.ts',
      wp = '/src/models/terrain/WorldManager.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      c = (await import(cp)).useColonyStore(),
      q = (await import(qp)).useQuestStore(),
      origin = (await import(wp)).default.getGlobalPlayerPosition(),
      debug = (window as any).__GAME_DEBUG__;
    const result: Record<string, string> = {};
    for (const [name, type, x, z] of [
      ['replicator', 'replicator_01', -12, -12],
      ['rover', 'hauler_01', 12, -12],
      ['depot', 'rover_pad_01', 24, -12],
      ['tank', 'water_tank_01', 12, 12],
      ['trade', 'landing_pad_01', -12, 12],
      ['source', 'storage_depot_01', 24, 12],
      ['dest', 'storage_depot_01', 24, 24],
      ['quarry', 'excavator_01', -24, -12],
      ['wind', 'wind_turbine_01', -24, 24],
      ['wind2', 'wind_turbine_01', -24, 36],
    ] as const)
      result[name] = debug.placeBuildingNearPlayer(type, x, z);
    for (const s of b.placedBuildings) {
      s.anchorVersion = 2;
      s.globalPosition = {
        x: s.position.x + origin.x,
        y: s.position.y,
        z: s.position.z + origin.z,
      };
    }
    b.placedBuildings.find((s: any) => s.id === result.replicator).paidMaterials = { Regolith: 3 };
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[result.rover] = {
        stock: {},
        batches: 0,
        progress: 0,
        energyWh: 90,
        condition: 50,
        sourceId: result.source,
        destinationId: result.dest,
        itemId: 'maintenance_kit',
      };
      production.units[result.depot] = { stock: { maintenance_kit: 4 }, batches: 0, progress: 0 };
      production.units[result.replicator] = {
        stock: { iron: 4, wire: 2, water_ice: 3 },
        batches: 2,
        progress: 9,
        recipeId: 'craft_maintenance_kit',
      };
      const quarry = b.placedBuildings.find((s: any) => s.id === result.quarry);
      const cell = (window as any).__GAME_DEBUG__ && quarry;
      const point = cell.globalPosition,
        key = `regolith-v1:${Math.floor(point.x / 12)}:${Math.floor(point.z / 12)}`;
      production.groundCapacity[key] = 360;
      production.groundSpent[key] = 359;
      production.trades ??= {};
      production.trades[result.trade] = {
        offerId: 'silicon',
        sourceId: result.source,
        destinationId: result.dest,
        repeat: true,
        enabled: true,
        phase: 'waiting',
        elapsed: 0,
        completed: 2,
        status: 'Waiting for funded exports in source Storage Zone',
      };
      production.recovery = {
        ux: {
          id: 'ux',
          buildingId: 'removed-spare',
          blueprintId: 'excavator_01',
          position: { x: origin.x, y: 0, z: origin.z },
          stock: { iron: 2, wire: 1 },
          phase: 'ready',
        },
      };
      return '';
    });
    if (!(await c.edit((d: any) => {
      d.names[result.source] =
        'Northern Polar Outpost — component export storage with a deliberately long descriptive name';
      d.names[result.dest] = 'Southern Habitat — emergency utility and maintenance stockpile';
      d.stored[result.tank] = 20;
    }))) throw Error(c.message);
    q.completed = q.objectives.filter((o: any) => !o.optional).map((o: any) => o.id);
    return result;
  });
  const fit = async (control: Locator) => {
    // Live service/flight feedback can update between scrolling and measuring.
    // Require the control to become fully reachable; a persistent clipping error
    // still fails with its measured bounds instead of a timing-only snapshot.
    await expect(async () => {
      await control.scrollIntoViewIfNeeded();
      const result = await control.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return {
          label: e.getAttribute('aria-label') || e.textContent?.trim(),
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight,
          reachable: !!hit && (e === hit || e.contains(hit)),
        };
      });
      expect(result.left, JSON.stringify(result)).toBeGreaterThanOrEqual(-1);
      expect(result.right, JSON.stringify(result)).toBeLessThanOrEqual(result.viewportWidth + 1);
      expect(result.top, JSON.stringify(result)).toBeGreaterThanOrEqual(-1);
      expect(result.bottom, JSON.stringify(result)).toBeLessThanOrEqual(result.viewportHeight + 1);
      expect(result.reachable, JSON.stringify(result)).toBe(true);
    }).toPass({ timeout: 3000 });
  };
  if (isMobile) {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await chooseWorldTool(page, 'Craft');
  } else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('Shift+KeyB');
  }
  await page.getByTestId('tab-build').click();
  const guideToggle = page.getByTestId('quest-guide-toggle');
  await guideToggle.click();
  await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  await expect(page.getByTestId('quest-guide')).toContainText('35 / 35');
  await expect(page.getByTestId('quest-guide')).toContainText('Renew Regolith supply');
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-next-objective.png`),
  });
  for (const summary of await page.getByTestId('quest-guide').locator('details > summary').all()) {
    if (!(await summary.evaluate((e) => (e.parentElement as HTMLDetailsElement).open)))
      await summary.click();
  }
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-expanded-guide.png`),
  });
  await page.getByRole('button', { name: 'Close quest journal' }).click();
  if (isMobile) {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await chooseWorldTool(page, 'Craft');
  } else { await page.locator('#canvas').focus(); await page.keyboard.press('Shift+KeyB'); }
  await page.getByTestId('tab-build').click();
  expect(await page.locator('.hub-content').evaluate((e) => e.clientHeight)).toBeGreaterThan(140);
  await fit(page.getByTestId('place-button-moss_seeder_01'));
  const buildOverflow = await page
    .locator('.build-menu-container')
    .evaluate((e) => e.scrollWidth - e.clientWidth);
  const tooWide = await page.locator('.build-menu-container').evaluate((root) =>
    [...root.querySelectorAll('*')]
      .filter(
        (e) =>
          e.getClientRects().length &&
          e.scrollWidth > e.clientWidth + 2 &&
          getComputedStyle(e).overflowX !== 'auto'
      )
      .slice(0, 20)
      .map((e) => ({
        tag: e.tagName,
        class: e.className,
        width: e.clientWidth,
        scroll: e.scrollWidth,
      }))
  );
  expect(buildOverflow, JSON.stringify(tooWide)).toBeLessThanOrEqual(1);
  expect(
    await page.locator('.category-pills').evaluate((e) => e.scrollWidth - e.clientWidth)
  ).toBeLessThanOrEqual(1);
  const dialog = page.getByRole('dialog', { name: 'Colony Build & Craft Hub' });
  // Exercise both edges using the real focus order. Closed details can
  // report layout boxes for their controls even though they cannot take focus.
  await page.getByTestId('world-build').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator('summary').last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('world-build')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Close build menu' })).toBeFocused();
  await fit(page.getByRole('button', { name: 'Close build menu' }));
  await page.getByRole('button', { name: 'Close build menu' }).click();
  for (const [name, type] of [
    ['replicator', 'replicator_01'],
    ['rover', 'hauler_01'],
    ['depot', 'rover_pad_01'],
    ['tank', 'water_tank_01'],
    ['trade', 'landing_pad_01'],
    ['terr_a', 'terr_a'],
  ] as const) {
    if (name === 'rover')
      await page.evaluate(async (id) => {
        const p = '/src/stores/productionStore.ts';
        await (await import(p)).useProductionStore().transact(({ production }: any) => {
          production.units[id].energyWh = 0;
          return '';
        });
      }, ids.rover);
    if (name === 'trade')
      await page.evaluate(async () => {
        const c = '/src/stores/colonyStore.ts';
        (await import(c)).useColonyStore().data.aidState = 'used';
      });
    await page.evaluate(
      ({ id, type }) => (window as any).__GAME_DEBUG__.openMachineMenu(id, type),
      { id: ids[name] ?? name, type }
    );
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
    await expect(page.getByTestId('machine-close-button')).toBeFocused();
    if (name === 'replicator' || name === 'depot')
      expect(
        await page.locator('.machine-content > [data-testid]').first().getAttribute('data-testid')
      ).toBe('production-panel');
    if (name === 'rover')
      expect(
        await page.locator('.machine-content > [data-testid]').first().getAttribute('data-testid')
      ).toBe('service-panel');
    if (name === 'trade') {
      await expect(page.locator('.starter-aid')).toHaveJSProperty('open', false);
      const tradeStatus = page.getByTestId('trade-job-status');
      await expect(tradeStatus).toContainText('Waiting for funded exports');
      await expect(tradeStatus).toContainText('2 manifests delivered');
      await fit(tradeStatus);
      await page.screenshot({
        path: path.join(evidence, `${testInfo.project.name}-trade-job-status.png`),
      });
      const jobState = page.getByTestId('trade-job-state');
      const tradeForm = page.getByTestId('trade-panel').locator('form');
      expect(await tradeStatus.evaluate((e) => e.getBoundingClientRect().top)).toBeLessThan(
        await tradeForm.evaluate((e) => e.getBoundingClientRect().top)
      );
      const offerControl = page.getByRole('combobox', { name: 'Barter offer', exact: true });
      await offerControl.focus();
      const stateHeight = await jobState.evaluate((e) => e.getBoundingClientRect().height);
      const fieldTop = await offerControl.evaluate((e) => e.getBoundingClientRect().top);
      await page.evaluate(async (id) => {
        const p = '/src/stores/productionStore.ts';
        await (await import(p)).useProductionStore().transact(({ production }: any) => {
          const order = production.trades[id];
          order.phase = 'flying';
          order.elapsed = 1;
          order.escrow = { kind: 'export', stock: { iron: 3 } };
          order.status = 'Powered flight · exports paid';
          return '';
        });
      }, ids.trade);
      await expect(tradeStatus).toContainText('Powered flight');
      expect(await jobState.evaluate((e) => e.getBoundingClientRect().height)).toBeCloseTo(
        stateHeight,
        1
      );
      expect(await offerControl.evaluate((e) => e.getBoundingClientRect().top)).toBeCloseTo(
        fieldTop,
        1
      );
      await expect(offerControl).toBeFocused();
      await page.evaluate(async (id) => {
        const p = '/src/stores/productionStore.ts';
        await (await import(p)).useProductionStore().transact(({ production }: any) => {
          const order = production.trades[id];
          order.phase = 'waiting';
          order.elapsed = 0;
          delete order.escrow;
          order.status = 'Waiting for funded exports in source Storage Zone';
          return '';
        });
      }, ids.trade);
      await expect(tradeStatus).toContainText('Waiting for funded exports');
      expect(await jobState.evaluate((e) => e.getBoundingClientRect().height)).toBeCloseTo(
        stateHeight,
        1
      );
      await chooseOption(page
        .getByRole('combobox', { name: 'Export Storage Zone', exact: true }), ids.source);
      await chooseOption(page
        .getByRole('combobox', { name: 'Import Storage Zone', exact: true }), ids.dest);
      const offerSummary = page.getByTestId('trade-offer-summary');
      await expect(offerSummary).toContainText('Export 3 Iron');
      await expect(offerSummary).toContainText('Silicon');
      await expect(offerSummary).toContainText('Northern Polar Outpost');
      await expect(offerSummary).toContainText('Southern Habitat');
      await fit(offerSummary);
      await page.screenshot({
        path: path.join(evidence, `${testInfo.project.name}-trade-summary.png`),
      });
    }

    if (name === 'replicator')
      await expect(page.getByTestId('salvage-quote')).toContainText('1 Regolith');
    const controls = page.locator(
      '.machine-content input:visible, .machine-content select:visible, .machine-content button:visible'
    );
    for (const control of await controls.all()) await fit(control);
    const overflow = await page
      .locator('.machine-content')
      .evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(overflow, `${name} horizontal content overflow`).toBeLessThanOrEqual(1);
    await page.locator('.machine-content').evaluate((e) => {
      e.scrollTop = 0;
    });
    await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-${name}.png`) });
    await fit(page.getByTestId('machine-close-button'));
    await page.getByTestId('machine-close-button').click();
  }

  // A threshold crossing must update feedback without moving the form being used.
  await page.evaluate(async (id) => {
    const p = '/src/stores/productionStore.ts';
    await (await import(p)).useProductionStore().transact(({ production }: any) => {
      production.units[id].condition = 100;
      return '';
    });
    (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01');
  }, ids.replicator);
  const firstConsolePanel = page.locator('.machine-content > [data-testid]').first();
  await expect(firstConsolePanel).toHaveAttribute('data-testid', 'production-panel');
  const activeRecipe = page.getByRole('combobox', { name: 'Automatic recipe', exact: true });
  await activeRecipe.focus();
  await page.evaluate(async (id) => {
    const p = '/src/stores/productionStore.ts';
    await (await import(p)).useProductionStore().transact(({ production }: any) => {
      production.units[id].condition = 20;
      return '';
    });
  }, ids.replicator);
  await expect(firstConsolePanel).toHaveAttribute('data-testid', 'production-panel');
  await expect(activeRecipe).toBeFocused();
  await fit(activeRecipe);
  await page.getByTestId('machine-close-button').click();
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
    ids.replicator
  );
  await expect(firstConsolePanel).toHaveAttribute('data-testid', 'service-panel');
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-stable-console-order.png`),
  });
  await page.getByTestId('machine-close-button').click();
  await page.evaluate(async (id) => {
    const p = '/src/stores/productionStore.ts';
    await (await import(p)).useProductionStore().transact(({ production }: any) => {
      production.units[id].condition = 100;
      return '';
    });
  }, ids.replicator);

  // Guide shortcuts close the previous task before revealing the next one.
  await page.evaluate(async (id) => {
    const pp = '/src/stores/productionStore.ts';
    await (await import(pp)).useProductionStore().transact(({ production }: any) => {
      production.units[id].stock = {};
      production.units[id].batches = 0;
      return '';
    });
  }, ids.replicator);
  const openTerrA = async () => {
    await page.evaluate(() => (window as any).__GAME_DEBUG__.openMachineMenu('terr_a', 'terr_a'));
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
    await page.getByRole('button', { name: 'Open quest journal', exact: true }).click();
    await expect(page.getByTestId('machine-menu-overlay')).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
  };
  await openTerrA();
  const terrGuide = page.getByTestId('quest-guide');
  const selectQuest = async (id: string) => {
    const browse = terrGuide.getByRole('button', { name: '← Browse all quests' });
    if (await browse.isVisible()) await browse.click();
    await terrGuide.getByRole('button', { name: 'All quests', exact: true }).click();
    await terrGuide.getByTestId(`quest-row-${id}`).click();
  };
  await selectQuest('processing');
  await terrGuide.getByTestId('show-recipe-refine_iron').click();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const inspector = page.getByTestId('building-inspector');
  const orders = inspector.getByRole('combobox', { name: 'Building task', exact: true });
  await expect(orders).toHaveAttribute('data-value', 'orders');
  await fit(inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }));
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-guide-recipe.png`) });
  await inspector.getByRole('button', { name: 'Close building inspector' }).click();

  await openTerrA();
  await selectQuest('processing');
  await terrGuide.getByRole('button', { name: /Open Orders/ }).click();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(orders).toHaveAttribute('data-value', 'orders');
  await expect(inspector.locator('.quest-focus')).toBeInViewport();

  await openTerrA();
  await selectQuest('excavation');
  await terrGuide.getByRole('button', { name: 'Open build menu', exact: true }).click();
  await expect(page.getByTestId('machine-menu-overlay')).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const drone = page.getByTestId('world-build-view');
  const structure = drone.getByTestId('selected-structure');
  await expect(structure).toHaveAttribute('data-blueprint-id', 'excavator_01');
  await expect(structure).toContainText('Terr-C Excavator');
  await expect(drone.getByTestId('world-ground')).toBeFocused();
  await fit(structure);
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-guide-blueprint.png`),
  });
  expect(errors).toEqual([]);
});
