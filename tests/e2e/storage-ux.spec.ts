import { chooseWorldTool } from './helpers/construction';
import { test, expect, type Locator } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Deliberately seeded presentation fixture. This verifies inventories/controls and
// model gauges; it is not a funded progression or economy-pacing measurement.
test('storage inventory and world gauges share stock, capacity and custody without clipped controls', async ({
  page,
}, testInfo) => {
  const evidence = path.resolve('playtest-results/storage-audit');
  mkdirSync(evidence, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('Storage audit page error:', error.message);
  });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      ip = '/src/stores/inventoryStore.ts',
      playerp = '/src/stores/playerStore.ts',
      itemp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore(),
      inventory = (await import(ip)).useInventoryStore(),
      origin = (await import(wp)).default.getGlobalPlayerPosition(),
      debug = (window as any).__GAME_DEBUG__;
    const zone = debug.placeBuildingNearPlayer('storage_depot_01', 8, 8),
      other = debug.placeBuildingNearPlayer('storage_depot_01', 24, 8),
      rover = debug.placeBuildingNearPlayer('hauler_01', 20, 16),
      inbound = debug.placeBuildingNearPlayer('hauler_01', 24, 24);
    for (const site of b.placedBuildings) {
      site.anchorVersion = 2;
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
    }
    if (!(await m.toggleMachineEnabled(rover, false))) throw Error('Standby setup failed');
    if (!(await m.toggleMachineEnabled(inbound, false))) throw Error('Standby setup failed');
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [zone, other, rover, inbound]);
    await p.load();
    await p.transact(({ production, items }: any) => {
      items.splice(0);
      production.units[zone] = {
        stock: { regolith: 90, iron: 15, water_ice: 20, wire: 10, maintenance_kit: 1 },
        batches: 0,
        progress: 0,
      };
      production.units[other] = { stock: {}, batches: 0, progress: 0 };
      production.units[rover] = {
        stock: {},
        batches: 0,
        progress: 0,
        sourceId: zone,
        destinationId: other,
        cargo: { itemId: 'regolith', quantity: 4, remaining: 3 },
      };
      production.units[inbound] = {
        stock: {},
        batches: 0,
        progress: 0,
        sourceId: other,
        destinationId: zone,
        cargo: { itemId: 'wire', quantity: 2, remaining: 1 },
      };
      production.trades = {
        fixture_export: {
          offerId: 'silicon',
          sourceId: zone,
          destinationId: other,
          enabled: false,
          repeat: true,
          phase: 'flying',
          elapsed: 1,
          completed: 0,
          status: 'Exports reserved',
          escrow: { kind: 'export', stock: { iron: 3 } },
        },
        fixture_import: {
          offerId: 'water',
          sourceId: other,
          destinationId: zone,
          enabled: false,
          repeat: true,
          phase: 'landed',
          elapsed: 60,
          completed: 0,
          status: 'Imports held',
          escrow: { kind: 'import', stock: { water: 1 } },
        },
      };
      return '';
    });
    await inventory.addItem(
      (await import(playerp)).usePlayerStore().selfPlayerId,
      (await import(itemp)).productionItem('regolith', 3)
    );
    return { zone, other };
  });
  const reachability: any[] = [];
  const fit = async (control: Locator) => {
    await expect(async () => {
      await control.scrollIntoViewIfNeeded();
      const r = await control.evaluate((e) => {
        const b = e.getBoundingClientRect(),
          hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return {
          left: b.left,
          right: b.right,
          top: b.top,
          bottom: b.bottom,
          width: innerWidth,
          height: innerHeight,
          targetHeight: b.height,
          isControl: ['INPUT', 'BUTTON', 'SELECT', 'SUMMARY'].includes(e.tagName),
          label: e.getAttribute('aria-label') || e.textContent?.trim(),
          hit: !!hit && (hit === e || e.contains(hit)),
        };
      });
      expect(r.left, JSON.stringify(r)).toBeGreaterThanOrEqual(-1);
      expect(r.right, JSON.stringify(r)).toBeLessThanOrEqual(r.width + 1);
      expect(r.top, JSON.stringify(r)).toBeGreaterThanOrEqual(-1);
      expect(r.bottom, JSON.stringify(r)).toBeLessThanOrEqual(r.height + 1);
      expect(r.hit, JSON.stringify(r)).toBe(true);
      if (r.isControl) expect(r.targetHeight, JSON.stringify(r)).toBeGreaterThanOrEqual(43.9);
      reachability.push(r);
    }).toPass({ timeout: 5000 });
  };
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'storage_depot_01'),
    ids.zone
  );
  await expect(page.getByTestId('machine-close-button')).toBeFocused();
  await expect(page.getByTestId('storage-summary')).toContainText('136 / 240');
  await expect(page.getByTestId('storage-summary')).toContainText('104 free');
  await expect(page.getByRole('progressbar', { name: 'Storage occupancy' })).toHaveAttribute(
    'value',
    '136'
  );
  await expect(
    page.getByRole('list', { name: 'Available storage inventory' }).locator('li')
  ).toHaveCount(5);
  const firstItemVisibleAtOpen = await page
    .getByRole('list', { name: 'Available storage inventory' })
    .locator('button')
    .first()
    .evaluate((e) => {
      const r = e.getBoundingClientRect(),
        pane = e.closest('.machine-content')!.getBoundingClientRect();
      return r.top >= pane.top && r.bottom <= pane.bottom;
    });
  if ((testInfo.project.use.viewport?.height ?? 800) >= 500)
    expect(firstItemVisibleAtOpen).toBe(true);
  await page.getByTestId('storage-custody').locator('summary').click();
  await expect(page.getByTestId('storage-custody')).toContainText('4 manifests');
  await expect(page.getByTestId('storage-custody')).toContainText('Reserved export');
  await expect(page.getByTestId('storage-custody')).toContainText('Import held');
  const resource = page.getByRole('combobox', { name: 'Resource', exact: true });
  const quantity = page.getByRole('spinbutton', { name: 'Quantity', exact: true });
  await quantity.fill('4');
  await expect(
    page.getByRole('button', { name: 'Load from inventory', exact: true })
  ).toBeDisabled();
  await quantity.fill('0');
  await expect(
    page.getByRole('button', { name: 'Collect to inventory', exact: true })
  ).toBeDisabled();
  await quantity.fill('3');
  await expect(
    page.getByRole('button', { name: 'Load from inventory', exact: true })
  ).toBeEnabled();
  const transferSnapshot = () =>
    page.evaluate(async (id) => {
      const pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts';
      const p = (await import(pp)).useProductionStore(),
        inventory = (await import(ip)).useInventoryStore();
      return {
        buffered: p.data.units[id].stock.regolith,
        carried: inventory.items
          .filter((item: any) => item.id === 'regolith')
          .reduce((sum: number, item: any) => sum + item.quantity, 0),
      };
    }, ids.zone);
  const transferProof = [await transferSnapshot()];
  await page.getByRole('button', { name: 'Load from inventory', exact: true }).click();
  await expect(page.getByTestId('storage-summary')).toContainText('139 / 240');
  await expect(page.getByTestId('storage-transfer-status')).toContainText('Items loaded.');
  transferProof.push(await transferSnapshot());
  await page.getByRole('button', { name: 'Collect to inventory', exact: true }).click();
  await expect(page.getByTestId('storage-summary')).toContainText('136 / 240');
  await expect(page.getByTestId('storage-transfer-status')).toContainText('Items collected.');
  transferProof.push(await transferSnapshot());
  expect(transferProof).toEqual([
    { buffered: 90, carried: 3 },
    { buffered: 93, carried: 0 },
    { buffered: 90, carried: 3 },
  ]);
  await resource.focus();
  await page.evaluate(async (id) => {
    const p = '/src/stores/productionStore.ts';
    await (await import(p)).useProductionStore().transact(({ production }: any) => {
      production.units[id].stock.regolith = 91;
      return '';
    });
  }, ids.zone);
  await expect(page.getByTestId('storage-summary')).toContainText('137 / 240');
  await expect(resource).toBeFocused();
  const focusRetained = await resource.evaluate((e) => e === document.activeElement);
  const custodyText = await page.getByTestId('storage-custody').textContent();
  for (const control of await page
    .locator(
      '.machine-content button:visible, .machine-content select:visible, .machine-content input:visible, .machine-content summary:visible'
    )
    .all())
    await fit(control);
  expect(
    await page.locator('.machine-content').evaluate((e) => e.scrollWidth - e.clientWidth)
  ).toBeLessThanOrEqual(1);
  await page.locator('.machine-content').evaluate((e) => (e.scrollTop = 0));
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-mixed-menu.png`) });
  await fit(page.getByTestId('storage-transfer-hint'));
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-transfer-custody.png`),
  });
  const horizontalOverflow = await page
    .locator('.machine-content')
    .evaluate((e) => e.scrollWidth - e.clientWidth);
  const measurements: any[] = [];
  for (const [name, stock, used] of [
    ['empty', {}, 0],
    ['mixed', { regolith: 90, iron: 15, water_ice: 20, wire: 10, maintenance_kit: 1 }, 136],
    ['full', { iron: 240 }, 240],
  ] as const) {
    await page.evaluate(
      async ({ id, stock }) => {
        const p = '/src/stores/productionStore.ts';
        await (await import(p)).useProductionStore().transact(({ production }: any) => {
          production.units[id].stock = stock;
          return '';
        });
      },
      { id: ids.zone, stock }
    );
    await expect(page.getByTestId('storage-summary')).toContainText(`${used} / 240`);
    if (name === 'full') {
      await expect(page.getByTestId('storage-summary')).toContainText('Storage full');
      await expect(
        page.getByRole('button', { name: 'Load from inventory', exact: true })
      ).toBeDisabled();
    }
    if (name === 'empty')
      await expect(
        page.getByRole('button', { name: 'Collect to inventory', exact: true })
      ).toBeDisabled();
    const loadDisabled = await page
      .getByRole('button', { name: 'Load from inventory', exact: true })
      .isDisabled();
    const collectDisabled = await page
      .getByRole('button', { name: 'Collect to inventory', exact: true })
      .isDisabled();
    await page.getByTestId('machine-close-button').click();
    await page.waitForFunction(
      ({ id, used }) =>
        (window as any).scene.getTransformNodeByName(`placed_${id}_root_storage_display`)?.metadata
          .used === used,
      { id: ids.zone, used }
    );
    const data = await page.evaluate(
      ({ id, name }) => {
        const node = (window as any).scene.getTransformNodeByName(
          `placed_${id}_root_storage_display`
        );
        return {
          name,
          ...node.metadata,
          gauges: node
            .getChildMeshes()
            .filter((m: any) => m.metadata?.storageGauge)
            .map((m: any) => ({
              group: m.metadata.storageGauge,
              side: m.metadata.side,
              enabled: m.isEnabled(),
              fraction: m.scaling.x,
            })),
        };
      },
      { id: ids.zone, name }
    );
    measurements.push({ ...data, loadDisabled, collectDisabled });
    if (!testInfo.project.use.hasTouch) {
      await page.evaluate(async (id) => {
        const source = await (await fetch('/src/services/StoragePresentationService.ts')).text(),
          cp = source.match(/from ["']([^"']+@babylonjs_core\.js[^"']*)["']/)?.[1];
        if (!cp) throw new Error('Audit camera could not resolve the loaded Babylon module');
        const babylon = await import(cp),
          scene = (window as any).scene;
        const root = scene.getTransformNodeByName(`placed_${id}_root`);
        let camera = scene.getCameraByName('storage-audit-camera');
        if (!camera)
          camera = new babylon.UniversalCamera(
            'storage-audit-camera',
            root.position.clone(),
            scene
          );
        camera.position.copyFrom(root.position.add(new babylon.Vector3(2.7, 2, 4.8)));
        camera.setTarget(root.position.add(new babylon.Vector3(0, 0.78, 0)));
        camera.minZ = 0.05;
        camera.fov = 0.65;
        scene.activeCamera = camera;
      }, ids.zone);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(evidence, `desktop-${name}-world.png`) });
    }
    await page.evaluate(
      (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'storage_depot_01'),
      ids.zone
    );
    await page.locator('.machine-content').evaluate((e) => (e.scrollTop = 0));
    await page.screenshot({
      path: path.join(evidence, `${testInfo.project.name}-${name}-menu.png`),
    });
  }
  await page.getByTestId('machine-close-button').click();
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.waitForFunction(
    (id) =>
      (window as any).scene.getTransformNodeByName(`placed_${id}_root_storage_display`)?.metadata
        .used === 240,
    ids.zone
  );
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'storage_depot_01'),
    ids.zone
  );
  await expect(page.getByTestId('storage-summary')).toContainText('240 / 240');
  await expect(page.getByTestId('storage-custody')).toContainText('4 manifests');
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-reload-menu.png`) });
  await page.getByTestId('machine-close-button').click();
  if (!testInfo.project.use.hasTouch) {
    await page.locator('#canvas').focus();
    await page.keyboard.press('Shift+KeyB');
  } else {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await chooseWorldTool(page, 'Craft');
  }
  await page.getByTestId('tab-build').click();
  const foundation = page.getByTestId('foundation-controls');
  await page.getByLabel('Foundation shape', { exact: true }).selectOption('rectangle');
  await page.getByLabel('Foundation width', { exact: true }).fill('12');
  await page.getByLabel('Foundation depth', { exact: true }).fill('6');
  await page.keyboard.press('Tab');
  await expect(foundation).toContainText('72.0 m²');
  for (const control of await foundation.locator('input, select').all()) await fit(control);
  const padOverflow = await foundation.evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(padOverflow).toBeLessThanOrEqual(1);
  await foundation.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(evidence, `${testInfo.project.name}-foundation-controls.png`),
  });
  writeFileSync(
    path.join(evidence, `${testInfo.project.name}-measurements.json`),
    JSON.stringify(
      {
        fixture: 'seeded presentation only; not progression economy',
        recordedAt: new Date().toISOString(),
        sourceHashes: Object.fromEntries(
          [
            'src/models/machines/StoragePresentation.ts',
            'src/services/StoragePresentationService.ts',
            'src/views/gui/ProductionPanel.vue',
            'src/views/gui/MachineMenu.vue',
          ].map((file) => [
            file,
            createHash('sha256')
              .update(readFileSync(path.join(process.env.STORAGE_QA_ROOT || process.cwd(), file)))
              .digest('hex'),
          ])
        ),
        focusRetained,
        firstItemVisibleAtOpen,
        transferProof,
        custodyText,
        viewport: testInfo.project.use.viewport,
        gauges: measurements,
        reloadUsed: 240,
        pageErrors: errors,
        horizontalOverflow,
        horizontalOverflowThreshold: 1,
        padOverflow,
        reachability,
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
});
