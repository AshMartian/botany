import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
const rootEvidence = path.resolve('test-results/machine-console');
const out = process.env.CONSOLE_BUILT ? path.join(rootEvidence, 'production') : rootEvidence;
async function start(page: Page) {
  fs.mkdirSync(out, { recursive: true });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading;
  });
  const id = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production'),
      m = stores.get('machine');
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -6, 9);
    await b.saveIrrigation([id]);
    await p.load();
    await p.transact((d: any) => {
      d.production.units[id] = {
        recipeId: 'refine_iron_ore',
        stock: { iron_ore: 6, iron: 2 },
        progress: 9,
        batches: 3,
        status: 'Paused · standby or no power',
      };
      return '';
    });
    if (m.isMachineEnabled(id)) m.toggleMachineEnabled(id);
    m.openMachine(id, 'replicator_01');
    return id;
  });
  await expect(page.getByTestId('production-panel')).toBeVisible();
  return id;
}
async function state(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    return JSON.parse(JSON.stringify(p.data.units[id]));
  }, id);
}
async function rows(page: Page) {
  const data = await page
    .getByTestId('recipe-routes')
    .locator('.route-row')
    .evaluateAll((nodes) =>
      nodes.map((el) => {
        const resource = el.querySelector('.route-resource')?.getBoundingClientRect(),
          button = el.querySelector('button')?.getBoundingClientRect(),
          box = el.getBoundingClientRect();
        if (!resource || !button) throw Error('Missing recipe route resource or button');
        return {
          resource: el.getAttribute('data-resource'),
          centerDifference: Math.abs(
            resource.y + resource.height / 2 - button.y - button.height / 2
          ),
          overflow: el.scrollWidth > el.clientWidth,
          width: box.width,
          buttonHeight: button.height,
        };
      })
    );
  for (const row of data) {
    expect(row.centerDifference).toBeLessThanOrEqual(1);
    expect(row.overflow).toBe(false);
    expect(row.buttonHeight).toBeGreaterThanOrEqual(44);
  }
  return data;
}
test('full console keeps running work separate from draft edits and all resource rows aligned', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const id = await start(page);
  const panel = page.getByTestId('production-panel');
  const before = await state(page, id);
  await expect(panel.getByTestId('production-flow')).not.toHaveClass(/is-running/);
  await panel.getByRole('button', { name: 'Production order information' }).click();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
  await panel.getByRole('combobox', { name: 'Automatic recipe' }).click();
  await page
    .getByRole('option')
    .filter({ has: page.locator('[data-item-id="wire"]') })
    .first()
    .click();
  await expect(panel.getByTestId('recipe-routes')).toContainText('Draft routing');
  await expect(panel.getByTestId('production-flow')).toContainText('Smelt Iron Ore');
  expect(await state(page, id)).toEqual(before);
  await page.evaluate((id) => {
    const m = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('machine');
    m.toggleMachineEnabled(id);
  }, id);
  await panel.getByTestId('production-flow').scrollIntoViewIfNeeded();
  await expect(panel.getByTestId('production-flow')).toHaveClass(/is-running/);
  await page.screenshot({ path: path.join(out, 'console-running.png') });
  await page.evaluate((id) => {
    const m = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('machine');
    m.toggleMachineEnabled(id);
  }, id);
  const geometry = await rows(page);
  await panel.getByTestId('production-flow').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'console-desktop.png') });
  await panel
    .getByTestId('recipe-routes')
    .screenshot({ path: path.join(out, 'console-routing-desktop.png') });
  const iconPairs = await panel.locator('img[data-item-id]').evaluateAll((nodes) =>
    nodes.map((el) => ({
      id: el.getAttribute('data-item-id'),
      src: el.getAttribute('src'),
      loaded: (el as HTMLImageElement).naturalWidth > 0,
    }))
  );
  const definitions = process.env.CONSOLE_BUILT
    ? JSON.parse(fs.readFileSync(path.join(rootEvidence, 'item-definitions.json'), 'utf8'))
    : await page.evaluate(async () => {
        const p = '/src/models/machines/Production.ts';
        const { productionItem, productionItemIds } = await import(p);
        return Object.fromEntries(
          productionItemIds().map((id: string) => [id, productionItem(id).iconPath])
        );
      });
  if (!process.env.CONSOLE_BUILT)
    fs.writeFileSync(
      path.join(rootEvidence, 'item-definitions.json'),
      JSON.stringify(definitions, null, 2)
    );
  for (const image of iconPairs) {
    if (!image.id) throw Error('Missing recipe icon ID');
    expect(image.src).toBe(definitions[image.id]);
    expect(image.loaded).toBe(true);
  }
  await page.getByTestId('world-from-machine').click();
  const inspector = page.getByTestId('command-panel');
  await expect(inspector).toBeVisible();
  const inspectorRows = await rows(page);
  await inspector.getByRole('button', { name: 'Resume production', exact: true }).click();
  await page.getByTestId('production-flow').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('production-flow')).toHaveClass(/is-running/);
  const animation = () =>
    page
      .getByTestId('production-flow')
      .locator('.flow-link path')
      .first()
      .evaluate((el) => getComputedStyle(el).animationName);
  expect(await animation()).not.toBe('none');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await animation()).toBe('none');
  await inspector.getByRole('button', { name: 'Pause production', exact: true }).click();
  const held = await state(page, id);
  await page.waitForTimeout(1100);
  expect((await state(page, id)).progress).toBe(held.progress);
  await inspector.getByRole('button', { name: 'Collect 2 Iron', exact: true }).click();
  await expect.poll(async () => (await state(page, id)).stock.iron ?? 0).toBe(0);
  await inspector.evaluate((el) => (el.scrollTop = 0));
  await inspector.locator('.station-heading').click({ position: { x: 8, y: 8 } });
  await page.screenshot({ path: path.join(out, 'inspector-desktop.png') });
  fs.writeFileSync(
    path.join(out, 'desktop.json'),
    JSON.stringify({ geometry, inspectorRows, iconPairs, held, errors }, null, 2)
  );
  expect(errors).toEqual([]);
});
test.describe('touch console and inspector', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('phone, tablet and short landscape keep resource actions in rows and help attached to save', async ({
    page,
  }) => {
    await start(page);
    const panel = page.getByTestId('production-panel');
    await panel.getByTestId('production-flow').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(out, 'console-touch-390.png') });
    await rows(page);
    await page.getByRole('button', { name: 'Machine information', exact: true }).tap();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('machine-menu-overlay')).toBeVisible();
    await page.getByTestId('world-from-machine').tap();
    const inspector = page.getByTestId('command-panel');
    const measurements = [];
    for (const [width, height] of [
      [390, 844],
      [1024, 768],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height });
      const expand = inspector.getByRole('button', { name: 'Expand command dock', exact: true });
      if (width < height) await expand.tap();
      else {
        await expect(expand).toBeHidden();
        expect((await inspector.boundingBox())?.x).toBeGreaterThan(width * 0.48);
      }
      await inspector.getByTestId('recipe-routes').scrollIntoViewIfNeeded();
      measurements.push({ width, rows: await rows(page) });
      const actions = inspector.locator('.order-actions');
      const save = actions.getByRole('button', { name: 'Save order', exact: true }),
        help = actions.getByRole('button', { name: 'Order information', exact: true });
      const labelGeometry = await inspector.locator('.order-form').evaluate((el) => {
        const a = el.querySelector('.select-label')?.getBoundingClientRect();
        const b = el.querySelector('.quantity-control > label')?.getBoundingClientRect();
        if (!a || !b) throw Error('Missing automatic order labels');
        return b.y >= a.bottom && Math.abs(a.x - b.x) < 2 ? 0 : Math.abs(a.y - b.y);
      });
      expect(labelGeometry).toBeLessThanOrEqual(1);
      const shortcutLines = await inspector
        .getByRole('button', { name: 'Increase Batches by 100', exact: true })
        .evaluate((button) => {
          const range = document.createRange();
          range.selectNodeContents(button);
          return range.getClientRects().length;
        });
      expect(shortcutLines).toBe(1);

      const a = await save.boundingBox(),
        b = await help.boundingBox();
      if (!a || !b) throw Error('Missing order actions');
      expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThanOrEqual(1);
      await help.tap();
      const tip = await page.getByRole('tooltip').boundingBox();
      if (!tip) throw Error('Missing order information tooltip');
      expect(tip.x).toBeGreaterThanOrEqual(0);
      expect(tip.x + tip.width).toBeLessThanOrEqual(width);
      await page.keyboard.press('Escape');
      await inspector.evaluate((el) => (el.scrollTop = 0));
      await inspector.locator('.station-heading').tap({ position: { x: 8, y: 8 } });
      await page.screenshot({ path: path.join(out, `inspector-touch-${width}.png`) });
      if (width < height)
        await inspector.getByRole('button', { name: 'Collapse command dock', exact: true }).tap();
    }
    fs.writeFileSync(path.join(out, 'touch.json'), JSON.stringify(measurements, null, 2));
  });
});

