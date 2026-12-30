import fs from 'node:fs';
import { expect, type Page, type TestInfo } from '@playwright/test';
export async function ready(page: Page) {
  await page.waitForFunction(
    () =>
      (document.querySelector('#app') as any)?.__vue_app__?.config.globalProperties.$pinia._s.get(
        'excavation-tool'
      )?.ready
  );
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState(),
      m = window.terrainManager;
    return (
      s?.isPlayerSpawned &&
      !s.isWorldLoading &&
      m?.hasInitialized &&
      !m.isTeleporting &&
      m.debugStatus().loadingChunks === 0 &&
      m.debugStatus().fullyLoadedChunks >= 9 &&
      window.scene.isReady()
    );
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[id^="babylonjsLoadingDiv"]')].every((node) => {
      const style = getComputedStyle(node);
      return (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        (Number(style.opacity) === 0 && style.pointerEvents === 'none')
      );
    })
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let n = 0;
        const o = window.scene.onAfterRenderObservable.add(() => {
          if (++n === 4) {
            window.scene.onAfterRenderObservable.remove(o);
            resolve();
          }
        });
      })
  );
  await page.waitForFunction(
    () =>
      window.scene.isReady() &&
      window.scene.meshes
        .filter(
          (m) => (m.metadata?.volumetricTerrain || m.metadata?.excavationDetail) && m.isEnabled()
        )
        .every((m) => m.isReady(true))
  );
}
export async function travel(page: Page, x: number, z: number) {
  expect(
    await page.evaluate(
      async (p) => {
        const V = window.scene.activeCamera!.position.constructor as any;
        return window.game!.teleportToVirtualPosition(new V(p.x, 0, p.z));
      },
      { x, z }
    )
  ).toBe(true);
  await ready(page);
}
export async function snapshot(page: Page) {
  return page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
    return JSON.parse(JSON.stringify(p));
  });
}
export function canonical(value: any) {
  return JSON.parse(JSON.stringify(value, (k, v) => (k === 'registration' ? undefined : v)));
}

/** Rendering-only oracle: show original native triangles briefly, without
 * changing a saved height, cut or ledger. Compare intact surface pixels only.
 */
