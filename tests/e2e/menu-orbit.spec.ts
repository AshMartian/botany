import { expect, test, type Locator } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { startAtConstructionSite, chooseStructure, chooseWorldTool } from './helpers/construction';
import { captureUi, countUiClicks } from './helpers/uiAudit';

test('drag the world while browsing, configuring and crafting without changing a draft', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.setTimeout(180000);
  if (!baseURL) throw Error('Missing game URL');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  await startAtConstructionSite(page);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Prepared direct inspection. Subsequent camera, menu and placement input is real.
  await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      mp = '/src/stores/machineStore.ts';
    const b = (await import(bp)).useBuildingStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
    await b.saveIrrigation([id]);
    (await import(mp)).useMachineStore().openMachine(id, 'replicator_01');
  });
  const touch = !!info.project.use.hasTouch;
  const cdp = touch ? await context.newCDPSession(page) : undefined;
  const click = (el: Locator) => (touch ? el.tap() : el.click());
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 90);
  const state = () =>
    page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts';
      const b = (await import(bp)).useBuildingStore();
      const camera = window.scene.activeCamera;
      if (!camera) throw Error('Missing inspection camera');
      const { x, y, z } = camera.getForwardRay().direction;
      return {
        yaw: Math.atan2(x, z),
        pitch: y,
        active: camera.name,
        aim: b.worldAim,
        count: b.placedBuildings.length,
        locked: !!document.pointerLockElement,
      };
    });
  const turn = async (name: string, surface: Locator) => {
    await expect(surface).toBeVisible();
    // Use exposed terrain only, even when the drawer covers most of a phone.
    const start = await surface.evaluate((el) => {
      for (let y = 56; y < innerHeight - 32; y += 12)
        for (let x = 56; x < innerWidth - 168; x += 24) {
          if ([0, 1, 2, 3, 4].every((i) => document.elementFromPoint(x + i * 30, y + i * 5) === el))
            return { x, y };
        }
      throw Error('No accessible terrain drag');
    });
    const before = await state();
    if (cdp) {
      for (let i = 0; i <= 4; i++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: i ? 'touchMove' : 'touchStart',
          touchPoints: [{ x: start.x + i * 30, y: start.y + i * 5 }],
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 120, start.y + 20, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(async () => Math.abs((await state()).yaw - before.yaw)).toBeGreaterThan(0.3);
    const after = await state();
    console.log(name, { start, before, after });
    await expect(surface).toBeVisible();
    expect(after).toMatchObject({
      active: before.active,
      aim: before.aim,
      count: before.count,
      locked: false,
    });
    await shot(name);
  };
  const inspector = page.getByTestId('building-inspector');
  const overlay = page.getByTestId('menu-camera');
  const world = page.getByTestId('world-build-view');
  const terrain = page.getByTestId('world-ground');
  const counts = await countUiClicks(page, touch);
  const draft = inspector.getByRole('spinbutton', { name: 'Batches', exact: true });
  await click(inspector.getByRole('button', { name: 'Increase Batches by 5', exact: true }));
  await shot('direct-entry');
  await turn('direct', overlay);
  await expect(draft).toHaveValue('6');
  await click(inspector.getByRole('button', { name: 'Configure in 3D' }));
  await expect(world).toHaveAttribute('data-camera', 'drone');
  await turn('inspect', terrain);
  await expect(draft).toHaveValue('6');
  const afterDrag = await state();
  await click(inspector.getByRole('tab', { name: 'Manage', exact: true }));
  await expect(inspector.getByRole('tab', { name: 'Manage', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  expect((await state()).yaw).toBeCloseTo(afterDrag.yaw, 3);
  await turn('manage', terrain);
  await expect(world.locator('.pin.chosen')).toBeVisible();
  const selected = world.locator('.pin.chosen');
  await expect
    .poll(() =>
      selected.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
    )
    .toBe(true);
  await click(inspector.getByRole('button', { name: 'Close building inspector' }));
  await click(world.getByRole('button', { name: 'Structures', exact: true }));
  const market = page.getByTestId('structure-market');
  await expect(market).toBeVisible();
  await turn('catalog', terrain);
  await expect(market).toBeVisible();
  await chooseStructure(page, 'replicator_01');
  await expect(page.getByTestId('world-footprint')).toBeVisible();
  await chooseWorldTool(page, 'Craft', touch);
  await turn('craft', overlay);
  await click(page.getByRole('button', { name: 'Back to drone' }));
  await expect(page.getByTestId('selected-structure')).toHaveAttribute(
    'data-blueprint-id',
    'replicator_01'
  );
  await click(world.getByRole('button', { name: 'Orbit', exact: true }));
  await turn('placement', terrain);
  await click(world.getByRole('button', { name: 'Done', exact: true }));
  await expect(world).toBeHidden();
  await expect.poll(async () => (await state()).active).not.toBe('construction-view');
  await page.keyboard.press('Shift+b');
  await turn('legacy', overlay);
  if (touch) await page.touchscreen.tap(66, 65);
  else await page.mouse.click(66, 65);
  await expect(overlay).toBeHidden();
  console.log('Input events including drags', await counts.count());
  await counts.stop();
  await shot('closed');
  expect(errors).toEqual([]);
});
