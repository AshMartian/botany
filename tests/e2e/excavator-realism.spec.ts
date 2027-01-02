import { assertTerrainAlbedo } from './helpers/terrainAlbedo';
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { seedLegacyTerrainLocation, ready } from './helpers/excavatorReview';

// Engineering fixture, not a paid economy playthrough: only the rigs are seeded.
// Work, power cadence, physical cuts, fractional credits and reload use the live runtime.
test('backhoe executes separate shallow powered strokes, pauses and restores its exact work', async ({
  page,
}, info) => {
  test.setTimeout(420000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await seedLegacyTerrainLocation(page);
  await page.goto('/?quality=' + (info.project.name.includes('low') ? 'low' : 'balanced'));
  const play = page.getByRole('button', { name: /^play/i }).first();
  if (info.project.use.hasTouch) await play.tap();
  else await play.click();
  await ready(page);
  const id = await page.evaluate(async () => {
    const debug = (window as any).__GAME_DEBUG__,
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
    const manager = window.terrainManager!,
      address = manager.debugStatus().playerChunk;
    const native = manager.loadedChunks.get(manager.getChunkKey(address.x, address.y))!.getMesh()!;
    const origin = {
      x: address.x * 128 - native.position.x,
      z: address.y * 128 - native.position.z,
    };
    const anchor = (id: string) => {
      const site = stores.get('building').placedBuildings.find((s: any) => s.id === id);
      site.anchorVersion = 2;
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
    };
    // Anchor and persist the unpowered rig BEFORE adding power. Changing its
    // coordinates after a first scoop would invalidate its own work-order stamp.
    const id = debug.placeBuildingNearPlayer('excavator_01', 0, 4) as string;
    anchor(id);
    await debug.savePreparedBuildings([id]);
    const unit = stores.get('production').data.units[id];
    if (unit?.excavationScoop || unit?.progress > 0)
      throw Error('Prepared rig worked before power setup');
    const turbines = [
      debug.placeBuildingNearPlayer('wind_turbine_01', -12, -5),
      debug.placeBuildingNearPlayer('wind_turbine_01', 12, -5),
    ];
    turbines.forEach(anchor);
    await debug.savePreparedBuildings(turbines);
    return id;
  });
  await page.waitForFunction(
    (id) => !!window.scene.getTransformNodeByName(`placed_${id}_backhoe`),
    id
  );
  async function lookAway() {
    const viewport = page.viewportSize()!;
    const start = { x: viewport.width * 0.85, y: viewport.height * 0.65 };
    const end = { x: viewport.width * 0.5, y: start.y };
    if (info.project.use.hasTouch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...start, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ ...end, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(end.x, end.y, { steps: 8 });
      await page.mouse.up({ button: 'right' });
    }
    await expect(page.getByTestId('machine-glance')).toBeHidden();
  }
  await lookAway();
  const camera = await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s,
      sites = stores.get('building').placedBuildings,
      m = window.terrainManager!,
      a = m.debugStatus().playerChunk,
      native = m.loadedChunks.get(m.getChunkKey(a.x, a.y))!.getMesh()!,
      origin = { x: a.x * 128 - native.position.x, z: a.y * 128 - native.position.z };
    // The review camera changes only the view; anchored rig/order state stays intact.
    const site = sites.find((s: any) => s.id === id),
      scene = window.scene,
      V = scene.activeCamera!.position.constructor as any;
    const camera = new (scene.activeCamera!.constructor as any)(
      'bucket-review',
      new V(site.position.x - 12, site.position.y + 8, site.position.z + 14),
      scene
    );
    camera.setTarget(new V(site.position.x, site.position.y + 1, site.position.z + 4));
    camera.minZ = 0.1;
    scene.activeCamera = camera;
    return { source: JSON.parse(JSON.stringify(site.position)), origin };
  }, id);
  const began = Date.now(),
    samples: any[] = [],
    captured = new Set<string>();
  for (let i = 0; i < 450; i++) {
    samples.push(
      await page.evaluate((id) => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
            .$pinia._s,
          production = stores.get('production'),
          p = production.data;
        const cuts = [
          ...new Map(
            Object.values(p.excavation?.patches ?? {})
              .flatMap((p: any) => p.cuts)
              .map((c: any) => [c.id, c])
          ).values(),
        ] as any[];
        const rig = window.scene.getTransformNodeByName(`placed_${id}_backhoe`)!,
          boom = window.scene.getTransformNodeByName(`placed_${id}_boom`)!;
        return {
          at: Date.now(),
          cuts: cuts
            .filter((c) => c.id.includes('bucket-v2'))
            .map((c) => ({ id: c.id, radius: c.radius, axis: c.axis })),
          volume: p.excavation?.removedVolume ?? 0,
          bank: Object.values(p.excavation?.autoRemainder ?? {}).reduce(
            (n: number, v: any) => n + v,
            0
          ),
          stock: p.units[id]?.stock,
          progress: p.units[id]?.progress,
          busy: production.busy,
          power: stores.get('machine').powerGridStats.efficiency,
          stamp: p.units[id]?.excavationOrderStamp,
          phase: rig.metadata?.mechanismPhase,
          bucketStage: rig.metadata?.bucketStage,
          bucketLoad: rig.metadata?.bucketLoad,
          finitePose: rig
            .getChildMeshes()
            .every((mesh) => Array.from(mesh.getWorldMatrix().asArray()).every(Number.isFinite)),
          receipt: p.units[id]?.excavationScoop,
          soilVisible: window.scene.getMeshByName(`placed_${id}_backhoe_soil_load`)?.isEnabled(),
          grainsVisible: window.scene
            .getMeshByName(`placed_${id}_backhoe_soil_grains`)
            ?.isEnabled(),
          activity: rig.metadata?.mechanismActivity,
          boom: boom.rotation.x,
          visible: rig.isEnabled(),
        };
      }, id)
    );
    const sample = samples.at(-1);
    if (
      sample.receipt &&
      ['lift', 'carry', 'unload', 'cut'].includes(sample.bucketStage) &&
      !captured.has(sample.bucketStage)
    ) {
      captured.add(sample.bucketStage);
      await captureUi(page, info, `bucket-${sample.bucketStage}.png`);
      if (['carry', 'unload'].includes(sample.bucketStage)) {
        // Declared review-camera closeup, not a hidden inspector/animation switch.
        const previous = await page.evaluate((id) => {
          const review = window.scene.activeCamera as any;
          const previous = {
            position: review.position.asArray(),
            target: review.getTarget().asArray(),
          };
          const bucket = window.scene.getTransformNodeByName(`placed_${id}_bucket`)!;
          bucket.computeWorldMatrix(true);
          const point = bucket.getAbsolutePosition();
          review.position.set(point.x + 3, point.y + 2.8, point.z - 3);
          review.setTarget(point);
          return previous;
        }, id);
        await captureUi(page, info, `bucket-${sample.bucketStage}-detail.png`);
        await page.evaluate((previous) => {
          const review = window.scene.activeCamera as any,
            V = review.position.constructor;
          review.position.set(...previous.position);
          review.setTarget(new V(...previous.target));
        }, previous);
      }
    }
    if (i === 60) await captureUi(page, info, 'bucket-working.png');
    const initial = samples[0].cuts.length;
    if (samples.at(-1).cuts.length - initial >= 4) break;
    await page.waitForTimeout(200);
  }
  fs.writeFileSync(
    info.outputPath('runtime-observation.json'),
    JSON.stringify({ camera, began, samples }, null, 2)
  );
  const events = samples.filter((s, i) => i > 0 && s.cuts.length > samples[i - 1].cuts.length);
  expect(events.length).toBeGreaterThanOrEqual(4);
  expect(samples.every((s) => s.finitePose)).toBe(true);
  expect([...captured].sort()).toEqual(['carry', 'cut', 'lift', 'unload']);
  expect(
    samples.some((s) => s.bucketStage === 'carry' && s.bucketLoad === 1 && s.soilVisible)
  ).toBe(true);
  expect(samples.some((s) => s.bucketStage === 'unload' && s.grainsVisible)).toBe(true);
  expect(samples.every((s) => !s.soilVisible || s.receipt?.volume > 0)).toBe(true);
  for (let i = 1; i < events.length; i++)
    expect(events[i].at - events[i - 1].at).toBeGreaterThanOrEqual(4000);
  for (let i = 1; i < samples.length; i++)
    expect(samples[i].cuts.length - samples[i - 1].cuts.length).toBeLessThanOrEqual(1);
  expect(new Set(samples.map((s) => s.boom.toFixed(3))).size).toBeGreaterThan(10);
  expect(samples.every((s) => s.visible)).toBe(true);
  for (const cut of samples.at(-1).cuts) {
    expect(cut.radius).toBe(0.65);
    expect(Math.hypot(cut.axis.x, cut.axis.y, cut.axis.z)).toBeCloseTo(0.55);
  }
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    id
  );
  const counter = await countUiClicks(page, !!info.project.use.hasTouch);
  const manage = page.getByRole('tab', { name: 'Manage', exact: true });
  if (info.project.use.hasTouch) await manage.tap();
  else await manage.click();
  const power = page.getByRole('button', { name: 'Pause building', exact: true });
  await expect(power).toBeVisible();
  if (info.project.use.hasTouch) await power.tap();
  else await power.click();
  await expect(page.getByRole('button', { name: 'Resume building', exact: true })).toBeVisible();
  await captureUi(page, info, 'bucket-paused-inspector.png');
  if (info.project.use.hasTouch)
    await page.getByRole('button', { name: 'Close building inspector', exact: true }).tap();
  else await page.keyboard.press('Escape');
  // Standby is committed on the production tick, not when the toggle repaints.
  // Wait for that quiescent authority instead of comparing a transient status.
  await page.waitForFunction((id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s,
      production = stores.get('production');
    return (
      !production.busy &&
      stores.get('machine').disabledBuildingIds[id] === true &&
      production.data.units[id]?.status === 'Paused · standby or no power'
    );
  }, id);
  const snapshot = () =>
    page.evaluate((id) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s,
        p = stores.get('production').data;
      return JSON.parse(
        JSON.stringify({
          excavation: p.excavation,
          ore: p.ore,
          spent: p.groundSpent,
          capacity: p.groundCapacity,
          unit: p.units[id],
          inventory: stores.get('inventory').items,
          disabled: stores.get('machine').disabledBuildingIds[id],
        })
      );
    }, id);
  const before = await snapshot();
  const pauseInputs = {
    clicks: await counter.count(),
    keys: info.project.use.hasTouch ? [] : ['Escape'],
  };
  await counter.stop();
  // The contextual glance follows the player's own gaze, independently of
  // the declared review camera. Look away normally before framing the work.
  await lookAway();
  await assertTerrainAlbedo(page, info, 'backhoe');
  // The first working frame proves arm motion, not the resulting excavation.
  // Observe the actual paused cuts from a declared review-camera fixture;
  // aiming at the workface keeps the contextual machine card off that result.
  await page.evaluate(({ origin }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s,
      patches = Object.values(stores.get('production').data.excavation.patches) as any[],
      cuts = [...new Map(patches.flatMap((p) => p.cuts).map((c) => [c.id, c])).values()] as any[];
    const x = cuts.reduce((sum, c) => sum + c.center.x, 0) / cuts.length - origin.x,
      y = cuts.reduce((sum, c) => sum + c.center.y, 0) / cuts.length - 0.3,
      z = cuts.reduce((sum, c) => sum + c.center.z, 0) / cuts.length - origin.z;
    const review = window.scene.activeCamera as any;
    review.position.set(x - 5, y + 5, z + 6);
    review.setTarget(new review.position.constructor(x, y, z));
  }, camera);
  await ready(page);
  await captureUi(page, info, 'bucket-after-strokes.png');

  const paused = await page.evaluate(
    (id) => window.scene.getTransformNodeByName(`placed_${id}_boom`)!.rotation.x,
    id
  );
  await page.waitForTimeout(1200);
  expect(
    await page.evaluate(
      (id) => window.scene.getTransformNodeByName(`placed_${id}_boom`)!.rotation.x,
      id
    )
  ).toBe(paused);
  await page.reload();
  const reloadPlay = page.getByRole('button', { name: /^play/i }).first();
  if (info.project.use.hasTouch) await reloadPlay.tap();
  else await reloadPlay.click();
  await ready(page);
  expect(await snapshot()).toEqual(before);
  const expectedPausedLoad = !!before.unit.excavationScoop && before.unit.progress / 5 < 0.518;
  await page.waitForFunction(
    ({ id, loaded }) =>
      !!window.scene.getMeshByName(`placed_${id}_backhoe_soil_load`)?.isEnabled() === loaded,
    { id, loaded: expectedPausedLoad }
  );
  // Engineering lifecycle probe through the real work-order transaction while paused.
  // It changes no terrain/stock and is excluded from the player's resume input count.
  await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const production = stores.get('production');
    if (!(await production.configureExcavation(id, { mode: 'quarry', yaw: 0, pitch: 0 })))
      throw Error(production.message);
  }, id);
  await page.waitForFunction(
    (id) => !window.scene.getMeshByName(`placed_${id}_backhoe_soil_load`)?.isEnabled(),
    id
  );
  const cleared = await snapshot();
  expect(cleared.unit.excavationScoop).toBeUndefined();
  expect(cleared.excavation).toEqual(before.excavation);
  expect(cleared.unit.stock).toEqual(before.unit.stock);
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    id
  );
  const resumeCounter = await countUiClicks(page, !!info.project.use.hasTouch);
  if (info.project.use.hasTouch) await manage.tap();
  else await manage.click();
  const resume = page.getByRole('button', { name: 'Resume building', exact: true });
  if (info.project.use.hasTouch) {
    await resume.tap();
    await page.getByRole('button', { name: 'Close building inspector', exact: true }).tap();
  } else {
    await resume.click();
    await page.keyboard.press('Escape');
  }
  const resumeInputs = {
    clicks: await resumeCounter.count(),
    keys: info.project.use.hasTouch ? [] : ['Escape'],
  };
  await resumeCounter.stop();
  await page.waitForFunction((volume) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    return stores.get('production').data.excavation.removedVolume > volume;
  }, before.excavation.removedVolume);
  expect(errors).toEqual([]);
  fs.writeFileSync(
    info.outputPath('runtime.json'),
    JSON.stringify(
      {
        camera,
        pauseInputs,
        resumeInputs,
        elapsed: Date.now() - began,
        samples,
        events: events.map((e) => ({ at: e.at, cuts: e.cuts.length })),
        before,
        errors,
      },
      null,
      2
    )
  );
});