test('Replicator keeps one powered queue across craft, bulk, automation and reload', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 920, height: 576 });
  const id = await start(page);
  const queue = page.getByTestId('replicator-queue');
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const shot = (name: string) => page.screenshot({ path: info.outputPath(name + '.png') });
  await expect(tab('Automation')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('f');
  await expect(tab('Craft')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Queue Refine Silica Ore ×1', exact: true }).click();
  await expect(queue).toHaveAttribute('title', /Next · Refine Silica Ore/);
  await shot('craft');
  await page.keyboard.press('r');
  await expect(tab('Bulk')).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Bulk cycles', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Queue Craft Wire ×4', exact: true }).click();
  await expect(queue).toContainText('Queue · 3');
  await expect(queue).toContainText('Work 2m 31s');
  await shot('bulk');
  await page.keyboard.press('e');
  await expect(tab('Automation')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('q');
  await expect(tab('Queue')).toHaveAttribute('aria-selected', 'true');
  const list = page.getByRole('list', { name: 'Production orders' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list).toContainText('Standby');
  await expect(list).toContainText('Need 2 Silica Ore');
  await expect(list).toContainText('Need 3 Iron');
  await shot('orders');
  const before = await state(page, id);
  expect(before).toMatchObject({
    recipeId: 'refine_iron_ore',
    batches: 3,
    progress: 9,
    stock: { iron_ore: 6, iron: 2 },
    upcoming: [
      { recipeId: 'refine_silica_ore', batches: 1 },
      { recipeId: 'craft_wire', batches: 4 },
    ],
  });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'replicator_01'),
    id
  );
  await expect(queue).toContainText('Queue · 3');
  expect((await state(page, id)).upcoming).toEqual(before.upcoming);
  await queue.click();
  const jobs = list.getByRole('listitem');
  await jobs.nth(2).locator('.grip').dragTo(jobs.first());
  await expect(jobs.first()).toContainText('Craft Wire');
  await list.getByRole('button', { name: 'Pause Craft Wire' }).click();
  await expect.poll(async () => (await state(page, id)).progress).toBe(9);
  await list.getByRole('button', { name: 'Increase Smelt Iron Ore batches' }).click();
  await expect.poll(async () => (await state(page, id)).batches).toBe(4);
  const batches = list.getByLabel('Smelt Iron Ore batches remaining');
  await batches.fill('2');
  await batches.press('Enter');
  await expect.poll(async () => (await state(page, id)).batches).toBe(2);
  await list.getByRole('button', { name: 'Cancel Refine Silica Ore' }).click();
  await list.getByRole('button', { name: 'Cancel order' }).click();
  await expect(jobs).toHaveCount(2);
  await list.getByRole('button', { name: 'Move Craft Wire down' }).click();
  await expect(jobs.last()).toContainText('Craft Wire');
  await list.getByRole('button', { name: 'Resume Craft Wire' }).click();
  await expect(list.getByRole('button', { name: 'Pause Craft Wire' })).toBeVisible();
  expect(await state(page, id)).toMatchObject({
    recipeId: 'refine_iron_ore',
    progress: 9,
    batches: 2,
    stock: before.stock,
    upcoming: [{ recipeId: 'craft_wire', batches: 4 }],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await shot('phone');
  await list.getByRole('button', { name: 'Pause Craft Wire' }).click();
  await page.getByRole('button', { name: 'Power on', exact: true }).click();
  await expect(queue).toHaveText(/ETA/);
  await page.setViewportSize({ width: 1100, height: 760 });
  await shot('running');
  expect(errors).toEqual([]);
});

