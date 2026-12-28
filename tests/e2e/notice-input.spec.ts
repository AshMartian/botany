import { expect, test, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const cards = page.getByTestId('notifications').locator('article');
  await expect(cards).toHaveCount(0);
  return cards;
}

async function addNotices(page: Page) {
  await page.evaluate(async () => {
    const path = '/src/stores/notificationStore.ts';
    const store = (await import(path)).useNotificationStore();
    store.notify('info', 'Delivery', 'Regolith arrived');
    store.notify('info', 'Construction', 'Solar array ready');
  });
}

test('finishing a tracked quest in drone view clears tracking before turn-in and notices own their input', async ({
  page,
}) => {
  const cards = await start(page);
  await page.getByTestId('tracked-quest').click();
  await page.getByTestId('quest-track').click();
  await page.getByRole('button', { name: 'Close quest journal' }).click();
  const savedTrack = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('terraform-guidance-v1') ?? '{}').trackedQuestId
    );
  expect(await savedTrack()).toBe('gather');
  await page.keyboard.press('KeyN');
  const drone = page.getByTestId('world-build-view');
  await expect(drone).toBeVisible();
  // Let the entry flight finish before measuring gesture-induced movement.
  const altitude = drone.locator('.drone b');
  await expect
    .poll(async () => {
      const height = await altitude.innerText();
      await page.waitForTimeout(350);
      return height === (await altitude.innerText());
    })
    .toBe(true);
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      pp = '/src/stores/playerStore.ts',
      item = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore(),
      player = (await import(pp)).usePlayerStore(),
      { productionItem } = await import(item);
    await inventory.addItem(player.selfPlayerId, productionItem('regolith', 3));
  });
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Gather your first feedstock');
  await expect.poll(savedTrack).toBeNull();
  await addNotices(page);
  await expect(cards).toHaveCount(3);
  const initial = await altitude.innerText();
  const target = cards.last();
  await target.hover();
  await page.mouse.wheel(0, 140);
  // Wait for wheel delivery and a render before testing the horizontal gesture.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  await expect(cards).toHaveCount(3);
  await page.mouse.wheel(150, 5);
  await expect(cards).toHaveCount(2, { timeout: 2000 });
  await expect(target).toContainText('Regolith arrived');
  const bounds = await target.boundingBox();
  if (!bounds) throw new Error('Missing delivery notice');
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y + 3, { steps: 6 });
  await page.mouse.up();
  await expect(cards).toHaveCount(1, { timeout: 2000 });
  await expect(target).toContainText('Gather your first feedstock');
  await target.click();
  await expect(cards).toHaveCount(0, { timeout: 2000 });
  await expect(altitude).toHaveText(initial);
  await expect(drone).toBeVisible();
});

test.describe('Touch notices', () => {
  test.use({ hasTouch: true, viewport: { width: 906, height: 566 } });
  test('swiping a notice does not tap through to the next card', async ({ page, context }) => {
    const cards = await start(page);
    await addNotices(page);
    await expect(cards).toHaveCount(2);
    const bounds = await cards.last().boundingBox();
    if (!bounds) throw new Error('Missing construction notice');
    const cdp = await context.newCDPSession(page);
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const dx of [20, 50, 90, 120]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + dx, y: y + 1 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(cards).toHaveCount(1, { timeout: 2000 });
    await expect(cards.first()).toContainText('Regolith arrived');
    await cards.first().tap();
    await expect(cards).toHaveCount(0, { timeout: 2000 });
  });
});
