import { assertTerrainAlbedo } from './helpers/terrainAlbedo';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import {
  seedLegacyTerrainLocation,
  ready,
  snapshot,
  intactShading,
} from './helpers/excavatorReview';

// Seeded renderer regression: actual native meshes/material/CSG, not a paid economy test.
for (const boundary of ['sector', 'chunk'] as const)
  test(`a cave across a ${boundary} boundary preserves continuous surface shading`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let z = 0; z < 128; z++)
      for (let x = 0; x < 128; x++)
        raw.writeUInt16LE(
          32768 + Math.round(180 * Math.sin(x / 5) * Math.cos(z / 7)),
          (z * 128 + x) * 2
        );
    await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
      route.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
    await seedLegacyTerrainLocation(page);
    await page.goto('/?quality=' + (info.project.name.includes('low') ? 'low' : 'balanced'));
    await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);

    const fixture = await page.evaluate(async (boundary) => {
      const m = window.terrainManager!;
      const address = m.debugStatus().playerChunk;
      const chunk = m.loadedChunks.get(m.getChunkKey(address.x, address.y))!;
      const base = chunk.getMesh()!,
        resolution = chunk.getResolution(),
        step = m.getChunkSize() / (resolution - 1);
      const [cx, cz] = chunk.key.split('_').map(Number);
      const center = {
        x: base.position.x + (boundary === 'chunk' ? 128 : 64 * step),
        y: 0,
        z: base.position.z + 64 * step,
      };
      center.y = m.sampleHeightAtEngine(center.x, center.z)!.y;
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production');
      const origin = { x: cx * 128 - base.position.x, z: cz * 128 - base.position.z },
        patches: any = {};
      const cuts = [-2.2, 2.2].map((dx, i) => ({
        id: 'seam-cave-' + i,
        center: { x: center.x + origin.x + dx, y: center.y - 0.7, z: center.z + origin.z },
        radius: 3.2,
      }));
      const sectors =
        boundary === 'chunk'
          ? [
              { chunk, gx: 120 },
              { chunk: m.loadedChunks.get(m.getChunkKey(cx + 1, cz))!, gx: 0 },
            ]
          : [
              { chunk, gx: 56 },
              { chunk, gx: 64 },
            ];
      for (const sector of sectors)
        for (const gz of [56, 64]) {
          if (!sector.chunk) throw Error('Missing loaded neighbour');
          const [sx, sz] = sector.chunk.key.split('_').map(Number),
            gx = sector.gx;
          const native = sector.chunk.getMesh()!,
            positions = sector.chunk.getMutablePositions()!;
          const nx = Math.min(9, resolution - gx),
            heights: number[] = [];
          for (let z = 0; z < 9; z++)
            for (let x = 0; x < nx; x++)
              heights.push(positions[((gz + z) * resolution + gx + x) * 3 + 1] + native.position.y);
          const frame = 'raster',
            key = `${frame === 'raster' ? '' : `cap-aeqd-v1:${frame}:`}${sx}:${sz}:${gx}:${gz}`;
          patches[key] = {
            key,
            frame,
            chunkX: sx,
            chunkZ: sz,
            gridX: gx,
            gridZ: gz,
            resolution,
            origin: {
              x: sx * 128 + gx * step,
              y: Math.min(...heights) - 32,
              z: sz * 128 + gz * step,
            },
            width: (nx - 1) * step,
            depth: 8 * step,
            nx,
            nz: 9,
            heights,
            cuts,
          };
        }
      if (
        !(await p.transact(({ production }: any) => {
          production.excavation = {
            version: 1,
            patches,
            removedVolume: 23.5,
            manualRemainder: 0.2,
            autoOrdinal: {},
            autoRemainder: {},
            manualReadyAt: 0,
          };
          return 'Seeded rendering context';
        }))
      )
        throw Error(p.message);
      const scene = window.scene,
        V = scene.activeCamera!.position.constructor as any;
      const camera = new (scene.activeCamera!.constructor as any)(
        'cave-seam-camera',
        new V(center.x - 12, center.y + 7, center.z - 15),
        scene
      );
      camera.setTarget(new V(center.x, center.y - 0.6, center.z));
      camera.minZ = 0.1;
      scene.activeCamera = camera;
      // Hold clear geometry views; the regular powered case retains natural weather.
      scene.onBeforeRenderObservable.add(() => {
        scene.fogMode = 0;
        scene.fogEnd = 800;
        scene.fogDensity = 0;
      });
      const sun = scene.lights.find((l) => (l as any).getShadowGenerator?.());
      if (sun) (sun as any).direction.set(0.8, -0.15, 0.5).normalize();
      return {
        center,
        boundary,
        geometryReviewFogDensity: 0,
        viewOrigin: { ...origin },
        address: { x: cx, z: cz },
        patches: Object.keys(patches),
      };
    }, boundary);
    // State commit precedes worker preparation and shader-ready publication.
    // Wait for the actual surfaces rather than treating an idle pre-sync frame
    // as a completed geometry update.
    await expect
      .poll(() =>
        page.evaluate(
          () => window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain).length
        )
      )
      .toBeGreaterThanOrEqual(4);
    await ready(page);
    expect(
      await page.evaluate(
        () => window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain).length
      )
    ).toBeGreaterThanOrEqual(4);
    const measureContinuity = () =>
      page.evaluate((center) => {
        const groups = new Map<string, { mesh: number; n: number[]; ao: number }[]>();
        for (const mesh of window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain)) {
          const p = mesh.getVerticesData('position')!,
            n = mesh.getVerticesData('normal')!,
            d = mesh.getVerticesData('tbCutDepth')!,
            ao = mesh.getVerticesData('tbOcclusion') ?? new Float32Array(d.length).fill(1);
          for (let v = 0; v < d.length; v++) {
            if (d[v] < 0.03 || p[v * 3 + 1] + mesh.position.y < center.y - 6) continue;
            const xyz = [
              p[v * 3] + mesh.position.x,
              p[v * 3 + 1] + mesh.position.y,
              p[v * 3 + 2] + mesh.position.z,
            ];
            const key = xyz.map((q) => Math.round(q * 10000)).join(':');
            const g = groups.get(key) ?? [];
            g.push({ mesh: mesh.uniqueId, n: [n[v * 3], n[v * 3 + 1], n[v * 3 + 2]], ao: ao[v] });
            groups.set(key, g);
          }
        }
        let shared = 0,
          normalGap = 0,
          occlusionGap = 0;
        for (const g of groups.values())
          for (let i = 0; i < g.length; i++)
            for (let j = i + 1; j < g.length; j++)
              if (g[i].mesh !== g[j].mesh) {
                shared++;
                for (let k = 0; k < 3; k++)
                  normalGap = Math.max(normalGap, Math.abs(g[i].n[k] - g[j].n[k]));
                occlusionGap = Math.max(occlusionGap, Math.abs(g[i].ao - g[j].ao));
              }
        return { shared, normalGap, occlusionGap };
      }, fixture.center);
    const continuity = await measureContinuity();
    fs.writeFileSync(
      info.outputPath('cavity-continuity.json'),
      JSON.stringify(continuity, null, 2)
    );
    const before = await snapshot(page);
    await assertTerrainAlbedo(page, info, 'cave-seam');
    await page.screenshot({ path: info.outputPath('cave-oblique-before.png') });
    await intactShading(page, info, fixture.center, Buffer.alloc(0), 0, 'close-');
    await page.evaluate((center) => {
      const camera = window.scene.activeCamera as any;
      camera.position.set(center.x - 12, center.y + 28, center.z - 16);
      const V = camera.position.constructor;
      camera.setTarget(new V(center.x, center.y, center.z));
    }, fixture.center);
    await ready(page);
    await page.screenshot({ path: info.outputPath('drone-view.png') });
    await intactShading(page, info, fixture.center, Buffer.alloc(0), 0, 'drone-');
    expect(await snapshot(page)).toEqual(before);
    expect(errors).toEqual([]);
    expect(continuity.shared).toBeGreaterThan(10);
    expect(continuity.normalGap).toBeLessThan(0.0001);
    expect(continuity.occlusionGap).toBeLessThan(0.0001);
    if (boundary === 'chunk' && !info.project.use.hasTouch) {
      await page.reload();
      await page.getByRole('button', { name: /^play/i }).first().click();
      await expect
        .poll(() =>
          page.evaluate(
            () => window.scene?.meshes.filter((m) => m.metadata?.volumetricTerrain).length ?? 0
          )
        )
        .toBeGreaterThanOrEqual(4);
      await ready(page);
      const restored = await snapshot(page);
      expect(restored.excavation).toEqual(before.excavation);
      expect(restored.ore).toEqual(before.ore);
      const continuity = await measureContinuity();
      expect(continuity.shared).toBeGreaterThan(10);
      expect(continuity.normalGap).toBeLessThan(0.0001);
      expect(continuity.occlusionGap).toBeLessThan(0.0001);
      await page.evaluate(({ center, viewOrigin, address }) => {
        const scene = window.scene,
          m = window.terrainManager!,
          native = m.loadedChunks.get(m.getChunkKey(address.x, address.z))!.getMesh()!,
          currentOrigin = {
            x: address.x * 128 - native.position.x,
            z: address.z * 128 - native.position.z,
          },
          V = scene.activeCamera!.position.constructor as any;
        const target = new V(
          center.x + viewOrigin.x - currentOrigin.x,
          center.y,
          center.z + viewOrigin.z - currentOrigin.z
        );
        const camera = new (scene.activeCamera!.constructor as any)(
          'reloaded-cave-seam-camera',
          target.clone().addInPlaceFromFloats(-12, 7, -15),
          scene
        );
        camera.setTarget(target);
        camera.minZ = 0.1;
        scene.activeCamera = camera;
        // Hold clear geometry views; the regular powered case retains natural weather.
        scene.onBeforeRenderObservable.add(() => {
          scene.fogMode = 0;
          scene.fogEnd = 800;
          scene.fogDensity = 0;
        });
      }, fixture);
      await ready(page);
      await page.screenshot({ path: info.outputPath('cave-after-reload.png') });
      fs.writeFileSync(
        info.outputPath('reload-continuity.json'),
        JSON.stringify(continuity, null, 2)
      );
    }
    fs.writeFileSync(info.outputPath('fixture.json'), JSON.stringify(fixture, null, 2));
  });
