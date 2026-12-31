import { test, expect } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';
import { writeFileSync } from 'node:fs';
test('grid and anchored popover retain geometry, scrolling, Escape and focus', async ({
  page,
}, info) => {
  await page.goto('/tests/fixtures/catalog-primitives.html');
  const tiles = page.locator('[data-catalog-tile]');
  await expect(tiles).toHaveCount(12);
  if (page.viewportSize()!.width === 320) {
    const widths = await tiles.evaluateAll((els) =>
      els.slice(0, 3).map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width };
      })
    );
    expect(new Set(widths.map((r) => r.y)).size).toBe(1);
    for (const r of widths) {
      expect(r.w).toBeGreaterThanOrEqual(90);
      expect(r.w).toBeLessThanOrEqual(100);
    }
  }
  const records: any[] = [];
  async function geometry(label: string) {
    const panel = page.getByRole('dialog', { name: 'Catalog details' });
    await expect(panel).toBeVisible();
    const box = await panel.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(8);
    expect(box!.y).toBeGreaterThanOrEqual(8);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width - 8 + 0.01);
    expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height - 8 + 0.01);
    const close = panel.getByRole('button', { name: 'Close Catalog details' }),
      r = await close.boundingBox();
    expect(r!.width).toBeGreaterThanOrEqual(44);
    expect(r!.height).toBeGreaterThanOrEqual(44);
    expect(await close.locator('svg').evaluate((el) => el.getBoundingClientRect().width)).toBe(16);
    records.push({ label, ...box, placement: await panel.getAttribute('data-placement') });
    return panel;
  }
  for (const corner of ['tl', 'tr', 'bl', 'br']) {
    await page.locator('.' + corner).click();
    const popup = await geometry(corner);
    await page.keyboard.press('ArrowDown');
    await expect(popup.getByRole('button', { name: 'Close Catalog details' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('.' + corner)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.' + corner)).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.locator('.center').evaluate((el) => ((el as HTMLElement).style.zIndex = '2'));
  await page.getByRole('button', { name: 'Tall details' }).click();
  const panel = await geometry('Tall');
  const a = await page.getByRole('button', { name: 'Tall details' }).boundingBox(),
    pbox = await panel.boundingBox();
  if (!a || !pbox) throw Error('Missing anchor or panel bounds');
  const overlap =
    Math.max(0, Math.min(a.x + a.width, pbox.x + pbox.width) - Math.max(a.x, pbox.x)) *
    Math.max(0, Math.min(a.y + a.height, pbox.y + pbox.height) - Math.max(a.y, pbox.y));
  expect(overlap, 'popover must leave midviewport anchor/action uncovered').toBe(0);
  const body = panel.locator('.catalog-popover-body');
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  if (page.viewportSize()!.width === 1280)
    expect(await panel.getAttribute('data-placement')).toBe('right');
  await panel.getByRole('button', { name: 'Craft selected' }).scrollIntoViewIfNeeded();
  await expect(panel.getByRole('button', { name: 'Close Catalog details' })).toBeInViewport();
  await geometry('Tall body scrolled');
  await page.screenshot({ path: info.outputPath('popover.png') });
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => (window as any).catalogFixture.parentEscapes)).toBe(0);
  // Reposition follows actual nested page scroll, not an initial fixed pixel snapshot.
  await tiles.nth(3).click();
  const before = await geometry('before scroll');
  const old = (await before.boundingBox())!.y;
  await page.evaluate(() => window.scrollBy(0, 40));
  await expect.poll(async () => (await page.getByRole('dialog').boundingBox())!.y).not.toBe(old);
  await geometry('after scroll');
  await page.setViewportSize({ width: 320, height: 390 });
  await expect
    .poll(async () => {
      const bounds = await page.getByRole('dialog').boundingBox();
      return !!bounds && bounds.width <= 304 && bounds.y + bounds.height <= 382.01;
    })
    .toBe(true);
  await geometry('after live resize');
  writeFileSync(info.outputPath('geometry.json'), JSON.stringify(records, null, 2));
});

