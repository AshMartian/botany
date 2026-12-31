import { test, expect } from '@playwright/test';
test('XP strip, turn-in, progression and responsive quest groups', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const c = '/src/stores/colonyStore.ts',
      q = '/src/stores/questStore.ts';
    await (await import(c)).useColonyStore().earn(9);
    (await import(q)).useQuestStore().completed = ['gather'];
  });
  const bar = page.getByTestId('xp-bar'),
    journal = page.getByTestId('quest-journal');
  await expect(page.getByRole('button', { name: 'Open quest journal', exact: true })).toHaveCount(1);
  await expect(bar.locator('i')).toHaveCount(10);
  await bar.hover();
  await expect(bar.getByRole('tooltip')).toContainText('9 / 10 XP');
  await page.screenshot({ path: info.outputPath('hud.png') });
  await bar.click();
  await expect(page.getByTestId('level-guide')).toBeVisible();
  await journal.getByRole('button', { name: /Achievements/ }).click();
  await journal.getByRole('button', { name: /Gather your first/ }).click();
  await journal.getByTestId('quest-submit').click();
  await expect(journal.getByRole('status').first()).toContainText('+2 XP');
  await expect(journal.getByTestId('quest-submit')).toHaveCount(0);
  await expect(journal.locator('.quest-row').first()).toContainText('Deploy Terr-B');
  await journal.getByRole('button', { name: 'Close quest journal' }).click();
  await page.keyboard.press('KeyJ');
  await expect(journal.getByTestId('quest-row-replicator')).toHaveAttribute('aria-current', 'true');
  await journal.getByTestId('quest-row-power').click();
  await journal.getByTestId('quest-track').click();
  await journal.getByTestId('quest-row-gather').click();
  await journal.getByRole('button', { name: 'Close quest journal' }).click();
  await page.keyboard.press('KeyJ');
  await expect(journal.getByTestId('quest-row-power')).toHaveAttribute('aria-current', 'true');
  await journal.getByTestId('quest-track').click();
  await journal.getByTestId('quest-row-replicator').click();
  await expect(journal.getByRole('button', { name: 'Open build menu' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('journal.png') });
  await journal.getByRole('button', { name: 'Progress', exact: true }).click();
  await expect(page.getByTestId('level-guide')).toContainText('1 / 12 XP');
  await page.screenshot({ path: info.outputPath('progress.png') });
  for (const [width, height] of [
    [906, 566],
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await journal.getByRole('button', { name: 'Quests', exact: true }).click();
    await expect(journal.getByRole('button', { name: 'Open build menu' })).toBeInViewport();
    if (width < 700)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const notifications = document.querySelector('.game-notices');
            const sheet = document.querySelector('.quest-journal-dialog');
            return (
              !!sheet &&
              !!notifications &&
              (!notifications.children.length ||
                notifications.getBoundingClientRect().bottom <=
                  sheet.getBoundingClientRect().top + 1)
            );
          })
        )
        .toBe(true);
    await page.screenshot({ path: info.outputPath('details-' + width + '.png') });
    if (width < 700) await journal.getByRole('button', { name: '← Browse all quests' }).click();
    await expect(journal.getByTestId('quest-row-replicator')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('list-' + width + '.png') });
    await journal.getByRole('button', { name: 'Progress', exact: true }).click();
    await expect(journal.getByTestId('level-guide')).toBeVisible();
    expect(await journal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test('notices stay clear of the hotbar and drone controls and expire independently', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1080, height: 720 });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const stack = page.getByTestId('notifications');
  await expect(stack.locator('article')).toHaveCount(0);
  await page.evaluate(async () => {
    const q = '/src/stores/questStore.ts';
    // Gathering feedstock also completes the shovel quest, so seed just two independent notices.
    (await import(q)).useQuestStore().completed = ['starter-shovel', 'recycling'];
  });
  await expect(stack.locator('article')).toHaveCount(1);
  await stack.getByRole('button', { name: 'Show queued notices' }).click();
  await expect(stack.locator('article')).toHaveCount(2);
  async function clearOf(selector: string) {
    await expect(page.locator(selector).first()).toBeVisible();
    await expect
      .poll(() =>
        stack.evaluate((s, selector) => {
          const rect = s.getBoundingClientRect();
          return (
            rect.top >= 0 &&
            rect.bottom <= innerHeight + 1 &&
            Array.from(document.querySelectorAll(selector)).every((node) => {
              const r = node.getBoundingClientRect();
              return (
                !r.width ||
                rect.right <= r.left ||
                rect.left >= r.right ||
                rect.bottom - 14 <= r.top ||
                rect.top >= r.bottom
              );
            })
          );
        }, selector)
      )
      .toBe(true);
  }
  await clearOf('.hotbar-container:not(.inventory-mode)');
  await stack.getByRole('button', { name: 'Dismiss Quest complete' }).click();
  await expect(stack.locator('article')).toHaveCount(1);
  await page.keyboard.press('KeyN');
  await expect(page.getByTestId('world-build-view')).toBeVisible();
  await page.evaluate(async () => {
    const c = '/src/stores/colonyStore.ts';
    await (await import(c)).useColonyStore().earn(10);
  });
  await expect(stack.locator('article')).toHaveCount(0);
  await expect(page.getByTestId('xp-flare')).toHaveCount(0);
  await clearOf('.world .navigation');
  await page.screenshot({ path: info.outputPath('drone.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await clearOf('.world .navigation');
  await page.screenshot({ path: info.outputPath('drone-mobile.png') });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.setViewportSize({ width: 1080, height: 720 });
  await stack.getByRole('button', { name: 'Show queued notices' }).click();
  await expect(stack).toContainText('Level 2');
  await expect(stack).toContainText('Unlocked');
  await page.screenshot({ path: info.outputPath('notices.png') });
  await expect(stack.locator('article')).toHaveCount(0, { timeout: 13000 });
});
