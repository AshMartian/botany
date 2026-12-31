import { expect, test } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';

for (const screen of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'landscape', width: 700, height: 390, touch: true },
]) {
  test(`colony rewards show their review and persist paid XP on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(240_000);
    const context = await browser.newContext({
      viewport: { width: screen.width, height: screen.height },
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage();
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    const before = await page.evaluate(async () => {
      const cp = '/src/stores/colonyStore.ts',
        pp = '/src/stores/productionStore.ts';
      const colony = (await import(cp)).useColonyStore(),
        production = (await import(pp)).useProductionStore();
      production.ready = true;
      await production.transact(({ production }: any) => {
        production.factoryExperienceUnits = 10;
        return '';
      });
      if (!(await colony.edit((d: any) => {
        Object.assign(d.passiveExperience, {
          seconds: 287,
          factoryCursor: 0,
          factoryUnits: 0,
          healthySeconds: 231,
          currentlyWell: false,
        });
      }))) throw Error(colony.message);
      const before = colony.data.xp;
      await colony.tick([], new Map(), 0, 0);
      const saves = '/src/services/GameSaves.ts';
      const { gameSaves, inventorySchema } = await import(saves);
      return {
        before,
        after: colony.data.xp,
        saved: (await gameSaves().database(inventorySchema).readJSON('terraform-colony-v1')).xp,
      };
    });
    expect(before.after).toBe(before.before + 3);
    expect(before.saved).toBe(before.after);
    // Fixture: the review has paid; expose a partially completed new sol.
    await page.evaluate(async () => {
      const cp = '/src/stores/colonyStore.ts';
      const colony = (await import(cp)).useColonyStore();
      if (!(await colony.edit((d: any) => {
        Object.assign(d.passiveExperience, {
          seconds: 231,
          factoryCursor: 10,
          factoryUnits: 10,
          healthySeconds: 231,
          currentlyWell: false,
        });
      }))) throw Error(colony.message);
    });
    if (screen.touch) {
      await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
      await page.getByRole('button', { name: 'Open quest journal', exact: true }).tap();
    } else await page.keyboard.press('KeyJ');
    const journal = page.getByTestId('quest-journal');
    const progressTab = journal.getByRole('button', { name: 'Progress', exact: true });
    if (screen.touch) await progressTab.tap();
    else await progressTab.click();
    if (screen.name === 'landscape') await expect(journal.locator('.expand-journal')).toBeHidden();
    const panel = page.getByTestId('passive-xp');
    await expect(panel).toBeVisible();
    await expect(panel.getByText(/until review/)).toBeVisible();
    await captureUi(page, info, `${screen.name}-rewards-closed.png`);
    await expect(panel.getByText('+3 XP projected')).toBeVisible();
    const details = panel.locator('.details-toggle');
    if (screen.touch) {
      await details.tap();
      await expect(details).toHaveAttribute('aria-expanded', 'true');
    } else {
      const next = journal.getByRole('heading', { name: 'Level rewards' });
      const yBefore = (await next.boundingBox())!.y;
      await details.hover();
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      await expect(panel.getByText(/healthy seconds/)).toBeVisible();
      expect((await next.boundingBox())!.y).toBe(yBefore);
      const how = journal.getByText('How XP works', { exact: false });
      await how.click();
      await expect(how.locator('..')).toHaveAttribute('open', '');
      await how.click();
      await details.click();
      await expect(details).toHaveAttribute('aria-expanded', 'true');
      await details.click();
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      await page.keyboard.press('Space');
      await expect(details).toHaveAttribute('aria-expanded', 'true');
    }
    await expect(panel.getByText(/healthy seconds/)).toBeVisible();
    const fullyVisible = await panel.locator('.breakdown > div').evaluateAll((rows) => {
      const scroll = rows[0].closest('.scroll')!.getBoundingClientRect();
      return rows.every((row) => {
        const r = row.getBoundingClientRect();
        return r.top >= scroll.top && r.bottom <= Math.min(scroll.bottom, innerHeight);
      });
    });
    expect(fullyVisible).toBe(true);
    await captureUi(page, info, `${screen.name}-rewards-details.png`);
    if (screen.touch) await details.tap();
    else await page.keyboard.press('Space');
    await expect(details).toHaveAttribute('aria-expanded', 'false');
    if (screen.touch) await journal.getByRole('button', { name: 'Close quest journal' }).tap();
    else await journal.getByRole('button', { name: 'Close quest journal' }).click();
    await expect(journal).toBeHidden();
    await expect(page.locator('canvas').first()).toBeVisible();
    await context.close();
  });
}
