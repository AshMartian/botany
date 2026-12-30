import { chooseWorldTool } from './helpers/construction';
import { chooseOption } from './helpers/selection';
import { test, expect, type Page } from '@playwright/test';

async function enter(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
}
async function modelState(page: Page, id: string) {
  return page.evaluate((id) => {
    const scene = (window as any).scene;
    const root = scene.transformNodes.find(
      (node: any) => node.metadata?.buildingId === id && node.metadata?.modelSource
    );
    const geometry = scene.meshes.filter(
      (mesh: any) => mesh.metadata?.buildingId === id && mesh.getTotalVertices() > 0
    );
    return {
      source: root?.metadata.modelSource,
      rootY: root?.position.y,
      vertices: geometry.reduce((n: number, mesh: any) => n + mesh.getTotalVertices(), 0),
      bottom: geometry.length
        ? Math.min(
            ...geometry.map((mesh: any) => {
              mesh.computeWorldMatrix(true);
              return mesh.getBoundingInfo().boundingBox.minimumWorld.y;
            })
          )
        : null,
      hologram: geometry.some((mesh: any) => mesh.material?.name.includes('Holomat')),
      textured: geometry.some((mesh: any) => !!mesh.material?.albedoTexture),
    };
  }, id);
}

test('first Replicator uses the real model, stays grounded after reload and runs a durable automatic batch', async ({
  page,
  isMobile,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page);
  // Seed only test feedstock; placement and production still use their normal paid paths.
  await page.evaluate(async () => {
    const inventoryPath = '/src/stores/inventoryStore.ts',
      itemsPath = '/src/models/inventory/items/index.ts',
      playerPath = '/src/stores/playerStore.ts';
    const { useInventoryStore } = await import(inventoryPath),
      { Regolith } = await import(itemsPath),
      { usePlayerStore } = await import(playerPath);
    await useInventoryStore().addItem(usePlayerStore().selfPlayerId, new Regolith(80));
  });
  if (isMobile) {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await chooseWorldTool(page, 'Craft');
  } else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('Shift+KeyB');
  }
  await page.getByTestId('tab-build').click();
  await page.getByTestId('quest-guide-toggle').click();
  await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
  await expect(page.getByTestId('build-menu-overlay')).toBeHidden();
  await expect(page.getByTestId('quest-guide')).toContainText('Deploy Terr-B');
  await page.screenshot({ path: testInfo.outputPath('progression-guide.png') });
  await page.getByRole('button', { name: 'Close quest journal' }).click();
  if (isMobile) {
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await chooseWorldTool(page, 'Craft');
  } else { await page.locator('#canvas').focus(); await page.keyboard.press('Shift+KeyB'); }
  await page.getByTestId('tab-build').click();
  if (isMobile) {
    const contentHeight = await page
      .locator('.hub-content')
      .evaluate((element) => element.clientHeight);
    expect(contentHeight).toBeGreaterThan(180);
  }
  await page.getByTestId('place-button-replicator_01').click();
  await page.waitForFunction(() =>
    (window as any).scene.transformNodes.some(
      (node: any) =>
        node.name.startsWith('ghost_replicator') && node.metadata?.modelSource === 'prefab'
    )
  );
  const data = await page.evaluate(async () => {
    const buildingPath = '/src/stores/buildingStore.ts',
      playerPath = '/src/stores/playerStore.ts',
      babylonPath = '/node_modules/.vite/deps/@babylonjs_core.js',
      modificationPath = '/src/models/terrain/TerrainModificationManager.ts';
    const { useBuildingStore } = await import(buildingPath),
      { usePlayerStore } = await import(playerPath),
      { Vector3, Quaternion } = await import(babylonPath),
      { default: TerrainModificationManager } = await import(modificationPath);
    const store = useBuildingStore(),
      foot = (window as any).scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
    const x = foot.position.x + 4,
      z = foot.position.z + 6,
      ground = (window as any).terrainManager.sampleHeightAtEngine(x, z);
    const manager = TerrainModificationManager.getInstance();
    const plan = manager.previewFlattenAtPoint(ground.chunkId, x, z, ground.y, 1.5, 4);
    store.setPlacementStatus(true);
    if (
      !(await store.confirmPlacement(
        new Vector3(x, ground.y, z),
        Quaternion.FromEulerAngles(0, 0.7, 0),
        {
          regolithNeeded: plan.regolithNeeded,
          regolithYield: plan.regolithYield,
          flattenTerrain: () =>
            manager.flattenTerrainAtPoint(ground.chunkId, x, z, ground.y, 1.5, 4),
        }
      ))
    )
      throw new Error(store.placementError);
    const site = store.placedBuildings[store.placedBuildings.length - 1];
    return { id: site.id, y: site.position.y };
  });
  await expect.poll(async () => (await modelState(page, data.id)).source).toBe('prefab');
  const first = await modelState(page, data.id);
  expect(first.bottom).toBeCloseTo(data.y, 3);
  expect(first.vertices).toBeGreaterThan(1000);
  expect(first.hologram).toBe(false);
  expect(first.textured).toBe(true);
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
    data.id
  );
  const panel = page.getByTestId('production-panel');
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Load from inventory' }).click();
  await expect(panel).toContainText('Items loaded.');
  await panel.getByRole('button', { name: 'Save batch order' }).click();
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const path = '/src/stores/productionStore.ts';
        return (await import(path)).useProductionStore().data.units[id]?.progress ?? 0;
      }, data.id)
    )
    .toBeGreaterThan(1);
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  const progress = await page.evaluate(async (id) => {
    const path = '/src/stores/productionStore.ts';
    return (await import(path)).useProductionStore().data.units[id].progress;
  }, data.id);
  await page.screenshot({ path: testInfo.outputPath('processor-console.png') });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90_000 }
  );
  await expect.poll(async () => (await modelState(page, data.id)).source).toBe('prefab');
  const restored = await modelState(page, data.id);
  expect(restored.bottom).toBeCloseTo(data.y, 3);
  expect(restored.vertices).toBe(first.vertices);
  expect(restored.hologram).toBe(false);
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
    data.id
  );
  await expect(panel).toContainText('Paused');
  expect(
    await page.evaluate(async (id) => {
      const path = '/src/stores/productionStore.ts';
      return (await import(path)).useProductionStore().data.units[id].progress;
    }, data.id)
  ).toBe(progress);
  await page.locator('#machine-manage').click();
  await page.getByTestId('status-power-toggle').click();
  await page.locator('#machine-automation').click();
  await expect
    .poll(
      () =>
        page.evaluate(async (id) => {
          const path = '/src/stores/productionStore.ts';
          return (await import(path)).useProductionStore().data.units[id]?.stock.iron ?? 0;
        }, data.id),
      { timeout: 35_000 }
    )
    .toBe(1);
  await chooseOption(panel.getByRole('combobox', { name: 'Resource', exact: true }), 'iron');
  await panel.getByRole('spinbutton', { name: 'Quantity', exact: true }).fill('1');
  await panel.getByRole('button', { name: 'Collect to inventory' }).click();
  await expect(panel).toContainText('Items collected.');
  const bounds = await panel.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect(errors).toEqual([]);
});