test('a fresh Replicator suggests carried ore and bulk crafting charges the exact selected amount', async ({
  page,
}, info) => {
  const id = await start(page);
  await page.getByTestId('machine-close-button').click();
  await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const p = stores.get('production'),
      m = stores.get('machine'),
      inventory = stores.get('inventory');
    const pkg = '/src/models/machines/Production.ts';
    const { productionItem } = await import(pkg);
    await p.transact(({ production }: any) => {
      production.units[id] = { batches: 0, progress: 0, stock: {} };
      return '';
    });
    await inventory.addItem(inventory.currentPlayerId, productionItem('iron_ore', 8));
    if (!m.isMachineEnabled(id)) m.toggleMachineEnabled(id);
    m.openMachine(id, 'replicator_01');
  }, id);
  const panel = page.getByTestId('production-panel');
  await expect(panel.getByLabel('Automatic recipe')).toHaveAttribute(
    'data-value',
    'refine_iron_ore'
  );
  await expect(panel.getByLabel('Resource', { exact: true })).toHaveAttribute(
    'data-value',
    'iron_ore'
  );
  await expect(panel.getByLabel('Quantity', { exact: true })).toHaveValue('2');
  await page.screenshot({ path: info.outputPath('manual.png') });
  await panel.getByRole('button', { name: 'Load from inventory' }).click();
  await expect.poll(async () => (await state(page, id)).stock.iron_ore).toBe(2);
  await page.getByRole('tab', { name: 'Bulk' }).click();
  await page.getByLabel('Bulk cycles', { exact: true }).fill('3');
  const craft = page.getByTestId('machine-craft-button-refine_iron_ore');
  await expect(craft).toBeEnabled();
  await page.screenshot({ path: info.outputPath('bulk-ready.png') });
  await craft.click();
  const counts = () =>
    page.evaluate(() => {
      const items = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('inventory').items;
      return ['iron_ore', 'iron'].map((id) =>
        items.reduce((sum: number, item: any) => sum + (item.id === id ? item.quantity : 0), 0)
      );
    });
  await expect.poll(counts).toEqual([0, 3]);
  await expect(craft).toBeDisabled();
  await page.getByRole('tab', { name: 'Craft' }).click();
  await page.getByRole('button', { name: 'Queue Smelt Iron Ore ×1', exact: true }).click();
  await expect(page.getByTestId('replicator-queue')).toHaveAttribute('title', /Smelt Iron Ore/);
  await page.getByRole('tab', { name: 'Automation' }).click();
  await expect.poll(async () => (await state(page, id)).stock.iron, { timeout: 45000 }).toBe(1);
  await expect(page.getByTestId('replicator-queue')).toContainText('Empty');
  expect(await counts()).toEqual([0, 3]);
});

