import { test, expect } from '@playwright/test';
test('drag stacks between pack and hotbar, put away a tool, and orbit the portrait', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    (window as any).inv = inv;
    for (const [id, n] of [
      ['iron', 4],
      ['silicon', 4],
      ['pickaxe', 1],
    ] as const)
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id, n));
  });
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyI');
  const pack = page.locator('.inventory-panel');
  await expect(pack).toBeVisible();
  const slot = (type: string, index: number) =>
    pack.locator(`[data-inventory-type="${type}"][data-inventory-index="${index}"]`);
  const drag = async (from: any, to: any) => {
    const a = await from.boundingBox(),
      b = await to.boundingBox();
    if (!a || !b) throw Error('Missing drag surface');
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
    await page.mouse.up();
  };
  await drag(slot('inventory', 0).locator('img'), slot('inventory', 5));
  await expect(slot('inventory', 5).locator('img')).toHaveAttribute('alt', 'Iron');
  await drag(slot('inventory', 5).locator('img'), slot('hotbar', 2));
  await expect(slot('hotbar', 2).locator('img')).toHaveAttribute('alt', 'Iron');
  await drag(slot('hotbar', 2).locator('img'), slot('inventory', 1));
  await expect(slot('inventory', 1).locator('img')).toHaveAttribute('alt', 'Iron');
  await expect(slot('hotbar', 2).locator('img')).toHaveAttribute('alt', 'Silicon');
  await slot('inventory', 2).locator('img').click();
  await pack.locator('.gear-action button').click();
  await expect(pack.getByRole('button', { name: 'Unequip Pickaxe' })).toBeVisible();
  await pack.getByRole('button', { name: 'Unequip Pickaxe' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).inv.loadout.hand?.id ?? null))
    .toBe(null);
  await pack.getByRole('button', { name: 'Empty hands (0)' }).click();
  const portrait = pack.getByLabel('Terr-A equipment preview');
  const pixels = () =>
    portrait.evaluate((c: any) =>
      Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data as Uint8ClampedArray)
        .filter((_, i) => i % 83 === 0)
        .join(',')
    );
  await expect.poll(pixels).not.toBe('');
  const before = await pixels();
  await page.mouse.move(30, 30);
  await page.waitForTimeout(120);
  const lookingLeft = await pixels();
  await page.mouse.move(1250, 500);
  await expect.poll(pixels).not.toBe(lookingLeft);
  const c = await portrait.boundingBox();
  if (!c) throw Error('Missing portrait');
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width * 0.9, c.y + c.height / 2, { steps: 10 });
  await page.mouse.up();
  await portrait.click();
  await expect.poll(pixels).not.toBe(before);
  await page.screenshot({ path: info.outputPath('inventory.png') });
  await pack.getByRole('button', { name: 'Close inventory' }).click();
  await page.keyboard.press('Digit1');
  await page.keyboard.press('Digit0');
  await expect.poll(() => page.evaluate(() => (window as any).inv.activeHotbarSlot)).toBe(-1);
  expect(errors).toEqual([]);
});

test.describe('touch inventory', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } });
  test('hold and drag an item onto a hotbar slot', async ({ page, context }, info) => {
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().tap();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      const inv = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 3));
      inv.toggleInventory();
    });
    const panel = page.locator('.inventory-panel');
    const source = await panel
      .locator('[data-inventory-type=inventory][data-inventory-index="0"]')
      .boundingBox();
    const dest = await panel
      .locator('[data-inventory-type=hotbar][data-inventory-index="1"]')
      .boundingBox();
    if (!source || !dest) throw Error('Missing slots');
    const cdp = await context.newCDPSession(page);
    const x = source.x + source.width / 2,
      y = source.y + source.height / 2;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, id: 1 }],
    });
    await page.waitForTimeout(230);
    for (let t = 1; t <= 10; t++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: x + ((dest.x + dest.width / 2 - x) * t) / 10,
            y: y + ((dest.y + dest.height / 2 - y) * t) / 10,
            id: 1,
          },
        ],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(
      panel.locator('[data-inventory-type=hotbar][data-inventory-index="1"] img')
    ).toHaveAttribute('alt', 'Iron');
    await expect(
      panel.locator('[data-inventory-type=inventory][data-inventory-index="0"] img')
    ).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('touch-inventory.png') });
  });
});
