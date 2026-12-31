import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { ready } from './helpers/excavatorReview';
import { captureUi, countUiClicks } from './helpers/uiAudit';

async function diagnostic(page: Page) {
  return page.locator('.atlas-landmarks').evaluate((c: any) => c.marsLandmarkDiagnostics());
}
async function capture(page: Page, info: TestInfo, name: string) {
  const d = await diagnostic(page);
  await writeFile(info.outputPath(`${name}.json`), JSON.stringify(d, null, 2));
  await captureUi(page, info, `${name}.png`);
  expect(d.catalogSize).toBe(619);
  expect(d.labels.length).toBeLessThanOrEqual(info.project.use.hasTouch ? 12 : 24);
  expect(d.canvasBytes).toBeLessThanOrEqual(d.maxCanvasBytes);
  for (const b of d.labels) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.top).toBeGreaterThanOrEqual(0);
    expect(b.left + b.width).toBeLessThanOrEqual(d.width);
    expect(b.top + b.height).toBeLessThanOrEqual(d.height);
    for (const a of [...d.exclusions, ...d.labels.filter((a: any) => a.id !== b.id)])
      expect(
        a.left < b.left + b.width &&
          a.left + a.width > b.left &&
          a.top < b.top + b.height &&
          a.top + a.height > b.top
      ).toBe(false);
  }
  return d;
}
for (const site of [
  { name: 'Olympus Mons', latitude: 18.6527588903, longitude: -133.80250669 },
  { name: 'Gale', latitude: -5.3672, longitude: 137.811 },
])
  test(`${site.name}: real terrain, scale-aware names, zoom and return`, async ({
    page,
    context,
  }, info) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Engineering location fixture only, set before Play. No grants, pose writes,
    // terrain mocks or authority imports during the actual map interaction.
    await page.addInitScript((p) => {
      if (!localStorage.getItem('playerGlobalPosition'))
        localStorage.setItem(
          'playerGlobalPosition',
          JSON.stringify({
            position: { x: (p.longitude + 180) / 360, z: (90 - p.latitude) / 180 },
            timestamp: Date.now(),
          })
        );
    }, site);
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await ready(page);
    await page.screenshot({ path: info.outputPath('world-real-terrain.png') });
    const body = await page.evaluate(
      () => (window as any).__GAME_DEBUG__.getState().playerPosition
    );
    const cdp = await context.newCDPSession(page);
    const openAtlas = async () => {
      if (!info.project.use.hasTouch) return page.keyboard.press('m');
      const button = page.getByRole('button', { name: 'Open orbital atlas' });
      if (!(await button.isVisible()))
        await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
      await button.tap();
    };
    if (process.env.MARS_PAGE_CPU_RATE)
      await cdp.send('Emulation.setCPUThrottlingRate', {
        rate: Number(process.env.MARS_PAGE_CPU_RATE),
      });
    await openAtlas();
    const atlas = page.locator('.orbital-map');
    await expect(atlas).toHaveAttribute('data-view', 'planet');
    await expect(page.locator('.atlas-landmarks')).toHaveCSS('pointer-events', 'none');
    await expect.poll(async () => (await diagnostic(page)).labels.length).toBeGreaterThan(0);
    await page.waitForFunction(() => {
      const d = (document.querySelector('.planet-canvas') as any)?.liveMapDiagnostics;
      return d?.overview?.coverage?.overview > 0 && !d.overview.pending;
    });
    await page.waitForTimeout(450);
    await capture(page, info, 'globe');
    const box = await page.locator('.planet-canvas').boundingBox();
    if (!box) throw Error('Missing globe');
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const pinch = async (toward: boolean, fine = false) => {
      const distances = fine ? [24, 28, 32, 36] : toward ? [24, 40, 65, 100] : [100, 65, 40, 24];
      for (let i = 0; i < distances.length; i++) {
        const distance = distances[i];
        await cdp.send('Input.dispatchTouchEvent', {
          type: i ? 'touchMove' : 'touchStart',
          touchPoints: [
            { x: x - distance, y, id: 1 },
            { x: x + distance, y, id: 2 },
          ],
        });
        await page.waitForTimeout(30);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    let incomingZoom = 0,
      outgoingZoom = 0;
    for (let i = 0; i < 20 && (await atlas.getAttribute('data-view')) === 'planet'; i++) {
      incomingZoom++;
      if (info.project.use.hasTouch) {
        await pinch(true);
      } else {
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, -160);
      }
      await page.waitForTimeout(240);
    }
    await expect(atlas).toHaveAttribute('data-view', 'surface');
    await expect(page.locator('.surface-survey')).toHaveCSS('opacity', '1');
    await page.waitForTimeout(600);
    const hasSite = async () =>
      (await diagnostic(page)).labels.some(
        (label: any) => label.name === site.name && label.alpha > 0.2
      );
    // A smaller feature needs more scale before its label can clear the body.
    for (let i = 0; i < 4 && !(await hasSite()); i++) {
      if (info.project.use.hasTouch) await pinch(true, true);
      else await page.mouse.wheel(0, -90);
      await page.waitForTimeout(500);
    }
    const regional = await capture(page, info, 'regional');
    await expect
      .poll(async () =>
        (await diagnostic(page)).labels.some(
          (label: any) => label.name === site.name && label.alpha > 0.2
        )
      )
      .toBe(true);
    const coordinates = await page.locator('.coords').innerText();
    expect(coordinates).toContain(
      `${Math.abs(site.latitude).toFixed(2)}°${site.latitude >= 0 ? 'N' : 'S'}`
    );
    expect(coordinates).toContain(
      `${Math.abs(site.longitude).toFixed(2)}°${site.longitude >= 0 ? 'E' : 'W'}`
    );
    // Keep zooming until regional labels yield to local terrain and buildings.
    await page.mouse.move(x, y);
    for (let i = 0; i < 12; i++) {
      if (info.project.use.hasTouch) await pinch(true);
      else await page.mouse.wheel(0, -200);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(700);
    const local = await capture(page, info, 'local');
    const a = { layouts: local.layouts, paints: local.paints };
    await page.waitForTimeout(900);
    const idle = await diagnostic(page);
    expect(idle.layouts - a.layouts, 'Settled camera must not rebuild names').toBeLessThanOrEqual(
      1
    );
    expect(
      idle.paints - a.paints,
      'Settled names must not repaint continuously'
    ).toBeLessThanOrEqual(2);
    // Reverse through the same geographic centre; no label pointer handlers.
    for (let i = 0; i < 32 && (await atlas.getAttribute('data-view')) === 'surface'; i++) {
      outgoingZoom++;
      if (info.project.use.hasTouch) await pinch(false);
      else await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }
    await expect(atlas).toHaveAttribute('data-view', 'planet');
    await page.waitForTimeout(700);
    const returned = await capture(page, info, 'returned');
    await expect.poll(() => page.locator('.coords').innerText()).toBe(coordinates);
    const navigation = () =>
      page.evaluate(() => {
        const s = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('navigation');
        return {
          waypoint: s.waypoint ? { ...s.waypoint } : null,
          pending: s.pending.waypoint,
          error: s.errors.waypoint,
        };
      });
    const beforeSave = await navigation();
    const clicks = await countUiClicks(page);
    const save = page.getByRole('button', { name: 'Set waypoint', exact: true });
    if (info.project.use.hasTouch) await save.tap();
    else await save.click();
    await expect(page.getByRole('button', { name: 'Waypoint saved ✓', exact: true })).toBeVisible();
    const saved = await navigation();
    await writeFile(
      info.outputPath('waypoint-save.json'),
      JSON.stringify(
        { beforeSave, saved, coordinates, after: await page.locator('.coords').innerText() },
        null,
        2
      )
    );
    expect(saved.pending).toBe(false);
    expect(saved.error).toBe('');
    expect(saved.waypoint!.x).toBeCloseTo(((site.longitude + 180) / 360) * 18432, 6);
    expect(saved.waypoint!.z).toBeCloseTo(((90 - site.latitude) / 180) * 9216, 6);
    if (info.project.use.hasTouch)
      await page.getByRole('button', { name: 'Close atlas', exact: true }).tap();
    else await page.keyboard.press('Escape');
    await expect(atlas).toBeHidden();
    const commitAndCloseClicks = await clicks.count();
    await clicks.stop();
    expect(commitAndCloseClicks).toBe(info.project.use.hasTouch ? 2 : 1);
    expect(
      await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition)
    ).toEqual(body);
    await page.reload();
    const playAgain = page.locator('.play .button').first();
    await expect(playAgain).toBeVisible();
    await playAgain.click();
    await ready(page);
    await openAtlas();
    await expect.poll(() => page.locator('.coords').innerText()).toBe(coordinates);
    expect((await navigation()).waypoint).toEqual(saved.waypoint);
    await expect.poll(async () => (await diagnostic(page)).labels.length).toBeGreaterThan(0);
    await page.waitForTimeout(450);
    await capture(page, info, 'reloaded');
    // A fresh ordinary tap/click must rearm selection after the consumed pinch.
    const globe = page.locator('.planet-canvas');
    const fresh = await globe.boundingBox();
    if (!fresh) throw Error('Missing reopened globe');
    const position = { x: fresh.width / 2 + 40, y: fresh.height / 2 };
    if (info.project.use.hasTouch) await globe.tap({ position });
    else await globe.click({ position });
    await expect.poll(() => page.locator('.coords').innerText()).not.toBe(coordinates);
    expect((await navigation()).waypoint).toEqual(saved.waypoint);
    await capture(page, info, 'fresh-selection');
    await page.getByRole('button', { name: 'Close atlas', exact: true }).click();
    expect(errors).toEqual([]);
    await writeFile(
      info.outputPath('performance.json'),
      JSON.stringify(
        {
          scope:
            'Host-concurrent diagnostic; page-only CPU throttle, GPU and workers unthrottled. No physical iPad claim.',
          cpuRate: Number(process.env.MARS_PAGE_CPU_RATE || 1),
          actions: {
            incomingZoom,
            localZoom: 12,
            outgoingZoom,
            zoomInput: info.project.use.hasTouch ? 'two-finger pinch' : 'mouse wheel',
            commitAndCloseClicks,
            closeKey: info.project.use.hasTouch ? null : 'Escape',
            reloads: 1,
            annotationClicksAdded: 0,
          },
          regional,
          local,
          returned,
        },
        null,
        2
      )
    );
    await cdp.detach();
  });

