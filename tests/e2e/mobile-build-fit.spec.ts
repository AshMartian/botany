import { chooseWorldTool } from './helpers/construction';
import { expect, test } from '@playwright/test';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  reducedMotion: 'reduce',
});
test('portrait and landscape keep the placement editor between tools and actions', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  const world = page.getByTestId('world-build-view'),
    market = world.getByTestId('structure-market');
  await market.getByTestId('blueprint-water_extractor_01').tap();
  await market.getByTestId('build-blueprint-water_extractor_01').tap();
  const panel = world.getByTestId('command-panel');
  await expect(world.getByTestId('world-plan')).toBeEnabled();
  const layout = () =>
    world.evaluate((el) => {
      const tools = el.querySelector('.world-toolbar header') as HTMLElement;
      const dock = el.querySelector('.command-panel') as HTMLElement;
      const view = dock.getBoundingClientRect();
      const map = el.querySelector('.ice-key');
      const issues: string[] = [];
      if (
        view.top < tools.getBoundingClientRect().bottom ||
        (map && map.getBoundingClientRect().top < tools.getBoundingClientRect().bottom)
      )
        issues.push('under toolbar');
      if (innerWidth < innerHeight ? view.width < innerWidth - 18 : view.width < innerWidth * 0.4)
        issues.push('narrow');
      if (dock.scrollWidth > dock.clientWidth + 1) issues.push('overflow');
      const buttons = el.querySelectorAll(
        '.world-toolbar button, .ice-key, .dock-bar button, .navigation button, .prompt button, .selected-design button, .construction-actions button, .supply-heading button, .supply-toggle, .command-panel label, .command-panel > .row > button'
      );
      for (const node of buttons) {
        const r = node.getBoundingClientRect();
        if (!r.width) continue;
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (
          !node.contains(hit) ||
          r.width < 43.9 ||
          r.height < 43.9 ||
          r.bottom > innerHeight ||
          r.x < 0 ||
          r.right > innerWidth
        )
          issues.push(
            (node.getAttribute('aria-label') || node.textContent?.trim()) +
              ' ' +
              Math.round(r.width) +
              '×' +
              Math.round(r.height) +
              ' at ' +
              Math.round(r.x) +
              ',' +
              Math.round(r.y)
          );
      }
      const header = dock.querySelector('.design-header')?.getBoundingClientRect();
      const title = dock.querySelector('.selected-design b')?.getBoundingClientRect();
      const prompt = dock.querySelector('.next-step')?.getBoundingClientRect();
      if (!header || !title || !prompt) return ['missing structure header or instruction'];
      if (Math.abs(view.top - header.top) > 2) issues.push('header below content');
      for (const node of dock.querySelectorAll('.design-header button')) {
        const r = node.getBoundingClientRect();
        if (r.width && Math.abs(r.y + r.height / 2 - title.y - title.height / 2) > 2)
          issues.push('controls on a different row from the title');
      }
      if (prompt.height < 10 || prompt.top < header.bottom || prompt.bottom > view.bottom)
        issues.push('instruction must be visible below the header');
      return issues;
    });
  for (const [width, height] of [
    [390, 844],
    [320, 568],
    [375, 667],
    [568, 320],
    [844, 390],
    [906, 568],
    [768, 1024],
  ]) {
    await page.setViewportSize({ width, height });
    await expect.poll(layout, { timeout: 2500 }).toEqual([]);
    const back = panel.getByRole('button', { name: 'Back to marketplace' });
    await expect(back).toHaveCSS('font-size', '0px');
    await expect(back.locator('svg')).toBeVisible();
    if (height < 445 || (height > width && height < 795)) {
      await expect(panel.locator('.mini-bill > span')).toHaveText(['0/3', '0/2']);
      await expect(panel.locator('.mini-bill')).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({ path: info.outputPath('preview' + width + '.png') });
  }
  await panel.getByRole('button', { name: 'Tool information' }).tap();
  await expect(page.locator('.command-tooltip[role="tooltip"]')).toContainText(/blueprint|suppl/i);
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Expand command dock' }).tap();
  await panel.getByRole('button', { name: /^Materials/ }).tap();
  await expect(panel.getByRole('table')).toBeVisible();
  await panel.getByRole('button', { name: 'Collapse command dock' }).tap();
  await panel.getByRole('button', { name: 'Minimize site tools' }).tap();
  await panel.getByRole('button', { name: 'Show site tools' }).tap();
  await expect(world.getByTestId('world-plan')).toBeEnabled();
  await page.setViewportSize({ width: 320, height: 568 });
  await chooseWorldTool(page, 'Terrain', true);
  for (const action of ['Auger', 'Mix concrete']) {
    const control = panel.getByRole('button', { name: new RegExp(action) });
    await expect
      .poll(() =>
        control.evaluate((el) => {
          const button = el.getBoundingClientRect();
          const actions = document.querySelector('.construction-actions')?.getBoundingClientRect();
          return (
            !!actions &&
            button.bottom <= actions.top &&
            el.contains(
              document.elementFromPoint(button.x + button.width / 2, button.y + button.height / 2)
            )
          );
        })
      )
      .toBe(true);
  }
  await page.screenshot({ path: info.outputPath('terrain.png') });
  const polygon = panel.getByRole('button', { name: 'Polygon' });
  await polygon.tap();
  await expect(panel.getByRole('button', { name: 'Close outline' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('drawing.png') });
  expect(errors).toEqual([]);
});
