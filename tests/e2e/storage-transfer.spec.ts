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
  await scope.getByRole('spinbutton', { name: 'Quantity' }).fill('3');
  await pack.click();
  expect(await ironCounts(page)).toEqual([30, 8]);
  await pack.dragTo(here);
  await expect.poll(() => ironCounts(page)).toEqual([27, 11]);
  await here.dragTo(pack);
  await expect.poll(() => ironCounts(page)).toEqual([30, 8]);
  await page.evaluate(async () => {
    const { p } = (window as any).automationControlsFixture;
    await p.transact(({ production }: any) => {
      production.units.storage.stock.regolith = 227;
      return '';
    });
  });
  await expect(scope.getByTestId('storage-summary')).toContainText('239 / 240');
  await pack.dragTo(here);
  await expect.poll(() => ironCounts(page)).toEqual([29, 9]);
  await expect(scope.getByTestId('storage-summary')).toContainText('Storage full');
  await pack.dragTo(here);
  await expect(scope.getByTestId('storage-transfer-status')).toContainText('No space here.');
  expect(await ironCounts(page)).toEqual([29, 9]);
  await page.reload();
  await page.waitForFunction(() => !!(window as any).automationControlsFixture);
  await page.evaluate(() => (window as any).automationControlsFixture.p.load());
  expect(await ironCounts(page)).toEqual([29, 9]);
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
    await expect.poll(() => ironCounts(page)).toEqual([29, 9]);
    await expect(scope.getByTestId('storage-transfer-status')).toContainText('Items loaded.');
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
