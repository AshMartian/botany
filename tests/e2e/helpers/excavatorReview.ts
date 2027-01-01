import fs from 'node:fs';
import { expect, type Page, type TestInfo } from '@playwright/test';
/** Engineering saved-location fixture, preserving the legacy pre-arrival workface.
 * This is not a fresh Pioneer mission test. Reload keeps its actual saved position. */
export async function seedLegacyTerrainLocation(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: 3744 / 18432, z: 3744 / 9216 }, timestamp: Date.now() })
      );
  });
}
const loggedRenderers = new WeakSet<Page>();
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
      !window.scene.metadata?.excavationWorker?.pendingJobs &&
      !window.scene.metadata?.excavationViewPending &&
      window.scene.meshes
        .filter(
          (m) => (m.metadata?.volumetricTerrain || m.metadata?.excavationDetail) && m.isEnabled()
        )
        .every((m) => m.isReady(true))
  );
  if (!loggedRenderers.has(page)) {
    console.log(
      'TERRAIN_RENDERER',
      await page.evaluate(() => (window.scene.getEngine() as any).getGlInfo?.())
    );
    loggedRenderers.add(page);
  }
}

/** Fully exposed, unlit rock colour must depend on its physical surface, not
 * the smoothing normals shared with the native rim. Presentation controls only. */
export async function cutProjectionInvariant(page: Page, info: TestInfo) {
  const samples = await page.evaluate(() => {
    const scene = window.scene,
      camera = scene.activeCamera!,
      canvas = scene.getEngine().getRenderingCanvas()!;
    const points: { x: number; y: number }[] = [];
    for (let y = Math.round(canvas.height * 0.3); y < canvas.height * 0.64; y += 6)
      for (let x = Math.round(canvas.width * 0.3); x < canvas.width * 0.75; x += 6) {
        const hit = scene.pickWithRay(
          scene.createPickingRay(x, y, null, camera),
          (m) => !!m.metadata?.volumetricTerrain
        );
        const mesh = hit?.pickedMesh,
          face = hit?.faceId ?? -1,
          normal = hit?.getNormal(true, false);
        if (!mesh || face < 0 || !normal || Math.abs(normal.y) > 0.25) continue;
        const ids = mesh.getIndices()!,
          depths = mesh.getVerticesData('tbCutDepth')!;
        const depth =
          depths[ids[face * 3]] * hit!.bu +
          depths[ids[face * 3 + 1]] * hit!.bv +
          depths[ids[face * 3 + 2]] * (1 - hit!.bu - hit!.bv);
        if (depth > 0.5) points.push({ x, y });
      }
    const rows = scene.meshes
      .filter((m) => m.metadata?.volumetricTerrain)
      .map((mesh) => ({ mesh, normals: mesh.getVerticesData('normal')! }));
    const materials = [...new Set(rows.map((r) => r.mesh.material as any))].map((material) => ({
      material,
      unlit: material.unlit,
    }));
    for (const row of materials) row.material.unlit = true;
    (window as any).__cutProjection = { rows, materials };
    return points;
  });
  try {
    await ready(page);
    const before = await page.screenshot({
      path: info.outputPath('wall-projection-reference.png'),
    });
    await page.evaluate(() => {
      const state = (window as any).__cutProjection;
      state.observer = window.scene.onBeforeRenderObservable.add(() => {
        for (const { mesh, normals } of state.rows) {
          const up = new Float32Array(normals.length);
          for (let i = 1; i < up.length; i += 3) up[i] = 1;
          mesh.setVerticesData('normal', up, true);
        }
      });
    });
    await ready(page);
    const after = await page.screenshot({
      path: info.outputPath('wall-projection-up-normals.png'),
    });
    const result = await page.evaluate(
      async ({ a, b, samples }) => {
        const read = async (png: string) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + png;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, canvas.width, canvas.height);
        };
        const before = await read(a),
          after = await read(b);
        const differences = samples.map(({ x, y }) => {
          const offset = (y * before.width + x) * 4;
          return (
            [0, 1, 2].reduce(
              (sum, k) => sum + Math.abs(before.data[offset + k] - after.data[offset + k]),
              0
            ) / 3
          );
        });
        return {
          samples: samples.length,
          meanRGB: differences.reduce((a, b) => a + b, 0) / differences.length,
          maxRGB: Math.max(...differences),
        };
      },
      { a: before.toString('base64'), b: after.toString('base64'), samples }
    );
    fs.writeFileSync(info.outputPath('wall-projection.json'), JSON.stringify(result, null, 2));
    expect(result.samples).toBeGreaterThan(40);
    expect(result.meanRGB).toBeLessThan(0.5);
  } finally {
    await page.evaluate(() => {
      const state = (window as any).__cutProjection;
      if (!state) return;
      if (state.observer) window.scene.onBeforeRenderObservable.remove(state.observer);
      for (const { mesh, normals } of state.rows) mesh.setVerticesData('normal', normals, true);
      for (const { material, unlit } of state.materials) material.unlit = unlit;
      delete (window as any).__cutProjection;
    });
    await ready(page);
  }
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
        const scene = window.scene,
          camera = scene?.activeCamera;
        const engine = scene?.getEngine() as any;
        const canvas = engine?.getRenderingCanvas(),
          rect = canvas?.getBoundingClientRect();
        const vector = (v: any) =>
          v?.asArray?.().map((n: number) => (Number.isFinite(n) ? n : String(n)));
        return {
          rendering: {
            camera: camera && {
              name: camera.name,
              position: vector(camera.position),
              rotation: vector((camera as any).rotation),
              minZ: camera.minZ,
              maxZ: camera.maxZ,
              view: Array.from(camera.getViewMatrix().asArray()).map((n: any) =>
                Number.isFinite(n) ? n : String(n)
              ),
            },
            controller: {
              distance: (window as any).camera?.actualDistance,
              head: vector((window as any).camera?.meshHead?.position),
              headRotation: vector((window as any).camera?.meshHead?.rotation),
            },
            canvas: rect && {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              display: getComputedStyle(canvas).display,
              visibility: getComputedStyle(canvas).visibility,
            },
            lostContext: engine?._gl?.isContextLost(),
            frame: scene?.getFrameId(),
            layers: [
              [0.5, 0.5],
              [0.25, 0.25],
              [0.75, 0.75],
            ].map(([x, y]) => ({
              at: [innerWidth * x, innerHeight * y],
              elements: document
                .elementsFromPoint(innerWidth * x, innerHeight * y)
                .slice(0, 8)
                .map((el) => {
                  const s = getComputedStyle(el),
                    r = el.getBoundingClientRect();
                  return {
                    tag: el.tagName,
                    id: el.id,
                    classes: el.className,
                    opacity: s.opacity,
                    background: s.backgroundColor,
                    zIndex: s.zIndex,
                    pointerEvents: s.pointerEvents,
                    display: s.display,
                    rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                  };
                }),
            })),
          },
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
  const save = await Promise.race([
    page
      .context()
      .storageState({ indexedDB: true })
      .catch((error) => ({ error: String(error) })),
    new Promise((resolve) =>
      setTimeout(() => resolve({ error: 'Failure save export timed out' }), 5000)
    ),
  ]);
  fs.writeFileSync(info.outputPath('failure-save.json'), JSON.stringify(save, null, 2));
}

