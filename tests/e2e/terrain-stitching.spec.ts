import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const output = path.resolve('test-results/terrain-stitching');
const label = process.env.TERRAIN_STITCHING_LABEL ?? 'after';

for (const source of ['raw', 'fallback'] as const) {
  test(`${source} terrain joins without a trench at patch edges or corners`, async ({ page }) => {
    fs.mkdirSync(output, { recursive: true });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Supply a smooth, gently rolling RAW source, or exercise the actual fetch-failure fallback.
    // No geometry, material, stitching, or rendering code is replaced.
    await page.route('https://ashmartian.com/mars/patch_*.raw', async (route) => {
      if (source === 'fallback') return route.abort();
      const [, cy, cx] = route
        .request()
        .url()
        .match(/patch_(\d+)_(\d+)\.raw/)!
        .map(Number);
      const bytes = Buffer.alloc(128 * 128 * 2);
      for (let z = 0; z < 128; z++) {
        for (let x = 0; x < 128; x++) {
          const wx = cx * 128 + (x * 128) / 127;
          const wz = cy * 128 + (z * 128) / 127;
          const height = 0.45 + 0.018 * Math.sin(wx * 0.012) * Math.cos(wz * 0.012);
          bytes.writeUInt16LE(Math.round(height * 65535), (z * 128 + x) * 2);
        }
      }
      await route.fulfill({ contentType: 'application/octet-stream', body: bytes });
    });
    await page.goto('/');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading;
    });

    const metrics = await page.evaluate(async () => {
      const manager = window.terrainManager!;
      manager.lockForTeleport(true); // Hold the audit's four chunks in place.
      const { x, y } = manager.debugStatus().playerChunk;
      const chunks = [];
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const chunk = await manager.loadChunk(x + dx, y + dy);
        if (!chunk) throw new Error('Audit chunk failed to load');
        chunks.push(chunk);
      }
      let gap = 0;
      let slopeJump = 0;
      let interiorCurvature = 0;
      const res = chunks[0].getResolution();
      const last = res - 1;
      for (const chunk of chunks) {
        const p = chunk.getMutablePositions()!;
        for (let z = 1; z < last; z++) {
          for (let x = 1; x < last; x++) {
            const i = (z * res + x) * 3 + 1;
            for (const step of [3, res * 3]) {
              interiorCurvature = Math.max(
                interiorCurvature,
                Math.abs(p[i + step] - 2 * p[i] + p[i - step])
              );
            }
          }
        }
      }
      for (const [a, b, axis] of [
        [0, 1, 'X'],
        [2, 3, 'X'],
        [0, 2, 'Z'],
        [1, 3, 'Z'],
      ] as const) {
        const pa = chunks[a].getMutablePositions()!;
        const pb = chunks[b].getMutablePositions()!;
        const height = (p: Float32Array, along: number, across: number) =>
          p[(axis === 'X' ? across * res + along : along * res + across) * 3 + 1];
        for (let i = 0; i < res; i++) {
          const edge = height(pa, last, i);
          gap = Math.max(gap, Math.abs(edge - height(pb, 0, i)));
          slopeJump = Math.max(
            slopeJump,
            Math.abs(height(pb, 1, i) - edge - (edge - height(pa, last - 1, i)))
          );
        }
      }
      const scene = window.scene;
      // Remove distance haze for inspection so it cannot conceal a boundary defect.
      scene.fogEnabled = false;
      const base = chunks[0].getMesh()!;
      const joint = base.position.clone();
      joint.x += 128;
      joint.z += 128;
      joint.y = chunks[0].getMutablePositions()![(res * res - 1) * 3 + 1];
      const Camera = scene.activeCamera!.constructor as any;
      const camera = new Camera('terrain-stitching-audit', joint.clone(), scene);
      camera.minZ = 0.1;
      camera.maxZ = 1500;
      scene.activeCamera = camera;
      (window as any).__terrainAuditView = (close: boolean) => {
        camera.position.copyFrom(joint);
        const dx = close ? -18 : -95;
        const dz = close ? -26 : -115;
        // Clear hills along the sightline, rather than placing the fallback camera underground.
        let eyeY = joint.y + (close ? 18 : 200);
        for (let t = 0.05; t <= 1; t += 0.05) {
          const terrainY = manager.sampleHeightAtEngine(joint.x + dx * t, joint.z + dz * t)?.y;
          if (terrainY !== undefined) eyeY = Math.max(eyeY, joint.y + (terrainY - joint.y + 3) / t);
        }
        camera.position.addInPlaceFromFloats(dx, eyeY - joint.y, dz);
        camera.setTarget(joint);
      };
      (window as any).__terrainAuditView(false);
      return {
        gap,
        slopeJump,
        interiorCurvature,
        chunks: chunks.map((chunk) => chunk.key),
        camera: camera.position.asArray(),
        target: joint.asArray(),
        bounds: chunks.map((chunk) => {
          const mesh = chunk.getMesh()!;
          const box = mesh.getBoundingInfo().boundingBox;
          return {
            position: mesh.position.asArray(),
            min: box.minimumWorld.asArray(),
            max: box.maximumWorld.asArray(),
          };
        }),
      };
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(output, `${label}-${source}-overview.png`) });
    await page.evaluate(() => (window as any).__terrainAuditView(true));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(output, `${label}-${source}-corner.png`) });
    fs.writeFileSync(
      path.join(output, `${label}-${source}.json`),
      JSON.stringify(metrics, null, 2)
    );
    expect(errors).toEqual([]);
    expect(metrics.gap).toBeLessThan(0.0001);
    // Fallback simplex detail has natural curvature; borders must not add a larger artificial dip.
    expect(metrics.slopeJump).toBeLessThan(
      source === 'raw' ? 0.05 : metrics.interiorCurvature + 0.05
    );
  });
}
