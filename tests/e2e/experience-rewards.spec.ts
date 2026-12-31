import { expect, test } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';

for (const screen of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
]) {
  test(`paid crafting awards each batch and explains XP on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(120000);
    const context = await browser.newContext({
      viewport: { width: screen.width, height: screen.height },
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    const before = await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts',
        mp = '/src/stores/machineStore.ts',
        pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        cp = '/src/stores/colonyStore.ts',
        rp = '/src/models/machines/Production.ts';
      const b = (await import(bp)).useBuildingStore(),
        m = (await import(mp)).useMachineStore(),
        p = (await import(pp)).useProductionStore(),
        pack = (await import(ip)).useInventoryStore();
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [id]);
      await p.load();
      await pack.addItem(pack.currentPlayerId, (await import(rp)).productionItem('iron', 4));
      m.openMachine(id, 'replicator_01');
      return (await import(cp)).useColonyStore().data.xp;
    });
    const inspector = page.getByTestId('building-inspector');
    await expect(inspector).toBeVisible();
    await inspector.getByRole('combobox', { name: 'Building task', exact: true }).click();
    await page.getByRole('option', { name: 'Craft', exact: true }).click();
    const batches = inspector.getByRole('spinbutton', { name: 'Batches', exact: true });
    await batches.fill('2');
    const action = inspector.getByTestId('craft-button-craft_wire');
    const tile = inspector.getByTestId('recipe-card-craft_wire').locator('.recipe-select');
    if (screen.touch) await tile.tap();
    else await tile.hover();
    await expect(action).toBeEnabled();
    if (screen.touch) await action.tap();
    else await action.click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const cp = '/src/stores/colonyStore.ts';
          return (await import(cp)).useColonyStore().data.xp;
        })
      )
      .toBe(before + 2);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const ip = '/src/stores/inventoryStore.ts';
          return (await import(ip)).useInventoryStore().getItemById('wire')?.quantity;
        })
      )
      .toBe(6);
    const flare = page.getByTestId('xp-flare').filter({ hasText: '+2 XP' });
    await expect(flare).toBeVisible();
    await expect
      .poll(() => flare.evaluate((el) => Number(getComputedStyle(el).opacity)), { timeout: 1200 })
      .toBeGreaterThan(0.4);
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const flare = document
              .querySelector('[data-testid="xp-flare"]')!
              .getBoundingClientRect();
            return [...document.querySelectorAll('.game-notices article')].every((node) => {
              const r = node.getBoundingClientRect();
              return (
                flare.right <= r.left ||
                flare.left >= r.right ||
                flare.bottom <= r.top ||
                flare.top >= r.bottom
              );
            });
          }),
        { timeout: 1200 }
      )
      .toBe(true);
    expect(
      await page.getByTestId('reward-flare').evaluate((el) => getComputedStyle(el).pointerEvents)
    ).toBe('none');
    await captureUi(page, info, `${screen.name}-paid-craft.png`);
    await inspector.getByRole('button', { name: 'Close building inspector' }).click();
    await page.keyboard.press('KeyJ');
    const journal = page.getByTestId('quest-journal');
    await journal.getByRole('button', { name: 'Progress', exact: true }).click();
    await journal.getByText('How XP works', { exact: false }).click();
    await expect(journal.getByText(/underground ore earns 2/i)).toBeVisible();
    await expect(journal.getByText(/directional surveys, pipes, conveyors/i)).toBeVisible();
    await captureUi(page, info, `${screen.name}-xp-explanation.png`);
    // Seed the completed milestone; claim it through the actual player interface.
    await page.evaluate(async () => {
      const path = '/src/stores/questStore.ts';
      (await import(path)).useQuestStore().completed.push('borer-kit');
    });
    await journal.getByRole('button', { name: /Achievements/ }).click();
    const milestone = journal.getByRole('button', { name: /Assemble the TBM-1/ });
    await expect(milestone).toContainText('Turn in · +20 XP');
    await milestone.scrollIntoViewIfNeeded();
    await captureUi(page, info, `${screen.name}-optional-reward.png`);
    await milestone.click();
    const submit = journal.getByTestId('quest-submit');
    await expect(submit).toContainText('+20 XP');
    await submit.click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const cp = '/src/stores/colonyStore.ts';
          return (await import(cp)).useColonyStore().data.xp;
        })
      )
      .toBe(before + 22);
    await expect(submit).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });
}
