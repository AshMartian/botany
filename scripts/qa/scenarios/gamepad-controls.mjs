// Standard Gamepad API injection supplies hardware samples only. All outcomes
// run through the production controller, normal menus and live simulation.
async function connect(page) {
  await page.evaluate(() => {
    window.__controlPad = {
      index: 0,
      id: 'QA standard controller',
      timestamp: 0,
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [window.__controlPad],
    });
  });
  await page.waitForTimeout(100);
}
async function tap(page, i) {
  await page.evaluate((i) => {
    window.__controlPad.buttons[i].pressed = true;
  }, i);
  await page.waitForTimeout(90);
  await page.evaluate((i) => {
    window.__controlPad.buttons[i].pressed = false;
  }, i);
  await page.waitForTimeout(90);
}
async function focus(page, selector) {
  for (let i = 0; i < 120; i++) {
    if (await page.evaluate((selector) => document.activeElement?.matches(selector), selector))
      return;
    await tap(page, 5);
  }
  throw Error('Unreachable controller control: ' + selector);
}
export default {
  mode: 'fixture',
  hypothesis:
    'A standard controller can move, select and adjust tools, browse construction and an inspector, escape menus and resume after reload without keyboard or mouse input.',
  location: { latitude: 16.875, longitude: -106.875 },
  layout: [{ name: 'storage', blueprint: 'storage_depot_01', x: 12, z: 18, yaw: 90 }],
  inventory: {},
  async run(qa) {
    const { page, check, checkpoint } = qa;
    await qa.view('overview');
    await checkpoint('colony-overview');
    await qa.view('orbit');
    await checkpoint('colony-oblique');
    await qa.walk();
    await connect(page);
    const before = await qa.state();
    await page.evaluate(() => {
      window.__controlPad.axes[1] = -1;
    });
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      window.__controlPad.axes[1] = 0;
    });
    const after = await qa.state();
    check(
      'controller-walks',
      Math.hypot(
        after.game.playerPosition.x - before.game.playerPosition.x,
        after.game.playerPosition.z - before.game.playerPosition.z
      ) > 0.1,
      { before: before.game.playerPosition, after: after.game.playerPosition }
    );
    await tap(page, 8);
    check('view-opens-pack', await page.locator('.inventory-panel').isVisible());
    await tap(page, 8);
    check('view-closes-pack', !(await page.locator('.inventory-panel').isVisible()));
    await tap(page, 9);
    await focus(page, '.mission-menu button:has(svg)');
    // Menu is navigable, including its nested settings. Exact control selection
    // is driven by RB, rather than focusing the element from the test.
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Settings'))
        break;
      await tap(page, 5);
    }
    await tap(page, 0);
    check('controller-opens-settings', await page.locator('#settings_page').isVisible());
    await focus(page, 'input[value=balanced]');
    await tap(page, 0);
    check('controller-applies-quality', await page.locator('input[value=balanced]').isChecked());
    await focus(page, 'input[value=low]');
    await tap(page, 0);
    await checkpoint('controller-settings');
    await tap(page, 1);
    await tap(page, 9);
    check('menu-button-closes-mission', !(await page.locator('.mission-menu').isVisible()));
    await tap(page, 12);
    check('controller-opens-construction', await page.getByTestId('world-build-view').isVisible());
    await checkpoint('controller-construction');
    await tap(page, 1);
    // qa.inspect is normal 3D-pin input and is setup for controller inspector browsing.
    await qa.inspect('storage');
    await focus(page, 'button[role=tab]');
    await tap(page, 15);
    check(
      'controller-switches-inspector-task',
      (await page
        .getByTestId('building-inspector')
        .getByRole('tab', { name: 'Inventory', exact: true })
        .getAttribute('aria-selected')) === 'true'
    );
    await checkpoint('controller-inspector');
    // Real construction gesture through the production controller pointer.
    await tap(page, 11);
    const terrain = await page.getByTestId('world-ground').boundingBox();
    if (!terrain) throw Error('Missing construction surface');
    const target = { x: terrain.x + terrain.width * 0.25, y: terrain.y + terrain.height * 0.55 };
    for (let i = 0; i < 50; i++) {
      const box = await page.locator('.gamepad-pointer').boundingBox();
      const dx = target.x - box.x - box.width / 2,
        dy = target.y - box.y - box.height / 2;
      if (Math.hypot(dx, dy) < 4) break;
      await page.evaluate(
        ({ dx, dy }) => {
          window.__controlPad.axes[0] =
            Math.sign(dx) * (0.22 + Math.min(1, Math.abs(dx) / 80) * 0.78);
          window.__controlPad.axes[1] =
            Math.sign(dy) * (0.22 + Math.min(1, Math.abs(dy) / 80) * 0.78);
        },
        { dx, dy }
      );
      await page.waitForTimeout(80);
    }
    await page.evaluate(() => {
      window.__controlPad.axes[0] = 0;
      window.__controlPad.axes[1] = 0;
    });
    const beforeDrag = await qa.state();
    await page.evaluate(() => {
      window.__controlPad.buttons[6].pressed = true;
    });
    await page.waitForTimeout(90);
    await page.evaluate(() => {
      window.__controlPad.axes[0] = 1;
    });
    await page.waitForTimeout(180);
    await page.evaluate(() => {
      window.__controlPad.axes[0] = 0;
      window.__controlPad.buttons[6].pressed = false;
    });
    await page.waitForTimeout(90);
    const afterDrag = await qa.state();
    check(
      'controller-pointer-drags-construction-camera',
      Math.hypot(
        afterDrag.camera.position.x - beforeDrag.camera.position.x,
        afterDrag.camera.position.z - beforeDrag.camera.position.z
      ) > 0.1,
      { before: beforeDrag.camera, after: afterDrag.camera }
    );
    await checkpoint('controller-pointer-drag');
    await tap(page, 1);
    await qa.walk();
    await checkpoint('controller-ground');
    qa.note(
      'Prepared controls fixture; no economy or physical-controller compatibility claim. Browser standard-Gamepad samples exercise the production polling path.'
    );
  },
  async afterReload(qa) {
    await connect(qa.page);
    await tap(qa.page, 8);
    qa.check('pack-opens-after-reload', await qa.page.locator('.inventory-panel').isVisible());
    await tap(qa.page, 8);
    qa.check('pack-closes-after-reload', !(await qa.page.locator('.inventory-panel').isVisible()));
  },
};
