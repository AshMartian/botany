import { startTerrainCpuProfile, stopTerrainCpuProfile } from './terrainCpuProfile';
import { expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import { terrainPalette } from '../../../scripts/qa/terrain-palette';
/** Verify actual rendered terrain, not just HTTP200 or a before/after pair that
 * could both display the same broken material. Screenshots retain the whole HUD. */
export async function assertTerrainAlbedo(page: Page, info: TestInfo, label: string) {
  const observation = await page.evaluate(() => {
    const scene = window.scene,
      canvas = scene.getEngine().getRenderingCanvas()!,
      rect = canvas.getBoundingClientRect();
    const points: { x: number; y: number }[] = [];
    for (let y = rect.top + 100; y < rect.bottom - 90; y += 32)
      for (let x = rect.left + 20; x < rect.right - 20; x += 40) {
        const target = document.elementFromPoint(x, y);
        if (target !== canvas && !target?.closest('#controller_look')) continue;
        const hit = scene.pickWithRay(
          scene.createPickingRay(x - rect.left, y - rect.top, null, scene.activeCamera)
        );
        if (
          hit?.pickedMesh?.metadata?.isTerrainChunk ||
          hit?.pickedMesh?.metadata?.volumetricTerrain
        )
          points.push({ x: Math.round(x), y: Math.round(y) });
      }
    const textures = scene.textures
      .filter((t) => /\/textures\/mars\/.*\.jpg(?:\?|$)/.test(t.name))
      .map((t) => ({
        name: t.name,
        ready: t.isReady(),
        size: t.getSize(),
        internal: !!t.getInternalTexture(),
        error: (t as any)._loadingError,
      }));
    const materials = [
      ...new Set(
        scene.meshes
          .filter(
            (m) => m.isVisible && (m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain)
          )
          .map((m) => m.material)
      ),
    ].map((m: any) => ({
      name: m?.name,
      debug: m?.debugMode,
      biome: !!m?.pluginManager?.getPlugin('TerrainBiome'),
      debugChecker: m?.pluginManager?._plugins.some(
        (p: any) => p.name === 'MeshDebug' && p.isEnabled
      ),
    }));
    return {
      points,
      textures,
      materials,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
  const png = await page.screenshot({ path: info.outputPath(`${label}-terrain-albedo.png`) });
  const rgb = await page.evaluate(
    async ({ png, points, viewport }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, image.width, image.height).data;
      const sx = image.width / viewport.width,
        sy = image.height / viewport.height;
      return points.map(({ x, y }) =>
        Array.from(
          data.slice(
            (Math.round(y * sy) * image.width + Math.round(x * sx)) * 4,
            (Math.round(y * sy) * image.width + Math.round(x * sx)) * 4 + 3
          )
        )
      );
    },
    { png: png.toString('base64'), points: observation.points, viewport: observation.viewport }
  );
  const palette = terrainPalette(rgb);
  fs.writeFileSync(
    info.outputPath(`${label}-terrain-albedo.json`),
    JSON.stringify(
      {
        ...observation,
        palette,
        scope: 'Daylight compiled-game fixture; texture readiness plus visible terrain palette',
      },
      null,
      2
    )
  );
  expect(observation.textures.length).toBeGreaterThanOrEqual(6);
  expect(
    observation.textures.every((t) => t.ready && t.internal && !t.error && t.size.width > 32)
  ).toBe(true);
  expect(observation.materials.every((m) => m.biome && m.debug === 0 && !m.debugChecker)).toBe(
    true
  );
  expect(palette.samples).toBeGreaterThan(24);
  expect(palette.suspiciousRedFraction).toBeLessThan(0.04);
  expect(palette.colors).toBeGreaterThan(8);
}

/** Ordinary diagnostics controls; these inputs are QA setup, not extra digging UI. */
export async function startTerrainCapture(page: Page, touch: boolean) {
  const perf = page.getByLabel('Open performance panel', { exact: true });
  if (touch && !(await perf.isVisible()))
    await page.getByLabel('Open navigation', { exact: true }).tap({ timeout: 10000 });
  if (touch) await perf.tap({ timeout: 10000 });
  else await perf.click({ timeout: 10000 });
  const start = page.getByRole('button', { name: 'Start capture', exact: true });
  if (touch) await start.tap();
  else await start.click();
  const close = page.getByRole('button', { name: 'Close performance panel' });
  if (touch) await close.tap();
  else await close.click();
  await expect(page.getByRole('dialog', { name: 'Performance', exact: true })).toBeHidden();
  if (!touch) {
    // Closing restores the previously focused control. Use the always-enabled
    // trigger rather than a disabled cooldown action or a nonfocusable canvas.
    await perf.focus();
    await expect(perf).toBeFocused();
  }
  // The panel blocks and clears the world ray. Let the actual render loop
  // republish its target before sending a zero-delay synthetic shortcut.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  await startTerrainCpuProfile(page);
}
export async function stopTerrainCapture(
  page: Page,
  info: TestInfo,
  label = 'terrain-performance'
) {
  await stopTerrainCpuProfile(page, info, label);
  const touch = !!info.project.use.hasTouch;
  const perf = page.getByLabel('Open performance panel', { exact: true });
  if (touch && !(await perf.isVisible()))
    await page.getByLabel('Open navigation', { exact: true }).tap({ timeout: 10000 });
  if (touch) await perf.tap({ timeout: 10000 });
  else await perf.click({ timeout: 10000 });
  const stop = page.getByRole('button', { name: 'Stop capture', exact: true });
  if (touch) await stop.tap();
  else await stop.click();
  const download = page.getByRole('button', { name: 'Download report' });
  const event = page.waitForEvent('download');
  if (touch) await download.tap();
  else await download.click();
  await (await event).saveAs(info.outputPath(label + '.json'));
  const close = page.getByRole('button', { name: 'Close performance panel' });
  if (touch) await close.tap();
  else await close.click();
  await expect(page.getByRole('dialog', { name: 'Performance', exact: true })).toBeHidden();
  if (!touch) {
    // Closing restores the previously focused control. Use the always-enabled
    // trigger rather than a disabled cooldown action or a nonfocusable canvas.
    await perf.focus();
    await expect(perf).toBeFocused();
  }
}

/** Read-only cache oracle, outside performance capture. Equivalent Boolean light
 * flags must not create a second terrain program just because insertion moved. */
export async function assertTerrainShaderCache(page: Page, info: TestInfo, label: string) {
  const keys: string[] = await page.evaluate(() =>
    Object.keys((window.scene.getEngine() as any)._compiledEffects).filter((key) =>
      key.includes('#define TERRAIN_BIOME\n')
    )
  );
  const groups = new Map<string, string[]>();
  for (const key of keys) {
    const lines = key.split('\n');
    const lighting =
      /^#define (?:LIGHT|POINTLIGHT|DIRLIGHT|SPOTLIGHT|HEMILIGHT|AREALIGHT|CLUSTLIGHT)\d+$/;
    const normalized = lines
      .filter((line) => !lighting.test(line))
      .concat(lines.filter((line) => lighting.test(line)).sort())
      .join('\n');
    const group = groups.get(normalized) ?? [];
    group.push(key);
    groups.set(normalized, group);
  }
  const duplicates = [...groups.values()].filter((group) => group.length > 1);
  fs.writeFileSync(
    info.outputPath(label + '-shader-cache.json'),
    JSON.stringify({ keys, duplicates }, null, 2)
  );
  expect(keys.length).toBeGreaterThan(0);
  expect(duplicates, 'Equivalent lighting-flag order must reuse the terrain shader').toEqual([]);
}
