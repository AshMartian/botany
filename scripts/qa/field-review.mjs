import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

// Coordinates in metres relative to the streamed ground at the district origin.
// Name, eye, target, vertical FOV, whether to also sample consecutive renders.
const views = [
  ['district', [-48, 27, -64], [0, 8, 4], 0.75],
  ['survey', [-71, 54, -85], [3, 0, 4], 0.85],
  ['freight', [6, 3.82, -42], [-10, 6.8, -25], 0.89, true],
  ['process', [-33, 7, -49], [1, 5, -8], 0.77],
  ['kiln', [-36, 10, -44], [-5, 7, -9], 0.71],
  ['gate', [-2.8, 3.7, 14.6], [-11, 3.5, 2], 0.81],
  ['hall', [-11, 1.75, 4.9], [-11, 1.62, -2], 1.03],
  ['shuttle', [-1, 2.7, -13], [3, 2.45, 0], 0.85, true],
  ['crossing', [-32, 4, -12], [13, 4, -5], 0.82],
  ['canopy', [11, 1.75, -16.85], [11.12, 3.21, -26], 0.99, true],
  ['grove', [12, 1.75, -22], [13, 3.1, -27], 1.02],
  ['habitat', [22, 3.2, -16], [32, 5.5, -26], 0.82],
  ['ridges', [47, 18, 12], [2, 10, -11], 0.83],
  // The stress city doesn't contain a pool at the landing site. Add one live
  // resource, through its normal spawner, only after all city views are saved.
  ['vent', [-9.6, 2.14, 11.1], [-10, 0.28, 10], 0.78, true],
  ['ice', [-10.5, 1.08, 12.38], [-10, 0.28, 10], 0.79],
];

async function sequential(page, out, name, count) {
  // Copy in the render callback, before WebGL discards the framebuffer.
  // Readback has a cost. Timestamps describe the samples, not a benchmark.
  const series = await page.evaluate(
    (count) =>
      new Promise((resolve, reject) => {
        const frames = [];
        const s = window.scene;
        const canvas = s.getEngine().getRenderingCanvas();
        const handle = s.onAfterRenderObservable.add(() => {
          try {
            frames.push({
              id: s.getFrameId(),
              time: performance.now(),
              image: canvas.toDataURL('image/png').split(',')[1],
            });
            if (frames.length === count) {
              s.onAfterRenderObservable.remove(handle);
              resolve(frames);
            }
          } catch (error) {
            s.onAfterRenderObservable.remove(handle);
            reject(error);
          }
        });
      }),
    count
  );
  for (const [i, frame] of series.entries()) {
    if (i) assert.equal(frame.id, series[i - 1].id + 1);
    await writeFile(
      path.join(out, name + '-' + String(i).padStart(3, '0') + '.png'),
      Buffer.from(frame.image, 'base64')
    );
    delete frame.image;
  }
  await writeFile(path.join(out, name + '-frames.json'), JSON.stringify(series, null, 2));
}

export async function fieldReview(page, out, pose, measure) {
  // The performance pass uses the original audit viewpoints. Keep framebuffer
  // readbacks and the dolly's artificial clock out of its timing samples.
  if (measure) {
    await pose([-71, 54, -85], [3, 0, 4], 0.85);
    await measure('city');
    await pose([-33, 7, -49], [1, 5, -8], 0.77);
    await measure('plate');
    await pose([11, 2.1, -15], [11, 3.6, -26], 1);
    await measure('forest');
    return;
  }
  const count = Number(process.env.FIELD_FRAMES || 0);
  assert(Number.isInteger(count) && count >= 0 && count <= 48);
  const selected = process.env.FIELD_SHOTS?.split(',') ?? views.map(([name]) => name);
  assert(
    selected.every((k) => views.some(([name]) => k === name)),
    'Unrecognized view'
  );
  let vent = false;
  for (const [name, eye, target, fov, animate] of views) {
    if (!selected.includes(name)) continue;
    if (!vent && ['vent', 'ice'].includes(name)) {
      await page.evaluate(async () => {
        const { WaterSpawner } = await import('/src/models/terrain/spawners/WaterSpawner.ts');
        const y = window.terrainManager.sampleHeightAtEngine(-10, 10).y;
        const V = window.scene.activeCamera.position.constructor;
        const mesh = await new WaterSpawner(window.scene).spawn(
          {
            nodeId: 'water_29_29_0',
            type: 'water',
            quantity: 427,
            loose: false,
            mined: false,
          },
          new V(-10, y, 10)
        );
        if (!mesh) throw Error('Missing pool');
      });
      vent = true;
    }
    await pose(eye, target, fov);
    console.log(name);
    await page.screenshot({ path: path.join(out, name + '.png') });
    if (count && animate) await sequential(page, out, name, count);
    const take = Number(process.env.FIELD_TAKE || 0);
    assert(Number.isInteger(take) && (take === 0 || (take >= 2 && take <= 192)));
    if (take && Object.hasOwn(moves, name)) await dolly(page, out, name, eye, target, take);
    const error = await page.evaluate(() => {
      const s = window.scene;
      if (
        s.activeCamera.name !== 'survey camera' ||
        window.__GAME_DEBUG__.getState().placedBuildingCount < 268
      )
        throw Error('Scene reset during capture');
      return s.getEngine()._gl.getError();
    });
    assert.equal(error, 0, 'WebGL error in ' + name);
  }
}

