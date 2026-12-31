import { savedGameRecord } from './helpers/savedGame';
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

async function expandNotices(page: Page) {
  const stack = page.getByTestId('notifications');
  await expect(stack.locator('article')).toHaveCount(1);
  await stack.getByRole('button', { name: 'Show queued notices' }).click();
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
  await page.getByTestId('quest-row-gather').click();
  await page.getByTestId('quest-track').click();
  await page.getByRole('button', { name: 'Close quest journal' }).click();
  const savedTrack = async () => (await savedGameRecord(page, 'terraform-guidance-v1'))?.trackedQuestId;
  await expect.poll(savedTrack).toBe('gather');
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
  await expect.poll(savedTrack).toBeNull();
  await expect(cards).toHaveCount(0);
  await drone.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(drone).toBeHidden();
  await expandNotices(page);
  await expect(cards.filter({ hasText: 'Gather your first feedstock' })).toHaveCount(1);
  await cards
    .filter({ hasText: 'Craft your first shovel' })
    .getByRole('button', { name: /Dismiss/ })
    .click();
  await expect(cards).toHaveCount(1);
  await expect.poll(savedTrack).toBeNull();
  await addNotices(page);
  await expandNotices(page);
  await expect(cards).toHaveCount(3);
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
  const journal = page.getByTestId('quest-journal');
  await expect(journal).toBeHidden();
  await target.click();
  await expect(cards).toHaveCount(0, { timeout: 2000 });
  await expect(journal.getByTestId('quest-row-replicator')).toHaveCount(1);
  await expect(journal.locator('.quest-row').first()).toContainText('Deploy Terr-B');
  await expect(journal.getByTestId('quest-row-gather')).toHaveAttribute('aria-current', 'true');
  await expect(journal.getByTestId('quest-detail').locator('h3')).toContainText(
    'Gather your first feedstock'
  );
  const submit = journal.getByTestId('quest-submit');
  await expect(submit).toBeVisible();
  await submit.click();
  await expect(journal.getByRole('status').first()).toContainText('+2 XP');
  await expect(submit).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(journal).toBeHidden();
  await expect(drone).toBeHidden();
  await addNotices(page);
  await expandNotices(page);
  await expect(cards).toHaveCount(2);
  await cards.last().click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Regolith arrived');
  await expect(journal).toBeHidden();
});

test('simultaneous quests retain their own destinations and wheel and X only dismiss', async ({
  page,
}) => {
  const cards = await start(page);
  await page.evaluate(async () => {
    const path = '/src/stores/questStore.ts';
    (await import(path)).useQuestStore().completed = ['gather', 'replicator', 'power'];
  });
  const journal = page.getByTestId('quest-journal');
  await expandNotices(page);
  await expect(cards).toHaveCount(3);
  // The fourth earned quest takes the first available slot. Don't wait for the shovel to expire.
  await cards
    .filter({ hasText: 'Craft your first shovel' })
    .getByRole('button', { name: /Dismiss/ })
    .click();
  await expect(cards.filter({ hasText: 'Build your first wind generator' })).toHaveCount(1);
  const gather = cards.filter({ hasText: 'Gather your first feedstock' });
  await gather.hover();
  await page.mouse.wheel(-150, 0);
  await expect(gather).toHaveCount(0, { timeout: 2000 });
  await expect(journal).toBeHidden();
  const replicator = cards.filter({ hasText: 'Deploy Terr-B' });
  await replicator.getByRole('button', { name: /Dismiss/ }).click();
  await expect(replicator).toHaveCount(0);
  await expect(journal).toBeHidden();
  await expect(cards).toHaveCount(1);
  await cards.filter({ hasText: 'Build your first wind generator' }).click();
  await expect(journal.getByTestId('quest-row-power')).toHaveAttribute('aria-current', 'true');
  await expect(journal.getByTestId('quest-submit')).toBeVisible();
});

test.describe('Touch notices', () => {
  test.use({ hasTouch: true, viewport: { width: 906, height: 566 } });
  test('level and unlock notices both open Progress on tap while walking', async ({ page }) => {
    const cards = await start(page);
    await page.evaluate(async () => {
      const path = '/src/stores/colonyStore.ts';
      await (await import(path)).useColonyStore().earn(10);
    });
    const journal = page.getByTestId('quest-journal');
    for (const title of ['Level up', 'Unlocked']) {
      const notice = cards.filter({ hasText: title });
      await notice.tap();
      await expect(journal.getByTestId('level-guide')).toContainText('Level 2');
      await expect(journal.getByRole('button', { name: 'Progress', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(notice).toHaveCount(0);
      await journal.getByRole('button', { name: 'Close quest journal' }).tap();
      await expect(journal).toBeHidden();
    }
  });
  test('swiping a quest notice does not open the journal or tap through to the next card', async ({
    page,
    context,
  }) => {
    const cards = await start(page);
    await page.evaluate(async () => {
      const path = '/src/stores/questStore.ts';
      (await import(path)).useQuestStore().completed = ['gather', 'replicator'];
    });
    await expandNotices(page);
    await expect(cards.filter({ hasText: 'Gather your first feedstock' })).toHaveCount(1);
    await expect(cards.filter({ hasText: 'Deploy Terr-B' })).toHaveCount(1);
    await cards
      .filter({ hasText: 'Craft your first shovel' })
      .getByRole('button', { name: /Dismiss/ })
      .tap();
    await expect(cards).toHaveCount(2);
    const bounds = await cards.filter({ hasText: 'Deploy Terr-B' }).boundingBox();
    if (!bounds) throw new Error('Missing replicator notice');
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
    const journal = page.getByTestId('quest-journal');
    await expect(journal).toBeHidden();
    await expect(cards.first()).toContainText('Gather your first feedstock');
    await cards.first().tap();
    await expect(cards).toHaveCount(0, { timeout: 2000 });
    await expect(journal.getByTestId('quest-row-gather')).toHaveAttribute('aria-current', 'true');
    await expect(journal.getByTestId('quest-submit')).toBeVisible();
  });
});

test('a notification replaces a filtered journal and never claims XP on its own', async ({
  page,
}) => {
  const cards = await start(page);
  const journal = page.getByTestId('quest-journal');
  await page.keyboard.press('KeyJ');
  await journal.getByRole('searchbox').fill('replicator');
  await page.evaluate(async () => {
    const path = '/src/stores/questStore.ts';
    (await import(path)).useQuestStore().completed = ['gather', 'power'];
  });
  await expandNotices(page);
  await expect(cards).toHaveCount(2);
  await cards
    .filter({ hasText: 'Gather your first feedstock' })
    .getByRole('button', { name: /Open quest/ })
    .press('Enter');
  await expect(journal.getByRole('searchbox')).toHaveValue('');
  await expect(journal.getByTestId('quest-row-gather')).toHaveAttribute('aria-current', 'true');
  await expect(journal.getByTestId('quest-submit')).toBeVisible();
  await cards.filter({ hasText: 'Build your first wind generator' }).click();
  await expect(journal.getByTestId('quest-row-power')).toHaveAttribute('aria-current', 'true');
  await expect(journal.getByTestId('quest-submit')).toBeVisible();
  await journal.getByRole('button', { name: 'Progress', exact: true }).click();
  await expect(journal.getByTestId('level-guide')).toContainText('0 / 10 XP');
});
