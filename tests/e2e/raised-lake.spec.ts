import { test, expect, type Page, type BrowserContext } from '@playwright/test';

// All authority changes below travel through visible controls and real pointer input.
// The diagnostic API is read-only; coordinates are grid cells, not metres.
const control = (page: Page, id: string) => page.locator(`[data-testid="${id}"], #${id}`).first();
const read = (page: Page) =>
  page.evaluate(() => {
    const s: import('../../src/prototypes/raisedLake/types').LabSnapshot = (
      window as any
    ).__RAISED_LAKE__.getState();
    return {
      ...s,
      bed: Array.from(s.bed) as number[],
      depth: Array.from(s.depth) as number[],
      flowX: Array.from(s.flowX) as number[],
      flowZ: Array.from(s.flowZ) as number[],
    };
  });
async function settled(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__RAISED_LAKE__?.getDiagnostics().pendingCommands ?? -1)
    )
    .toBe(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const d = (window as any).__RAISED_LAKE__?.getDiagnostics();
        return d && d.pendingSaves === 0 && !d.busy;
      })
    )
    .toBe(true);
}
async function open(page: Page) {
  await page.goto('/raised-lake.html');
  await page.waitForFunction(() => !!(window as any).__RAISED_LAKE__?.getState()?.bed?.length);
  await expect(control(page, 'lake-canvas')).toBeVisible();
  await settled(page);
}
function conserved(s: Awaited<ReturnType<typeof read>>, initial: number) {
  expect(s.depth.every((v) => Number.isFinite(v) && v >= 0)).toBeTruthy();
  expect(s.bed.every(Number.isFinite)).toBeTruthy();
  expect(Math.abs(s.stats.volume - initial)).toBeLessThanOrEqual(
    Math.max(0.00001, initial * 0.0000001)
  );
  expect(Math.abs(s.stats.volumeError)).toBeLessThanOrEqual(Math.max(0.00001, initial * 0.0000001));
}
async function brush(page: Page) {
  await control(page, 'mode-dig').click();
  // Values stay inside the visible range input's own declared domain.
  for (const [id, desired] of [
    ['brush-radius', 3],
    ['brush-depth', 2],
  ] as const) {
    const input = control(page, id);
    const ticks = await input.evaluate((el, target) => {
      const e = el as HTMLInputElement;
      const min = Number(e.min || 0),
        max = Number(e.max || target),
        step = Number(e.step || 1);
      return Math.round((Math.max(min, Math.min(max, target)) - min) / step);
    }, desired);
    await input.focus();
    await input.press('Home');
    for (let i = 0; i < ticks; i++) await input.press('ArrowRight');
  }
}
async function points(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    return w.__RAISED_LAKE__
      .getState()
      .layout.guide.map((p: { x: number; z: number }) =>
        w.__RAISED_LAKE_VIEW__.projectCell(p.x, p.z)
      );
  }) as Promise<{ x: number; y: number }[]>;
}
async function dig(
  page: Page,
  context: BrowserContext,
  touch: boolean,
  passes = 4,
  cancel = false
) {
  await brush(page);
  const cdp = touch ? await context.newCDPSession(page) : null;
  for (let pass = 0; pass < passes; pass++) {
    // Follow the actual guide after each terrain edit, not a stale screen position.
    const route = await points(page);
    expect(route.length).toBeGreaterThan(2);
    const bounds = await control(page, 'lake-canvas').boundingBox();
    expect(bounds).toBeTruthy();
    for (const p of route) {
      expect(p).not.toBeNull();
      expect(p.x).toBeGreaterThanOrEqual(bounds!.x);
      expect(p.x).toBeLessThanOrEqual(bounds!.x + bounds!.width);
      expect(p.y).toBeGreaterThanOrEqual(bounds!.y);
      expect(p.y).toBeLessThanOrEqual(bounds!.y + bounds!.height);
    }
    const path = pass % 2 ? [...route].reverse() : route;
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...path[0], id: 1 }],
      });
      for (let i = 1; i < path.length; i++) {
        for (let step = 1; step <= 3; step++) {
          const a = path[i - 1],
            b = path[i];
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: a.x + ((b.x - a.x) * step) / 3, y: a.y + ((b.y - a.y) * step) / 3, id: 1 },
            ],
          });
        }
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: cancel ? 'touchCancel' : 'touchEnd',
        touchPoints: [],
      });
    } else {
      await page.mouse.move(path[0].x, path[0].y);
      await page.mouse.down();
      for (const p of path.slice(1)) await page.mouse.move(p.x, p.y, { steps: 3 });
      await page.mouse.up();
    }
    // Save/export is an acknowledged authority boundary before reprojecting.
    await committedSave(page);
    await settled(page);
  }
  await cdp?.detach();
}
async function stationary(page: Page) {
  expect(
    await page.evaluate(() => [scrollX, scrollY, document.getSelection()?.toString()])
  ).toEqual([0, 0, '']);
}
async function play(page: Page) {
  if ((await read(page)).paused) await control(page, 'play-pause').click();
}
async function pause(page: Page) {
  if (!(await read(page)).paused) await control(page, 'play-pause').click();
  await expect.poll(async () => (await read(page)).paused).toBe(true);
  await settled(page);
}
async function committedSave(page: Page) {
  const prior = await page.evaluate(
    () => (window as any).__RAISED_LAKE__.getDiagnostics().committedSaves
  );
  await control(page, 'save-lab').click();
  await expect
    .poll(() =>
      page.evaluate((old) => {
        const d = (window as any).__RAISED_LAKE__.getDiagnostics();
        return d.pendingSaves === 0 && d.committedSaves > old;
      }, prior)
    )
    .toBe(true);
}
async function saveReload(page: Page) {
  await pause(page);
  const before = await read(page);
  await committedSave(page);
  await control(page, 'reload-lab').click();
  await settled(page);
  await expect.poll(async () => (await read(page)).stats.time).toBe(before.stats.time);
  const after = await read(page);
  for (const key of ['bed', 'depth', 'flowX', 'flowZ'] as const)
    expect(after[key], key).toEqual(before[key]);
  expect(after.stats).toEqual(before.stats);
  expect(after.paused).toBe(true);
  return after;
}

