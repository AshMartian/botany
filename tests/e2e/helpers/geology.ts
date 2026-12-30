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
async function intactShading(
  page: Page,
  info: TestInfo,
  center: { x: number; z: number },
  after: Buffer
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
  after = await page.screenshot({ path: info.outputPath('excavated-material-reference.png') });
  const points = await page.evaluate((center) => {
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
        if (Math.hypot(world.x - center.x, world.z - center.z) < 4.5) continue;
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
          const ray = scene.createPickingRay(point.x + dx, point.y + dz, null, scene.activeCamera!);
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
            Math.hypot(q.x - center.x, q.z - center.z) < 4.5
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
            normalMaxError = Math.max(normalMaxError, Math.abs(actual[v * 3 + k] - n[k] / length));
        }
    }
    (window as any).__normalMaxError = normalMaxError;
    (window as any).__nativeReference = { volumes, native };
    for (const m of volumes) m.isVisible = false;
    for (const { m } of native) m.setIndices(m.metadata.volumeSourceIndices, m.getTotalVertices());
    return visible;
  }, center);
  let before: Buffer;
  try {
    await ready(page);
    before = await page.screenshot({ path: info.outputPath('unexcavated-native-reference.png') });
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
  fs.writeFileSync(info.outputPath('intact-shading.json'), JSON.stringify(metrics, null, 2));
  expect(metrics.samples).toBeGreaterThanOrEqual(20);
  expect(metrics.meanRgbDifference).toBeLessThan(2);
}

