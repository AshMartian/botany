import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ready, snapshot, failureState } from './helpers/excavatorReview';

// Source-only engineering fixture: real WASM, production transaction, native
// grids and collision meshes. No paid-progression or physical-device FPS claim.
test.afterEach(async ({ page }, info) => failureState(page, info));

test('an unsupported cross-sector island falls, reforms and restores without new resource credit', async ({
  page,
}, info) => {
  test.setTimeout(600000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=' + (info.project.use.hasTouch ? 'low' : 'balanced'));
  const play = page.getByRole('button', { name: /^play/i }).first();
  if (info.project.use.hasTouch) await play.tap();
  else await play.click();
  await ready(page);
  const fixture = await page.evaluate(async () => {
    const path = '/src/services/ExcavationService.ts',
      { excavationService } = await import(path);
    const service = excavationService(window.scene),
      m = window.terrainManager!,
      a = m.debugStatus().playerChunk,
      chunk = m.loadedChunks.get(m.getChunkKey(a.x, a.y))!,
      base = chunk.getMesh()!,
      step = 128 / (chunk.getResolution() - 1),
      center = { x: a.x * 128 + 64 * step, y: 0, z: a.y * 128 + 64 * step },
      local = { x: base.position.x + 64 * step, y: 0, z: base.position.z + 64 * step };
    center.y = local.y = m.sampleHeightAtEngine(local.x, local.z)!.y;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s,
      p = stores.get('production');
    for (const [i, dx, dz] of [
      [0, -2, 0],
      [1, 2, 0],
      [2, 0, -2],
      [3, 0, 2],
    ]) {
      if (
        !(await p.transact(({ production }: any) => {
          const r = service.cut(
            production,
            { x: center.x + dx, y: center.y - 1, z: center.z + dz },
            1.5,
            false,
            `fixture-trench${i}`,
            { x: 0, y: 2, z: 0 }
          );
          production.excavation = r.state;
          production.ore = r.ore;
          return 'Engineering trench';
        }))
      )
        throw Error(p.message);
    }
    const s = window.scene,
      V = s.activeCamera!.position.constructor as any,
      camera = new (s.activeCamera!.constructor as any)(
        'gravity-review',
        new V(local.x - 9, local.y + 7, local.z - 12),
        s
      );
    camera.setTarget(new V(local.x, local.y - 1, local.z));
    camera.minZ = 0.1;
    s.activeCamera = camera;
    s.onBeforeRenderObservable.add(() => {
      s.fogMode = 0;
      s.fogEnd = 800;
      s.fogDensity = 0;
    });
    return { center, local };
  });
  await ready(page);
  await page.screenshot({ path: info.outputPath('supported-before.png') });
  const before = await snapshot(page);
  await page.evaluate(() => {
    (window as any).__fallSamples = [];
    let last = performance.now();
    (window as any).__fallObserver = window.scene.onAfterRenderObservable.add(() => {
      const now = performance.now(),
        b = window.scene.meshes.filter((m) => m.metadata?.fallingTerrain);
      (window as any).__fallSamples.push({
        at: now,
        gap: now - last,
        bodies: b.map((m) => ({ id: m.uniqueId, y: m.position.y, drop: m.metadata.drop })),
      });
      last = now;
    });
  });
  const cut = await page.evaluate(async (center) => {
    const path = '/src/services/ExcavationService.ts',
      { excavationService } = await import(path),
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s,
      p = stores.get('production');
    let measured: any;
    const ok = await p.transact(({ production }: any) => {
      const begin = performance.now(),
        r = excavationService(window.scene).cut(
          production,
          { ...center, y: center.y - 2.5 },
          1.5,
          false,
          'fixture-undercut'
        );
      measured = {
        milliseconds: performance.now() - begin,
        removed: r.removedVolume,
        regolith: r.regolith,
      };
      production.excavation = r.state;
      production.ore = r.ore;
      return 'Engineering undercut';
    });
    if (!ok) throw Error(p.message);
    return measured;
  }, fixture.center);
  await page.waitForFunction(() => window.scene.meshes.some((m) => m.metadata?.fallingTerrain));
  await page.screenshot({ path: info.outputPath('falling.png') });
  await page.waitForFunction(() => !window.scene.meshes.some((m) => m.metadata?.fallingTerrain));
  await ready(page);
  await page.screenshot({ path: info.outputPath('settled.png') });
  await page.waitForTimeout(5000);
  const observation = await page.evaluate(() => {
    window.scene.onAfterRenderObservable.remove((window as any).__fallObserver);
    return (window as any).__fallSamples;
  });
  const frames = observation.filter((f: any) => f.bodies.length);
  expect(frames.length).toBeGreaterThan(3);
  expect(frames.at(-1).bodies[0].y).toBeLessThan(frames[0].bodies[0].y);
  const after = await snapshot(page),
    patches = Object.values(after.excavation.patches) as any[];
  expect(patches.flatMap((p) => p.settlements ?? []).length).toBeGreaterThan(1);
  expect(after.excavation.removedVolume - before.excavation.removedVolume).toBeCloseTo(
    cut.removed,
    6
  );
  expect(cut.regolith).toBe(0);
  expect(after.excavation.manualRemainder).toBe(before.excavation.manualRemainder);
  expect(after.groundSpent).toEqual(before.groundSpent);
  expect(after.groundCapacity).toEqual(before.groundCapacity);
  fs.writeFileSync(
    info.outputPath('gravity-before-reload.json'),
    JSON.stringify({ fixture, cut, before, after, frames: observation }, null, 2)
  );
  await page.reload();
  const again = page.getByRole('button', { name: /^play/i }).first();
  if (info.project.use.hasTouch) await again.tap();
  else await again.click();
  await ready(page);
  const restored = await snapshot(page);
  expect(restored.excavation).toEqual(after.excavation);
  expect(restored.ore).toEqual(after.ore);
  expect(
    await page.evaluate(() => window.scene.meshes.some((m) => m.metadata?.fallingTerrain))
  ).toBe(false);
  expect(errors).toEqual([]);
  fs.writeFileSync(
    info.outputPath('gravity.json'),
    JSON.stringify(
      {
        fixture,
        cut,
        before,
        after,
        restored,
        frames: observation,
        performanceScope:
          'Uncalibrated concurrent desktop/touch emulation; not physical iPad performance',
      },
      null,
      2
    )
  );
});
