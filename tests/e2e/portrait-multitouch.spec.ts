import { expect, test, type Page } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
async function start(page: Page, id: string) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async (id) => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inventory = stores.get('inventory'),
      survey = stores.get('survey-tool');
    await inventory.addItem(inventory.currentPlayerId, inventory.createItemFromId(id));
    await inventory.equipItem(inventory.currentPlayerId, inventory.getItemById(id).stackId);
    w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.65;
    const terrain = () =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(stores.get('terrain').chunks)
            .filter(([, c]: any) => c.vertexData.length)
            .map(([id, c]: any) => [id, c.vertexData])
        )
      );
    const navPath = '/src/services/TapNavigation.ts';
    w.multiTouch = {
      inventory,
      survey,
      stores,
      scanCalls: 0,
      scanTimes: [],
      events: [],
      terrain,
      before: terrain(),
      navigation: (await import(/* @vite-ignore */ navPath)).tapNavigation(w.scene),
    };
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click'])
      document.addEventListener(
        type,
        (e: any) =>
          w.multiTouch.events.push({
            type,
            id: e.pointerId,
            primary: e.isPrimary,
            target: (e.target as HTMLElement).className,
          }),
        true
      );
    if (id === 'scanner') {
      const readyPath = '/src/services/SurveyOperations.ts';
      const operations = await import(/* @vite-ignore */ readyPath);
      w.multiTouch.readySurvey = () =>
        !!survey.preview && operations.surveyTerrainReady(survey.preview);
    }
    survey.$onAction(({ name }: any) => {
      if (name === 'scan') {
        w.multiTouch.scanCalls++;
        w.multiTouch.scanTimes.push(performance.now());
      }
    });
  }, id);
  await page.waitForFunction(() => {
    const w = window as any,
      h = w.multiTouch,
      foot = w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    const previous = h.lastFoot ?? foot.position.clone();
    h.lastFoot = foot.position.clone();
    if (foot.position.subtract(previous).length() > 0.01) h.stillSince = performance.now();
    h.stillSince ??= performance.now();
    return performance.now() - h.stillSince > 250 && h.stores.get('production').ready;
  });
  if (id === 'scanner') await page.waitForFunction(() => (window as any).multiTouch.readySurvey());
}
const input = (page: Page) => page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState());

