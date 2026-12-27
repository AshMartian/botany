import type { Page } from '@playwright/test';

// Preserve the original world-space test plots when the inspector reserves a viewport strip.
export async function constructionPoint(page: Page, x: number, y: number) {
  const offset = await page.evaluate(() => {
    const camera = window.scene.activeCamera;
    return camera?.name === 'construction-view'
      ? (innerWidth * (1 - camera.viewport.width)) / 2
      : 0;
  });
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