test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const diagnostic = await page
    .evaluate(() => {
      const w = window as any,
        s = w.__RAISED_LAKE__?.getState();
      if (!s) return { diagnostics: w.__RAISED_LAKE__?.getDiagnostics() };
      const z = Math.round(s.layout.lake.z),
        width = s.layout.width;
      return {
        stats: s.stats,
        paused: s.paused,
        revision: s.revision,
        guide: s.layout.guide,
        row: Array.from({ length: width }, (_, x) => ({
          x,
          bed: s.bed[z * width + x],
          depth: s.depth[z * width + x],
        })),
        diagnostics: w.__RAISED_LAKE__.getDiagnostics(),
        view: w.__RAISED_LAKE_VIEW__?.getDiagnostics?.(),
      };
    })
    .catch((e) => ({ failure: String(e) }));
  await info.attach('read-only-lake-diagnostics', {
    body: JSON.stringify(diagnostic, null, 2),
    contentType: 'application/json',
  });
});

for (const profile of [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, touch: false },
  { name: 'tablet', viewport: { width: 820, height: 1180 }, touch: true },
  { name: 'phone', viewport: { width: 393, height: 744 }, touch: true },
]) {
  test.describe(`raised lake ${profile.name}`, () => {
    test.use({ viewport: profile.viewport, hasTouch: profile.touch, isMobile: profile.touch });
    test('finite water, normal digging, downstream flood and exact persistence', async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await open(page);
      const initial = await read(page);
      await page.screenshot({ path: testInfo.outputPath('initial.png') });
      expect(initial.paused).toBe(true);
      expect(initial.stats.initialVolume).toBeGreaterThan(0);
      expect(initial.stats.baseDepth).toBeLessThanOrEqual(0.00001);
      conserved(initial, initial.stats.initialVolume);
      const canvasBeforePanelScroll = await control(page, 'lake-canvas').boundingBox();
      for (const id of [
        'mode-orbit',
        'mode-dig',
        'brush-radius',
        'brush-depth',
        'play-pause',
        'simulation-speed',
        'save-lab',
        'reload-lab',
        'reset-lab',
      ]) {
        await control(page, id).scrollIntoViewIfNeeded();
        await expect(control(page, id), id).toBeVisible();
        const box = await control(page, id).boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(profile.viewport.width + 1);
        expect(box!.y + box!.height).toBeLessThanOrEqual(profile.viewport.height + 1);
      }
      for (const id of ['time', 'volume', 'volume-error', 'base-depth']) {
        await page.getByTestId(id).scrollIntoViewIfNeeded();
        await expect(page.getByTestId(id), id).toBeVisible();
        await expect(page.getByTestId(id), id).toContainText(/\d/);
      }
      expect(await control(page, 'lake-canvas').boundingBox()).toEqual(canvasBeforePanelScroll);
      await stationary(page);
      await page.waitForTimeout(300);
      expect((await read(page)).stats.time).toBe(initial.stats.time);
      await dig(page, context, profile.touch);
      const cut = await read(page);
      expect(cut.bed.some((v, i) => v < initial.bed[i] - 0.001)).toBe(true);
      expect(cut.stats.excavatedVolume).toBeGreaterThan(initial.stats.excavatedVolume);
      expect(Math.max(...initial.bed.map((v, i) => v - cut.bed[i]))).toBeLessThanOrEqual(
        8 + 0.00001
      );
      conserved(cut, initial.stats.initialVolume);
      const released = cut.bed;
      const releasedRoute = await points(page);
      await page.mouse.move(releasedRoute[0].x, releasedRoute[0].y);
      for (const p of releasedRoute.slice(1)) await page.mouse.move(p.x, p.y);
      await page.waitForTimeout(200);
      expect((await read(page)).bed).toEqual(released);
      await stationary(page);
      await control(page, 'simulation-speed').selectOption('4');
      await play(page);
      await expect
        .poll(async () => (await read(page)).stats.lakeVolume, { timeout: 90_000 })
        .toBeLessThan(initial.stats.lakeVolume * 0.98);
      await expect
        .poll(async () => (await read(page)).stats.baseDepth, { timeout: 90_000 })
        .toBeGreaterThan(0.05);
      await pause(page);
      await page.locator('#base-status').scrollIntoViewIfNeeded();
      await expect(page.locator('#base-status')).toHaveAttribute('data-state', 'flooded');
      await page.screenshot({ path: testInfo.outputPath('flooded-paused.png') });
      const flowed = await saveReload(page);
      conserved(flowed, initial.stats.initialVolume);
      expect(
        flowed.flowX.some((v) => Math.abs(v) > 0.000001) ||
          flowed.flowZ.some((v) => Math.abs(v) > 0.000001)
      ).toBe(true);
      await page.reload();
      await page.waitForFunction(() => !!(window as any).__RAISED_LAKE__?.getState()?.bed?.length);
      await settled(page);
      const restarted = await read(page);
      expect(restarted.stats.time).toBe(flowed.stats.time);
      expect(restarted.bed).toEqual(flowed.bed);
      expect(restarted.depth).toEqual(flowed.depth);
      expect(restarted.flowX).toEqual(flowed.flowX);
      expect(restarted.flowZ).toEqual(flowed.flowZ);
      await play(page);
      await expect
        .poll(async () => (await read(page)).stats.time)
        .toBeGreaterThan(flowed.stats.time + 2);
      await pause(page);
      const continued = await read(page);
      expect(continued.depth).not.toEqual(flowed.depth);
      conserved(continued, initial.stats.initialVolume);
      await stationary(page);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('raised lake touch cancellation and isolated reset', () => {
  test.use({ viewport: { width: 393, height: 744 }, hasTouch: true, isMobile: true });
  test('touchCancel releases digging; reset needs confirmation and preserves mission storage', async ({
    page,
    context,
  }) => {
    await open(page);
    await page.evaluate(() =>
      localStorage.setItem('terraform-mission-qa-sentinel', '{"ore":17,"clock":42}')
    );
    const missionStorage = await page.evaluate(() => ({ ...localStorage }));
    const initial = await read(page);
    await dig(page, context, true, 1, true);
    const cut = await read(page);
    expect(cut.bed).not.toEqual(initial.bed);
    const routeAfterCancel = await points(page);
    await page.mouse.move(routeAfterCancel[0].x, routeAfterCancel[0].y);
    for (const p of routeAfterCancel.slice(1)) await page.mouse.move(p.x, p.y);
    await settled(page);
    expect((await read(page)).bed).toEqual(cut.bed);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 8, y: 8, id: 2 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 18, y: 12, id: 2 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await settled(page);
    expect((await read(page)).bed).toEqual(cut.bed);
    await control(page, 'reset-lab').click();
    await settled(page);
    expect((await read(page)).bed).toEqual(cut.bed);
    // The second deliberate click is the explicit confirmation affordance.
    const beforeResetCommits = await page.evaluate(
      () => (window as any).__RAISED_LAKE__.getDiagnostics().committedSaves
    );
    await control(page, 'reset-lab').click();
    await expect
      .poll(() =>
        page.evaluate((old) => {
          const d = (window as any).__RAISED_LAKE__.getDiagnostics();
          return d.pendingSaves === 0 && d.committedSaves > old;
        }, beforeResetCommits)
      )
      .toBe(true);
    await expect.poll(async () => (await read(page)).stats.excavatedVolume).toBe(0);
    const reset = await read(page);
    expect(reset.bed).toEqual(initial.bed);
    expect(reset.stats.time).toBe(0);
    conserved(reset, initial.stats.initialVolume);
    expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(missionStorage);
    await stationary(page);
    await cdp.detach();
  });
});

// Deliberate corruption is confined to this test context's isolated lab database.
async function checkpoint(page: Page, corrupt = false) {
  return page.evaluate(async (shouldCorrupt) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('terraform-raised-lake-v1', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<any>((resolve, reject) => {
        const tx = db.transaction('saves', shouldCorrupt ? 'readwrite' : 'readonly');
        const store = tx.objectStore('saves');
        const get = store.get('current');
        get.onsuccess = () => {
          if (shouldCorrupt) {
            get.result.model.depth[0] = NaN;
            store.put(get.result, 'current');
          }
        };
        tx.oncomplete = () => resolve(get.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, corrupt);
}
test('corrupt isolated checkpoint is reported and retained until confirmed reset', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() =>
    localStorage.setItem('terraform-mission-qa-sentinel', '{"ore":17,"clock":42}')
  );
  const missionStorage = await page.evaluate(() => ({ ...localStorage }));
  await committedSave(page);
  const bad = await checkpoint(page, true);
  expect(Number.isNaN(bad.model.depth[0])).toBe(true);
  await page.reload();
  const status = page.locator('#lab-status');
  await status.scrollIntoViewIfNeeded();
  await expect(status).toHaveAttribute('data-error', 'true');
  await expect(status).toContainText(/reset/i);
  expect(await checkpoint(page)).toEqual(bad);
  await page.waitForTimeout(10500); // an autosave interval must not replace the unreadable record
  expect(await checkpoint(page)).toEqual(bad);
  await control(page, 'reset-lab').click();
  expect(await checkpoint(page)).toEqual(bad);
  await expect(control(page, 'reset-lab')).toContainText(/confirm/i);
  await control(page, 'reset-lab').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const d = (window as any).__RAISED_LAKE__.getDiagnostics();
        return d.ready && d.pendingSaves === 0 && d.committedSaves > 0;
      })
    )
    .toBe(true);
  const fresh = await checkpoint(page);
  expect(fresh.model.depth.every(Number.isFinite)).toBe(true);
  expect(fresh).not.toEqual(bad);
  expect((await read(page)).stats.time).toBe(0);
  expect((await read(page)).paused).toBe(true);
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(missionStorage);
});

test.describe('raised lake gesture ownership', () => {
  test.use({ viewport: { width: 393, height: 744 }, hasTouch: true, isMobile: true });
  test('two-finger and right-button orbit in Dig mode preserve paused authority', async ({
    page,
    context,
  }) => {
    await open(page);
    await control(page, 'mode-dig').click();
    const initial = await read(page);
    const projection = () =>
      page.evaluate(() => (window as any).__RAISED_LAKE_VIEW__.projectCell(44, 32));
    const initialProjection = await projection();
    const box = await control(page, 'lake-canvas').boundingBox();
    expect(initialProjection).not.toBeNull();
    const x = initialProjection.x,
      y = initialProjection.y;
    expect(x - 20).toBeGreaterThan(box!.x);
    expect(x + 55).toBeLessThan(box!.x + box!.width);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: x - 15, y, id: 1 },
        { x: x + 15, y, id: 2 },
      ],
    });
    for (let step = 1; step <= 10; step++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: x - 15 - step, y: y + step, id: 1 },
          { x: x + 15 + step * 3, y: y + step, id: 2 },
        ],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(projection).not.toEqual(initialProjection);
    await settled(page);
    const afterPinch = await read(page);
    for (const key of ['bed', 'depth', 'flowX', 'flowZ'] as const)
      expect(afterPinch[key], key).toEqual(initial[key]);
    expect(afterPinch.stats).toEqual(initial.stats);
    const beforeRight = await projection();
    const centerX = box!.x + box!.width / 2,
      centerY = box!.y + box!.height / 2;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(centerX + 35, centerY + 15, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await expect.poll(projection).not.toEqual(beforeRight);
    await settled(page);
    const afterOrbit = await read(page);
    for (const key of ['bed', 'depth', 'flowX', 'flowZ'] as const)
      expect(afterOrbit[key], key).toEqual(initial[key]);
    expect(afterOrbit.stats).toEqual(initial.stats);
    expect(afterOrbit.paused).toBe(true);
    await stationary(page);
    await cdp.detach();
  });
});