test('four independent fingers steer, repeat real F only while held and pinch without world tap fallthrough', async ({
  page,
  context,
}, info) => {
  test.setTimeout(100000);
  await start(page, 'scanner');
  const action = page.getByRole('button', { name: 'Nearby scan', exact: true });
  await expect(action).toBeVisible();
  const stick = (await page.getByLabel('Movement joystick').boundingBox())!;
  const button = (await action.boundingBox())!;
  const first = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 };
  const moving = { ...first, y: first.y - 25 };
  const second = { x: button.x + button.width / 2, y: button.y + button.height / 2, id: 2 };
  const third = { x: 130, y: 340, id: 3 },
    fourth = { x: 225, y: 340, id: 4 };
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moving, second] });
  const zoomBefore = await page.evaluate(() => (window as any).camera.zoomFactor),
    rotateBefore = (await input(page)).rotate;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [moving, second, third],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [moving, second, third, fourth],
  });
  const farThird = { ...third, x: third.x - 20 },
    farFourth = { ...fourth, x: fourth.x + 50 };
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [moving, second, farThird, farFourth],
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).camera.zoomFactor))
    .not.toBe(zoomBefore);
  expect((await input(page)).rotate).toEqual(rotateBefore);
  expect((await input(page)).front).toBe(true);
  // Holdable actions start on press, independently of the moving thumb.
  expect(await page.evaluate(() => (window as any).multiTouch.scanCalls)).toBeGreaterThanOrEqual(1);
  // CDP touchEnd lists the fingers being released, not the remaining fingers.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] });
  const callsAtRelease = await page.evaluate(() => (window as any).multiTouch.scanCalls);
  expect((await input(page)).front).toBe(true);
  const releases = await page.evaluate(() =>
    (window as any).multiTouch.events.filter((e: any) => e.type === 'pointerup')
  );
  expect(releases).toHaveLength(1);
  expect(releases[0].primary).toBe(false);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [farFourth] });
  const lastThird = { ...farThird, x: farThird.x + 20 };
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [moving, lastThird],
  });
  await expect.poll(async () => (await input(page)).rotate.y).not.toBe(rotateBefore.y);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [lastThird] });
  expect(await page.evaluate(() => (window as any).multiTouch.navigation.state.active)).toBe(false);
  expect((await input(page)).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).isMoving).toBe(false);
  await expect.poll(() => page.evaluate(() => (window as any).multiTouch.survey.busy)).toBe(false);
  const outcome = await page.evaluate(() => ({
    charge: (window as any).multiTouch.survey.charge,
    status: (window as any).multiTouch.survey.status,
  }));
  expect([7, 8]).toContain(outcome.charge);
  if (outcome.charge === 8)
    expect(outcome.status).toBe(
      'Scan cancelled. Keep the scanner equipped and stay near the scan origin. No charge spent.'
    );
  await info.attach('survey-channel-outcome', {
    body: JSON.stringify(outcome),
    contentType: 'application/json',
  });
  expect(await page.evaluate(() => (window as any).multiTouch.scanCalls)).toBe(callsAtRelease);
  const scanTimes: number[] = await page.evaluate(() => (window as any).multiTouch.scanTimes);
  for (let i = 1; i < scanTimes.length; i++)
    expect(scanTimes[i] - scanTimes[i - 1]).toBeGreaterThanOrEqual(490);
  expect(
    await page.evaluate(() => {
      const h = (window as any).multiTouch;
      return h.terrain() === h.before;
    })
  ).toBe(true);
  const events = await page.evaluate(() => (window as any).multiTouch.events);
  const downs = events.filter((e: any) => e.type === 'pointerdown'),
    ups = events.filter((e: any) => e.type === 'pointerup');
  expect(downs).toHaveLength(4);
  expect(ups).toHaveLength(4);
  expect(ups[0].id).toBe(downs[1].id);
  expect(ups[3].id).toBe(downs[0].id);
  await info.attach('independent-pointer-trace', {
    body: JSON.stringify(events, null, 2),
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath('portrait-real-survey-and-pinch.png') });
});

test('tool mode and Jump remain independent of a held joystick', async ({
  page,
  context,
}, info) => {
  await start(page, 'shovel');
  await page.locator('.tool-title').tap();
  const mode = page.getByRole('button', { name: 'Raise', exact: true });
  await mode.scrollIntoViewIfNeeded();
  const stick = (await page.getByLabel('Movement joystick').boundingBox())!,
    box = (await mode.boundingBox())!,
    jump = (await page.getByRole('button', { name: 'Jump', exact: true }).boundingBox())!;
  const first = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 },
    moving = { ...first, y: first.y - 25 },
    second = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 2 },
    third = { x: jump.x + jump.width / 2, y: jump.y + jump.height / 2, id: 3 };
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moving, second] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] });
  await expect
    .poll(() => page.evaluate(() => (window as any).multiTouch.inventory.shovelMode), {
      timeout: 1500,
    })
    .toBe('Raise');
  expect((await input(page)).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moving, third] });
  await expect.poll(async () => (await input(page)).jump).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [third] });
  await expect.poll(async () => (await input(page)).jump).toBe(false);
  expect((await input(page)).front).toBe(true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).isMoving).toBe(false);
  expect(
    await page.evaluate(() => {
      const h = (window as any).multiTouch;
      return h.terrain() === h.before && !h.navigation.state.active;
    })
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('portrait-mode-and-jump.png') });
});

