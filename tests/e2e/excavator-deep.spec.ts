import {
  assertTerrainAlbedo,
  startTerrainCapture,
  stopTerrainCapture,
} from './helpers/terrainAlbedo';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { backhoeStroke, BACKHOE_STROKES } from '../../src/models/terrain/BackhoeWorkPlan';
import {
  ready,
  seedLegacyTerrainLocation,
  snapshot,
  intactShading,
  failureState,
  rimReadability,
  canonical,
} from './helpers/excavatorReview';

test.afterEach(async ({ page }, info) => failureState(page, info));

test('a saved overlapping backhoe bench renders deeply without islands or changing depletion', async ({
  page,
  context,
}, info) => {
  test.setTimeout(600000);
  // Seeded saved-geometry fixture. The separate runtime case measures actual powered cycles.
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await seedLegacyTerrainLocation(page);
  await page.goto('/?quality=balanced');
  if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
  else await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  // Explicit traversal gear fixture; the approach, drop and powered exit below
  // use normal keyboard or simultaneous touch controls, never pose setters.
  await page.evaluate(async () => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('jetpack_mk2'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('jetpack_mk2').stackId);
  });
  await ready(page);
  await startTerrainCapture(page, !!info.project.use.hasTouch);
  const fixture = await page.evaluate(() => {
    const m = window.terrainManager!,
      a = m.debugStatus().playerChunk,
      chunk = m.loadedChunks.get(m.getChunkKey(a.x, a.y))!,
      base = chunk.getMesh()!,
      step = m.getChunkSize() / (chunk.getResolution() - 1),
      origin = { x: a.x * 128 - base.position.x, z: a.y * 128 - base.position.z },
      engine = { x: base.position.x + step * 64, z: base.position.z + step * 60 };
    const source = {
      x: engine.x + origin.x,
      y: m.sampleHeightAtEngine(engine.x, engine.z)!.y,
      z: engine.z + origin.z,
    };
    return { source, origin };
  });
  const planned = Array.from({ length: BACKHOE_STROKES }, (_, i) => ({
    ...backhoeStroke(fixture.source, 0, i, fixture.source.y)!,
    id: `saved-bucket-${i}`,
  }));
  await page.evaluate(
    async ({ planned, fixture }) => {
      const m = window.terrainManager!,
        patches: Record<string, any> = {};
      const cuts = planned
        .map((cut) => {
          const top = m.sampleHeightAtEngine(
            cut.center.x - fixture.origin.x,
            cut.center.z - fixture.origin.z
          )!.y;
          return {
            id: cut.id,
            radius: cut.radius,
            axis: cut.axis,
            center: { ...cut.center, y: cut.center.y + top - fixture.source.y },
          };
        })
        .filter(
          (cut) =>
            Math.hypot(
              cut.center.x - fixture.source.x,
              cut.center.y - fixture.source.y - 1.2,
              cut.center.z - fixture.source.z
            ) +
              1.2 <=
            9.75
        );
      cuts.push({
        id: 'retained-manual-cut',
        radius: 1.4,
        axis: undefined as any,
        center: { x: fixture.source.x + 3, y: fixture.source.y - 0.6, z: fixture.source.z + 3 },
      });
      for (const cut of cuts) {
        const rx = cut.radius + Math.abs(cut.axis?.x ?? 0),
          rz = cut.radius + Math.abs(cut.axis?.z ?? 0);
        for (
          let cz = Math.floor((cut.center.z - rz) / 128);
          cz <= Math.floor((cut.center.z + rz) / 128);
          cz++
        )
          for (
            let cx = Math.floor((cut.center.x - rx) / 128);
            cx <= Math.floor((cut.center.x + rx) / 128);
            cx++
          ) {
            const chunk = m.loadedChunks.get(m.getChunkKey(cx, cz))!,
              base = chunk.getMesh()!,
              res = chunk.getResolution(),
              step = 128 / (res - 1),
              data = chunk.getMutablePositions()!;
            const firstX = Math.max(0, Math.floor((cut.center.x - rx - cx * 128) / step / 8) * 8),
              firstZ = Math.max(0, Math.floor((cut.center.z - rz - cz * 128) / step / 8) * 8);
            for (
              let gz = firstZ;
              gz < res - 1 && cz * 128 + gz * step <= cut.center.z + rz;
              gz += 8
            )
              for (
                let gx = firstX;
                gx < res - 1 && cx * 128 + gx * step <= cut.center.x + rx;
                gx += 8
              ) {
                const key = `${cx}:${cz}:${gx}:${gz}`;
                if (!patches[key]) {
                  const nx = Math.min(9, res - gx),
                    nz = Math.min(9, res - gz),
                    heights: number[] = [];
                  for (let z = 0; z < nz; z++)
                    for (let x = 0; x < nx; x++)
                      heights.push(data[((gz + z) * res + gx + x) * 3 + 1] + base.position.y);
                  patches[key] = {
                    key,
                    chunkX: cx,
                    chunkZ: cz,
                    gridX: gx,
                    gridZ: gz,
                    resolution: res,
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
                    cuts: [],
                  };
                }
                patches[key].cuts.push(cut);
              }
          }
      }
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production');
      if (
        !(await p.transact(({ production }: any) => {
          production.excavation = {
            version: 1,
            patches,
            removedVolume: 0,
            manualRemainder: 0,
            autoOrdinal: { '0:0': 37 },
            autoRemainder: {},
            manualReadyAt: 0,
          };
          const key = `regolith-v1:${Math.floor(fixture.source.x / 12)}:${Math.floor(fixture.source.z / 12)}`;
          production.groundSpent[key] = 17;
          (production.groundCapacity ??= {})[key] = 48;
          return 'Seeded saved bench renderer regression';
        }))
      )
        throw Error(p.message);
    },
    { planned, fixture }
  );
  await ready(page);
  const inspect = () =>
    page.evaluate(({ source }) => {
      const m = window.terrainManager!,
        a = m.debugStatus().playerChunk,
        base = m.loadedChunks.get(m.getChunkKey(a.x, a.y))!.getMesh()!,
        origin = { x: a.x * 128 - base.position.x, z: a.y * 128 - base.position.z },
        V = window.scene.activeCamera!.position.constructor as any,
        center = new V(source.x - origin.x, source.y, source.z - origin.z + 5.5);
      const camera = new (window.scene.activeCamera!.constructor as any)(
        'deep-bench-review',
        center.add(new V(-11, 9, -13)),
        window.scene
      );
      camera.setTarget(center.add(new V(0, -2, 0)));
      camera.minZ = 0.1;
      window.scene.activeCamera = camera;
      const sun = window.scene.lights.find((l) => (l as any).getShadowGenerator?.());
      if (sun) (sun as any).direction.set(0.15, -1, 0.2).normalize();

      // Geometry review only: disable atmospheric concealment for the geometry oracle.
      // Saved terrain, extraction accounting and the production renderer are unchanged.
      window.scene.onBeforeRenderObservable.add(() => {
        window.scene.fogMode = 0;
        window.scene.fogEnd = 800;
        window.scene.fogDensity = 0;
      });
      const ray = window.scene.createPickingRay(640, 400, null, camera),
        eye = camera.position.clone();
      return {
        center: { x: center.x, y: center.y, z: center.z },
        eye: { x: eye.x, y: eye.y, z: eye.z },
        rayReady: !!ray,
        geometryReviewFogDensity: 0,
      };
    }, fixture);
  const view = await inspect();
  await ready(page);
  await page.screenshot({ path: info.outputPath('deep-bench.png') });
  await rimReadability(page, info, 'bench-');
  const before = await snapshot(page);
  await intactShading(page, info, view.center, Buffer.alloc(0), 0);
  expect(await snapshot(page)).toEqual(before);
  await page.evaluate((center) => {
    const camera = window.scene.activeCamera as any,
      V = camera.position.constructor;
    camera.position.set(center.x - 12, center.y + 32, center.z - 17);
    camera.setTarget(new V(center.x, center.y - 1, center.z));
  }, view.center);
  await ready(page);
  await page.screenshot({ path: info.outputPath('deep-drone.png') });
  fs.writeFileSync(
    info.outputPath('deep-before-reload.json'),
    JSON.stringify({ fixture, view, before }, null, 2)
  );
  await assertTerrainAlbedo(page, info, 'deep-cave');
  await stopTerrainCapture(page, info);
  await page.reload();
  if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
  else await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const after = await snapshot(page);
  expect(after.excavation).toEqual(before.excavation);
  expect(after.ore).toEqual(before.ore);
  expect(after.groundSpent).toEqual(before.groundSpent);
  expect(after.groundCapacity).toEqual(before.groundCapacity);
  await inspect();
  await ready(page);
  await page.screenshot({ path: info.outputPath('deep-reload.png') });
  const entered = await page.evaluate(async ({ source }) => {
    const V = window.scene.activeCamera!.position.constructor as any;
    return window.game!.teleportToVirtualPosition(new V(source.x, 0, source.z - 2.5));
  }, fixture);
  expect(entered).toBe(true);
  await ready(page);
  await page.evaluate(() => {
    const camera = (window as any).camera;
    window.scene.activeCamera = camera.babylonCamera;
    camera.meshHead.rotation.x = 0.12;
    camera.meshHead.rotation.y = 0;
    window.scene.getMeshByName(
      camera.meshHead.name.replace('playerHead_', 'playerFoot_')
    )!.rotation.y = 0;
  });
  const proof = () =>
    page.evaluate(() => {
      const s = (window as any).__GAME_DEBUG__.getState();
      const inv = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
      return {
        ...s.playerPosition,
        nativeZ: s.playerPosition.z + s.terrainOrigin.z,
        fuel: inv.fuel,
      };
    });
  const approach = await proof();
  expect(approach.y).toBeGreaterThan(fixture.source.y + 0.5);
  const input = async (back: boolean, jump: boolean) => {
    if (!info.project.use.hasTouch) {
      if (jump) {
        await page.keyboard.down('Space');
        try {
          // Rise in the clear shaft before steering beneath its rounded lip.
          await expect
            .poll(async () => (await proof()).y, { timeout: 8000 })
            .toBeGreaterThan(fixture.source.y + 1.1);
        } catch (error) {
          await page.keyboard.up('Space');
          throw error;
        }
      }
      await page.keyboard.down(back ? 'KeyS' : 'KeyW');
      return async () => {
        await page.keyboard.up(back ? 'KeyS' : 'KeyW');
        if (jump) await page.keyboard.up('Space');
      };
    }
    await expect(page.getByLabel('Movement joystick')).toBeVisible();
    const cdp = await context.newCDPSession(page),
      r = (await page.getByLabel('Movement joystick').boundingBox())!;
    const origin = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
    const touches = [origin];
    if (jump) {
      const j = (await page.getByRole('button', { name: 'Jump', exact: true }).boundingBox())!;
      touches.push({ x: j.x + j.width / 2, y: j.y + j.height / 2, id: 2 });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touches });
    if (jump) {
      try {
        await expect
          .poll(async () => (await proof()).y, { timeout: 8000 })
          .toBeGreaterThan(fixture.source.y + 1.1);
      } catch (error) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        throw error;
      }
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...origin, y: origin.y + (back ? 52 : -52) }, ...touches.slice(1)],
    });
    return async () => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    };
  };
  const releaseEntry = await input(false, false);
  try {
    await expect
      .poll(async () => (await proof()).nativeZ, { timeout: 20000 })
      .toBeGreaterThan(fixture.source.z + 4.0);
  } finally {
    await releaseEntry();
  }
  await page.waitForFunction((top) => {
    const s = (window as any).__GAME_DEBUG__.getState(),
      p = s.playerPosition;
    if (!p || p.y >= top - 3) return false;
    const camera = window.scene.activeCamera!,
      V = camera.position.constructor as any,
      R = camera.getForwardRay(3).constructor as any,
      hit = window.scene.pickWithRay(
        new R(new V(p.x, p.y + 0.1, p.z), new V(0, -1, 0), 3),
        (m) =>
          m.isVisible &&
          m.isEnabled() &&
          !!(m.metadata?.volumetricTerrain || m.metadata?.isTerrainChunk)
      );
    return !!hit?.pickedPoint && Math.abs(p.y - 0.89 - hit.pickedPoint.y) < 0.2;
  }, fixture.source.y);
  await page.evaluate(() => {
    const camera = (window as any).camera;
    window.scene.activeCamera = camera.babylonCamera;
    camera.meshHead.rotation.x = 0.12;
  });
  await ready(page);
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__.getState().ikState?.hasGroundContact
  );
  await page.screenshot({ path: info.outputPath('ground-level-cave.png') });
  const wallNormals = await page.evaluate(({ source }) => {
    const scene = window.scene,
      camera = scene.activeCamera!,
      V = camera.position.constructor as any,
      R = camera.getForwardRay(1).constructor as any,
      o = (window as any).__GAME_DEBUG__.getState().terrainOrigin;
    return [2.8, 3.4, 4.0].flatMap((depth) =>
      [-0.02, 0.02].map((dx) => {
        const target = new V(source.x + dx - o.x, source.y - depth, source.z + 5.95 - o.z),
          eye = camera.globalPosition.clone(),
          direction = target.subtract(eye),
          distance = direction.length();
        const hit = scene.pickWithRay(
          new R(eye, direction.normalize(), distance + 0.5),
          (m) => !!m.metadata?.volumetricTerrain
        );
        const n = hit?.getNormal(true);
        return {
          depth,
          dx,
          point: hit?.pickedPoint && {
            x: hit.pickedPoint.x,
            y: hit.pickedPoint.y,
            z: hit.pickedPoint.z,
          },
          normal: n && { x: n.x, y: n.y, z: n.z },
          mesh: hit?.pickedMesh?.name,
        };
      })
    );
  }, fixture);
  fs.writeFileSync(
    info.outputPath('exposed-wall-normals.json'),
    JSON.stringify(wallNormals, null, 2)
  );
  for (const sample of wallNormals) {
    expect(sample.normal, JSON.stringify(sample)).toBeTruthy();
    expect(Math.hypot(sample.normal!.x, sample.normal!.y), JSON.stringify(sample)).toBeLessThan(
      0.025
    );
    expect(sample.normal!.z).toBeLessThan(-0.99);
  }

  await page.evaluate(() => ((window as any).camera.meshHead.rotation.x = 0.85));
  await ready(page);
  await page.screenshot({ path: info.outputPath('ground-level-floor.png') });
  const inside = await page.evaluate(() => ({
    player: (window as any).__GAME_DEBUG__.getState(),
    workLight: window.scene.getLightByName('terr-a-excavation-lamp')?.isEnabled(),
  }));
  expect(inside.workLight).toBe(true);
  const final = await snapshot(page);
  expect(canonical(final.excavation)).toEqual(canonical(after.excavation));
  expect(final.ore).toEqual(after.ore);
  expect(final.groundSpent).toEqual(after.groundSpent);
  expect(final.groundCapacity).toEqual(after.groundCapacity);
  const floor = await proof();
  let minExitFuel = floor.fuel;
  const releaseExit = await input(true, true);
  try {
    await expect
      .poll(
        async () => {
          const p = await proof();
          minExitFuel = Math.min(minExitFuel, p.fuel);
          return p.nativeZ;
        },
        { timeout: 15000 }
      )
      .toBeLessThan(fixture.source.z - 2.0);
  } finally {
    await releaseExit();
  }
  await ready(page);
  await expect
    .poll(async () => Math.abs((await proof()).y - fixture.source.y - 0.89), { timeout: 15000 })
    .toBeLessThan(0.25);
  const returned = await proof();
  expect(minExitFuel).toBeLessThan(floor.fuel);
  expect(canonical((await snapshot(page)).excavation)).toEqual(canonical(after.excavation));
  await page.screenshot({ path: info.outputPath('returned-from-cave.png') });
  fs.writeFileSync(
    info.outputPath('cave-entry.json'),
    JSON.stringify(
      {
        ...inside,
        traversal: {
          mode: info.project.use.hasTouch
            ? 'joystick entry; jump rise then back-stick touch'
            : 'W entry; Space rise then S exit',
          approach,
          floor,
          returned,
          minExitFuel,
          initialPlacement: 'outside rim only; no pose writes during traversal',
        },
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    info.outputPath('deep-state.json'),
    JSON.stringify({ fixture, cuts: planned.length, view, before, after }, null, 2)
  );
});
