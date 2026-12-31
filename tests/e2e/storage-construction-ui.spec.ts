import { chooseStructure } from './helpers/construction';
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Explicitly seeded storage/payment UI proof, separate from the unseeded paid chain.
test('build from storage250m away with empty and full unrelated packs, then reload', async ({
  page,
}) => {
  const out = path.resolve(process.env.STORAGE_UI_EVIDENCE_DIR || 'playtest-results/automation-ux-clean/storage-funded-ui');
  mkdirSync(out, { recursive: true });
  const report: any = {
    scope: 'Seeded actual-UI payment proof; not paid progression/pacing',
    sourceMetricOffset: 250,
    grants: [
      'one seeded Storage Zone with80Regolith',
      'empty pack reset',
      'full unrelated Wire pack reset',
    ],
    cases: [],
    errors: [],
  };
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  });
  page.on('pageerror', (e) => report.errors.push(e.message));
  const save = () =>
    writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const start = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.goto('/?quality=low');
  await start();
  report.webLocksAvailable = await page.evaluate(() => !!navigator.locks);
  expect(report.webLocksAvailable).toBe(false);
  const source = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/materialStore.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      playerp = '/src/stores/playerStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMaterialStore(),
      world = (await import(wp)).default,
      player = (await import(playerp)).usePlayerStore();
    const foot = (window as any).scene.getMeshByName('playerFoot_' + player.selfPlayerId);
    const V = foot.position.constructor;
    const position = { x: foot.position.x + 250, y: foot.position.y, z: foot.position.z };
    let sampled = (window as any).terrainManager.sampleHeightAtEngine(position.x, position.z);
    const loadedForFixture = !sampled;
    if (!sampled) {
      const terrain = (world.toTerrain ?? world.toGlobal).call(world, new V(position.x, position.y, position.z));
      await (window as any).terrainManager.loadChunk(
        Math.floor(terrain.x / world.chunkSize),
        Math.floor(terrain.z / world.chunkSize)
      );
      sampled = (window as any).terrainManager.sampleHeightAtEngine(position.x, position.z);
    }
    if (!sampled) throw Error('Native250m fixture tile could not be sampled after loading');
    position.y = sampled.y;
    const global = world.toGlobal(new V(position.x, position.y, position.z));
    const id = 'seeded-storage250-' + Date.now();
    const site = {
      id,
      blueprintId: 'storage_depot_01',
      position,
      globalPosition: { x: global.x, y: global.y, z: global.z },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: player.selfPlayerId,
      surfaceFrameVersion: 2,
    };
    b.placedBuildings.push(site);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await p.load();
    await p.transact((draft: any) => {
      draft.items = [];
      draft.production.units[id] = { stock: { regolith: 80 }, batches: 0, progress: 0 };
      return 'Seeded UI proof';
    });
    const snapshot = m.accessSnapshot({ Regolith: 3 });
    const sp = '/src/models/machines/Spatial.ts',
      ap = '/src/models/machines/MaterialAccess.ts',
      cp = '/src/stores/colonyStore.ts';
    const current = b.placedBuildings.find((s: any) => s.id === id);
    const distance = (await import(ap)).storageDistance(
      (await import(sp)).worldPosition(current, m.spatialOrigin()),
      m.center(),
      m.spatialOrigin()
    );
    return {
      id,
      loadedForFixture,
      position: site.position,
      globalPosition: site.globalPosition,
      origin: m.spatialOrigin(),
      diagnostic: {
        center: m.center(),
        spatialOrigin: m.spatialOrigin(),
        current,
        distance,
        useStorage: m.useStorage,
        disabled: (await import(cp)).useColonyStore().data.disabled[id],
        allSourceIds: snapshot.sources.map((s: any) => s.id),
      },
      source: snapshot.sources.find((s: any) => s.id === id),
      stock: p.data.units[id].stock.regolith,
    };
  });
  report.source = source;
  save();
  expect(source.source?.distance).toBeCloseTo(250, 4);
  expect(source.source.distance).toBeGreaterThan(80);
  report.source = source;
  save();
  for (const mode of ['empty', 'full']) {
    const before = await page.evaluate(
      async ({ id, mode }) => {
        const pp = '/src/stores/productionStore.ts',
          ip = '/src/stores/inventoryStore.ts',
          itemp = '/src/models/machines/Production.ts',
          bp = '/src/stores/buildingStore.ts',
          mp = '/src/stores/materialStore.ts';
        const p = (await import(pp)).useProductionStore(),
          pack = (await import(ip)).useInventoryStore(),
          b = (await import(bp)).useBuildingStore(),
          m = (await import(mp)).useMaterialStore(),
          item = (await import(itemp)).productionItem;
        await p.transact((draft: any) => {
          draft.items =
            mode === 'empty'
              ? []
              : [...Array(pack.maxInventorySize)]
                  .map((_, index) => ({
                    ...item('wire', 1),
                    stackId: 'full-pack-' + index,
                    position: { type: 'inventory', index },
                  }))
                  .concat(
                    [...Array(9)].map((_, index) => ({
                      ...item('wire', 1),
                      stackId: 'full-hotbar-' + index,
                      position: { type: 'hotbar', index },
                    }))
                  );
          return 'Seeded ' + mode + ' pack';
        });
        return {
          stock: p.data.units[id].stock.regolith,
          regolith: pack.items
            .filter((i: any) => i.id === 'regolith')
            .reduce((n: number, i: any) => n + i.quantity, 0),
          wire: pack.items
            .filter((i: any) => i.id === 'wire')
            .reduce((n: number, i: any) => n + i.quantity, 0),
          items: pack.items.map((i: any) => ({
            id: i.id,
            quantity: i.quantity,
            stackId: i.stackId,
            position: i.position,
          })),
          fullInventorySlots: pack.items.filter((i: any) => i.position.type === 'inventory').length,
          capacity: pack.maxInventorySize,
          stagingWouldFit: m.preview({ Regolith: 3 }) !== null,
          ids: b.placedBuildings.map((s: any) => s.id),
        };
      },
      { id: source.id, mode }
    );
    expect(before.regolith).toBe(0);
    if (mode === 'full') {
      expect(before.fullInventorySlots).toBe(before.capacity);
      expect(before.stagingWouldFit).toBe(false);
    }
    const row: any = { mode, before, attempts: [] };
    report.cases.push(row);
    save();
    await page.locator('#canvas').focus();
    await page.keyboard.press('Shift+KeyB');
    const hub = page.getByTestId('build-menu-overlay');
    await expect(hub).toBeVisible();
    await hub.getByTestId('tab-build').click();
    await expect(hub.getByRole('checkbox', { name: /storage/i })).toHaveCount(0);
    await hub.getByTestId('place-button-replicator_01').click();
    await expect(hub).toBeHidden();
    const preview = await page.evaluate(async (id) => {
      const pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        bp = '/src/stores/buildingStore.ts';
      const p = (await import(pp)).useProductionStore(),
        pack = (await import(ip)).useInventoryStore(),
        b = (await import(bp)).useBuildingStore();
      return {
        isPlacing: b.isPlacing,
        stock: p.data.units[id].stock.regolith,
        regolith: pack.items
          .filter((i: any) => i.id === 'regolith')
          .reduce((n: number, i: any) => n + i.quantity, 0),
      };
    }, source.id);
    expect(preview.isPlacing).toBe(true);
    expect(preview.stock).toBe(before.stock);
    expect(preview.regolith).toBe(0);
    row.preview = preview;
    await page.keyboard.press('KeyX');
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const bp = '/src/stores/buildingStore.ts';
          return (await import(bp)).useBuildingStore().isPlacing;
        })
      )
      .toBe(false);
    await page.keyboard.press('KeyN');
    const ui = page.getByTestId('world-build-view');
    await expect(ui).toBeVisible();
    await chooseStructure(page, 'replicator_01');
    await expect(ui.getByRole('checkbox', { name: /storage/i })).toHaveCount(0);
    const summary = ui.getByTestId('material-supply-summary');
    await expect(summary).toContainText('Construction supply · 300 m');
    const setDepotOffline = (disabled: boolean) =>
      page.evaluate(
        async ({ id, disabled }) => {
          const cp = '/src/stores/colonyStore.ts';
          (await import(cp)).useColonyStore().data.disabled[id] = disabled;
        },
        { id: source.id, disabled }
      );
    await setDepotOffline(true);
    await expect(summary).toContainText(/Missing [1-9]/);
    await expect(ui.getByTestId('world-place')).toBeDisabled();
    await setDepotOffline(false);
    await expect(summary).toContainText('Uses storage');
    await expect(summary).not.toContainText('allocated');
    await summary.getByRole('button', { name: /^Materials/ }).click();
    await expect(summary).toContainText('Funded');
    await summary.getByText(/Eligible Storage Zones/).click();
    await expect(summary).toContainText('250 m');
    await page.screenshot({ path: path.join(out, mode + '-quote.png') });
    await summary.getByRole('button', { name: /^Hide materials/ }).click();
    const candidates = await page.evaluate(() => {
      const scene = (window as any).scene,
        foot = scene.meshes.find((m: any) => m.name.startsWith('playerFoot_')),
        camera = scene.activeCamera,
        V = foot.position.constructor,
        M = camera.getWorldMatrix().constructor,
        viewport = camera.viewport.toGlobal(innerWidth, innerHeight);
      return [
        [6, 2],
        [6, -5],
        [9, 0],
        [-5, -5],
        [0, 9],
        [-9, 0],
        [3, -9],
        [-3, 10],
      ].flatMap(([dx, dz]) => {
        const x = foot.position.x + dx,
          z = foot.position.z + dz,
          s = (window as any).terrainManager.sampleHeightAtEngine(x, z);
        if (!s) return [];
        const q = V.Project(
          new V(x, s.y + 0.02, z),
          M.Identity(),
          camera.getTransformationMatrix(),
          viewport
        );
        const hit = document.elementFromPoint(q.x, q.y);
        return q.z >= 0 && q.z <= 1 && hit?.closest('[data-testid="world-ground"]')
          ? [{ x: q.x, y: q.y, engine: { x, y: s.y, z } }]
          : [];
      });
    });
    let found = false;
    for (const point of candidates) {
      await page.mouse.click(point.x, point.y);
      await page.waitForTimeout(400);
      const status = await page.evaluate(async () => {
        const bp = '/src/stores/buildingStore.ts';
        const b = (await import(bp)).useBuildingStore();
        return {
          canPlace: b.canPlace,
          error: b.placementError,
          aim: b.worldAim,
          earthworks: b.earthworksPreview,
        };
      });
      row.attempts.push({ point, status });
      save();
      if (status.canPlace) {
        found = true;
        row.quotedEarthworks = status.earthworks;
        break;
      }
    }
    expect(found, 'A normally reachable clear plot must allow placement').toBe(true);
    const baseCost = await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts';
      const b = (await import(bp)).useBuildingStore();
      return b.configuredBlueprint(b.availableBlueprints.find((p: any) => p.id === 'replicator_01'))
        .resourceCost;
    });
    row.quote = {
      ...baseCost,
      Regolith: (baseCost.Regolith || 0) + row.quotedEarthworks.regolithNeeded,
    };
    row.quoteText = await ui.locator('footer').innerText();
    const material = summary.locator('[data-resource="Regolith"]');
    const needed = row.quote.Regolith;
    await expect(material).toContainText(needed + ' / ' + needed + ' required');
    await summary.getByRole('button', { name: /^Materials/ }).click();
    await expect(material).toContainText(before.stock + ' available');
    await expect(material).toContainText('Storage · ' + needed + ' allocated');
    await expect(material).toContainText('Pack · 0 allocated');
    save();
    await summary.getByRole('button', { name: /^Hide materials/ }).click();
    await page.screenshot({ path: path.join(out, mode + '-ready.png') });
    await page.getByTestId('world-place').click();
    await expect
      .poll(() =>
        page.evaluate(async (beforeIds) => {
          const bp = '/src/stores/buildingStore.ts';
          return (await import(bp))
            .useBuildingStore()
            .placedBuildings.filter(
              (s: any) => !beforeIds.includes(s.id) && s.blueprintId === 'replicator_01'
            ).length;
        }, before.ids)
      )
      .toBe(1);
    row.after = await page.evaluate(
      async ({ id, beforeIds }) => {
        const bp = '/src/stores/buildingStore.ts',
          pp = '/src/stores/productionStore.ts',
          ip = '/src/stores/inventoryStore.ts';
        const b = (await import(bp)).useBuildingStore(),
          p = (await import(pp)).useProductionStore(),
          pack = (await import(ip)).useInventoryStore();
        const site = b.placedBuildings.find(
          (s: any) => !beforeIds.includes(s.id) && s.blueprintId === 'replicator_01'
        );
        return {
          site,
          stock: p.data.units[id].stock.regolith,
          wire: pack.items
            .filter((i: any) => i.id === 'wire')
            .reduce((n: number, i: any) => n + i.quantity, 0),
          allItems: pack.items.map((i: any) => ({
            id: i.id,
            quantity: i.quantity,
            stackId: i.stackId,
            position: i.position,
          })),
          wireItems: pack.items
            .filter((i: any) => i.id === 'wire')
            .map((i: any) => ({
              id: i.id,
              quantity: i.quantity,
              stackId: i.stackId,
              position: i.position,
            })),
          sceneRoot: !!(window as any).scene.getTransformNodeByName('placed_' + site.id + '_root'),
        };
      },
      { id: source.id, beforeIds: before.ids }
    );
    save();
    expect(before.stock - row.after.stock).toBe(row.quote.Regolith);
    expect(row.after.wire).toBe(before.wire);
    if (mode === 'full')
      expect(
        row.after.allItems.slice().sort((a: any, b: any) => a.stackId.localeCompare(b.stackId))
      ).toEqual(before.items.slice().sort((a: any, b: any) => a.stackId.localeCompare(b.stackId)));
    expect(row.after.sceneRoot).toBe(true);
    save();
    await page.screenshot({ path: path.join(out, mode + '-placed.png') });
    await page.reload();
    await start();
    row.reload = await page.evaluate(
      async ({ id, placedId }) => {
        const bp = '/src/stores/buildingStore.ts',
          pp = '/src/stores/productionStore.ts',
          ip = '/src/stores/inventoryStore.ts',
          mp = '/src/stores/materialStore.ts';
        const b = (await import(bp)).useBuildingStore(),
          p = (await import(pp)).useProductionStore(),
          pack = (await import(ip)).useInventoryStore(),
          m = (await import(mp)).useMaterialStore();
        await p.load();
        return {
          site: b.placedBuildings.find((s: any) => s.id === placedId),
          stock: p.data.units[id].stock.regolith,
          wire: pack.items
            .filter((i: any) => i.id === 'wire')
            .reduce((n: number, i: any) => n + i.quantity, 0),
          allItems: pack.items.map((i: any) => ({
            id: i.id,
            quantity: i.quantity,
            stackId: i.stackId,
            position: i.position,
          })),
          sourceSite: b.placedBuildings.find((s: any) => s.id === id),
          sourceDistance: m.accessSnapshot().sources.find((s: any) => s.id === id)?.distance,
        };
      },
      { id: source.id, placedId: row.after.site.id }
    );
    save();
    expect(row.reload.site.paidMaterials).toEqual(row.after.site.paidMaterials);
    expect(row.reload.stock).toBe(row.after.stock);
    expect(row.reload.wire).toBe(before.wire);
    if (mode === 'full')
      expect(
        row.reload.allItems.slice().sort((a: any, b: any) => a.stackId.localeCompare(b.stackId))
      ).toEqual(before.items.slice().sort((a: any, b: any) => a.stackId.localeCompare(b.stackId)));
    expect(row.reload.sourceSite.globalPosition).toEqual(source.globalPosition);
    expect(row.reload.sourceDistance).toBeGreaterThan(80);
    expect(row.reload.sourceDistance).toBeLessThanOrEqual(300);
    save();
  }
  expect(report.errors).toEqual([]);
  report.runtimeSourceSha256 = Object.fromEntries(
    [
      'src/stores/materialStore.ts',
      'src/models/machines/ConstructionMutex.ts',
      'src/stores/inventoryStore.ts',
      'src/stores/buildingStore.ts',
      'src/stores/questStore.ts',
      'src/views/gui/CrosshairTooltip.vue',
      'src/views/gui/WorldBuild.vue',
    ].map((file) => [
      file,
      createHash('sha256')
        .update(readFileSync(path.join(process.env.AUTOMATION_UX_ROOT || process.cwd(), file)))
        .digest('hex'),
    ])
  );
  report.completed = true;
  save();
});