test('a fresh single tap works immediately after a pinch without focusing a DOM control', async ({
  page,
  context,
}, info) => {
  test.skip(!info.project.use.hasTouch, 'Touch cancellation recovery');
  await page.addInitScript(() =>
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({
        position: { x: 2365.311657472 / 18432, z: 3652.97874481664 / 9216 },
        timestamp: Date.now(),
      })
    )
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await ready(page);
  const cdp = await context.newCDPSession(page);
  if (process.env.MARS_PAGE_CPU_RATE)
    await cdp.send('Emulation.setCPUThrottlingRate', {
      rate: Number(process.env.MARS_PAGE_CPU_RATE),
    });
  await page.keyboard.press('m');
  const globe = page.locator('.planet-canvas'),
    box = await globe.boundingBox();
  if (!box) throw Error('Missing globe');
  const before = await page.locator('.coords').innerText(),
    x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  for (const [i, distance] of [24, 32, 40, 48].entries()) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [
        { x: x - distance, y, id: 1 },
        { x: x + distance, y, id: 2 },
      ],
    });
    await page.waitForTimeout(40);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(700);
  await expect.poll(() => page.locator('.coords').innerText()).toBe(before);
  await globe.tap({ position: { x: box.width / 2 + 40, y: box.height / 2 } });
  await expect.poll(() => page.locator('.coords').innerText()).not.toBe(before);
  await capture(page, info, 'immediate-fresh-selection');
  await page.getByRole('button', { name: 'Close atlas', exact: true }).tap();
  await cdp.detach();
});