// A separate, fixed-step export. The browser still renders each 3D frame.
// Restoring clocks and the interactive loop between shots lets resources
// stream and shaders warm up before the next take.
const moves = {
  district: [-39, 22, -65],
  freight: [3.38, 3.1, -41.3],
  shuttle: [-0.5, 2.14, -11.26],
  canopy: [11.35, 1.79, -19.48],
  crossing: [-27, 3.18, -12.12],
  vent: [-10.06, 1.74, 11.29],
};

async function dolly(page, out, name, eye, target, total) {
  const shot = await page.evaluateHandle(
    ({ eye, target, end, total }) => {
      const s = window.scene,
        c = s.activeCamera,
        engine = s.getEngine();
      const loops = engine.activeRenderLoops.slice();
      engine.stopRenderLoop();
      const canvas = engine.getRenderingCanvas();
      const offset = window.terrainManager.sampleHeightAtEngine(0, 0).y;
      const tick = 1000 / 24;
      let clock = performance.now(),
        epoch = Date.now(),
        last = s.getFrameId();
      const wallClock = Date.now;
      const getDelta = engine.getDeltaTime;
      const original = Object.getOwnPropertyDescriptor(performance, 'now');
      Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
      Date.now = () => Math.round(epoch);
      engine.getDeltaTime = () => tick;
      const aim = c.position.clone().set(target[0], target[1] + offset, target[2]);
      return {
        render(from, count) {
          const frames = [];
          for (let i = from; i < from + count; i++) {
            const t = i / (total - 1);
            c.position.set(
              eye[0] + (end[0] - eye[0]) * t,
              eye[1] + (end[1] - eye[1]) * t + offset,
              eye[2] + (end[2] - eye[2]) * t
            );
            c.setTarget(aim);
            clock += tick;
            epoch += tick;
            engine.beginFrame();
            s.render();
            const jpeg = canvas.toDataURL('image/jpeg', 0.985);
            engine.endFrame();
            if (s.getFrameId() !== ++last || jpeg.length < 4000)
              throw Error('Invalid reel frame ' + i);
            frames.push(jpeg.split(',')[1]);
          }
          return frames;
        },
        restore() {
          Date.now = wallClock;
          if (original) Object.defineProperty(performance, 'now', original);
          else delete performance.now;
          engine.getDeltaTime = getDelta;
          for (const render of loops) engine.runRenderLoop(render);
        },
      };
    },
    { eye, target, end: moves[name], total }
  );
  try {
    for (let i = 0; i < total; i += 5) {
      const frames = await shot.evaluate(
        (shot, [i, n]) => shot.render(i, n),
        [i, Math.min(total - i, 5)]
      );
      for (const [j, data] of frames.entries())
        await writeFile(
          path.join(out, name + '-take-' + String(i + j).padStart(3, '0') + '.jpg'),
          Buffer.from(data, 'base64')
        );
    }
  } finally {
    await shot.evaluate((shot) => shot.restore());
    await shot.dispose();
  }
}

// Force one slow first request in a fresh profile. After the city is placed,
// make the patch server entirely unreachable and compare the saved elevations.
export async function testPatchRecovery(page, out) {
  let attempts = 0;
  await page.route('**/mars/patch_29_29.raw', async (route) => {
    if (++attempts === 1) await new Promise((resolve) => setTimeout(resolve, 6000));
    // The original request can be gone by the time this handler resumes.
    await route.continue().catch(() => {});
  });
  const sample = (locations) =>
    page.evaluate((points) =>
      points.map(([x, z]) => window.terrainManager.sampleHeightAtEngine(x, z)?.y),
      locations
    );
  const probes = [[-11, -26], [-11, 4], [11, 4], [11, -26], [0, 0]];
  let before, sites, bases, cached;
  return {
    async disconnect(rows) {
      assert(attempts >= 2, 'The slow terrain patch was not retried');
      const tiles = await page.waitForFunction(async () => {
        const cache = await caches.open('terraform-mars-128-v1');
        const names = (await cache.keys()).map((key) => new URL(key.url).pathname);
        for (let z = 28; z <= 30; z++)
          for (let x = 28; x <= 30; x++)
            if (!names.includes('/mars/patch_' + z + '_' + x + '.raw')) return false;
        return names.sort();
      }, null, { timeout: 45000, polling: 250 });
      cached = await tiles.jsonValue();
      await tiles.dispose();
      sites = rows.map(({ position }) => [position.x, position.z]);
      bases = await sample(sites);
      assert(bases.every(Number.isFinite));
      before = await sample(probes);
      assert(before.every(Number.isFinite));
      await page.route('**/mars/patch_*.raw', (route) => route.abort());
    },
    async check() {
      const after = await sample(probes);
      const restored = await sample(sites);
      assert.deepEqual(restored, bases, 'Terrain shifted beneath a structure on reload');
      await writeFile(
        path.join(out, 'recovery.json'),
        JSON.stringify({ attempts, cached, unchangedSites: sites.length, before, after }, null, 2)
      );
      assert.deepEqual(
        after,
        before,
        'Saved structures and terrain moved apart after a disconnected reload'
      );
    },
  };
}
