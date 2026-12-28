import { test, expect, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('/?play=1');
  await page.waitForFunction(
    () => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading;
    },
    null,
    { timeout: 60000 }
  );
}
const yaw = (page: Page) =>
  page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState().rotate.y);
async function stationaryPage(page: Page) {
  expect(
    await page.evaluate(() => [scrollX, scrollY, document.getSelection()?.toString()])
  ).toEqual([0, 0, '']);
}
test.describe('touch viewport', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 674 } });
  test('left-side look crosses controls without moving the page or selecting labels', async ({
    page,
    context,
  }) => {
    await start(page);
    const look = page.getByLabel('Drag to look around');
    await expect(look).toHaveCSS('touch-action', 'none');
    const initial = await yaw(page);
    const cdp = await context.newCDPSession(page);
    await page.evaluate(() => {
      document.addEventListener(
        'touchmove',
        (event) => {
          if (event.defaultPrevented) document.documentElement.dataset.moveCancelled = 'yes';
        },
        { passive: true }
      );
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 60, y: 234, id: 1 }],
    });
    for (const [x, y] of [
      [95, 213],
      [150, 160],
      [245, 100],
      [320, 30],
    ])
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y, id: 1 }],
      });
    await expect.poll(() => yaw(page)).not.toBe(initial);
    await expect(page.locator('html')).toHaveAttribute('data-move-cancelled', 'yes');
    const halfway = await yaw(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 215, y: 25, id: 1 }],
    });
    await expect.poll(() => yaw(page)).not.toBe(halfway);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    const beforeMouse = await yaw(page);
    await page.mouse.move(202, 260);
    await page.mouse.down();
    await page.mouse.move(25, 13, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => yaw(page)).not.toBe(beforeMouse);
    await stationaryPage(page);
    // Hybrid tablets hide the stick during real mouse input and restore it on touch.
    await expect(page.getByLabel('Movement joystick')).toBeHidden();
    if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('Escape');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 60, y: 234, id: 7 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 90, y: 215, id: 7 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByLabel('Movement joystick')).toBeVisible();
    await stationaryPage(page);
  });
  test('the habitat keeps camera drags separate from scrollable crew details', async ({
    page,
    context,
  }) => {
    await page.goto('/habitat-tour.html?shift');
    await page.getByRole('button', { name: 'Crew log' }).tap();
    await page.locator('aside summary').first().tap();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 140, y: 417 }],
    });
    for (let y = 397; y >= 210; y -= 30)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: 140, y }],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect
      .poll(() => page.locator('aside').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Crew log' }).tap();
    await page.mouse.move(120, 300);
    await page.mouse.down();
    await page.mouse.move(65, 70, { steps: 5 });
    await page.mouse.up();
    await stationaryPage(page);
  });
});
test('desktop canvas drag works without pointer lock and stops at mouseup', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(HTMLElement.prototype, 'requestPointerLock', { value: undefined })
  );
  await start(page);
  const initial = await yaw(page);
  await page.mouse.move(570, 390);
  await page.mouse.down();
  await page.mouse.move(35, 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => yaw(page)).not.toBe(initial);
  const released = await yaw(page);
  await page.mouse.move(610, 420);
  expect(await yaw(page)).toBe(released);
  await stationaryPage(page);
});
