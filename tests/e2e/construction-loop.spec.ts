import { startOnLevelPlot } from './helpers/construction';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';

async function enter(page: Page, touch = false) {
  await page.locator('.play .button').first()[touch ? 'tap' : 'click']();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
}

async function state(page: Page) {
  return page.evaluate(() => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const items = stores.get('inventory').items;
    const amount = (id: string) =>
      items.filter((i: any) => i.id === id).reduce((sum: number, i: any) => sum + i.quantity, 0);
    const b = stores.get('building');
    return {
      stock: amount('regolith'),
      kits: amount('replicator_kit'),
      sites: b.placedBuildings.map((s: any) => ({
        id: s.id,
        // Loading recenters the local scene on the suit after footprint clearance.
        // Persisted planet coordinates must stay identical through Move, Undo and reload.
        x: +s.globalPosition.x.toFixed(6),
        z: +s.globalPosition.z.toFixed(6),
        rotation: s.rotation,
      })),
      plans: Object.keys(stores.get('production').data.worksites ?? {}),
    };
  });
}

test('correct, repeat and use a paid Replicator without losing the site or inventory', async ({
  page,
  hasTouch,
}, info) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await startOnLevelPlot(page);
  await page.goto('/?quality=low');
  await enter(page, hasTouch);
  // Seed starting materials only. Placement, correction and production use the visible controls.
  await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 9));
  });
  const byId = (id: string) => page.getByTestId(id);
  const world = byId('world-build-view');
  const action = (name: string) => world.getByRole('button', { name, exact: true });
  const hit = async (loc: Locator) => {
    await loc[hasTouch ? 'tap' : 'click']();
  };
  const pick = async () => {
    if (hasTouch) await page.touchscreen.tap(93, 311);
    else await page.mouse.click(285, 348);
  };
  const counter = await countUiClicks(page, hasTouch);
  const build = byId('world-place'),
    receipt = byId('site-receipt'),
    repeat = byId('place-another');
  const undo = byId('construction-undo'),
    redo = byId('construction-redo'),
    move = byId('move-structure');
  const angle = page.getByRole('spinbutton', { name: 'Building angle in degrees' });
  let navigationTaps = 0;
  if (hasTouch) {
    const navigation = page.getByRole('button', { name: 'Open navigation', exact: true });
    if (await navigation.isVisible()) {
      await hit(navigation);
      navigationTaps++;
    }
    await hit(page.getByRole('button', { name: 'Open construction', exact: true }));
  } else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('b');
  }
  const tile = byId('blueprint-replicator_01');
  if (hasTouch) await hit(tile);
  else await tile.hover();
  await hit(byId('build-blueprint-replicator_01'));
  await expect(build).toBeEnabled();
  await captureUi(page, info, 'preview.png');
  await hit(build);
  await expect(receipt).toBeVisible();
  expect(await counter.count()).toBe((hasTouch ? 4 : 2) + navigationTaps);
  const first = await state(page);
  expect(first.stock).toBe(6);
  expect(first.sites).toHaveLength(1);
  await captureUi(page, info, 'first.png');
  await hit(undo);
  await expect.poll(() => state(page)).toMatchObject({ sites: [], stock: 9 });
  await hit(redo);
  await expect.poll(() => state(page)).toEqual(first);
  await hit(move);
  if (hasTouch) {
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 150, y: 300 }],
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 93, y: 311 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await session.detach();
    await expect(action('Cancel move')).toBeVisible();
    await expect(build).toBeDisabled();
    await pick();
    await expect(build).toBeEnabled();
    await expect(action('Cancel move')).toBeVisible();
  }
  await hit(action('Cancel move'));
  await expect(receipt).toBeVisible();
  expect(await state(page)).toEqual(first);
  await hit(action('Pan'));
  const beforeMove = await counter.count();
  await hit(move);
  await pick();
  await expect(build).toBeEnabled();
  await captureUi(page, info, 'destination.png');
  await hit(build);
  await expect(receipt).toBeVisible();
  expect(await counter.count()).toBe(beforeMove + 3);
  await expect(action('Pan')).toHaveAttribute('aria-pressed', 'true');
  await hit(action('Pan'));
  const moved = await state(page);
  expect(moved.stock).toBe(5);
  expect(moved.sites[0].id).toBe(first.sites[0].id);
  expect(moved.sites[0].x).not.toEqual(first.sites[0].x);
  await captureUi(page, info, 'moved.png');
  const pin = world.locator('[data-pin="' + first.sites[0].id + '"]');
  const recipe = world.getByRole('combobox', { name: 'Automatic recipe' });
  await pin.focus();
  await hit(pin);
  await expect(recipe).toHaveAttribute('aria-expanded', 'false');
  await hit(world.getByRole('tab', { name: 'Manage', exact: true }));
  await expect(move).toBeVisible();
  await captureUi(page, info, 'inspect-manage-actions.png');
  await hit(move);
  await hit(action('Cancel move'));
  await expect(world.getByTestId('building-inspector')).toBeVisible();
  await expect(world.getByRole('tab', { name: 'Manage', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  expect(await state(page)).toEqual(moved);
  await captureUi(page, info, 'inspect-manage-cancel.png');
  await hit(world.getByRole('tab', { name: 'Operate', exact: true }));
  const beforeManageMove = await counter.count();
  await hit(world.getByRole('tab', { name: 'Manage', exact: true }));
  await hit(move);
  if (hasTouch) await page.touchscreen.tap(180, 310);
  else await page.mouse.click(360, 348);
  await expect(build).toBeEnabled();
  await hit(build);
  await expect(receipt).toBeVisible();
  expect(await counter.count()).toBe(beforeManageMove + 4);
  const corrected = await state(page);
  expect(corrected.stock).toBe(moved.stock - 1);
  expect(corrected.sites[0].id).toBe(first.sites[0].id);
  await hit(undo);
  await expect.poll(() => state(page)).toEqual(moved);
  if (hasTouch) await hit(undo);
  else {
    // Undo returns to the site receipt. Reopen the processor before testing key ownership.
    await hit(action('Inspect'));
    if (!(await recipe.isVisible())) await hit(world.getByRole('tab', { name: 'Operate', exact: true }));
    await recipe.click();
    await expect(recipe).toHaveAttribute('aria-expanded', 'true');
    const prevented = await recipe.evaluate((control) => {
      const event = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true });
      control.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
    expect(await state(page)).toEqual(moved);
    await page.keyboard.press('Escape');
    await undo.focus();
    await page.keyboard.press('Control+z');
  }
  await expect.poll(() => state(page)).toEqual(first);
  await expect(redo).toBeEnabled();
  if (hasTouch) await hit(redo);
  else await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => state(page)).toEqual(moved);
  await hit(undo);
  await expect.poll(() => state(page)).toEqual(first);
  await hit(repeat);
  await expect(build).toBeEnabled();
  await hit(action('Rotate right'));
  await expect(angle).toHaveValue('15');
  await hit(undo);
  await expect(angle).toHaveValue('0');
  await hit(redo);
  await expect(angle).toHaveValue('15');
  await captureUi(page, info, 'repeat.png');
  await hit(build);
  await expect(receipt).toBeVisible();
  await expect(redo).toBeDisabled();
  const pair = await state(page);
  expect(pair.sites).toHaveLength(2);
  expect(pair.stock).toBe(3);
  const beforeOutput = await counter.count();
  await hit(action('Queue 1 batch'));
  await hit(action('Load 3 Regolith'));
  const take = action('Take 1 Replicator Kit to pack');
  await expect(take).toBeVisible({ timeout: 60000 });
  await captureUi(page, info, 'output.png');
  await hit(take);
  await expect.poll(() => state(page)).toMatchObject({ kits: 1, stock: 0, sites: pair.sites });
  expect(await counter.count()).toBe(beforeOutput + 3);
  await hit(undo);
  await expect(world.getByText(/Production or service started/).first()).toBeVisible();
  await captureUi(page, info, 'guard.png');
  await expect(repeat).toHaveText('Place kit');
  const beforeKit = await counter.count();
  await hit(repeat);
  await expect(angle).toHaveValue('15');
  await expect(build).toBeEnabled();
  await hit(build);
  await expect(receipt).toBeVisible();
  expect(await counter.count()).toBe(beforeKit + 2);
  const triple = await state(page);
  expect(triple.sites).toHaveLength(3);
  expect(triple).toMatchObject({ kits: 0, stock: 0 });
  await pin.focus();
  await hit(pin);
  await hit(world.getByRole('tab', { name: 'Operate', exact: true }));
  await expect(recipe).toHaveAttribute('aria-expanded', 'false');
  await expect(world.locator('.undo-target')).toContainText('Terr-B-003');
  await captureUi(page, info, 'history-target.png');
  await hit(recipe);
  await expect(recipe).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(recipe).toHaveAttribute('aria-expanded', 'false');
  await hit(undo);
  await expect.poll(() => state(page)).toMatchObject({ kits: 1, stock: 0, sites: pair.sites });
  await hit(redo);
  await expect.poll(() => state(page)).toEqual(triple);
  if (hasTouch) {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport);
      if (viewport.height > 450) {
        await pin.focus();
        await hit(pin);
        await expect(world.locator('.undo-target')).toContainText('Terr-B-003');
      }
      const toolbar = world.locator('.primary-toolbar');
      const measure = () =>
        toolbar.evaluate((node) => {
          const r = node.getBoundingClientRect();
          const commandTops = Array.from(
            node.querySelectorAll(':scope > button, :scope > .world-tools > button')
          ).map((button) => button.getBoundingClientRect().top);
          const commandWidths = Array.from(
            node.querySelectorAll(':scope > button, :scope > .world-tools > button')
          ).map((button) => button.getBoundingClientRect().width);
          return {
            left: r.left,
            right: r.right,
            bottom: r.bottom,
            height: r.height,
            commandTops,
            commandWidths,
            overflow: node.scrollWidth - node.clientWidth,
          };
        });
      await expect
        .poll(async () => {
          const box = await measure();
          return Math.max(...box.commandTops) - Math.min(...box.commandTops);
        })
        .toBeLessThan(1);
      if (viewport.height > 450) {
        await expect
          .poll(async () => {
            const box = await measure();
            const inspector = await world.getByTestId('building-inspector').boundingBox();
            return !!inspector && box.bottom <= inspector.y;
          })
          .toBe(true);
      }
      const geometry = await measure();
      expect(geometry.commandTops).toHaveLength(6);
      expect(Math.min(...geometry.commandWidths)).toBeGreaterThanOrEqual(44);
      expect(geometry.height).toBeLessThanOrEqual(90);
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(viewport.width);
      expect(geometry.overflow).toBeLessThan(2);
      await captureUi(page, info, `${viewport.width}-history.png`);
      if (viewport.height > 450) {
        await hit(world.getByRole('button', { name: /^Site tools/ }));
        await page.keyboard.press('Tab');
        await expect(world.getByRole('menu', { name: 'Site tools', exact: true })).toHaveCount(0);
        await expect(action('Done')).toBeFocused();
      }
      if (viewport.height < 450) {
        await hit(byId('open-inspector'));
        await hit(world.getByRole('button', { name: 'Close building inspector', exact: true }));
      }
      await hit(undo);
      await expect.poll(() => state(page)).toMatchObject({ kits: 1, stock: 0, sites: pair.sites });
      await hit(redo);
      await expect.poll(() => state(page)).toEqual(triple);
    }
  }
  await hit(action('Done'));
  await counter.stop();
  await page.reload();
  await enter(page, hasTouch);
  await expect.poll(() => state(page)).toEqual(triple);
  expect(errors).toEqual([]);
});
