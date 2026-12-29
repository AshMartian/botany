import { test, expect, type Page, type Locator } from '@playwright/test';

async function openStorage(page: Page, width: number) {
  await page.goto('/tests/fixtures/automation-panels-ux.html');
  await page.locator('[data-context="Storage"]').click();
  const scope = page.locator('#component-scope');
  await scope.evaluate((e, width) => (e.style.width = width + 'px'), width);
  await scope.getByRole('button', { name: 'Move items', exact: true }).click();
  await expect(scope.getByTestId('storage-transfer')).toBeVisible();
  // The fixture has only in-memory data. Seed the same counts in an isolated
  // test browser, then let real production transactions move them.
  const committed = await page.evaluate(async () => {
    const { p } = (window as any).automationControlsFixture;
    return p.transact(({ production }: any) => {
      production.units.storage = {
        stock: { iron: 8, regolith: 16, iron_ore: 4 },
        batches: 0,
        progress: 0,
      };
      return '';
    });
  });
  expect(committed).toBe(true);
  await expect(scope.getByTestId('stock-pack-iron')).toBeVisible();
  expect(await scope.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  return scope;
}

const ironCounts = (page: Page) =>
  page.evaluate(() => {
    const { p, inv } = (window as any).automationControlsFixture;
    return [
      inv.items
        .filter((i: any) => i.id === 'iron')
        .reduce((n: number, i: any) => n + i.quantity, 0),
      p.data.units.storage.stock.iron,
    ];
  });

async function center(locator: Locator) {
  const point = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect(),
      x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2;
    return {
      x,
      y,
      hit: el.contains(document.elementFromPoint(x, y)),
      width: rect.width,
      height: rect.height,
    };
  });
  expect(point.hit).toBe(true);
  expect(point.width).toBeGreaterThanOrEqual(43.9);
  expect(point.height).toBeGreaterThanOrEqual(43.9);
  return point;
}

test('storage grid drag moves the chosen quantity in both directions and respects free space', async ({
  page,
}) => {
  await page.setViewportSize({ width: 906, height: 568 });
  const scope = await openStorage(page, 836);
  const pack = scope.getByTestId('stock-pack-iron'),
    here = scope.getByTestId('stock-here-iron');
  await expect(scope.getByRole('spinbutton', { name: 'Quantity' })).toHaveCount(0);
  await pack.click();
  expect(await ironCounts(page)).toEqual([30, 8]);
  await pack.dragTo(here);
  await expect.poll(() => ironCounts(page)).toEqual([25, 13]);
  await here.dragTo(pack);
  await expect.poll(() => ironCounts(page)).toEqual([38, 0]);
  await page.evaluate(async () => {
    const { p } = (window as any).automationControlsFixture;
    await p.transact(({ production }: any) => {
      production.units.storage.stock.regolith = 227;
      production.units.storage.stock.iron = 8;
      return '';
    });
  });
  await expect(scope.getByTestId('storage-summary')).toContainText('239 / 240');
  await pack.dragTo(here);
  await expect.poll(() => ironCounts(page)).toEqual([37, 9]);
  await expect(scope.getByTestId('storage-summary')).toContainText('Storage full');
  await pack.dragTo(here);
  await expect(scope.getByTestId('storage-transfer-status')).toContainText('No space here.');
  expect(await ironCounts(page)).toEqual([37, 9]);
  await page.reload();
  await page.waitForFunction(() => !!(window as any).automationControlsFixture);
  await page.evaluate(() => (window as any).automationControlsFixture.p.load());
  expect(await ironCounts(page)).toEqual([37, 9]);
});