/** A detached object-ID render excludes GUI, thin blended edges and intact
 * terrain from the spoil-color oracle. No save, geometry or lighting is changed. */
export async function rimReadability(page: Page, info: TestInfo, label = '') {
  const original = await page.screenshot({ path: info.outputPath(label + 'rim-lighting.png') });
  await page.evaluate(() => {
    const scene = window.scene,
      rows = scene.meshes
        .filter(
          (m) =>
            m.material &&
            (m.metadata?.isTerrainChunk ||
              m.metadata?.volumetricTerrain ||
              m.metadata?.excavationDetail)
        )
        .map((mesh) => ({ mesh, material: mesh.material! }));
    const P = rows[0].material.constructor as any,
      C = (rows[0].material as any).albedoColor.constructor;
    const masks = [new C(0, 0, 1), new C(1, 0, 0), new C(0, 1, 0)].map((color, i) => {
      const material = new P('QA surface ID ' + i, scene);
      material.unlit = true;
      material.albedoColor = color;
      return material;
    });
    (window as any).__rimMask = { rows, masks };
    for (const { mesh } of rows)
      mesh.material =
        masks[mesh.metadata?.excavationDetail ? 2 : mesh.metadata?.volumetricTerrain ? 1 : 0];
  });
  let mask: Buffer;
  try {
    await ready(page);
    mask = await page.screenshot({ path: info.outputPath(label + 'rim-id-mask.png') });
  } finally {
    await page.evaluate(() => {
      const data = (window as any).__rimMask;
      for (const { mesh, material } of data.rows) if (!mesh.isDisposed()) mesh.material = material;
      for (const material of data.masks) material.dispose();
      delete (window as any).__rimMask;
    });
    await ready(page);
  }
  const result = await page.evaluate(
    async ({ original, mask }) => {
      const read = async (png: string) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      };
      const color = await read(original),
        ids = await read(mask),
        rim: number[] = [],
        native: number[] = [];
      const kind = (x: number, y: number) => {
        const i = (y * ids.width + x) * 4,
          r = ids.data[i],
          g = ids.data[i + 1],
          b = ids.data[i + 2];
        return g > 50 && g > r * 1.6 && g > b * 1.6
          ? 'rim'
          : b > 50 && b > r * 1.6 && b > g * 1.6
            ? 'native'
            : '';
      };
      for (let y = Math.ceil(ids.height * 0.24); y < ids.height * 0.78; y++)
        for (let x = 2; x < ids.width - 2; x++) {
          if (x > ids.width * 0.83 && y < ids.height * 0.28) continue;
          const category = kind(x, y);
          if (!category) continue;
          if (
            category === 'rim' &&
            [-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => kind(x + dx, y + dy) !== 'rim'))
          )
            continue;
          const i = (y * color.width + x) * 4,
            luminance =
              0.2126 * color.data[i] + 0.7152 * color.data[i + 1] + 0.0722 * color.data[i + 2];
          (category === 'rim' ? rim : native).push(luminance);
        }
      const mean = (a: number[]) => a.reduce((sum, v) => sum + v, 0) / Math.max(1, a.length);
      rim.sort((a, b) => a - b);
      const lit = mean(rim.slice(Math.floor(rim.length / 2))),
        reference = mean(native);
      return {
        rimPixels: rim.length,
        nativePixels: native.length,
        rimMean: mean(rim),
        brighterHalfRim: lit,
        nativeMean: reference,
        ratio: mean(rim) / Math.max(1, reference),
        brighterHalfRatio: lit / Math.max(1, reference),
        scope: 'All visible rim interiors versus native ground in the same frame; no FPS claim',
      };
    },
    { original: original.toString('base64'), mask: mask!.toString('base64') }
  );
  fs.writeFileSync(info.outputPath(label + 'rim-lighting.json'), JSON.stringify(result, null, 2));
  expect(result.rimPixels).toBeGreaterThanOrEqual(24);
  expect(result.nativePixels).toBeGreaterThanOrEqual(512);
  expect(
    result.ratio,
    'Raised spoil must retain a readable material against native soil'
  ).toBeGreaterThan(0.22);
  return result;
}
