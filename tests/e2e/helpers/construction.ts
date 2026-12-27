import { expect, type Page } from '@playwright/test';

/** Choose a design through the live marketplace, including cards below the fold. */
export async function chooseStructure(page: Page, id: string) {
  const ui = page.getByTestId('world-build-view');
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  const market = ui.getByTestId('structure-market');
  if (!(await market.isVisible())) {
    const back = ui.getByTestId('back-to-market');
    if (await back.isVisible()) await back.click();
    else await ui.getByRole('button', { name: 'Structures', exact: true }).click();
  }
  const card = market.getByTestId(`blueprint-${id}`);
  await card.scrollIntoViewIfNeeded();
  await card.click();
  await expect(market).toBeHidden();
  await expect(ui.getByTestId('selected-structure')).toHaveAttribute('data-blueprint-id', id);
}

// Preserve the original world-space test plots when the inspector reserves a viewport strip.
export async function constructionPoint(page: Page, x: number, y: number) {
  // The layout changes throughout takeoff. Measure the final viewport before picking.
  await page.locator('[data-testid="world-build-view"][data-camera="drone"]').waitFor();
  const offset = await page
    .getByTestId('world-build-view')
    .evaluate(
      (root) => (innerWidth - parseFloat(root.getAttribute('data-ground-width') || '')) / 2
    );
  return { x: x - offset, y };
}
export async function surfaceClick(page: Page, x: number, y: number) {
  const point = await constructionPoint(page, x, y);
  await page.mouse.click(point.x, point.y);
}
export async function surfaceMove(page: Page, x: number, y: number, options?: { steps: number }) {
  const point = await constructionPoint(page, x, y);
  await page.mouse.move(point.x, point.y, options);
}