test('stale second tab cannot overwrite a newer checkpoint; Reload then Save recovers', async ({
  page,
  context,
}) => {
  await open(page);
  await committedSave(page);
  const common = await checkpoint(page);
  const second = await context.newPage();
  try {
    await open(second);
    expect(await checkpoint(second)).toEqual(common);
    const dab = async (target: Page, x: number) => {
      await target.bringToFront();
      await brush(target);
      const p = await target.evaluate(
        (cellX) => (window as any).__RAISED_LAKE_VIEW__.projectCell(cellX, 32),
        x
      );
      expect(p).not.toBeNull();
      await target.mouse.click(p.x, p.y);
      await settled(target);
    };
    await dab(page, 40);
    await committedSave(page);
    const newer = await checkpoint(page);
    expect(newer.model.bed).not.toEqual(common.model.bed);
    expect(newer._storageRevision).toBeGreaterThan(common._storageRevision);
    await dab(second, 50);
    const committedBeforeConflict = await second.evaluate(
      () => (window as any).__RAISED_LAKE__.getDiagnostics().committedSaves
    );
    await control(second, 'save-lab').click();
    const status = second.locator('#lab-status');
    await status.scrollIntoViewIfNeeded();
    await expect(status).toHaveAttribute('data-error', 'true');
    await expect(status).toContainText(/another tab.*newer lake/i);
    await settled(second);
    expect(
      await second.evaluate(() => (window as any).__RAISED_LAKE__.getDiagnostics().committedSaves)
    ).toBe(committedBeforeConflict);
    expect(await checkpoint(second)).toEqual(newer);
    await second.waitForTimeout(10500); // failed Save must not be retried by the autosave interval
    expect(await checkpoint(second)).toEqual(newer);
    await control(second, 'reload-lab').click();
    await settled(second);
    expect((await read(second)).bed).toEqual((await read(page)).bed);
    expect((await read(second)).stats).toEqual((await read(page)).stats);
    await committedSave(second);
    const recovered = await checkpoint(second);
    expect(recovered.model).toEqual(newer.model);
    expect(recovered._storageRevision).toBeGreaterThan(newer._storageRevision);
    await expect(status).toHaveAttribute('data-error', 'false');
  } finally {
    await second.close();
  }
});