test.describe('narrow drone rail', () => {
  test.use({ viewport: { width: 906, height: 568 }, hasTouch: true });
  test('touch drag between grids transfers once, a tap only selects', async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Multi-step touch emulation via Chromium DevTools');
    const scope = await openStorage(page, 320);
    const pack = scope.getByTestId('stock-pack-iron'),
      here = scope.getByTestId('stock-here-iron');
    await pack.tap();
    expect(await ironCounts(page)).toEqual([30, 8]);
    await scope.getByTestId('stock-view').evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const from = await center(pack),
      to = await center(here);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from.x, y: from.y, id: 1 }],
    });
    await page.waitForTimeout(300);
    for (let t = 1; t <= 12; t++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: from.x + ((to.x - from.x) * t) / 12, y: from.y + ((to.y - from.y) * t) / 12, id: 1 },
        ],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => ironCounts(page)).toEqual([25, 13]);
    await expect(scope.getByTestId('storage-transfer-status')).toContainText('Items loaded.');
  });
  test('touch can select and move stacks in either direction without dragging', async ({ page }) => {
    const scope = await openStorage(page, 320);
    const pack = scope.getByTestId('stock-pack-iron');
    await pack.tap();
    const move = scope.getByRole('button', { name: /^(Store|Take) / });
    await move.tap();
    await expect.poll(() => ironCounts(page)).toEqual([25, 13]);
    await scope.getByTestId('stock-here-iron').tap();
    await move.tap();
    await expect.poll(() => ironCounts(page)).toEqual([38, 0]);
  });
});

test('tank drags respect exact whole litres, reserved refill room and pending deliveries', async ({
  page,
}) => {
  await page.setViewportSize({ width: 906, height: 568 });
  await page.goto('/tests/fixtures/automation-panels-ux.html');
  await page.locator('[data-context="Water"]').click();
  const scope = page.locator('#component-scope');
  await scope.evaluate((e) => (e.style.width = '320px'));
  // Keep the held credit in the durable ledger. The first successful fill
  // reconciles it once, leaving the outgoing two litres for the retry action.
  expect(
    await page.evaluate(() => {
      const { p } = (window as any).automationControlsFixture;
      return p.transact(({ production }: any) => {
        production.waterCredits = {
          held: { id: 'held', tankId: 'tank', litres: 3, status: 'pending' },
        };
        return '';
      });
    })
  ).toBe(true);
  const pack = scope.getByTestId('stock-pack-water'),
    here = scope.getByTestId('stock-here-water');
  const water = () =>
    page.evaluate(() => {
      const { c, inv } = (window as any).automationControlsFixture;
      return [
        inv.items
          .filter((i: any) => i.id === 'water')
          .reduce((n: number, i: any) => n + i.quantity, 0),
        c.data.stored.tank,
        c.data.waterOutbox.delivery.litres,
      ];
    });
  const litres = scope.getByTestId('water-litres');
  await pack.click();
  await expect(scope.getByTestId('water-fill')).toBeFocused();
  await here.click();
  await expect(scope.getByTestId('water-bottle')).toBeFocused();
  expect(await water()).toEqual([30, 7.5, 2]);
  await litres.fill('14');
  await pack.dragTo(here);
  await expect(litres).toBeFocused();
  await expect(scope).toContainText('Only 13.50 L of refill space');
  expect(await water()).toEqual([30, 7.5, 2]);
  await litres.fill('8');
  await here.dragTo(pack);
  await expect(litres).toBeFocused();
  expect(await water()).toEqual([30, 7.5, 2]);
  await litres.fill('6');
  await pack.dragTo(here);
  await expect.poll(water).toEqual([24, 16.5, 2]);
  await here.dragTo(pack);
  await expect.poll(water).toEqual([30, 10.5, 2]);
  await expect(litres).toHaveValue('6');
  expect(await scope.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
});

test('depot slots swap locally, survive restocking and reload, and support tap placement', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 906, height: 650 });
  const scope = await openStorage(page, 836);
  const here = scope.locator('[data-shelf="here"]');
  const slot = (n: number) => here.locator('[data-grid-slot="' + n + '"]');
  const iron = here.getByTestId('stock-here-iron');
  const ore = here.getByTestId('stock-here-iron_ore');
  await expect(slot(0)).toContainText('8');
  await iron.dragTo(slot(1));
  await expect(slot(1)).toContainText('8');
  await expect(slot(0)).toContainText('4');
  await ore.dragTo(slot(5));
  await expect(slot(5)).toContainText('4');
  await expect(slot(0)).toHaveText('');
  await scope.getByRole('button', { name: /^Storage filters:/ }).click();
  await scope.getByRole('button', { name: 'Arrange storage' }).click();
  await iron.click();
  await scope.getByRole('button', { name: 'Move to slot 4', exact: true }).click();
  await scope.getByRole('button', { name: 'Finish arranging' }).click();
  await expect(slot(3)).toContainText('8');
  expect(await ironCounts(page)).toEqual([30, 8]);
  await page.evaluate(async () => {
    const { p } = (window as any).automationControlsFixture;
    await p.transact(({ production }: any) => {
      production.units.storage.stock = {
        water: 8,
        regolith: 16,
        iron_ore: 4,
        wire: 5,
        solar_cell: 1,
        silicon: 2,
      };
      return '';
    });
  });
  await expect(iron).toHaveCount(0);
  await page.evaluate(async () => {
    const { p } = (window as any).automationControlsFixture;
    await p.transact(({ production }: any) => {
      production.units.storage.stock.iron = 7;
      return '';
    });
  });
  await expect(slot(3)).toHaveText('7');
  await scope.getByRole('button', { name: /^Storage filters:/ }).click();
  await scope.getByRole('button', { name: /Fluids & ice/ }).click();
  await expect(iron).toHaveCount(0);
  await expect(here.getByTestId('stock-here-water')).toHaveText('8');
  await scope.getByRole('button', { name: /^Storage filters:/ }).click();
  await scope.getByRole('button', { name: /^All ·/ }).click();
  await expect(slot(3)).toHaveText('7');
  await page.mouse.move(1, 1);
  await page.screenshot({ path: info.outputPath('storage-grid.png') });
  await page.reload();
  await openStorage(page, 836);
  await expect(slot(3)).toHaveText('8');
  await expect(slot(5)).toHaveText('4');
});

