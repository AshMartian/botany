import { test, expect, type Page } from '@playwright/test';
import { ready } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';
import { rendererInfo } from '../../scripts/bench/browser.mjs';

// Engineering saved-geometry fixture only. Production ExcavationService builds
// the CSG from a save installed before final Play. No paid-work claim, runtime
// source imports, sculpt APIs, grants, or teleport calls are used.
async function durableExcavation(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-inventory', 3);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const saved = await new Promise<any>((resolve, reject) => {
        const request = db
          .transaction('player-inventories', 'readonly')
          .objectStore('player-inventories')
          .get('terraform-production-v1');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return {
        excavation: saved?.excavation,
        groundSpent: saved?.groundSpent,
        groundCapacity: saved?.groundCapacity,
      };
    } finally {
      db.close();
    }
  });
}

async function settledPitMap(page: Page, finalStage: string) {
  const settled = (finalStage: string) => {
    const canvas = document.querySelector('.surface-survey canvas') as any;
    const d = canvas?.liveMapDiagnostics?.();
    return d && d.refinementStage === finalStage && d.stale === 0 &&
      d.diagnostics.pending === 0 && d.diagnostics.active === 0 && d.diagnostics.queued === 0;
  };
  // A shader-ready ownership handoff can dirty the view before its refresh RAF
  // has enqueued work. Queue idle alone does not establish a current map.
  await page.waitForFunction(settled, finalStage, { timeout: 30_000 });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.waitForFunction(settled, finalStage, { timeout: 30_000 });
}

