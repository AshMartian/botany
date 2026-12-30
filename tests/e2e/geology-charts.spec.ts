import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// Explicit old-save fixture. No economy/progression claim: reserves, cuts and stock
// are seeded once; all subsequent travel, digging and reload run against that save.
import { ready, travel, snapshot, canonical, inspectCave } from './helpers/geology';

for (const pole of ['north', 'south'] as const)
  for (const source of ['raster', 'cap'] as const) {
    test(`${pole} ${source} cave and finite ore remain accessible in the other chart and after reload`, async ({
      page,
    }, info) => {
      test.setTimeout(240000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const rasterZ = pole === 'north' ? 1284 : 7932,
        capZ = pole === 'north' ? 1276 : 7940;
      await page.goto(
        '/?quality=' +
          (process.env.GEOLOGY_VISUAL_QUALITY || (info.project.use.hasTouch ? 'low' : 'balanced'))
      );
      await page.getByRole('button', { name: /^play/i }).first().click();
      await ready(page);
      await travel(page, 1000, source === 'raster' ? rasterZ : capZ);
      await page.waitForFunction(
        () =>
          (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get(
            'excavation-tool'
          )?.ready
      );
      const fixture = await page.evaluate(async () => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
            .$pinia._s,
          p = stores.get('production'),
          s = (window as any).__GAME_DEBUG__.getState(),
          m = window.terrainManager!;
        const x = s.terrainOrigin.x - 16,
          z = s.terrainOrigin.z + 12,
          size = m.getChunkSize(),
          cx = Math.floor(x / size),
          cz = Math.floor(z / size),
          chunk = m.loadedChunks.get(m.getChunkKey(cx, cz))!;
        const resolution = chunk.getResolution(),
          step = size / (resolution - 1),
          gx = Math.floor((x - cx * size) / step / 8) * 8,
          gz = Math.floor((z - cz * size) / step / 8) * 8,
          nx = Math.min(9, resolution - gx),
          nz = Math.min(9, resolution - gz),
          pos = chunk.getMutablePositions()!,
          mesh = chunk.getMesh()!,
          heights: number[] = [];
        for (let j = 0; j < nz; j++)
          for (let i = 0; i < nx; i++)
            heights.push(pos[((gz + j) * resolution + gx + i) * 3 + 1] + mesh.position.y);
        const origin = {
            x: cx * size + gx * step,
            y: Math.min(...heights) - 32,
            z: cz * size + gz * step,
          },
          width = (nx - 1) * step,
          depth = (nz - 1) * step;
        const cutCenter = { x: origin.x + width / 2, y: 0, z: origin.z + depth / 2 };
        const surface = m.sampleHeightAtEngine(
          cutCenter.x - s.terrainOrigin.x,
          cutCenter.z - s.terrainOrigin.z
        )!.y;
        cutCenter.y = surface - 1;
        const frame = s.terrainChart,
          key = `${frame === 'raster' ? '' : `cap-aeqd-v1:${frame}:`}${cx}:${cz}:${gx}:${gz}`;
        const cellX = Math.floor((cutCenter.x + 12) / 24),
          cellZ = Math.floor(cutCenter.z / 24),
          id = `ore-v1:${frame}:${cellX}:${cellZ}`;
        const deposit = {
          id,
          itemId: 'iron_ore',
          center: { x: cellX * 24 + 12, y: surface - 8, z: cellZ * 24 + 12 },
          radius: 4,
          capacity: 48,
          spent: 7,
          surfaceY: surface,
          frame,
        };
        const legacy = {
          version: 1,
          patches: {
            [key]: {
              key,
              frame,
              chunkX: cx,
              chunkZ: cz,
              gridX: gx,
              gridZ: gz,
              resolution,
              origin,
              width,
              depth,
              nx,
              nz,
              heights,
              cuts: [{ id: 'legacy-paid-cave', center: cutCenter, radius: 3 }],
            },
          },
          removedVolume: 17.25,
          manualRemainder: 1.25,
          autoOrdinal: { 'old-workface': 19 },
          autoRemainder: { 'old-workface': 2.5 },
          manualReadyAt: 0,
        };
        const oldBytes = JSON.parse(JSON.stringify(legacy));
        if (
          !(await p.transact(({ production }: any) => {
            production.excavation = legacy;
            production.ore = {
              version: 1,
              deposits: { [id]: deposit },
              loose: { [id]: 2.5 },
              delivered: { iron_ore: 11, silica_ore: 3 },
            };
            return 'Old save regression fixture';
          }))
        )
          throw Error(p.message);
        return { key, id, frame, cutCenter, legacy: oldBytes, deposit };
      });
      await ready(page);
      const migrated = await snapshot(page);
      expect(canonical(migrated.excavation)).toEqual(fixture.legacy);
      expect(migrated.excavation.patches[fixture.key].registration.version).toBe(1);
      const inspect = (name: string) => inspectCave(page, fixture, info, name);
      const before = await inspect('source-chart');
      await travel(page, 1000, source === 'raster' ? capZ : rasterZ);
      const other = await inspect('other-chart');
      expect(other.chart).not.toBe(before.chart);
      expect(await snapshot(page)).toEqual(migrated);
      const retained = (await snapshot(page)).ore.deposits[fixture.id];
      expect(retained.spent).toBe(7);
      expect(retained.capacity).toBe(48);
      await page.reload();
      await page.getByRole('button', { name: /^play/i }).first().click();
      await ready(page);
      const reload = await inspect('reloaded-other-chart');
      expect(await snapshot(page)).toEqual(migrated);
      await travel(page, 1000, source === 'raster' ? rasterZ : capZ);
      const returned = await inspect('returned-source-chart');
      expect(await snapshot(page)).toEqual(migrated);
      expect(errors).toEqual([]);
      fs.writeFileSync(
        info.outputPath('metrics.json'),
        JSON.stringify({ fixture, before, other, reload, returned, migrated, errors }, null, 2)
      );
    });
  }
