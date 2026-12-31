import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const output = path.resolve('test-results/polar-caps');
async function ready(page: Page) {
  await page.waitForFunction(
    () => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading;
    },
    null,
    { timeout: 60000 }
  );
}
async function inventory(page: Page) {
  return page.evaluate(async () => {
    const url = '/src/stores/inventoryStore.ts';
    const { useInventoryStore } = await import(/* @vite-ignore */ url);
    const store = useInventoryStore();
    return {
      items: store.items.map((item: { id: string; quantity: number }) => ({
        id: item.id,
        quantity: item.quantity,
      })),
      spent: { ...store.polarSpent },
      player: store.currentPlayerId,
    };
  });
}

test('polar materials, keyboard harvest, funded crafting, finite depletion and reload agree', async ({
  page,
}) => {
  test.setTimeout(180000);
  fs.mkdirSync(output, { recursive: true });
  const errors: string[] = [];
  const shaderErrors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /shader|compile|terrain|polar/i.test(msg.text()))
      shaderErrors.push(msg.text());
  });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: raw })
  );
  await page.goto('/?quality=high');
  await page.locator('.play .button').first().click();
  await ready(page);
  const travel = async (x: number, z: number) => {
    const ok = await page.evaluate(
      async ({ x, z }) => {
        const audit = (window as any).__polarView;
        if (audit) {
          window.scene.activeCamera = audit.original;
          audit.camera.dispose();
          delete (window as any).__polarView;
        }
        const V = window.scene.activeCamera!.position.constructor as any;
        return window.game!.teleportToVirtualPosition(new V(x, 0, z));
      },
      { x, z }
    );
    expect(ok).toBe(true);
    await ready(page);
    await page.waitForFunction(() => window.scene.isReady());
  };
  // The normal landing is on regolith. Aim at an actual northern ice cell.
  await travel(1096, 200);
  await page.locator('#canvas').click();
  await page.evaluate(() => {
    const head = window.scene.meshes.find((mesh) => mesh.name.startsWith('playerHead_'));
    if (head) head.rotation.x = 0.95;
  });
  await expect(page.locator('.crosshair-tooltip')).toContainText('Harvest Water Ice');
  await page.keyboard.press('KeyG');
  await expect
    .poll(
      async () =>
        (await inventory(page)).items.find((item: { id: string }) => item.id === 'water_ice')
          ?.quantity ?? 0
    )
    .toBe(1);
  const northHarvest = await inventory(page);
  await page.keyboard.press('Shift+KeyB');
  await page.getByTestId('tab-craft').click();
  await page.getByTestId('recipe-card-melt_water_ice').hover();
  await page.getByTestId('craft-button-melt_water_ice').click();
  await expect
    .poll(
      async () =>
        (await inventory(page)).items.find((item: { id: string }) => item.id === 'water')
          ?.quantity ?? 0
    )
    .toBe(1);
  await page.keyboard.press('Escape');

  const capture = async (label: string) => {
    const material = await page.evaluate(() => {
      const scene = window.scene;
      const foot = scene.meshes.find((mesh) => mesh.name.startsWith('playerFoot_'))!;
      const center = foot.position.clone().addInPlaceFromFloats(0, 0, 3);
      center.y = window.terrainManager!.sampleHeightAtEngine(center.x, center.z)!.y;
      const previous = (window as any).__polarView;
      const original = previous?.original ?? scene.activeCamera;
      previous?.camera.dispose();
      const Camera = original!.constructor as any;
      const camera = new Camera('polar-audit', center.clone(), scene);
      camera.position.copyFrom(center).addInPlaceFromFloats(12, 12, -17);
      camera.setTarget(center);
      camera.minZ = 0.1;
      scene.activeCamera = camera;
      scene.fogEnabled = false;
      window.shadowGenerator.getLight().direction!.set(-1, -0.8, -1).normalize();
      (window as any).__polarView = { camera, original };
      const chunks = [...window.terrainManager!.loadedChunks.values()];
      return {
        materials: chunks.map((chunk) => chunk.getMesh()!.material?.getClassName()),
        receivesShadows: chunks.every((chunk) => chunk.getMesh()!.receiveShadows),
        shadowsEnabled: scene.shadowsEnabled,
      };
    });
    await page.waitForFunction(() => window.scene.isReady());
    await page.waitForTimeout(350);
    const screenshot = await page.screenshot({ path: path.join(output, label + '.png') });
    const colour = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const average = (x: number, y: number, w: number, h: number) => {
        const pixels = context.getImageData(x, y, w, h).data;
        let r = 0,
          g = 0,
          b = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          r += pixels[i];
          g += pixels[i + 1];
          b += pixels[i + 2];
        }
        return {
          r: r / (pixels.length / 4),
          g: g / (pixels.length / 4),
          b: b / (pixels.length / 4),
        };
      };
      return { broad: average(350, 160, 400, 120), deposit: average(700, 320, 32, 32) };
    }, screenshot.toString('base64'));
    expect(material.materials.every((name) => name === 'PBRMaterial')).toBe(true);
    expect(material.receivesShadows).toBe(true);
    return { ...material, colour: colour.broad, depositColour: colour.deposit };
  };

  await page.evaluate(() =>
    (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', -3, 7)
  );
  await page.waitForFunction(() =>
    window.scene.meshes.some(
      (mesh) => mesh.metadata?.blueprintId === 'water_tank_01' && mesh.getTotalVertices() > 0
    )
  );
  const north = await capture('01-north-water-ice');
  await page.getByLabel('Open performance panel').click();
  const panel = page.getByRole('dialog', { name: 'Performance', exact: true });
  await panel.getByRole('combobox').selectOption('low');
  await panel.getByLabel('Close performance panel').click();
  const low = await capture('06-low-quality-water-ice');
  expect(low.shadowsEnabled).toBe(false);
  await page.getByLabel('Open performance panel').click();
  await panel.getByRole('combobox').selectOption('high');
  await panel.getByLabel('Close performance panel').click();
  await travel(1096, 9032);
  const south = await capture('02-south-frozen-co2');
  const depletion = await page.evaluate(async () => {
    const invUrl = '/src/stores/inventoryStore.ts',
      biomeUrl = '/src/models/terrain/PolarBiome.ts';
    const { useInventoryStore } = await import(/* @vite-ignore */ invUrl);
    const { polarDepositAt, polarSurfaceAt } = await import(/* @vite-ignore */ biomeUrl);
    const store = useInventoryStore();
    const point = { x: 1096, z: 9032 },
      stock = polarDepositAt(point, 'frozen_co2');
    const result = await store.harvestPolar(
      store.currentPlayerId!,
      point,
      'frozen_co2',
      stock.capacity
    );
    const again = await store.harvestPolar(store.currentPlayerId!, point, 'frozen_co2');
    return {
      key: stock.key,
      capacity: stock.capacity,
      added: result.added,
      secondAdded: again.added,
      exposed: polarSurfaceAt(point, store.polarSpent).kind,
    };
  });
  expect(depletion.added).toBe(depletion.capacity);
  expect(depletion.secondAdded).toBe(0);
  expect(depletion.exposed).toBe('water_ice');
  await page.keyboard.press('KeyV');
  await expect(page.getByTestId('polar-stock')).toContainText(`CO₂ 0 / ${depletion.capacity}`);
  const exposed = await capture('03-co2-depleted-water-exposed');
  // The GPU composition texture must refresh too, not only the CPU survey counter.
  expect(exposed.depositColour.b - exposed.depositColour.r).toBeGreaterThan(
    south.depositColour.b - south.depositColour.r + 8
  );
  // Fund the real recipe, including its required station, without granting its output.
  await page.evaluate(async () => {
    const audit = (window as any).__polarView;
    if (audit) {
      window.scene.activeCamera = audit.original;
      audit.camera.dispose();
      delete (window as any).__polarView;
    }
    const invUrl = '/src/stores/inventoryStore.ts',
      siliconUrl = '/src/models/inventory/items/resources/Silicon.ts';
    const { useInventoryStore } = await import(/* @vite-ignore */ invUrl);
    const { Silicon } = await import(/* @vite-ignore */ siliconUrl);
    const store = useInventoryStore();
    await store.addItem(store.currentPlayerId!, new Silicon(2));
    (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 3, 6);
  });
  await page.locator('#canvas').click();
  await page.keyboard.press('Shift+KeyB');
  await expect(page.getByTestId('tab-craft')).toBeVisible();
  await page.getByTestId('tab-craft').click();
  const coolingRecipe = page.getByTestId('recipe-card-cryogenic_wafers');
  await coolingRecipe.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, '07-funded-cryogenic-crafting.png') });
  await page.getByTestId('recipe-card-cryogenic_wafers').hover();
  await page.getByTestId('craft-button-cryogenic_wafers').click();
  await expect
    .poll(
      async () =>
        (await inventory(page)).items.find((item: { id: string }) => item.id === 'silicon_wafer')
          ?.quantity ?? 0
    )
    .toBe(3);
  await page.keyboard.press('Escape');

  await travel(1096, 776);
  const margin = await capture('04-dusty-cap-margin');
  await travel(1096, 4616);
  const equator = await capture('05-equatorial-regolith');
  expect(north.colour.b - north.colour.r).toBeGreaterThan(south.colour.b - south.colour.r + 5);
  expect(equator.colour.r).toBeGreaterThan(equator.colour.b + 20);

  await page.reload();
  if (await page.locator('.play .button').first().isVisible())
    await page.locator('.play .button').first().click();
  await ready(page);
  const restored = await inventory(page);
  expect(restored.spent[depletion.key]).toBe(depletion.capacity);
  for (const [key, value] of Object.entries(northHarvest.spent))
    expect(restored.spent[key] ?? 0).toBe(value);
  expect(
    restored.items
      .filter((item: { id: string }) => item.id === 'frozen_co2')
      .reduce((n: number, item: { quantity: number }) => n + item.quantity, 0)
  ).toBe(depletion.capacity - 1);
  expect(restored.items.find((item: { id: string }) => item.id === 'silicon_wafer')?.quantity).toBe(
    3
  );
  expect(shaderErrors).toEqual([]);
  expect(errors).toEqual([]);
  fs.writeFileSync(
    path.join(output, 'metrics.json'),
    JSON.stringify({ north, south, exposed, margin, equator, low, depletion, restored }, null, 2)
  );
});