test('@excavation saved CSG pit maps its exposed floor and survives observation and reload exactly', async ({
  page,
}, info) => {
  test.skip(
    !['desktop-native', 'phone-page-cpu4.2'].includes(info.project.name),
    'Two device profiles exercise the saved geometry fixture'
  );
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let index = 0; index < 128 * 128; index++) raw.writeUInt16LE(32768, index * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  const quality = String(info.project.metadata.quality ?? 'balanced');
  await page.goto('/?quality=' + quality);
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const renderer = await rendererInfo(page);
  await info.attach('actual-renderer', {
    body: JSON.stringify(renderer),
    contentType: 'application/json',
  });
  if (process.env.LIVE_MAP_EXPECT_HARDWARE === '1') expect(renderer.kind).toBe('hardware');
  const fixture = await page.evaluate(() => {
    const manager = window.terrainManager!,
      address = manager.debugStatus().playerChunk;
    const chunk = manager.loadedChunks.get(manager.getChunkKey(address.x, address.y))!;
    const base = chunk.getMesh()!,
      foot = window.scene.meshes.find((mesh) => mesh.name.startsWith('playerFoot_'))!;
    const origin = { x: address.x * 128 - base.position.x, z: address.y * 128 - base.position.z };
    const engine = { x: foot.position.x + 5, z: foot.position.z + 5 };
    const center = {
      x: engine.x + origin.x,
      y: manager.sampleHeightAtEngine(engine.x, engine.z)!.y - 0.7,
      z: engine.z + origin.z,
    };
    const cut = { id: 'atlas-exposed-floor-fixture', center, radius: 3.2 };
    const patches: Record<string, any> = {};
    for (
      let cz = Math.floor((center.z - cut.radius) / 128);
      cz <= Math.floor((center.z + cut.radius) / 128);
      cz++
    )
      for (
        let cx = Math.floor((center.x - cut.radius) / 128);
        cx <= Math.floor((center.x + cut.radius) / 128);
        cx++
      ) {
        const source = manager.loadedChunks.get(manager.getChunkKey(cx, cz));
        if (!source) throw Error('Fixture pit must fit fully loaded native terrain');
        const mesh = source.getMesh()!,
          positions = source.getMutablePositions()!,
          resolution = source.getResolution(),
          step = 128 / (resolution - 1);
        const firstX = Math.max(0, Math.floor((center.x - cut.radius - cx * 128) / step / 8) * 8);
        const firstZ = Math.max(0, Math.floor((center.z - cut.radius - cz * 128) / step / 8) * 8);
        for (
          let gz = firstZ;
          gz < resolution - 1 && cz * 128 + gz * step <= center.z + cut.radius;
          gz += 8
        )
          for (
            let gx = firstX;
            gx < resolution - 1 && cx * 128 + gx * step <= center.x + cut.radius;
            gx += 8
          ) {
            const nx = Math.min(9, resolution - gx),
              nz = Math.min(9, resolution - gz),
              heights: number[] = [];
            for (let z = 0; z < nz; z++)
              for (let x = 0; x < nx; x++)
                heights.push(positions[((gz + z) * resolution + gx + x) * 3 + 1] + mesh.position.y);
            const key = `${cx}:${cz}:${gx}:${gz}`;
            patches[key] = {
              key,
              frame: 'raster',
              chunkX: cx,
              chunkZ: cz,
              gridX: gx,
              gridZ: gz,
              resolution,
              nx,
              nz,
              heights,
              origin: {
                x: cx * 128 + gx * step,
                y: Math.min(...heights) - 32,
                z: cz * 128 + gz * step,
              },
              width: (nx - 1) * step,
              depth: (nz - 1) * step,
              cuts: [cut],
            };
          }
      }
    const production = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
    return {
      center,
      origin,
      originalHeight: center.y + 0.7,
      patches,
      production: JSON.parse(JSON.stringify(production)),
      scope: 'Calibrated native terrain, synthetic constant RAW, saved CSG engineering fixture',
    };
  });
  await page.goto('/?quality=' + quality);
  await expect(page.getByRole('button', { name: /^play/i }).first()).toBeVisible();
  const seeded = await page.evaluate(async (fixture) => {
    if ((window as any).__GAME_DEBUG__?.getState().isPlayerSpawned)
      throw Error('Fixture must precede final Play');
    const production = fixture.production;
    production.excavation = {
      version: 1,
      patches: fixture.patches,
      removedVolume: 23.5,
      manualRemainder: 0.2,
      autoOrdinal: {},
      autoRemainder: {},
      manualReadyAt: 0,
    };
    const key = `regolith-v1:${Math.floor(fixture.center.x / 12)}:${Math.floor(fixture.center.z / 12)}`;
    (production.groundSpent ??= {})[key] = 17;
    (production.groundCapacity ??= {})[key] = 48;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-inventory', 3);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('player-inventories'))
          request.result.createObjectStore('player-inventories');
        if (!request.result.objectStoreNames.contains('polar-deposits'))
          request.result.createObjectStore('polar-deposits');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('player-inventories', 'readwrite');
        tx.objectStore('player-inventories').put(production, 'terraform-production-v1');
        tx.oncomplete = () => resolve();
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
    return {
      excavation: production.excavation,
      groundSpent: production.groundSpent,
      groundCapacity: production.groundCapacity,
    };
  }, fixture);
  // A fresh document loads the saved fixture through the ordinary production loader.
  await page.reload();
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.scene.meshes.filter(
            (mesh) => mesh.metadata?.volumetricTerrain && !mesh.isDisposed()
          ).length
      )
    )
    .toBeGreaterThan(0);
  const before = await durableExcavation(page);
  expect(before).toEqual(seeded);
  const geometry = await page.evaluate(({ center, origin }) => {
    const triangles: number[][] = [];
    for (const mesh of window.scene.meshes) {
      if (!mesh.metadata?.volumetricTerrain || mesh.isDisposed()) continue;
      const positions = mesh.getVerticesData('position'),
        indices = mesh.getIndices();
      if (!positions || !indices) continue;
      for (let index = 0; index + 2 < indices.length; index += 3) {
        const triangle: number[] = [];
        for (let vertex = 0; vertex < 3; vertex++) {
          const offset = indices[index + vertex] * 3;
          triangle.push(
            positions[offset] + mesh.position.x + origin.x,
            positions[offset + 1] + mesh.position.y,
            positions[offset + 2] + mesh.position.z + origin.z
          );
        }
        if (
          Math.max(triangle[0], triangle[3], triangle[6]) >= center.x - 4 &&
          Math.min(triangle[0], triangle[3], triangle[6]) <= center.x + 4 &&
          Math.max(triangle[2], triangle[5], triangle[8]) >= center.z - 4 &&
          Math.min(triangle[2], triangle[5], triangle[8]) <= center.z + 4
        )
          triangles.push(triangle);
      }
    }
    return triangles;
  }, fixture);
  expect(geometry.length).toBeGreaterThan(10);
  await page.evaluate(({ center, origin }) => {
    const scene = window.scene,
      previous = scene.activeCamera!,
      V = previous.position.constructor as any;
    (window as any).__ATLAS_PIT_CAMERA__ = previous;
    const target = new V(center.x - origin.x, center.y, center.z - origin.z);
    const camera = new (previous.constructor as any)(
      'atlas-pit-review',
      target.add(new V(-8, 8, -10)),
      scene
    );
    camera.setTarget(target);
    camera.minZ = 0.1;
    scene.activeCamera = camera;
  }, fixture);
  await ready(page);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window.scene.textures.find((texture) => texture.name === 'MiniMapUI') as any
          )?.getControlByName('GuidanceMiniMap')?.metadata?.terrainSource
      )
    )
    .toBe('procedural-elevation');
  await captureUi(page, info, 'pit-3d-and-minimap.png');
  const minimap = await page.evaluate(
    () =>
      (
        window.scene.textures.find((texture) => texture.name === 'MiniMapUI') as any
      )?.getControlByName('GuidanceMiniMap')?.metadata
  );
  expect(minimap?.terrainSource).toBe('procedural-elevation');
  await page.evaluate(({ center, origin }) => {
    const camera = window.scene.activeCamera as any,
      V = camera.position.constructor;
    camera.position.set(center.x - origin.x, center.y + 24, center.z - origin.z + 0.01);
    camera.setTarget(new V(center.x - origin.x, center.y, center.z - origin.z));
  }, fixture);
  await ready(page);
  await captureUi(page, info, 'pit-top-and-minimap.png');
  await page.evaluate(() => {
    const scene = window.scene,
      review = scene.activeCamera;
    scene.activeCamera = (window as any).__ATLAS_PIT_CAMERA__;
    review?.dispose();
    delete (window as any).__ATLAS_PIT_CAMERA__;
  });
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', {
      rate: Number(info.project.metadata.pageCpuRate ?? 1),
    });
    if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('m');
    else {
      const atlas = page.getByRole('button', { name: 'Open orbital atlas' });
      if (!(await atlas.isVisible()))
        await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
      await atlas.click();
    }
    await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
    const surface = page.locator('.surface-survey');
    await page.getByRole('checkbox', { name: 'Show potential inundation' }).uncheck();
    for (
      let step = 0;
      step < 24 && Number(await surface.getAttribute('data-detail-span')) > 32;
      step++
    )
      await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    await expect(surface).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage ?? 'fine')
    );
    await settledPitMap(page, String(info.project.metadata.finalStage ?? 'fine'));
    const map = await surface.locator('canvas').evaluate((canvas: any) => {
      const state = canvas.liveMapSnapshot();
      return {
        view: state.view,
        diagnostics: state.diagnostics,
        tiles: state.tiles
          .filter((tile: any) => !tile.stale && !tile.error)
          .map((tile: any) => ({
            key: tile.key,
            bounds: tile.bounds,
            width: tile.width,
            height: tile.height,
            heights: Array.from(tile.heights),
            unavailable: tile.unavailable ? Array.from(tile.unavailable) : null,
          })),
      };
    });
    await info.attach('pit-current-map-state', {
      body: JSON.stringify({ fixture: { center: fixture.center, originalHeight: fixture.originalHeight }, geometryTriangles: geometry.length,
        view: map.view, diagnostics: map.diagnostics,
        tiles: map.tiles.map((tile: any) => ({ key: tile.key, bounds: tile.bounds, width: tile.width, height: tile.height,
          heightMin: Math.min(...tile.heights), heightMax: Math.max(...tile.heights) })) }),
      contentType: 'application/json',
    });
    // Independent vertical triangle intersection oracle. This reads actual CSG
    // mesh positions/indices; it never calls the map sampler or old heightfield.
    const highest = (x: number, z: number) => {
      let top = -Infinity;
      for (const t of geometry) {
        const denominator = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]);
        if (Math.abs(denominator) < 1e-10) continue;
        const a = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / denominator;
        const b = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / denominator;
        const c = 1 - a - b;
        if (a >= -1e-6 && b >= -1e-6 && c >= -1e-6)
          top = Math.max(top, a * t[1] + b * t[4] + c * t[7]);
      }
      return Number.isFinite(top) ? top : null;
    };
    const samples: any[] = [];
    for (const tile of map.tiles) {
      const dx = tile.bounds.width / tile.width,
        dz = tile.bounds.height / tile.height;
      if (Math.max(dx, dz) > 0.6) continue;
      for (let row = 0; row < tile.height; row++)
        for (let column = 0; column < tile.width; column++) {
          const x = tile.bounds.x + (column + 0.5) * dx,
            z = tile.bounds.z + (row + 0.5) * dz;
          if (Math.hypot(x - fixture.center.x, z - fixture.center.z) > 1.3) continue;
          const expected = highest(x, z);
          if (expected === null || expected > fixture.originalHeight - 1) continue;
          const index = row * tile.width + column,
            actual = Number(tile.heights[index]);
          samples.push({
            x,
            z,
            expected,
            actual,
            unavailable: tile.unavailable?.[index] ?? 0,
            key: tile.key,
          });
          expect(
            tile.unavailable?.[index] ?? 0,
            'Valid exposed CSG floor is never a dark unknown sector'
          ).toBe(0);
          expect(
            Math.abs(actual - expected),
            'Map height follows the highest actual CSG triangle'
          ).toBeLessThan(0.02);
        }
    }
    expect(
      samples.length,
      'Oracle must test the lowered floor at native-or-better raster density'
    ).toBeGreaterThan(12);
    await captureUi(page, info, 'pit-atlas-exposed-floor.png');
    expect(await durableExcavation(page)).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(page.locator('.orbital-map')).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    expect(await durableExcavation(page)).toEqual(before);
    const reopenAtlas = page.getByRole('button', { name: 'Open orbital atlas' });
    if (!(await reopenAtlas.isVisible()))
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await reopenAtlas.click();
    await page.getByRole('button', { name: 'Inspect surface ↗' }).click();
    await page.getByRole('checkbox', { name: 'Show potential inundation' }).uncheck();
    for (
      let step = 0;
      step < 24 && Number(await surface.getAttribute('data-detail-span')) > 32;
      step++
    )
      await page.getByRole('button', { name: 'Zoom in on surface' }).click();
    await expect(surface).toHaveAttribute(
      'data-map-refinement',
      String(info.project.metadata.finalStage ?? 'fine')
    );
    await settledPitMap(page, String(info.project.metadata.finalStage ?? 'fine'));
    const restoredSample = await surface.locator('canvas').evaluate((canvas: any, point) => {
      const state = canvas.liveMapSnapshot();
      const candidates = state.tiles
        .filter(
          (t: any) =>
            !t.stale &&
            point.x >= t.bounds.x &&
            point.z >= t.bounds.z &&
            point.x < t.bounds.x + t.bounds.width &&
            point.z < t.bounds.z + t.bounds.height
        )
        .sort((a: any, b: any) => b.width / b.bounds.width - a.width / a.bounds.width);
      const tile = candidates[0];
      if (!tile) throw Error('Restored pit has no map tile');
      const dx = tile.bounds.width / tile.width,
        dz = tile.bounds.height / tile.height;
      const col = Math.min(tile.width - 1, Math.floor((point.x - tile.bounds.x) / dx)),
        row = Math.min(tile.height - 1, Math.floor((point.z - tile.bounds.z) / dz)),
        i = row * tile.width + col;
      return {
        x: tile.bounds.x + (col + 0.5) * dx,
        z: tile.bounds.z + (row + 0.5) * dz,
        height: tile.heights[i],
        unavailable: tile.unavailable?.[i] ?? 0,
        diagnostics: state.diagnostics,
      };
    }, samples[0]);
    expect(restoredSample.unavailable).toBe(0);
    expect(
      Math.abs(restoredSample.height - highest(restoredSample.x, restoredSample.z)!)
    ).toBeLessThan(0.02);
    expect(restoredSample.diagnostics.peakNativeJobBytes).toBeLessThanOrEqual(
      restoredSample.diagnostics.maxNativeJobBytes
    );
    await captureUi(page, info, 'pit-atlas-after-reload.png');
    expect(errors).toEqual([]);
    await info.attach('pit-map-geometry-proof', {
      body: JSON.stringify({
        scope: fixture.scope,
        originalHeight: fixture.originalHeight,
        center: fixture.center,
        patchCount: Object.keys(fixture.patches).length,
        triangles: geometry.length,
        samples,
        minimap,
        diagnostics: map.diagnostics,
        before,
        after: await durableExcavation(page),
        throttleScope:
          'Page CPU only; GPU and worker scope not emulated; not paid work or physical iPad performance',
      }),
      contentType: 'application/json',
    });
  } finally {
    await cdp.detach();
  }
});