export async function intactShading(
  page: Page,
  info: TestInfo,
  center: { x: number; z: number },
  after: Buffer,
  minimumDistance = 4.5,
  label = ''
) {
  await page.evaluate(() => {
    const scene = window.scene,
      lights = scene.lights.map((light) => ({
        light,
        intensity: light.intensity,
        diffuse: light.diffuse.clone(),
        specular: light.specular.clone(),
        direction: (light as any).direction?.clone(),
        position: (light as any).position?.clone(),
        groundColor: (light as any).groundColor?.clone(),
      }));
    const fog = scene.fogColor.clone(),
      ambient = scene.ambientColor.clone(),
      density = scene.fogDensity,
      exposure = scene.imageProcessingConfiguration.exposure,
      contrast = scene.imageProcessingConfiguration.contrast;
    (window as any).__materialLightObserver = scene.onBeforeRenderObservable.add(() => {
      for (const s of lights) {
        s.light.intensity = s.intensity;
        s.light.diffuse.copyFrom(s.diffuse);
        s.light.specular.copyFrom(s.specular);
        if (s.direction) (s.light as any).direction.copyFrom(s.direction);
        if (s.position) (s.light as any).position.copyFrom(s.position);
        if (s.groundColor) (s.light as any).groundColor.copyFrom(s.groundColor);
      }
      scene.fogColor.copyFrom(fog);
      scene.ambientColor.copyFrom(ambient);
      scene.fogDensity = density;
      scene.imageProcessingConfiguration.exposure = exposure;
      scene.imageProcessingConfiguration.contrast = contrast;
    });
  });
  await ready(page);
  after = await page.screenshot({
    path: info.outputPath(label + 'excavated-material-reference.png'),
  });
  const points = await page.evaluate(
    ({ center, minimumDistance }) => {
      const scene = window.scene,
        V = scene.activeCamera!.position.constructor as any,
        w = scene.getEngine().getRenderingCanvas()!.getBoundingClientRect().width,
        h = scene.getEngine().getRenderingCanvas()!.getBoundingClientRect().height,
        samples: { x: number; y: number }[] = [],
        seen = new Set<string>();
      const volumes = scene.meshes.filter((m) => m.metadata?.volumetricTerrain && m.isVisible),
        native = scene.meshes
          .filter((m) => m.metadata?.volumeSourceIndices)
          .map((m) => ({ m, indices: Array.from(m.getIndices()!) }));
      for (const mesh of volumes) {
        const p = mesh.getVerticesData('position')!,
          depth = mesh.getVerticesData('tbCutDepth')!,
          ids = mesh.getIndices()!;
        mesh.computeWorldMatrix(true);
        for (let i = 0; i < ids.length && samples.length < 256; i += 3) {
          const tri = [ids[i], ids[i + 1], ids[i + 2]];
          if (tri.some((v) => depth[v] > 0.001)) continue;
          const point = new V(0, 0, 0);
          for (const v of tri)
            point.addInPlaceFromFloats(p[v * 3] / 3, p[v * 3 + 1] / 3, p[v * 3 + 2] / 3);
          const world = V.TransformCoordinates(point, mesh.getWorldMatrix());
          if (Math.hypot(world.x - center.x, world.z - center.z) < minimumDistance) continue;
          const clip = V.TransformCoordinates(world, scene.getTransformMatrix()),
            x = Math.round(((clip.x + 1) * w) / 2),
            y = Math.round(((1 - clip.y) * h) / 2),
            key = `${Math.floor(x / 4)}:${Math.floor(y / 4)}`;
          if (
            x < 5 ||
            x > w - 5 ||
            y < 90 ||
            y > h - 160 ||
            (x < 390 && y > h - 230) ||
            (x > w - 215 && y < 215) ||
            seen.has(key)
          )
            continue;
          samples.push({ x, y });
          seen.add(key);
        }
      }
      // Projection alone can land on a foreground rim or a newly revealed hole.
      // Require all nine compared pixels to hit untouched top triangles in the
      // actual view, so excavation/props are never mislabeled as a shading seam.
      const visible = samples.filter((point) => {
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const ray = scene.createPickingRay(
              point.x + dx,
              point.y + dz,
              null,
              scene.activeCamera!
            );
            const hit = scene.pickWithRay(
              ray,
              (m) =>
                m.isEnabled() &&
                m.isVisible &&
                (m.metadata?.volumetricTerrain || m.metadata?.excavationDetail)
            );
            const q = hit?.pickedPoint;
            if (
              !q ||
              !hit?.pickedMesh?.metadata?.volumetricTerrain ||
              Math.hypot(q.x - center.x, q.z - center.z) < minimumDistance
            )
              return false;
            const top = window.terrainManager!.sampleHeightAtEngine(q.x, q.z)?.y;
            if (top === undefined || Math.abs(top - q.y) > 0.003) return false;
          }
        return true;
      });
      let normalMaxError = 0;
      for (const mesh of volumes) {
        const address = String(mesh.metadata.patchKey).split(':').slice(-4).map(Number);
        const base = window
            .terrainManager!.loadedChunks.get(
              window.terrainManager!.getChunkKey(address[0], address[1])
            )
            ?.getMesh(),
          chunk = base?.metadata?.terrainChunk;
        if (!base || !chunk) continue;
        const res = chunk.getResolution(),
          norm = base.getVerticesData('normal')!,
          actual = mesh.getVerticesData('normal')!,
          pos = mesh.getVerticesData('position')!,
          depth = mesh.getVerticesData('tbCutDepth')!;
        for (let v = 0; v < depth.length; v++)
          if (depth[v] < 0.001) {
            const x = Math.max(
                0,
                Math.min(
                  res - 1,
                  ((pos[v * 3] + mesh.position.x - base.position.x) / 128) * (res - 1)
                )
              ),
              z = Math.max(
                0,
                Math.min(
                  res - 1,
                  ((pos[v * 3 + 2] + mesh.position.z - base.position.z) / 128) * (res - 1)
                )
              ),
              ix = Math.min(res - 2, Math.floor(x)),
              iz = Math.min(res - 2, Math.floor(z)),
              u = x - ix,
              w = z - iz,
              a = (iz * res + ix) * 3,
              b = a + 3,
              c = a + res * 3,
              d = c + 3,
              n = [];
            for (let k = 0; k < 3; k++)
              n.push(
                w >= u
                  ? norm[a + k] + (norm[d + k] - norm[c + k]) * u + (norm[c + k] - norm[a + k]) * w
                  : norm[a + k] + (norm[b + k] - norm[a + k]) * u + (norm[d + k] - norm[b + k]) * w
              );
            const length = Math.hypot(...n);
            for (let k = 0; k < 3; k++)
              normalMaxError = Math.max(
                normalMaxError,
                Math.abs(actual[v * 3 + k] - n[k] / length)
              );
          }
      }
      (window as any).__normalMaxError = normalMaxError;
      (window as any).__nativeReference = { volumes, native };
      for (const m of volumes) m.isVisible = false;
      for (const { m } of native)
        m.setIndices(m.metadata.volumeSourceIndices, m.getTotalVertices());
      return visible;
    },
    { center, minimumDistance }
  );
  let before: Buffer;
  try {
    await ready(page);
    before = await page.screenshot({
      path: info.outputPath(label + 'unexcavated-native-reference.png'),
    });
  } finally {
    await page.evaluate(() => {
      const r = (window as any).__nativeReference;
      for (const { m, indices } of r.native) m.setIndices(indices, m.getTotalVertices());
      for (const m of r.volumes) m.isVisible = true;
      delete (window as any).__nativeReference;
    });
    await ready(page);
  }
  const metrics = await page.evaluate(
    async ({ a, b, points }) => {
      const read = async (png: string) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const c = document.createElement('canvas');
        c.width = image.width;
        c.height = image.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height);
      };
      const aa = await read(a),
        bb = await read(b);
      let sum = 0,
        max = 0,
        count = 0;
      for (const p of points)
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++)
            for (let c = 0; c < 3; c++) {
              const i = ((p.y + dz) * aa.width + p.x + dx) * 4 + c,
                d = Math.abs(aa.data[i] - bb.data[i]);
              sum += d;
              max = Math.max(max, d);
              count++;
            }
      return { samples: points.length, meanRgbDifference: sum / count, maxRgbDifference: max };
    },
    { a: before!.toString('base64'), b: after.toString('base64'), points }
  );
  Object.assign(metrics, {
    normalMaxError: await page.evaluate(() => (window as any).__normalMaxError),
  });
  await page.evaluate(() => {
    window.scene.onBeforeRenderObservable.remove((window as any).__materialLightObserver);
    delete (window as any).__materialLightObserver;
  });
  Object.assign(metrics, {
    lighting: 'held constant for the material-only oracle; game and ledgers continue normally',
  });
  fs.writeFileSync(
    info.outputPath(label + 'intact-shading.json'),
    JSON.stringify(metrics, null, 2)
  );
  expect(metrics.samples).toBeGreaterThanOrEqual(20);
  expect(metrics.meanRgbDifference).toBeLessThan(2);
}