test('shared crafting tile selection reveals information while leaving the paid action uncovered', async ({
  page,
}, info) => {
  await page.goto('/tests/fixtures/craft-catalog.html');
  const tile = page.getByTestId('recipe-card-craft_wire'),
    select = tile.getByRole('button', { name: 'Craft Wire details' });
  await expect(select).toBeVisible();
  await select.scrollIntoViewIfNeeded();
  if (info.project.use.hasTouch) await select.tap();
  else await select.click();
  const popup = page.getByRole('dialog', { name: 'Craft Wire' }),
    action = page.getByTestId('craft-button-craft_wire');
  await expect(popup).toBeVisible();
  await expect(action).toBeEnabled();
  const box = await popup.boundingBox(),
    a = await select.boundingBox(),
    button = await action.boundingBox();
  if (!box || !a || !button) throw Error('Missing craft presentation bounds');
  expect(
    Math.max(0, Math.min(box.x + box.width, a.x + a.width) - Math.max(box.x, a.x)) *
      Math.max(0, Math.min(box.y + box.height, a.y + a.height) - Math.max(box.y, a.y))
  ).toBe(0);
  const art = await tile.locator('.recipe-visual').boundingBox();
  expect(button.y).toBeGreaterThanOrEqual(art!.y + art!.height);
  expect(button.width).toBeGreaterThanOrEqual(44);
  expect(button.height).toBeGreaterThanOrEqual(44);
  expect(
    await action.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!hit && (hit === el || el.contains(hit));
    })
  ).toBe(true);
  expect(await action.evaluate((el) => el.parentElement?.tagName)).toBe('ARTICLE');
  await expect(page.getByRole('button', { name: /portable kits/i })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /storage/i })).toHaveCount(0);
  const unavailable = page.getByTestId('recipe-card-assemble_field_auger');
  await expect(unavailable.getByTestId('craft-button-assemble_field_auger')).toBeDisabled();
  expect(
    await unavailable.locator('.recipe-select').evaluate((el) => getComputedStyle(el).filter)
  ).toBe('saturate(0)');
  if (page.viewportSize()!.width >= 800) {
    await expect(popup).toHaveAttribute('data-placement', 'dock-left');
    const owner = await page.locator('.building-inspector').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(owner!.x - 8 + 0.1);
    if (!info.project.use.hasTouch) {
      const shovel = page.getByTestId('recipe-card-craft_shovel');
      const shovelAction = page.getByTestId('craft-button-craft_shovel');
      await expect(shovelAction).toBeEnabled();
      await shovel.locator('.caption').hover();
      await expect(popup).toBeVisible();
      await expect(shovelAction).toBeHidden();
      await captureUi(page, info, 'pinned-crossing.png');
      await shovel.locator('.caption').click();
      await expect(shovelAction).toBeVisible();
      await expect(action).toBeHidden();
      await expect.poll(() => page.evaluate(() => (window as any).catalogFixture.inventory()))
        .toEqual({ iron: 10, wire: 0 });
      await select.click();
      await expect(popup).toBeVisible();
    }
    const other = unavailable.getByRole('button', { name: 'Assemble Field Auger details' });
    await other.hover();
    await expect(popup).toBeVisible(); // explicit selection pins details while crossing the grid
    await other.click();
    const next = page.getByRole('dialog', { name: 'Assemble Field Auger' });
    await expect(next).toBeVisible();
    const after = await next.boundingBox();
    expect(after!.x).toBeCloseTo(box.x, 1);
    expect(after!.y).toBeCloseTo(box.y, 1);
    await select.click();
    await expect(popup).toBeVisible();
  }
  await expect(tile.locator('.caption')).toHaveText('Wire');
  await captureUi(page, info, 'shared-craft.png');
  const beforeCraft = await popup.boundingBox();
  if (info.project.use.hasTouch) await action.tap();
  else {
    await page.mouse.move(1, 1);
    await select.focus();
    await page.keyboard.press('Tab');
    await expect(action).toBeFocused();
    await page.waitForTimeout(500);
    await expect(action).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect
    .poll(() => page.evaluate(() => (window as any).catalogFixture.inventory()))
    .toEqual({ iron: 8, wire: 3 });
  await expect(popup).toBeVisible();
  const afterCraft = await popup.boundingBox();
  expect(afterCraft!.x).toBeCloseTo(beforeCraft!.x, 1);
  expect(afterCraft!.y).toBeCloseTo(beforeCraft!.y, 1);
  await captureUi(page, info, 'shared-craft-paid.png');
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(select).toBeFocused();
  await page.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('4');
  await page.getByRole('button', { name: 'Recipe filters', exact: true }).click();
  await page.getByRole('checkbox', { name: 'In budget', exact: true }).check();
  await select.scrollIntoViewIfNeeded();
  if (info.project.use.hasTouch) await select.tap();
  else await select.click();
  await expect(popup).toBeVisible();
  if (info.project.use.hasTouch) await action.tap();
  else await action.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).catalogFixture.inventory()))
    .toEqual({ iron: 0, wire: 15 });
  await expect(popup).toBeVisible();
  await expect(tile).toHaveClass(/unavailable/);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(tile).toHaveCount(0);
  await expect(page.getByRole('searchbox', { name: 'Search recipes' })).toBeFocused();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1);
});

test('hub keyboard actions share the title row without losing focus or paying twice', async ({ page }, info) => {
  test.skip(!!info.project.use.hasTouch, 'Desktop keyboard');
  await page.goto('/tests/fixtures/craft-catalog.html?hub');
  const tile = page.getByTestId('recipe-card-craft_wire');
  const book = tile.getByTestId('inspect-recipe-craft_wire');
  const craft = tile.getByTestId('craft-button-craft_wire');
  await expect(book).toBeHidden();
  await expect(craft).toBeHidden();
  await tile.locator('.recipe-select').focus();
  for (const button of [book, craft]) {
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await page.waitForTimeout(500);
    await expect(button).toBeFocused();
  }
  await captureUi(page, info, 'hub-actions.png');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as any).catalogFixture.inventory()))
    .toEqual({ iron: 8, wire: 3 });
  await page.keyboard.press('Escape');
  await expect(craft).toBeHidden();
  await expect(tile.locator('.recipe-select')).toBeFocused();
});