test('square shelves split and rejoin real pack stacks, then move by modifier in both directions', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1200, height: 810 });
  const scope = await openStorage(page, 836);
  const pack = scope.locator('[data-shelf=pack]');
  const here = scope.getByTestId('stock-here-iron');
  for (const width of [320, 390, 620, 836, 1060]) {
    await scope.evaluate((e, w) => (e.style.width = w + 'px'), width);
    const bad = await scope.locator('.pack-grid li,.pack-cell').evaluateAll((els) =>
      els
        .map((el) => {
          const { width, height } = el.getBoundingClientRect();
          return [width, height];
        })
        .filter(([w, h]) => Math.abs(w - h) > 0.6 || w < 43.9)
    );
    expect(bad, 'width ' + width).toEqual([]);
    expect(await scope.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  }
  await scope.evaluate((e) => (e.style.width = '836px'));
  await page.screenshot({ path: info.outputPath('square-grid.png') });
  await page.evaluate(async () => { const { inv } = (window as any).automationControlsFixture; await inv.splitStack(inv.currentPlayerId, inv.items.find((i: any) => i.id === 'iron').stackId); });
  const split = pack.getByRole('button', { name: 'Iron · 2', exact: true });
  const original = pack.getByRole('button', { name: 'Iron · 3', exact: true });
  await expect(split).toHaveCount(1);
  await expect(original).toHaveCount(1);
  expect(await ironCounts(page)).toEqual([30, 8]);
  await split.dragTo(original);
  await expect(split).toHaveCount(0);
  await expect(pack.getByRole('button', { name: 'Iron · 5', exact: true })).toHaveCount(6);
  await here.click({ modifiers: ['Shift'] });
  await expect.poll(() => ironCounts(page)).toEqual([34, 4]);
  await scope.getByTestId('stock-pack-iron').click({ modifiers: ['Control'] });
  await expect.poll(() => ironCounts(page)).toEqual([33, 5]);
  await here.click({ modifiers: ['Meta'] });
  await expect.poll(() => ironCounts(page)).toEqual([34, 4]);
});