/** Preserve the actual readiness blockers when a cold/reload fixture fails. */
export async function failureState(page: Page, info: TestInfo) {
  if (info.status === info.expectedStatus) return;
  const state = await Promise.race([
    page
      .evaluate(() => {
        const stores = (document.querySelector('#app') as any)?.__vue_app__?.config.globalProperties
          .$pinia._s;
        return {
          terrain: window.terrainManager?.debugStatus(),
          game: (window as any).__GAME_DEBUG__?.getState(),
          actionMotion: (window as any).__GAME_DEBUG__?.getActionMotion?.(),
          interactions: stores?.get('player')?.interactions?.map((a: any) => a.text),
          tool: stores?.get('excavation-tool')?.$state,
          production: stores?.get('production')?.data,
          loading: [...document.querySelectorAll('[id^="babylonjsLoadingDiv"]')].map((el) => {
            const s = getComputedStyle(el),
              r = el.getBoundingClientRect();
            return {
              id: el.id,
              display: s.display,
              visibility: s.visibility,
              opacity: s.opacity,
              pointerEvents: s.pointerEvents,
              zIndex: s.zIndex,
              width: r.width,
              height: r.height,
            };
          }),
        };
      })
      .catch((error) => ({ error: String(error) })),
    new Promise((resolve) =>
      setTimeout(() => resolve({ diagnostic: 'Main-thread observation timed out' }), 5000)
    ),
  ]);
  fs.writeFileSync(info.outputPath('failure-state.json'), JSON.stringify(state, null, 2));
}

