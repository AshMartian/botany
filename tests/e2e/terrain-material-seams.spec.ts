import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

test('terrain edits and neighbour reloads preserve surface shading across patch borders', async ({
  page,
}) => {
  test.setTimeout(120000);
  const label = process.env.TERRAIN_MATERIAL_LABEL || 'after';
  const output = path.resolve('test-results/terrain-material-seams', label);
  fs.mkdirSync(output, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /shader|compile|terrain/i.test(message.text()))
      errors.push(message.text());
  });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: raw })
  );
  await page.goto('/?quality=balanced');
  await page.locator('.play .button').first().click();
  const ready = async () =>
    page.waitForFunction(() => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading && window.scene.isReady();
    });
  await ready();
  const arrived = await page.evaluate(async () => {
    const V = window.scene.activeCamera!.position.constructor as any;
    return window.game!.teleportToVirtualPosition(new V(1096, 0, 4616));
  });
  expect(arrived).toBe(true);
  // The center mesh is ready before the first streaming update publishes
  // the player's new tile. Locking the manager sooner freezes the old address.
  await page.waitForFunction(() => {
    const manager = window.terrainManager!;
    const { x, y } = manager.debugStatus().playerChunk;
    return !manager.isTeleporting && x === 8 && y === 36;
  });
  await ready();
  await page.evaluate(async () => {
    const manager = window.terrainManager!;
    manager.lockForTeleport(true);
    const { x, y } = manager.debugStatus().playerChunk;
    const chunks = [];
    for (const [dx, dz] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const chunk = await manager.loadChunk(x + dx, y + dz);
      if (!chunk) throw new Error('Missing audit chunk');
      chunks.push(chunk);
    }
    const base = chunks[0].getMesh()!;
    const joint = base.position.clone().addInPlaceFromFloats(128, 0, 64);
    joint.y = manager.sampleHeightAtEngine(joint.x, joint.z)!.y;
    const Camera = window.scene.activeCamera!.constructor as any;
    const camera = new Camera('material-seam-audit', joint.clone(), window.scene);
    camera.position.addInPlaceFromFloats(0, 52, -20);
    camera.setTarget(joint);
    camera.minZ = 0.1;
    window.scene.activeCamera = camera;
    window.scene.fogEnabled = false;
    (window as any).__materialAudit = { chunks, joint, x, y };
  });
  await ready();
  // Babylon fades its loading overlay for 1.5 s after world readiness. Comparing
  // screenshots during that fade measures the overlay rather than the material.
  await expect(page.locator('#babylonjsLoadingDiv')).toBeHidden();
  await page.waitForTimeout(250);
  const before = await page.screenshot({ path: path.join(output, '01-pristine.png') });
  const inspect = () =>
    page.evaluate(() => {
      const { chunks } = (window as any).__materialAudit;
      const res = chunks[0].getResolution(),
        last = res - 1;
      let normalGap = 0,
        heightGap = 0;
      for (const [a, b, axis] of [
        [0, 1, 'x'],
        [0, 2, 'z'],
        [1, 3, 'z'],
        [2, 3, 'x'],
      ]) {
        const pa = chunks[a].getMutablePositions(),
          pb = chunks[b].getMutablePositions();
        const na = chunks[a].getMesh().getVerticesData('normal'),
          nb = chunks[b].getMesh().getVerticesData('normal');
        for (let i = 0; i < res; i++) {
          const ia = (axis === 'x' ? i * res + last : last * res + i) * 3;
          const ib = (axis === 'x' ? i * res : i) * 3;
          heightGap = Math.max(heightGap, Math.abs(pa[ia + 1] - pb[ib + 1]));
          for (let c = 0; c < 3; c++)
            normalGap = Math.max(normalGap, Math.abs(na[ia + c] - nb[ib + c]));
        }
      }
      return { normalGap, heightGap };
    });
  const pristine = await inspect();
  await page.evaluate(async () => {
    const url = '/src/models/terrain/TerrainModificationManager.ts';
    const { default: Modification } = await import(/* @vite-ignore */ url);
    const chunk = (window as any).__materialAudit.chunks[0];
    const p = chunk.getMesh().position;
    Modification.getInstance().modifyTerrainAtPoint(chunk.key, p.x + 48, p.z + 48, 3, 1);
    Modification.getInstance().flush();
  });
  await page.waitForTimeout(200);
  const edited = await inspect();
  const after = await page.screenshot({ path: path.join(output, '02-interior-edit.png') });
  const colourDifference = await page.evaluate(
    async ({ a, b }) => {
      const read = async (png: string) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(image.width / 2 - 6, 150, 12, 100).data;
      };
      const pa = await read(a),
        pb = await read(b);
      let difference = 0;
      for (let i = 0; i < pa.length; i++) if (i % 4 !== 3) difference += Math.abs(pa[i] - pb[i]);
      return difference / ((pa.length / 4) * 3);
    },
    { a: before.toString('base64'), b: after.toString('base64') }
  );
  await page.evaluate(async () => {
    const url = '/src/models/terrain/TerrainModificationManager.ts';
    const { default: Modification } = await import(/* @vite-ignore */ url);
    const { chunks, joint } = (window as any).__materialAudit;
    Modification.getInstance().modifyTerrainAtPoint(chunks[0].key, joint.x, joint.z, 4, 0.5);
    Modification.getInstance().flush();
  });
  await page.waitForTimeout(250);
  const borderEdit = await inspect();
  await page.screenshot({ path: path.join(output, '03-border-edit.png') });
  await page.evaluate(async () => {
    const { chunks, x, y } = (window as any).__materialAudit;
    window.terrainManager!.unloadChunk(x + 1, y);
    chunks[1] = await window.terrainManager!.loadChunk(x + 1, y);
  });
  await ready();
  const reloaded = await inspect();
  await page.screenshot({ path: path.join(output, '04-neighbour-reloaded.png') });
  const materials = await page.evaluate(() => {
    const { chunks, joint } = (window as any).__materialAudit;
    const camera = window.scene.activeCamera! as any;
    camera.position.copyFrom(joint).addInPlaceFromFloats(-6, 5, -20);
    camera.setTarget(joint);
    return chunks.map((chunk: any) => chunk.getMesh().material.getClassName());
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(output, '05-oblique-border.png') });
  const metrics = { pristine, edited, borderEdit, reloaded, colourDifference };
  fs.writeFileSync(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
  expect(errors).toEqual([]);
  expect(materials).toEqual(['PBRMaterial', 'PBRMaterial', 'PBRMaterial', 'PBRMaterial']);
  for (const state of [pristine, edited, borderEdit, reloaded]) {
    expect(state.heightGap).toBeLessThan(0.0001);
    expect(state.normalGap).toBeLessThan(0.000001);
  }
  // An edit 80 m away must not repaint the untouched border as steep/rocky terrain.
  expect(colourDifference).toBeLessThan(2);
});
