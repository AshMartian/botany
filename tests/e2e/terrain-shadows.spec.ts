import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

test('placed objects and translucent ice cast visible ground shadows under grazing sunlight', async ({
  page,
}) => {
  const output = path.resolve('test-results/terrain-shadows');
  fs.mkdirSync(output, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: raw })
  );
  await page.goto('/?quality=high');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const state = (window as any).__GAME_DEBUG__?.getState();
    return state?.isPlayerSpawned && !state.isWorldLoading;
  });
  const buildingId = await page.evaluate(() =>
    (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', -2, 5)
  );
  await page.waitForFunction(
    (id) =>
      window.scene.meshes.some(
        (mesh) => mesh.metadata?.buildingId === id && mesh.getTotalVertices() > 0
      ),
    buildingId
  );

  const state = await page.evaluate(async (id) => {
    const scene = window.scene;
    const manager = window.terrainManager!;
    manager.lockForTeleport(true);
    const objects = scene.meshes.filter(
      (mesh) => mesh.metadata?.buildingId === id && mesh.getTotalVertices() > 0
    );
    const center = objects[0].getAbsolutePosition().clone();
    const camera = new (scene.activeCamera!.constructor as any)(
      'object-shadow-audit',
      center.clone(),
      scene
    );
    camera.position.addInPlaceFromFloats(8, 11, -13);
    camera.setTarget(center);
    camera.minZ = 0.1;
    scene.activeCamera = camera;
    scene.fogEnabled = false;
    scene.animationsEnabled = false;

    const moduleUrl = '/src/models/terrain/spawners/WaterSpawner.ts';
    const { WaterSpawner } = await import(/* @vite-ignore */ moduleUrl);
    const waterPosition = center.clone().addInPlaceFromFloats(4, 0, 0);
    waterPosition.y = manager.sampleHeightAtEngine(waterPosition.x, waterPosition.z)!.y;
    const ice = await new WaterSpawner(scene).spawn(
      {
        nodeId: 'water_0_0_shadow',
        type: 'water',
        quantity: 500,
        x: 0,
        y: 0,
        z: 0,
        mined: false,
        loose: false,
      },
      waterPosition
    );
    if (!ice) throw new Error('Ice node failed to spawn');
    // Moving mist would pollute pixel differences; the ice mesh and its material stay untouched.
    for (const particles of scene.particleSystems) particles.stop();
    const generator = window.shadowGenerator;
    // Low-angle light exposes a mound's ground shadow beyond its projected bounds,
    // allowing the test to distinguish terrain shadows from ice self-shading.
    generator.getLight().direction!.set(-1, -0.65, -1).normalize();
    const registered = generator.getShadowMap()!.renderList!;
    const buildingCasters = objects.filter((mesh) => registered.includes(mesh));
    const iceCasters = registered.filter((mesh) => mesh === ice);
    // Isolate the objects under test from the already-working player shadow.
    (window as any).__shadowAudit = { generator, buildingCasters, iceCasters };
    generator.getShadowMap()!.renderList = [...buildingCasters, ...iceCasters];
    return {
      buildingMeshes: objects.length,
      buildingCasters: buildingCasters.length,
      iceCasters: iceCasters.length,
      terrainReceives: [...manager.loadedChunks.values()].every(
        (chunk) => chunk.getMesh()!.receiveShadows
      ),
    };
  }, buildingId);

  const compareScreenshot = async (name: string, baseline = false) => {
    await page.waitForFunction(() => window.scene.isReady());
    const screenshot = await page.screenshot({ path: path.join(output, name + '.png') });
    return page.evaluate(
      async ({ png, baseline }) => {
        // Decode the browser screenshot: the game uses preserveDrawingBuffer=false,
        // so copying its WebGL canvas between frames would read cleared pixels.
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const audit = (window as any).__shadowAudit;
        if (baseline) {
          audit.baseline = pixels;
          return 0;
        }
        // Exclude projected object bounds: self-shading or an animated character
        // must not pass a regression specifically about shadows received by terrain.
        const scene = window.scene;
        const Vector = scene.activeCamera!.position.constructor as any;
        const Matrix = scene.getTransformMatrix().constructor as any;
        const viewport = scene.activeCamera!.viewport.toGlobal(canvas.width, canvas.height);
        const boxes = scene.meshes
          .filter(
            (mesh) =>
              !mesh.metadata?.isTerrainChunk &&
              !mesh.infiniteDistance &&
              mesh.isVisible &&
              mesh.isEnabled() &&
              mesh.getTotalVertices() > 0
          )
          .map((mesh) => {
            const points = mesh
              .getBoundingInfo()
              .boundingBox.vectorsWorld.map((point) =>
                Vector.Project(point, Matrix.Identity(), scene.getTransformMatrix(), viewport)
              );
            return {
              left: Math.min(...points.map((point: { x: number }) => point.x)) - 2,
              right: Math.max(...points.map((point: { x: number }) => point.x)) + 2,
              top: Math.min(...points.map((point: { y: number }) => point.y)) - 2,
              bottom: Math.max(...points.map((point: { y: number }) => point.y)) + 2,
            };
          });
        let darkenedPixels = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const difference =
            audit.baseline[i] +
            audit.baseline[i + 1] +
            audit.baseline[i + 2] -
            pixels[i] -
            pixels[i + 1] -
            pixels[i + 2];
          if (difference > 24) {
            const x = (i / 4) % canvas.width;
            const y = Math.floor(i / 4 / canvas.width);
            if (
              !boxes.some(
                (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
              )
            )
              darkenedPixels++;
          }
        }
        return darkenedPixels;
      },
      { png: screenshot.toString('base64'), baseline }
    );
  };
  await page.evaluate(() => {
    // Reproduce absent object registration without recompiling every PBR material.
    // The scene keeps its real High-quality shadow shader path throughout the comparison.
    (window as any).__shadowAudit.generator.getShadowMap().renderList = [];
  });
  await page.waitForTimeout(500);
  await compareScreenshot('without-object-shadows', true);
  const results: Record<string, number> = {};
  for (const kind of ['building', 'ice']) {
    await page.evaluate((kind) => {
      const audit = (window as any).__shadowAudit;
      audit.generator.getShadowMap().renderList =
        kind === 'building' ? audit.buildingCasters : audit.iceCasters;
      window.scene.shadowsEnabled = true;
    }, kind);
    await page.waitForTimeout(500);
    results[kind] = await compareScreenshot(kind + '-shadows');
  }
  await page.evaluate(() => {
    const audit = (window as any).__shadowAudit;
    audit.generator.getShadowMap().renderList = [...audit.buildingCasters, ...audit.iceCasters];
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(output, 'with-object-shadows.png') });
  fs.writeFileSync(
    path.join(output, 'metrics.json'),
    JSON.stringify({ ...state, darkenedTerrainPixels: results }, null, 2)
  );
  expect(errors).toEqual([]);
  expect(state.terrainReceives).toBe(true);
  expect(state.buildingCasters).toBe(state.buildingMeshes);
  expect(state.iceCasters).toBe(1);
  expect(results.building).toBeGreaterThan(100);
  expect(results.ice).toBeGreaterThan(25);
});