/** Compare visible, directly sunlit spoil with nearby native ground in the same
 * frame. Intact-top equivalence alone cannot catch a charcoal volume palette. */
export async function rimReadability(page: Page, info: TestInfo, label = '') {
  const points = await page.evaluate(() => {
    const s = window.scene,
      camera = s.activeCamera!,
      V = camera.position.constructor as any,
      M = camera.getWorldMatrix().constructor as any,
      viewport = camera.viewport.toGlobal(window.innerWidth, window.innerHeight),
      light = s.lights.find((l: any) => l.direction) as any,
      sun = light.direction.negate().normalize(),
      groups = { rim: [] as { x: number; y: number }[], native: [] as { x: number; y: number }[] };
    const terrain = (m: any) =>
      m.isVisible &&
      m.isEnabled() &&
      (m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain || m.metadata?.excavationDetail);
    for (const mesh of s.meshes) {
      const category = mesh.metadata?.excavationDetail
        ? 'rim'
        : mesh.metadata?.isTerrainChunk
          ? 'native'
          : undefined;
      if (!category || !terrain(mesh) || groups[category].length >= 64) continue;
      const p = mesh.getVerticesData('position'),
        n = mesh.getVerticesData('normal'),
        ids = mesh.getIndices();
      if (!p || !n || !ids) continue;
      const world = mesh.computeWorldMatrix(true),
        stride = Math.max(1, Math.floor(ids.length / 192));
      for (let i = 0; i + 2 < ids.length && groups[category].length < 64; i += 3 * stride) {
        const point = V.Zero(),
          normal = V.Zero();
        for (const id of [ids[i], ids[i + 1], ids[i + 2]]) {
          point.addInPlace(V.FromArray(p, id * 3));
          normal.addInPlace(V.FromArray(n, id * 3));
        }
        point.scaleInPlace(1 / 3);
        normal.normalize();
        const at = V.TransformCoordinates(point, world),
          up = V.TransformNormal(normal, world).normalize();
        if (up.y < 0.45 || V.Dot(up, sun) < 0.35) continue;
        const projected = V.Project(at, M.Identity(), s.getTransformMatrix(), viewport);
        if (
          projected.z < 0 ||
          projected.z > 1 ||
          projected.x < 1 ||
          projected.y < 1 ||
          projected.x >= viewport.width - 1 ||
          projected.y >= viewport.height - 1
        )
          continue;
        const ray = s.createPickingRay(projected.x, projected.y, M.Identity(), camera, false),
          hit = s.pickWithRay(ray, terrain);
        if (hit?.pickedMesh !== mesh || !hit.pickedPoint || V.Distance(hit.pickedPoint, at) > 0.04)
          continue;
        const solarRay = new (ray.constructor as any)(at.add(up.scale(0.03)), sun, 40);
        if (s.pickWithRay(solarRay, terrain)?.hit) continue;
        groups[category].push({ x: projected.x, y: projected.y });
      }
    }
    return groups;
  });
  const picture = await page.screenshot({ path: info.outputPath(label + 'rim-lighting.png') });
  const brightness = await page.evaluate(
    async ({ png, points }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height);
      const average = (samples: { x: number; y: number }[]) =>
        samples.reduce((sum, p) => {
          const i = (Math.round(p.y) * pixels.width + Math.round(p.x)) * 4;
          return (
            sum +
            0.2126 * pixels.data[i] +
            0.7152 * pixels.data[i + 1] +
            0.0722 * pixels.data[i + 2]
          );
        }, 0) / Math.max(1, samples.length);
      return { rim: average(points.rim), native: average(points.native) };
    },
    { png: picture.toString('base64'), points }
  );
  const result = {
    rimSamples: points.rim.length,
    nativeSamples: points.native.length,
    rimLuminance: brightness.rim,
    nativeLuminance: brightness.native,
    ratio: brightness.rim / Math.max(1, brightness.native),
    points,
  };
  fs.writeFileSync(info.outputPath(label + 'rim-lighting.json'), JSON.stringify(result, null, 2));
  expect(points.rim.length).toBeGreaterThanOrEqual(4);
  expect(points.native.length).toBeGreaterThanOrEqual(8);
  expect(
    result.ratio,
    'Directly sunlit spoil must retain a readable material against native soil'
  ).toBeGreaterThan(0.22);
  return result;
}