test('held joystick permits real gameplay hotbar tool swaps and empty hands', async ({
  page,
  context,
}, info) => {
  await start(page, 'shovel');
  await page.evaluate(async () => {
    const h = (window as any).multiTouch;
    await h.inventory.addItem(h.inventory.currentPlayerId, h.inventory.createItemFromId('scanner'));
    await h.inventory.moveItem(
      h.inventory.currentPlayerId,
      h.inventory.getItemById('scanner').stackId,
      { type: 'hotbar', index: 1 }
    );
    h.itemState = JSON.stringify(
      h.inventory.items.map((i: any) => ({ id: i.id, quantity: i.quantity, position: i.position }))
    );
  });
  const stick = (await page.getByLabel('Movement joystick').boundingBox())!;
  const first = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 },
    moving = { ...first, y: first.y - 25 };
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).front).toBe(true);
  for (const [index, id] of [
    [1, 'scanner'],
    [0, 'shovel'],
    [-1, undefined],
    [1, 'scanner'],
    [-1, undefined],
  ] as const) {
    const slot =
      index < 0
        ? page.getByRole('button', { name: 'Empty hands (0)', exact: true })
        : page.locator(`.hotbar-container:not(.inventory-mode) [data-inventory-index="${index}"]`);
    const box = (await slot.boundingBox())!,
      second = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 2 };
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [moving, second],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] });

    await expect
      .poll(() => page.evaluate(() => (window as any).multiTouch.inventory.loadout.hand?.id), {
        timeout: 1500,
      })
      .toBe(id);
    expect((await input(page)).front).toBe(true);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [moving] });
  await expect.poll(async () => (await input(page)).isMoving).toBe(false);
  expect(
    await page.evaluate(() => {
      const h = (window as any).multiTouch;
      return (
        h.itemState ===
          JSON.stringify(
            h.inventory.items.map((i: any) => ({
              id: i.id,
              quantity: i.quantity,
              position: i.position,
            }))
          ) &&
        h.terrain() === h.before &&
        !h.navigation.state.active
      );
    })
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('portrait-held-joystick-hotbar.png') });
});

test('a real F touch opening UI cannot activate the new component under its old finger point', async ({
  page,
  context,
}, info) => {
  await start(page, 'scanner');
  await page.evaluate(async () => {
    const w = window as any,
      h = w.multiTouch,
      path = '/src/services/CrosshairService.ts';
    const service = (await import(/* @vite-ignore */ path)).crosshairService;
    h.opens = 0;
    h.closes = 0;
    h.stores.get('machine').$onAction(({ name }: any) => {
      if (name === 'closeMachine') h.closes++;
    });
    const modalObserver = new MutationObserver(() => {
      const button = document.querySelector(
        '[aria-label="Close machine console"]'
      ) as HTMLElement | null;
      if (button && h.oldActionBox) {
        Object.assign(button.style, {
          position: 'fixed',
          left: h.oldActionBox.x + 'px',
          top: h.oldActionBox.y + 'px',
          width: h.oldActionBox.width + 'px',
          height: h.oldActionBox.height + 'px',
          zIndex: '9999',
        });
        modalObserver.disconnect();
      }
    });
    modalObserver.observe(document.body, { childList: true, subtree: true });
    service.registerInteractionHandler({
      priority: 99999,
      canInteract: () => true,
      getInteractionText: () => ['Open touch test discoveries', 'F', 99999],
      onInteract: () => {
        h.opens++;
        h.stores.get('terra-ui').openDiscoveries();
      },
    });
    w.scene.onAfterRenderObservable.add(() =>
      h.stores
        .get('player')
        .publishInteractions([{ key: 'F', text: 'Open touch test discoveries', priority: 99999 }])
    );
  });
  const action = page.getByRole('button', { name: 'Open touch test discoveries', exact: true });
  await expect(action).toBeVisible();
  const box = (await action.boundingBox())!;
  await page.evaluate((box) => ((window as any).multiTouch.oldActionBox = box), box);
  const cdp = await context.newCDPSession(page),
    finger = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [finger] });
  await expect(
    page.getByRole('region', { name: 'Terr-A · Saved discoveries', exact: true })
  ).toBeVisible();
  expect(await page.evaluate(() => (window as any).multiTouch.opens)).toBe(1);
  expect(await page.evaluate(() => (window as any).multiTouch.closes)).toBe(0);
  await expect(
    page.getByRole('button', { name: 'Close machine console', exact: true })
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('portrait-open-ui-no-retarget-activation.png') });
  await info.attach('open-ui-pointer-trace', {
    body: JSON.stringify(await page.evaluate(() => (window as any).multiTouch.events), null, 2),
    contentType: 'application/json',
  });
});
