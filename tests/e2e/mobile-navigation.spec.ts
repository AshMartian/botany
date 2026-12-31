import { chooseWorldTool } from './helpers/construction';
import { test, expect } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test('phone touch movement, atlas pinch zoom, flood preview and landscape controls', async ({
  page,
  context,
}, info) => {
  const errors: string[] = [];
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  await context.addInitScript(() => {
    if (!localStorage.getItem('terraform_together_player_id'))
      localStorage.setItem('terraform_together_player_id', 'mobile-navigation-fixture');
  });
  await page.goto('/');
  // Isolated pre-Play catalog fixture: exactly the Replicator's3 Regolith cost.
  // This preserves the layout assertions on production without runtime store imports/grants.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('game-inventory', 3);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('player-inventories')) request.result.createObjectStore('player-inventories');
        if (!request.result.objectStoreNames.contains('polar-deposits')) request.result.createObjectStore('polar-deposits');
      };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('player-inventories', 'readwrite'), store = tx.objectStore('player-inventories');
        const existing = store.get('mobile-navigation-fixture');
        existing.onsuccess = () => {
          if (existing.result) { tx.abort(); return; }
          store.put([{ id: 'regolith', name: 'Regolith', quantity: 3, stackable: true, maxStackSize: 100,
            consumable: false, stackId: 'mobile-navigation-regolith', iconPath: '/resources/graphics/textures/items/regolith.svg',
            position: { type: 'inventory', index: 0 } }], 'mobile-navigation-fixture');
        };
        tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error ?? Error('Refused existing inventory fixture'));
      });
    } finally { db.close(); }
  });
  await info.attach('pre-play-layout-fixture', { body: 'Three Regolith for Replicator catalog preview; no earned progression or after-Play grants.', contentType: 'text/plain' });
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () =>
      (window as any).__GAME_DEBUG__?.getState()?.isPlayerSpawned &&
      !(window as any).__GAME_DEBUG__?.getState()?.isWorldLoading,
    null,
    { timeout: 60_000 }
  );
  await expect(page.getByLabel('Movement joystick')).toBeVisible();
  async function inputState() {
    return page.evaluate(async () => {
      return (window as any).__GAME_DEBUG__.getInputState();
    });
  }
  const stick = (await page.getByLabel('Movement joystick').boundingBox())!;
  const look = (await page.getByLabel('Drag to look around').boundingBox())!;
  const left = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 };
  const right = { x: look.x + look.width * 0.6, y: look.y + look.height * 0.45, id: 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [left] });
  const moving = { ...left, y: left.y - 50 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moving] });
  await expect.poll(async () => (await inputState()).front).toBe(true);
  const beforeLook = await inputState();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moving, right] });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [moving, { ...right, x: right.x + 28, y: right.y - 10 }],
  });
  await expect.poll(async () => (await inputState()).rotate.y).not.toBe(beforeLook.rotate.y);
  expect((await inputState()).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await inputState()).isMoving).toBe(false);
  expect((await inputState()).sprint).toBe(false);
  const jump = (await page.getByRole('button', { name: 'Jump', exact: true }).boundingBox())!;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: jump.x + jump.width / 2, y: jump.y + jump.height / 2, id: 3 }],
  });
  await expect.poll(async () => (await inputState()).jump).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect.poll(async () => (await inputState()).jump).toBe(false);
  console.log('Touch move/look/jump cancellation passed');
  await page.screenshot({ path: info.outputPath('mobile-gameplay-audited.png'), timeout: 15000 });
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Inventory', exact: true }).tap();
  await expect(page.getByLabel('Gameplay touch controls')).not.toBeVisible();
  const inventory = await page.locator('.inventory-panel').boundingBox();
  expect(inventory!.x).toBeGreaterThanOrEqual(0);
  expect(inventory!.x + inventory!.width).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Close inventory' }).tap();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  const market = page.getByTestId('structure-market');
  const selection = page.getByTestId('selected-structure');
  await expect(market).toBeVisible();
  await expect(selection).toBeHidden();
  await market.getByTestId('blueprint-replicator_01').tap();
  // A real tap reveals the price. The confirmation starts the placement preview.
  await expect(selection).toBeHidden();
  const quote = market.getByTestId('blueprint-cost');
  await expect(quote).toHaveAttribute('data-blueprint-id', 'replicator_01');
  await expect(quote).toContainText('Regolith');
  await market.getByTestId('preview-blueprint').tap();
  await expect(market).toBeHidden();
  await expect(selection).toHaveAttribute('data-blueprint-id', 'replicator_01');
  await chooseWorldTool(page, 'Craft', true);
  await page.getByTestId('tab-build').tap();
  await expect(page.getByRole('button', { name: 'Close build menu' })).toBeInViewport();
  expect(
    await page
      .locator('.build-menu-container')
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
  ).toBe(true);
  await page.getByRole('button', { name: 'Close build menu' }).tap();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Open Terr-A workshop', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Close machine console' })).toBeInViewport();
  expect(
    await page
      .locator('.machine-menu-container')
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
  ).toBe(true);
  await page.getByRole('button', { name: 'Close machine console' }).tap();
  console.log('Inventory, building and operations layouts passed');
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Open orbital atlas' }).tap();
  await expect(page.getByRole('dialog', { name: 'Mars orbital atlas' })).toBeVisible();
  console.log('Atlas opened');
  await page.getByRole('button', { name: 'Inspect surface ↗' }).tap();
  const surface = (await page.locator('.surface-survey canvas').boundingBox())!;
  const center = { x: surface.x + surface.width / 2, y: surface.y + surface.height / 2 };
  const a = { x: center.x - 35, y: center.y, id: 5 },
    b = { x: center.x + 35, y: center.y, id: 6 };
  const beforePinch = await page.locator('.survey-toolbar span').innerText();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a, b] });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { ...a, x: a.x - 35 },
      { ...b, x: b.x + 35 },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.survey-toolbar span')).not.toHaveText(beforePinch);
  for (
    let step = 0;
    step < 20 &&
    Number(await page.locator('.surface-survey').getAttribute('data-detail-span')) > 192;
    step++
  )
    await page.getByLabel('Zoom in on surface').tap();
  await page.getByRole('checkbox', { name: 'Show potential inundation' }).check();
  await page.getByLabel('Planning level').focus();
  await page.getByLabel('Planning level').press('End');
  await expect(page.locator('.risk')).toContainText('Below planning water level');
  await expect(page.locator('.surface-survey canvas')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('mobile-atlas-flood.png') });
  await page.getByRole('button', { name: 'Close atlas' }).tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByLabel('Movement joystick')).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const texture = (window.miniMap as any).advancedTexture.getSize();
        const engine = window.scene.getEngine();
        return Math.abs(
          texture.width / texture.height - engine.getRenderWidth() / engine.getRenderHeight()
        );
      })
    )
    .toBeLessThan(0.01);
  await expect(page.getByRole('button', { name: 'Jump', exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Open orbital atlas' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('mobile-landscape-audited.png') });
  expect(errors).toEqual([]);
});
