import {
  assertTerrainAlbedo,
  assertTerrainShaderCache,
  startTerrainCapture,
  stopTerrainCapture,
} from './helpers/terrainAlbedo';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ready, failureState, snapshot } from './helpers/excavatorReview';
import { beginTerrainLatency, finishTerrainLatency } from './helpers/terrainLatency';
test.afterEach(async ({ page }, info) => failureState(page, info));
// Flat RAW + owned auger are engineering setup. Bore input, worker, inventory,
// CSG, picking, support and persisted reload all use the compiled game.
test('auger worker cuts irregular ground across a patch corner and restores exact excavation', async ({
  page,
}, info) => {
  const touch = !!info.project.use.hasTouch,
    errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: 3840.5 / 18432, z: 3838.4 / 9216 }, timestamp: Date.now() })
      );
  });
  const quality = info.project.name === 'high-desktop' ? 'high' : touch ? 'low' : 'balanced';
  if (quality === 'high')
    await page.addInitScript(() => localStorage.setItem('terraform-supersample-v1', '1'));
  await page.goto('/?quality=' + quality);
  const play = page.getByRole('button', { name: /^play/i }).first();
  if (touch) await play.tap();
  else await play.click();
  console.log('AUGER_QA before ready', info.project.name);
  await ready(page);
  console.log('AUGER_QA player ready', info.project.name);
  await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
    (window as any).camera.meshHead.rotation.x = 0.7;
  });
  await ready(page);
  const bore = page.getByRole('button', { name: /^Bore\b/ }).first();
  await expect(bore).toBeVisible();
  await expect(bore).toBeEnabled();
  console.log('AUGER_QA ready tool', info.project.name);
  const radius = page.getByRole('slider', { name: 'Dig radius' });
  if (!(await radius.isVisible())) await page.locator('.tool-title').tap({ timeout: 10000 });
  await radius.fill('1.5', { timeout: 10000 });
  if (touch) await expect(page.locator('.tool-overlay')).not.toContainText('F ·');
  await expect
    .poll(() => page.evaluate(() => window.scene.getMeshByName('Auger cut envelope')?.scaling.x))
    .toBe(1.5);
  const before = await snapshot(page);
  const envelope = await page.evaluate(() => {
    const mesh = window.scene.getMeshByName('Auger cut envelope');
    return (
      mesh && {
        visible: mesh.isVisible,
        segments: mesh.getTotalIndices() / 2,
        pickable: mesh.isPickable,
        collision: mesh.checkCollisions,
        radius: mesh.scaling.x,
      }
    );
  });
  expect(envelope).toEqual({
    visible: true,
    segments: 72,
    pickable: false,
    collision: false,
    radius: 1.5,
  });
  await page.screenshot({ path: info.outputPath('auger-cut-preview.png') });
  await page.screenshot({ path: info.outputPath('auger-before.png') });
  const contact = await page.evaluate(() => {
    const w = window as any,
      ray = w.camera.babylonCamera.getForwardRay(12),
      hit = w.scene.pickWithRay(
        ray,
        (m: any) => m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain
      );
    return {
      point: hit?.pickedPoint?.asArray(),
      worker: structuredClone(w.scene.metadata.excavationWorker),
    };
  });
  await startTerrainCapture(page, touch);
  console.log('AUGER_QA capture start', info.project.name);
  await beginTerrainLatency(page);
  if (touch) await bore.tap();
  else await page.keyboard.press('KeyF');
  // Duplicate physical input during pending/cooldown must not be accepted twice.
  if (!touch) await page.keyboard.press('KeyF');
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const p = (
            document.querySelector('#app') as any
          ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
          return p.excavation?.removedVolume ?? 0;
        }),
      { timeout: 30000 }
    )
    .toBeGreaterThan(before.excavation?.removedVolume ?? 0);
  await ready(page);
  await finishTerrainLatency(page, info, 'first');
  await stopTerrainCapture(page, info, 'terrain-performance-first');
  await assertTerrainShaderCache(page, info, 'first');
  console.log('AUGER_QA first cut', info.project.name);
  await assertTerrainAlbedo(page, info, 'auger-cut');
  const first = await snapshot(page);
  const observation = await page.evaluate(() => {
    const w = window as any,
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
    return {
      worker: structuredClone(w.scene.metadata.excavationWorker),
      status: stores.get('excavation-tool').status,
      meshes: w.scene.metadata.excavationSurfaces.map((m: any) => ({
        key: m.metadata.patchKey,
        vertices: m.getTotalVertices(),
        indices: m.getTotalIndices(),
      })),
    };
  });
  const cuts = Object.values(first.excavation.patches).flatMap((p: any) => p.cuts) as any[];
  expect(new Set(cuts.map((c) => c.id)).size).toBe(1);
  expect(cuts.every((c) => c.profile === 'rough-v1')).toBe(true);
  expect(Object.keys(first.excavation.patches).length).toBeGreaterThan(1);
  expect(observation.worker.completed).toBeGreaterThan(0);
  expect(observation.worker.phases.cut.calls).toBeGreaterThan(0);
  for (const phase of ['surface', 'stitch', 'ao', 'rim', 'mask'])
    expect(observation.worker.phases[phase]?.calls, phase).toBeGreaterThan(0);
  expect(observation.meshes.length).toBe(Object.keys(first.excavation.patches).length);
  await page.screenshot({ path: info.outputPath('auger-rough-cut.png') });
  fs.writeFileSync(
    info.outputPath('auger-worker.json'),
    JSON.stringify(
      {
        scope: 'Compiled gameplay engineering fixture, not player-save or physical-device timing',
        contact,
        before,
        first,
        observation,
      },
      null,
      2
    )
  );
  // Warm follow-up action: no screenshots, ray-grid sampling or readbacks during capture.
  await expect(bore).toBeEnabled();
  await startTerrainCapture(page, touch);
  await beginTerrainLatency(page);
  if (touch) await bore.tap();
  else await page.keyboard.press('KeyF');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get(
            'production'
          ).data.excavation.removedVolume
      )
    )
    .toBeGreaterThan(first.excavation.removedVolume);
  await ready(page);
  await finishTerrainLatency(page, info, 'repeat');
  await stopTerrainCapture(page, info, 'terrain-performance-repeat');
  await assertTerrainShaderCache(page, info, 'repeat');
  await assertTerrainAlbedo(page, info, 'auger-overlap');
  const final = await snapshot(page);
  expect(
    new Set(
      Object.values(final.excavation.patches).flatMap((p: any) => p.cuts.map((c: any) => c.id))
    ).size
  ).toBe(2);
  fs.writeFileSync(info.outputPath('auger-overlap-state.json'), JSON.stringify(final, null, 2));
  await page.screenshot({ path: info.outputPath('auger-overlap.png') });
  await page.reload();
  const resume = page.getByRole('button', { name: /^play/i }).first();
  if (touch) await resume.tap();
  else await resume.click();
  await ready(page);
  await assertTerrainAlbedo(page, info, 'auger-reload');
  const after = await snapshot(page);
  expect(after.excavation).toEqual(final.excavation);
  expect(after.ore).toEqual(final.ore);
  expect(after.groundSpent).toEqual(final.groundSpent);
  await page.screenshot({ path: info.outputPath('auger-reloaded.png') });
  expect(errors).toEqual([]);
});
