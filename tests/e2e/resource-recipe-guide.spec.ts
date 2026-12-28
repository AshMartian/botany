import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
test('ingredient steps remain in the same dialog with native controls, readable quantities and preserved Back context', async ({
  page,
}, info) => {
  await page.goto('/tests/fixtures/resource-recipe-guide.html');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.getByRole('spinbutton', { name: 'Craft batches' }).fill('3');
  const observations: unknown[] = [];
  async function action(name: string) {
    const button = page.getByRole('button', { name, exact: true });
    await button.scrollIntoViewIfNeeded();
    const r = await button.boundingBox();
    expect(r).toBeTruthy();
    expect(r!.width).toBeGreaterThanOrEqual(44);
    expect(r!.height).toBeGreaterThanOrEqual(44);
    const viewport = page.viewportSize()!;
    expect(r!.x).toBeGreaterThanOrEqual(0);
    expect(r!.y).toBeGreaterThanOrEqual(0);
    expect(r!.x + r!.width).toBeLessThanOrEqual(viewport.width);
    expect(r!.y + r!.height).toBeLessThanOrEqual(viewport.height);
    expect(
      await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
    ).toBe(true);
    observations.push({ name, ...r });
    if (info.project.use.hasTouch) await button.tap();
    else await button.click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
  }
  await action('How to make Silicon Wafer');
  await expect(page.getByRole('heading', { name: 'Silicon Wafer', exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Ingredient batches' })).toHaveValue('3');
  await action('How to make Silicon');
  await action('Refine Silica Ore');
  await page.screenshot({ path: info.outputPath('silicon-prerequisites.png'), fullPage: true });
  await action('How to make Silica Ore');
  await expect(page.getByText(/Survey from Terr-A within 48 m/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('raw-resource-advice.png'), fullPage: true });
  await action('Back to Silicon');
  await action('Back to Silicon Wafer');
  await action('Back to Photovoltaic Cell');
  await expect(page.getByRole('spinbutton', { name: 'Craft batches' })).toHaveValue('3');
  writeFileSync(info.outputPath('controls.json'), JSON.stringify(observations, null, 2));
});