test.describe('Replicator touch queue', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('touch drag changes the next recipe and preserves the current batch', async ({
    page,
    browserName,
  }, info) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium touch input.');
    const id = await start(page);
    await page.getByRole('tab', { name: 'Craft' }).tap();
    await page.getByRole('button', { name: 'Queue Refine Silica Ore ×1', exact: true }).tap();
    await expect(page.getByTestId('replicator-queue')).toContainText('Queue · 2');
    await page.getByRole('tab', { name: 'Queue' }).tap();
    const list = page.getByRole('list', { name: 'Production orders' });
    const grips = list.locator('.grip');
    const first = await grips.first().boundingBox(),
      last = await grips.last().boundingBox();
    if (!first || !last) throw Error('Missing touch target');
    const session = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) =>
      session.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: last.x + 20, y }],
      });
    await touch('touchStart', last.y + 20);
    await touch('touchMove', last.y - 5);
    await touch('touchMove', first.y + 20);
    await touch('touchEnd', 0);
    await expect(list.getByRole('listitem').first()).toContainText('Refine Silica Ore');
    expect((await state(page, id)).upcoming).toMatchObject([
      { recipeId: 'refine_iron_ore', batches: 3, progress: 9 },
    ]);
    await list.getByRole('button', { name: 'Pause Refine Silica Ore' }).tap();
    await expect.poll(async () => (await state(page, id)).progress).toBe(9);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
      await expect.poll(() => list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ path: info.outputPath('touch-' + width + '.png') });
    }
  });
});