test('camera movement does not synchronously measure the canvas on every rendered frame', async ({ page }) => {
  // Observe real DOM reads without changing their results or the simulation.
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getBoundingClientRect;
    (window as any).__lakeCanvasReads = 0;
    HTMLCanvasElement.prototype.getBoundingClientRect = function () {
      if (this.id === 'lake-canvas') (window as any).__lakeCanvasReads++;
      return original.call(this);
    };
  });
  await open(page);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const before = await read(page);
  const box = await control(page, 'lake-canvas').boundingBox();
  expect(box).not.toBeNull();
  const beforeProjection = await page.evaluate(() => (window as any).__RAISED_LAKE_VIEW__.projectCell(22, 32));
  await page.evaluate(() => { (window as any).__lakeCanvasReads = 0; });
  await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.58, box!.y + box!.height * 0.53, { steps: 20 });
  await page.mouse.up();
  // Babylon measures pointer coordinates for real input events. Observe the
  // subsequent render-only window, not those necessary event-time reads.
  await page.evaluate(() => { (window as any).__lakeCanvasReads = 0; });
  // A fixed observation window catches reads driven by the ongoing render loop.
  await page.waitForTimeout(1500);
  const observation = await page.evaluate(() => ({
    reads: (window as any).__lakeCanvasReads,
    intervals: (window as any).__RAISED_LAKE_VIEW__.getDiagnostics().frameIntervalsMs.length,
  }));
  expect(observation.intervals).toBeGreaterThan(10);
  expect(await page.evaluate(() => (window as any).__RAISED_LAKE_VIEW__.projectCell(22, 32))).not.toEqual(beforeProjection);
  expect(observation.reads, 'viewport measurements must follow invalidation, not render cadence').toBeLessThanOrEqual(4);
  const after = await read(page);
  for (const key of ['bed', 'depth', 'flowX', 'flowZ'] as const) expect(after[key]).toEqual(before[key]);
  expect(after.stats).toEqual(before.stats);
});

