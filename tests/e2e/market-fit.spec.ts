import { expect, test } from '@playwright/test';
import { fundDesign } from './helpers/construction';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  reducedMotion: 'reduce',
});
test('portrait Structures keeps the catalog, exact shortages and site actions clear of the toolbar', async ({
  page,
}, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await fundDesign(page, 'storage_depot_01');
  await page.getByRole('button', { name: 'Build', exact: true }).tap();
  const market = page.getByTestId('structure-market');
  const sheet = market.getByTestId('blueprint-cost');
  const search = market.getByRole('searchbox');
  const materials = sheet.locator('.cost-strip');
  for (const [width, height] of [
    [390, 844],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await search.fill('Industrial Factory');
    await search.blur();
    await expect(sheet).toHaveAttribute('data-blueprint-id', 'industrial_factory_01');
    await expect(materials).toContainText('Need');
    // The funded depot contributes two Iron and two Regolith to the pack.
    await expect(materials.locator('span')).toHaveText(['13', '16', '8', '3']);
    await expect(sheet.getByTestId('plan-blueprint')).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        market.evaluate((el) => {
          const frame = el.getBoundingClientRect();
          const toolbar = document.querySelector('.world-toolbar header')?.getBoundingClientRect();
          const rack = el.querySelector('.rack');
          const cost = el.querySelector('.quote');
          return (
            !!toolbar &&
            !!rack &&
            !!cost &&
            frame.top >= toolbar.bottom &&
            rack.clientHeight > frame.height * 0.5 &&
            cost.scrollHeight <= cost.clientHeight + 1 &&
            cost.scrollWidth <= cost.clientWidth + 1
          );
        })
      )
      .toBe(true);
    await sheet.getByTestId('plan-blueprint').tap({ trial: true });
    await page.screenshot({ path: info.outputPath('market-portrait-' + width + '.png') });
    await sheet.getByRole('button', { name: 'Show building details' }).tap();
    await sheet.getByRole('button', { name: 'How to supply' }).tap();
    await expect(sheet.getByLabel('Supply steps')).toBeVisible();
    await sheet.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await sheet.getByTestId('plan-blueprint').tap({ trial: true });
    await sheet.getByRole('button', { name: 'Back to structures' }).tap();
    await expect(materials).toBeInViewport({ ratio: 1 });
    await search.fill('Storage Zone');
    await search.blur();
    await expect(materials).toContainText('Cost');
    await sheet.getByTestId('preview-blueprint').tap({ trial: true });
  }
});
