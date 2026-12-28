import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

test('real touch tool selection preserves belt contents, empty hands and inventory management', async ({
  page,
  context,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  const ids = ['shovel', 'auger', 'scanner', 'pickaxe', 'survey_controller'];
  await page.evaluate(async (ids) => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inventory = stores.get('inventory');
    for (const [index, id] of ids.entries()) {
      await inventory.addItem(inventory.currentPlayerId, inventory.createItemFromId(id));
      await inventory.moveItem(inventory.currentPlayerId, inventory.getItemById(id).stackId, {
        type: 'hotbar',
        index,
      });
    }
    await inventory.equipItem(inventory.currentPlayerId, inventory.getItemById('scanner').stackId);
    const snapshot = () =>
      JSON.stringify(
        inventory.items
          .map((i: any) => ({
            id: i.id,
            stackId: i.stackId,
            quantity: i.quantity,
            position: i.position,
          }))
          .sort((a: any, b: any) => a.stackId.localeCompare(b.stackId))
      );
    w.hotbarCheck = { inventory, stores, snapshot, before: snapshot(), events: [] };
    for (const type of ['pointerdown', 'pointerup', 'click'])
      document.addEventListener(
        type,
        (e: any) =>
          w.hotbarCheck.events.push({ type, target: e.target.tagName, class: e.target.className }),
        true
      );
  }, ids);
  const belt = page.locator('.hotbar-container:not(.inventory-mode)');
  try {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(viewport);
      for (const [step, index] of [0, 2, 1, 0, 4, 3].entries()) {
        const slot = belt.locator(`[data-inventory-index="${index}"]`);
        if (step % 2 === 0) await slot.locator('img').tap();
        else await slot.tap();
        await expect
          .poll(() => page.evaluate(() => (window as any).hotbarCheck.inventory.loadout.hand?.id), {
            timeout: 3000,
          })
          .toBe(ids[index]);
        expect(
          await page.evaluate(() => {
            const h = (window as any).hotbarCheck;
            return h.snapshot() === h.before;
          })
        ).toBe(true);
        await belt.getByRole('button', { name: 'Empty hands (0)', exact: true }).tap();
        await expect
          .poll(() => page.evaluate(() => (window as any).hotbarCheck.inventory.activeHotbarSlot))
          .toBe(-1);
        expect(
          await page.evaluate(() => (window as any).hotbarCheck.inventory.loadout.hand)
        ).toBeUndefined();
      }
      await page.screenshot({
        path: info.outputPath(`belt-${viewport.width}x${viewport.height}.png`),
      });
    }
    const nav = page.getByRole('button', { name: 'Open navigation', exact: true });
    if (await nav.isVisible()) await nav.tap();
    await page.getByRole('button', { name: 'Inventory', exact: true }).tap();
    const pack = page.locator('.inventory-panel');
    await expect(pack).toBeVisible();
    const remove = pack.getByTitle('Remove Survey Shovel from slot', { exact: true });
    await remove.tap();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as any).hotbarCheck.inventory.getItemById('shovel').position.type
        )
      )
      .toBe('inventory');
    // A touch hold/drag inside the inventory still uses the original move API.
    const source = pack.locator('[data-inventory-type="hotbar"][data-inventory-index="1"]');
    const target = pack.locator('[data-inventory-type="inventory"][data-inventory-index="1"]');
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    const a = (await source.boundingBox())!,
      b = (await target.boundingBox())!;
    const from = { x: a.x + a.width / 2, y: a.y + a.height / 2, id: 1 };
    const to = { x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 };
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await page.waitForTimeout(210);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...from, x: from.x + 20 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect
      .poll(() =>
        page.evaluate(() => (window as any).hotbarCheck.inventory.getItemById('auger').position)
      )
      .toEqual({ type: 'inventory', index: 1 });
    await pack.getByRole('button', { name: 'Close inventory', exact: true }).tap();
    await expect(pack).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await info.attach('touch-events-and-inventory', {
      body: JSON.stringify(
        await page.evaluate(() => {
          const h = (window as any).hotbarCheck;
          return {
            active: h.inventory.activeHotbarSlot,
            held: h.inventory.loadout.hand?.id,
            items: h.inventory.items.map((i: any) => ({
              id: i.id,
              position: i.position,
              quantity: i.quantity,
            })),
            events: h.events,
          };
        }),
        null,
        2
      ),
      contentType: 'application/json',
    });
  }
});
