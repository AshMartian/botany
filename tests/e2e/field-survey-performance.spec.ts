import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// A local CPU/cadence audit, not a device or calibrated release benchmark.
test('survey pointers follow rendered camera frames and stop work while hidden', async ({
  page,
}) => {
  test.setTimeout(120000);
  const label = process.env.SURVEY_AUDIT_LABEL || 'after';
  const output = path.resolve('test-results/field-survey-performance', label);
  fs.mkdirSync(output, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ contentType: 'application/octet-stream', body: raw })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const state = (window as any).__GAME_DEBUG__?.getState();
    return state?.isPlayerSpawned && !state.isWorldLoading && window.scene.isReady();
  });
  await page.evaluate(async () => {
    const colonyUrl = '/src/stores/colonyStore.ts';
    const { useColonyStore } = await import(/* @vite-ignore */ colonyUrl);
    const colony = useColonyStore();
    colony.data.upgrades.push('prospecting');
    colony.scan = true;
    const scene = window.scene;
    const foot = scene.meshes.find((mesh) => mesh.name.startsWith('playerFoot_'))!;
    const point = foot.position.clone();
    point.x = Math.round(point.x / 12) * 12;
    point.z = Math.round(point.z / 12) * 12;
    point.y = window.terrainManager!.sampleHeightAtEngine(point.x, point.z)!.y + 0.5;
    const OriginalCamera = scene.activeCamera!.constructor as any;
    const camera = new OriginalCamera('survey-audit', point.clone(), scene);
    camera.position.copyFrom(point).addInPlaceFromFloats(0, 32, -35);
    camera.setTarget(point);
    scene.activeCamera = camera;
    const key = `${Math.round(point.x / 12)},${Math.round(point.z / 12)}`;
    (window as any).__surveyAudit = { camera, point, key, baseYaw: camera.rotation.y };
  });
  await expect(page.locator('.field .mark:visible').first()).toBeVisible();
  await page.waitForTimeout(700);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.start');
  const metrics = await page.evaluate(async () => {
    const perfUrl = '/src/services/PerformanceService.ts';
    const { default: profiler } = await import(/* @vite-ignore */ perfUrl);
    profiler.start();
    const scene = window.scene;
    const { camera, point, key, baseYaw } = (window as any).__surveyAudit;
    const target = document.querySelector<HTMLElement>(`[data-survey-key="${key}"]`)!;
    const frames: number[] = [],
      errors: number[] = [];
    let changes = 0,
      previous = '',
      last = 0;
    const Vector = point.constructor;
    const screen = point.clone();
    const identity = (scene.getTransformMatrix().constructor as any).IdentityReadOnly;
    const begin = performance.now();
    const moving = scene.onBeforeRenderObservable.add(() => {
      camera.rotation.y = baseYaw + Math.sin((performance.now() - begin) / 700) * 0.18;
    });
    await new Promise<void>((resolve) => {
      const observe = scene.onAfterRenderObservable.add(() => {
        const now = performance.now();
        if (last) frames.push(now - last);
        last = now;
        const style = target.getAttribute('style') || '';
        if (style !== previous) changes++;
        previous = style;
        const viewport = camera.viewport.toGlobal(innerWidth, innerHeight);
        Vector.ProjectToRef(point, identity, scene.getTransformMatrix(), viewport, screen);
        const box = target.getBoundingClientRect();
        errors.push(Math.hypot(box.x + box.width / 2 - screen.x, box.y + box.height - screen.y));
        if (now - begin >= 4000) {
          scene.onAfterRenderObservable.remove(observe);
          resolve();
        }
      });
    });
    scene.onBeforeRenderObservable.remove(moving);
    profiler.stop();
    const summarize = (values: number[]) => {
      values.sort((a, b) => a - b);
      return {
        count: values.length,
        p50: values[Math.ceil(values.length * 0.5) - 1],
        p95: values[Math.ceil(values.length * 0.95) - 1],
        max: values.at(-1),
      };
    };
    return {
      frames: summarize(frames),
      pointerErrorPx: summarize(errors),
      pointerChanges: changes,
      renderedFrames: errors.length,
      profiler: profiler.snapshot(true),
    };
  });
  const { profile } = await cdp.send('Profiler.stop');
  // Cover the lifecycle as well as movement: all work and nodes stop behind menus/atlas.
  const hidden = await page.evaluate(async () => {
    const inventoryUrl = '/src/stores/inventoryStore.ts';
    const perfUrl = '/src/services/PerformanceService.ts';
    const { useInventoryStore } = await import(/* @vite-ignore */ inventoryUrl);
    const { default: profiler } = await import(/* @vite-ignore */ perfUrl);
    useInventoryStore().isInventoryOpen = true;
    await new Promise((resolve) => setTimeout(resolve, 200));
    profiler.start();
    await new Promise((resolve) => setTimeout(resolve, 500));
    profiler.stop();
    return profiler.snapshot(true).zones['fieldSurvey.project']?.calls ?? 0;
  });
  await expect(page.getByTestId('field-survey')).toBeHidden();
  expect(hidden).toBe(0);
  await expect(page.locator('.field .mark')).toHaveCount(0);
  await page.evaluate(async () => {
    const inventoryUrl = '/src/stores/inventoryStore.ts';
    const { useInventoryStore } = await import(/* @vite-ignore */ inventoryUrl);
    useInventoryStore().isInventoryOpen = false;
  });
  await expect(page.locator('.field .mark:visible').first()).toBeVisible();
  await expect(page.locator('.field .mark')).toHaveCount(25);

  const idleStyleChanges = await page.evaluate(async () => {
    // A stable camera must not keep rewriting transforms or rerendering the marker list.
    await new Promise((resolve) => setTimeout(resolve, 300));
    let changes = 0;
    const observer = new MutationObserver((records) => {
      changes += records.length;
    });
    observer.observe(document.querySelector('.field')!, {
      subtree: true,
      attributes: true,
      attributeFilter: ['style'],
      childList: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    observer.disconnect();
    return changes;
  });
  expect(idleStyleChanges).toBe(0);
  fs.writeFileSync(path.join(output, 'cpu.cpuprofile'), JSON.stringify(profile));
  fs.writeFileSync(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
  await page.screenshot({ path: path.join(output, 'survey.png') });
  console.log(JSON.stringify({ label, ...metrics }));
  expect(errors).toEqual([]);
  expect(metrics.pointerErrorPx.p95).toBeLessThan(1);
  expect(metrics.pointerChanges / metrics.renderedFrames).toBeGreaterThan(0.85);
  await page.setViewportSize({ width: 390, height: 674 });
  await page.waitForTimeout(500);
  await expect(page.locator('.field .mark:visible').first()).toBeVisible();
  const layout = await page.evaluate(() => {
    const { point, key } = (window as any).__surveyAudit;
    const target = document.querySelector<HTMLElement>(`[data-survey-key="${key}"]`)!;
    const scene = window.scene;
    const identity = (scene.getTransformMatrix().constructor as any).IdentityReadOnly;
    const projected = point.constructor.Project(
      point,
      identity,
      scene.getTransformMatrix(),
      scene.activeCamera!.viewport.toGlobal(innerWidth, innerHeight)
    );
    const box = target.getBoundingClientRect();
    return Math.hypot(box.x + box.width / 2 - projected.x, box.y + box.height - projected.y);
  });
  expect(layout).toBeLessThan(1);
  await page.screenshot({ path: path.join(output, 'survey-narrow.png') });
});