test('one held pinch crosses the real-terrain globe and survey in both directions', async ({
  page,
  context,
}, info) => {
  test.skip(!info.project.use.hasTouch, 'Continuous multi-touch regression');
  await page.addInitScript(() =>
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({
        position: { x: 2365.311657472 / 18432, z: 3652.97874481664 / 9216 },
        timestamp: Date.now(),
      })
    )
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await ready(page);
  const body = await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition);
  const cdp = await context.newCDPSession(page);
  await page.keyboard.press('m');
  await page.waitForFunction(
    () => !(document.querySelector('.planet-canvas') as any)?.liveMapDiagnostics?.initializing
  );
  const atlas = page.locator('.orbital-map'),
    box = await page.locator('.planet-canvas').boundingBox();
  if (!box) throw Error('Missing globe');
  const coordinates = await page.locator('.coords').innerText(),
    x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(200);
  }
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', distance: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        type === 'touchEnd'
          ? []
          : [
              { x: x - distance, y, id: 1 },
              { x: x + distance, y, id: 2 },
            ],
    });
  await touch('touchStart', 16);
  await touch('touchMove', 150);
  await expect(atlas).toHaveAttribute('data-view', 'surface');
  await page.waitForTimeout(700);
  const before = Number(await page.locator('.surface-survey').getAttribute('data-span'));
  await touch('touchMove', 175);
  await expect
    .poll(async () => Number(await page.locator('.surface-survey').getAttribute('data-span')))
    .toBeLessThan(before * 0.9);
  await touch('touchMove', 8);
  await expect(atlas).toHaveAttribute('data-view', 'planet');
  await page.waitForTimeout(700);
  await touch('touchMove', 175);
  await expect(atlas).toHaveAttribute('data-view', 'surface');
  await touch('touchEnd', 0);
  await expect(atlas).toHaveAttribute('data-transitioning', 'false');
  await expect.poll(() => page.locator('.coords').innerText()).toBe(coordinates);
  expect(
    await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition)
  ).toEqual(body);
  await capture(page, info, 'held-pinch');
  await page.getByRole('button', { name: 'Close atlas', exact: true }).tap();
  await cdp.detach();
});