test.describe('Landscape console tabs', () => {
  test.use({ viewport: { width: 906, height: 568 }, hasTouch: true });
  test('organized storage keeps supplies in their slots across touch filters and automation arrivals', async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await start(page);
    const id = await page.evaluate(async () => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('storage_depot_01', 8, 7);
      await stores.get('building').saveIrrigation([id]);
      const p = stores.get('production');
      await p.load();
      const modulePath = '/src/models/machines/Production.ts';
      const { productionItem } = await import(modulePath);
      const inventory = stores.get('inventory');
      for (const resource of [
        'water',
        'iron',
        'wire',
        'regolith',
        'silicon',
        'water_ice',
        'solar_cell',
        'iron_ore',
        'silica_ore',
        'concrete',
        'power_core',
        'oxygen',
        'hydrogen',
        'maintenance_kit',
        'rotor_blade',
        'silicon_wafer',
      ])
        await inventory.addItem(inventory.currentPlayerId, productionItem(resource, 3));
      await p.transact(({ production }: any) => {
        production.units[id] = {
          progress: 0,
          batches: 0,
          stock: {
            water: 14,
            water_ice: 7,
            iron: 22,
            iron_ore: 8,
            wire: 9,
            solar_cell: 5,
            silicon: 12,
            regolith: 25,
            concrete: 3,
            power_core: 1,
            rotor_blade: 1,
            oxygen: 4,
            silica_ore: 15,
          },
        };
        return '';
      });
      stores.get('machine').openMachine(id, 'storage_depot_01');
      return id;
    });
    const grid = page.locator('[data-shelf=here]');
    const slot = grid.locator('[data-grid-slot="20"]');
    await page.getByRole('button', { name: 'Arrange storage' }).tap();
    await grid.getByTestId('stock-here-wire').tap();
    await slot.getByRole('button').tap();
    await page.getByRole('button', { name: 'Finish arranging' }).tap();
    await expect(slot).toHaveText('9');
    await page.getByRole('button', { name: /^Minerals ·/ }).tap();
    await expect(grid.getByTestId('stock-here-wire')).toHaveCount(0);
    await page.evaluate(async (id) => {
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production');
      await p.transact(({ production }: any) => {
        production.units[id].stock.wire += 2;
        return '';
      });
    }, id);
    await page.getByRole('button', { name: /^All ·/ }).tap();
    await expect(slot).toHaveText('11');
    await page.screenshot({ path: info.outputPath('depot.png') });
    await page.getByRole('button', { name: 'Bulk transfer' }).tap();
    await expect(page.getByRole('spinbutton', { name: 'Quantity' })).toBeInViewport();
    await page.setViewportSize({ width: 390, height: 844 });
    // The orientation media query moves the pack back into the panel on the next render.
    await expect(page.getByTestId('storage-transfer').locator('[data-shelf=pack]')).toBeVisible();
    expect(
      await page.getByTestId('storage-transfer').evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
  test('management keeps drafts, keyboard focus and dismantle confirmation local to the building', async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await start(page);
    const batches = page.getByLabel('Batches', { exact: true });
    await batches.fill('7');
    await batches.press('m');
    await expect(page.locator('#machine-automation')).toHaveAttribute('aria-selected', 'true');
    await page.locator('#machine-queue').tap();
    await page.keyboard.press('m');
    await expect(page.locator('#machine-manage')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('e');
    await expect(batches).toHaveValue('7');
    await page.evaluate(async () => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('storage_depot_01', 8, 7);
      await stores.get('building').saveIrrigation([id]);
      await stores.get('production').load();
      const modulePath = '/src/models/machines/Production.ts';
      const inventory = stores.get('inventory');
      const { productionItem } = await import(modulePath);
      for (const resource of ['water', 'iron', 'silicon', 'wire', 'regolith'])
        await inventory.addItem(inventory.currentPlayerId, productionItem(resource, 8));
      stores.get('machine').openMachine(id, 'storage_depot_01');
    });
    const pack = page.getByTestId('stock-pack-iron');
    await expect(pack).toBeVisible();
    await pack.tap();
    await expect(pack).toHaveAttribute('aria-pressed', 'true');
    const dock = page.locator('.inventory-dock [data-shelf=pack]');
    const receiver = page.locator('[data-shelf=here]');
    await expect(dock).toBeVisible();
    expect((await dock.boundingBox())!.x).toBeLessThan((await receiver.boundingBox())!.x);
    const ironStacks = dock.getByRole('button', { name: /^Iron ·/ });
    await expect(ironStacks).toHaveText(['5', '3']);
    await ironStacks.last().hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Iron' })).toContainText(
      'Drag to transfer'
    );
    await page.screenshot({ path: info.outputPath('stack-tooltip.png') });
    await ironStacks.last().dragTo(receiver);
    const deposited = page.getByTestId('stock-here-iron');
    await expect(deposited).toHaveText('3');
    await expect(ironStacks).toHaveText(['5']);
    await page.screenshot({ path: info.outputPath('storage.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dock).toHaveCount(0);
    await expect(pack).toHaveCount(1);
    await page.setViewportSize({ width: 906, height: 568 });
    await expect(dock).toBeVisible();
    await deposited.dragTo(dock);
    await expect(ironStacks).toHaveText(['5', '3']);
    await pack.tap();
    await page.locator('#machine-manage').tap();
    const name = page.getByLabel('Building name', { exact: true });
    await name.fill('West');
    await name.press('End');
    await name.pressSequentially(' mine');
    await expect(name).toHaveValue('West mine');
    await page.getByLabel('Save building name').tap();
    await expect(page.getByLabel('Save building name')).toBeDisabled();
    await page.screenshot({ path: info.outputPath('manage.png') });
    const power = page.getByTestId('status-power-toggle');
    await expect(power).toHaveCount(1);
    const before = await power.textContent();
    await power.tap();
    await expect(power).not.toHaveText(before!);
    await power.tap();
    await page.getByTestId('machine-action-dismantle').tap();
    await expect(page.getByRole('button', { name: 'Confirm dismantle' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep', exact: true }).tap();
    await page.locator('#machine-automation').tap();
    await expect(pack).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('m');
    await expect(name).toHaveValue('West mine');
    expect(errors).toEqual([]);
  });
});