test.describe('lake viewport changes', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('touch excavation stays on the intended terrain cell after portrait and landscape resize', async ({ page, context }) => {
    await open(page);
    const original = await read(page);
    const cdp = await context.newCDPSession(page);
    try {
      for (const viewport of [
        { width: 820, height: 1180 },
        { width: 1180, height: 820 },
        { width: 393, height: 744 },
        { width: 1280, height: 800 },
      ]) {
        await page.setViewportSize(viewport);
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await control(page, 'reset-camera').click();
        await brush(page);
        const before = await read(page);
        const cell = 32 * before.layout.width + 44;
        const point = await page.evaluate(() => (window as any).__RAISED_LAKE_VIEW__.projectCell(44, 32));
        const box = await control(page, 'lake-canvas').boundingBox();
        expect(point).not.toBeNull();
        expect(point.x).toBeGreaterThan(box!.x);
        expect(point.x).toBeLessThan(box!.x + box!.width);
        expect(point.y).toBeGreaterThan(box!.y);
        expect(point.y).toBeLessThan(box!.y + box!.height);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await committedSave(page);
        await settled(page);
        const after = await read(page);
        expect(after.bed[cell], `intended cell at ${viewport.width}×${viewport.height}`).toBeCloseTo(before.bed[cell] - 2, 5);
        for (const key of ['depth', 'flowX', 'flowZ'] as const) expect(after[key]).toEqual(original[key]);
        expect(after.stats.volume).toBe(original.stats.volume);
        expect(after.paused).toBe(true);
        await stationary(page);
      }
    } finally {
      await cdp.detach();
    }
  });
});