export async function inspectCave(
  page: Page,
  fixture: { key: string; cutCenter: { x: number; y: number; z: number } },
  info: TestInfo,
  name: string
) {
  const result = await page.evaluate(({ key, cutCenter }) => {
    const s = (window as any).__GAME_DEBUG__.getState(),
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
    const patch = stores.get('production').data.excavation.patches[key],
      r = patch.registration,
      chart = s.terrainChart,
      from = patch.frame ?? 'raster',
      lambda = (r.geographic.x / 18432) * Math.PI * 2;
    const angle = (f: string) => (f === 'north' ? lambda : f === 'south' ? -lambda : 0);
    const project = (p: any, f: string) =>
      f === 'raster'
        ? { ...p }
        : {
            x: (f === 'north' ? p.z : 9216 - p.z) * Math.sin((p.x / 18432) * Math.PI * 2),
            z:
              (f === 'north' ? 1 : -1) *
              (f === 'north' ? p.z : 9216 - p.z) *
              Math.cos((p.x / 18432) * Math.PI * 2),
          };
    const target = project(r.geographic, chart),
      a = angle(chart) - angle(from),
      dx = cutCenter.x - r.origin.x,
      dz = cutCenter.z - r.origin.z;
    const point =
      chart === from
        ? { ...cutCenter }
        : {
            x: target.x + Math.cos(a) * dx + Math.sin(a) * dz,
            y: cutCenter.y,
            z: target.z - Math.sin(a) * dx + Math.cos(a) * dz,
          };
    const V = window.scene.activeCamera!.position.constructor as any,
      engine = new V(point.x - s.terrainOrigin.x, point.y, point.z - s.terrainOrigin.z),
      anchor = new V(target.x - s.terrainOrigin.x, 0, target.z - s.terrainOrigin.z);
    if (chart !== from)
      engine.y +=
        (window.terrainManager!.sampleHeightAtEngine(anchor.x, anchor.z)?.y ?? r.surfaceY) -
        r.surfaceY;
    const top = window.terrainManager!.sampleHeightAtEngine(engine.x, engine.z)!.y;
    // Obtain a real Babylon ray through its public scene picking API.
    const camera = window.scene.activeCamera!,
      original = { camera, position: camera.position.clone() };
    const audit = new (camera.constructor as any)(
      'geology-inspection',
      engine.clone(),
      window.scene
    );
    audit.position.copyFrom(engine).addInPlaceFromFloats(10, 12, -12);
    audit.setTarget(engine);
    audit.minZ = 0.1;
    window.scene.activeCamera = audit;
    (window as any).__geoCamera = { original, audit };
    // Actual scene triangle ray, independent of native CPU support and save metadata.
    const ray = window.scene.createPickingRay(
      window.scene.getEngine().getRenderWidth() / 2,
      window.scene.getEngine().getRenderHeight() / 2,
      null,
      audit
    );
    ray.origin.set(engine.x, top + 8, engine.z);
    ray.direction.set(0, -1, 0);
    ray.length = 48;
    const hit = window.scene.pickWithRay(
      ray,
      (m) =>
        m.isEnabled() &&
        m.isVisible &&
        (m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain)
    );
    return {
      chart,
      engine: { x: engine.x, y: engine.y, z: engine.z },
      top,
      hit: hit?.pickedPoint
        ? {
            x: hit.pickedPoint.x,
            y: hit.pickedPoint.y,
            z: hit.pickedPoint.z,
            volume: !!hit.pickedMesh?.metadata?.volumetricTerrain,
          }
        : null,
      meshes: window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain).length,
      detailMeshes: window.scene.meshes.filter((m) => m.metadata?.excavationDetail).length,
      rocks: window.scene.meshes.reduce(
        (n, m) => n + (m.metadata?.excavationDetail ? m.metadata.rocks : 0),
        0
      ),
      bankSegments: window.scene.meshes.reduce(
        (n, m) => n + (m.metadata?.excavationDetail ? m.metadata.segments : 0),
        0
      ),
      minCavityAo: Math.min(
        1,
        ...window.scene.meshes
          .filter((m) => m.metadata?.volumetricTerrain)
          .flatMap((m) => Array.from(m.getVerticesData('tbOcclusion') ?? []))
      ),
      rimShadowCasters: window.scene.lights
        .flatMap((l) => (l as any).getShadowGenerator?.()?.getShadowMap()?.renderList ?? [])
        .filter((m) => m.metadata?.excavationDetail).length,
    };
  }, fixture);
  await ready(page);
  const picture = await page.screenshot({ path: info.outputPath(name + '.png') });
  const scatter = await page.evaluate(({ x, z }) => {
    const scene = window.scene,
      V = scene.activeCamera!.position.constructor as any,
      R = scene.activeCamera!.getForwardRay(1).constructor as any;
    const probes: { name: string; index: number; bottom: number; ground: number; gap: number }[] =
      [];
    for (const mesh of scene.meshes) {
      if (!mesh.name.startsWith('outcrop_') || !mesh.hasThinInstances) continue;
      const positions = mesh.getVerticesData('position')!;
      const local = V.Zero();
      for (let i = 0; i < positions.length; i += 3)
        local.addInPlaceFromFloats(
          positions[i] / (positions.length / 3),
          positions[i + 1] / (positions.length / 3),
          positions[i + 2] / (positions.length / 3)
        );
      for (const [index, instance] of (mesh as any).thinInstanceGetWorldMatrices().entries()) {
        const matrix = instance.multiply(mesh.getWorldMatrix()),
          point = V.TransformCoordinates(local, matrix);
        if (Math.hypot(point.x - x, point.z - z) > 5.5) continue;
        let bottom = Infinity,
          top = -Infinity;
        for (let i = 0; i < positions.length; i += 3) {
          const p = V.TransformCoordinates(
            new V(positions[i], positions[i + 1], positions[i + 2]),
            matrix
          );
          bottom = Math.min(bottom, p.y);
          top = Math.max(top, p.y);
        }
        const hit = scene.pickWithRay(
          new R(new V(point.x, top + 5, point.z), new V(0, -1, 0), 100),
          (m) =>
            m.isEnabled() &&
            m.isVisible &&
            !!(m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain)
        );
        if (hit?.pickedPoint)
          probes.push({
            name: mesh.name,
            index,
            bottom,
            ground: hit.pickedPoint.y,
            gap: bottom - hit.pickedPoint.y,
          });
      }
    }
    return { checked: probes.length, maxGap: Math.max(0, ...probes.map((p) => p.gap)), probes };
  }, result.engine);
  fs.writeFileSync(
    info.outputPath(name + '-scatter-support.json'),
    JSON.stringify(scatter, null, 2)
  );
  expect(scatter.maxGap).toBeLessThan(0.2);
  if (name === 'other-chart') await intactShading(page, info, result.engine, picture);
  await page.evaluate(() => {
    const a = (window as any).__geoCamera;
    window.scene.activeCamera = a.original.camera;
    a.audit.dispose();
    delete (window as any).__geoCamera;
  });
  fs.writeFileSync(info.outputPath(name + '.json'), JSON.stringify(result, null, 2));
  expect(result.detailMeshes).toBeGreaterThan(0);
  expect(result.rocks).toBeGreaterThan(0);
  expect(result.bankSegments).toBeGreaterThan(0);
  expect(result.minCavityAo).toBeLessThan(0.95);
  if (
    process.env.GEOLOGY_VISUAL_QUALITY === 'balanced' ||
    (!process.env.GEOLOGY_VISUAL_QUALITY && !info.project.use.hasTouch)
  )
    expect(result.rimShadowCasters).toBeGreaterThan(0);
  expect(result.hit?.volume).toBe(true);
  expect(result.hit!.y).toBeLessThan(result.top - 0.5);
  return result;
}
