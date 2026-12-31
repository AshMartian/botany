import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { ready } from './helpers/excavatorReview';

async function diagnostic(page: Page) {
  return page.locator('.atlas-landmarks').evaluate((c: any) => c.marsLandmarkDiagnostics());
}
async function capture(page: Page, info: TestInfo, name: string) {
  const d = await diagnostic(page);
  await writeFile(info.outputPath(`${name}.json`), JSON.stringify(d, null, 2));
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
  expect(d.catalogSize).toBe(619);
  expect(d.labels.length).toBeLessThanOrEqual(info.project.use.hasTouch ? 12 : 24);
  expect(d.canvasBytes).toBeLessThanOrEqual(d.maxCanvasBytes);
  for (const b of d.labels) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.top).toBeGreaterThanOrEqual(0);
    expect(b.left + b.width).toBeLessThanOrEqual(d.width);
    expect(b.top + b.height).toBeLessThanOrEqual(d.height);
    for (const a of d.exclusions)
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
    await page.waitForTimeout(450);
    await capture(page, info, 'globe');
    const box = await page.locator('.planet-canvas').boundingBox();
    if (!box) throw Error('Missing globe');
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    const pinch = async (toward: boolean) => {
      const distances = toward ? [24, 40, 65, 100] : [100, 65, 40, 24];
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
    for (let i = 0; i < 20 && (await atlas.getAttribute('data-view')) === 'planet'; i++) {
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
    const regional = await capture(page, info, 'regional');
    await expect
      .poll(async () =>
        (await diagnostic(page)).labels.some(
          (label: any) => label.name === site.name && label.alpha > 0.2
        )
      )
      .toBe(true);
    const coordinates = await page.locator('.coords').innerText();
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
      if (info.project.use.hasTouch) await pinch(false);
      else await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }
    await expect(atlas).toHaveAttribute('data-view', 'planet');
    await page.waitForTimeout(700);
    const returned = await capture(page, info, 'returned');
    await page.getByRole('button', { name: 'Set waypoint', exact: true }).click();
    if (info.project.use.hasTouch)
      await page.getByRole('button', { name: 'Close atlas', exact: true }).tap();
    else await page.keyboard.press('Escape');
    await expect(atlas).toBeHidden();
    expect(
      await page.evaluate(() => (window as any).__GAME_DEBUG__.getState().playerPosition)
    ).toEqual(body);
    await page.reload();
    const playAgain = page.locator('.play .button').first();
    await expect(playAgain).toBeVisible();
    await playAgain.click();
    await ready(page);
    await openAtlas();
    await expect(page.locator('.coords')).toHaveText(coordinates);
    await expect.poll(async () => (await diagnostic(page)).labels.length).toBeGreaterThan(0);
    await page.waitForTimeout(450);
    await capture(page, info, 'reloaded');
    await page.getByRole('button', { name: 'Close atlas', exact: true }).click();
    expect(errors).toEqual([]);
    await writeFile(
      info.outputPath('performance.json'),
      JSON.stringify(
        {
          scope:
            'Host-concurrent diagnostic; page-only CPU throttle, GPU and workers unthrottled. No physical iPad claim.',
          cpuRate: Number(process.env.MARS_PAGE_CPU_RATE || 1),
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
