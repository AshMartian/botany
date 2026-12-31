import { test, expect } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { chooseWorldTool } from './helpers/construction';
import { writeFile } from 'node:fs/promises';

for (const screen of [
  { name: 'tablet', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'landscape-phone', width: 844, height: 390 },
])
  test(`compact controls retain drafts, notices and production on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(300000);
    const context = await browser.newContext({ viewport: screen, hasTouch: true, isMobile: true });
    const page = await context.newPage(),
      errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
    await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
      route.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().tap();
    await page.waitForFunction(() => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading;
    });
    await expect(page.locator('#loading_overlay')).toBeHidden();
    const entry = await countUiClicks(page);
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
    const world = page.getByTestId('world-build-view');
    await world.getByRole('button', { name: 'Manage', exact: true }).tap();
    expect(await entry.count()).toBe(3);
    await entry.stop();
    const header = world.locator('.primary-toolbar');
    expect(await header.locator(':scope > button, :scope > .world-tools > button').count()).toBe(4);
    const toolbar = await header.evaluate((el) => ({
      width: el.getBoundingClientRect().width,
      height: el.getBoundingClientRect().height,
      overflow: el.scrollWidth - el.clientWidth,
    }));
    expect(toolbar.height).toBeLessThanOrEqual(60);
    expect(toolbar.overflow).toBeLessThan(2);
    const ids = await page.evaluate(async () => {
      const bUrl = '/src/stores/buildingStore.ts',
        pUrl = '/src/stores/productionStore.ts',
        mUrl = '/src/stores/machineStore.ts';
      const b = (await import(/* @vite-ignore */ bUrl)).useBuildingStore(),
        p = (await import(/* @vite-ignore */ pUrl)).useProductionStore(),
        m = (await import(/* @vite-ignore */ mUrl)).useMachineStore();
      const debug = (window as any).__GAME_DEBUG__;
      const processor = debug.placeBuildingNearPlayer('replicator_01', -6, 9),
        solar = debug.placeBuildingNearPlayer('solar_array_01', 5, 11),
        storage = debug.placeBuildingNearPlayer('storage_depot_01', -12, 4);
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [processor, solar, storage]);
      await p.load();
      if (!(await m.toggleMachineEnabled(processor, false))) throw Error('Standby setup failed');
      await p.transact(({ production }: any) => {
        production.units[processor] = {
          stock: { iron: 20 },
          recipeId: 'craft_wire',
          batches: 1,
          progress: 19,
          status: 'Paused',
        };
        return '';
      });
      (window as any).__ORDER_WRITES__ = 0;
      const configure = p.configureProcessor.bind(p);
      p.configureProcessor = (...args: Parameters<typeof configure>) => {
        (window as any).__ORDER_WRITES__++;
        return configure(...args);
      };
      return { processor, solar, storage };
    });
    const seedBurst = () =>
      page.evaluate(async () => {
        const nUrl = '/src/stores/notificationStore.ts',
          qUrl = '/src/stores/questStore.ts';
        const n = (await import(/* @vite-ignore */ nUrl)).useNotificationStore(),
          q = (await import(/* @vite-ignore */ qUrl)).useQuestStore();
        n.queue = [];
        for (const row of q.objectives.slice(0, 3))
          n.notify('quest', 'Quest complete', row.title, row.id);
        return [...q.completed];
      });
    const completionBefore = await seedBurst();
    const notices = page.getByTestId('notifications');
    const noticeQueue = () =>
      page.evaluate(async () => {
        const url = '/src/stores/notificationStore.ts';
        return (await import(/* @vite-ignore */ url)).useNotificationStore().queue;
      });
    const queuedWhileManaging = await noticeQueue();
    expect(queuedWhileManaging).toHaveLength(3);
    await expect(notices.locator('article')).toHaveCount(0);
    expect(await noticeQueue()).toEqual(queuedWhileManaging);
    await captureUi(page, info, '01-overview-notices-deferred.png');
    const exitManage = await countUiClicks(page);
    await world.getByRole('button', { name: 'Done', exact: true }).tap();
    await expect(world).toBeHidden();
    const manageExitTaps = await exitManage.count();
    expect(manageExitTaps).toBe(1);
    await exitManage.stop();
    await expect(notices.locator('article')).toHaveCount(1);
    expect(await noticeQueue()).toEqual(queuedWhileManaging);
    await expect(notices.getByText('3 objectives complete')).toBeVisible();
    await expect(notices.getByRole('button', { name: 'Show queued notices' })).toHaveCount(0);
    await captureUi(page, info, '01-overview-and-one-notice.png');
    await notices.getByRole('button', { name: /Open quest journal/ }).tap();
    await expect(page.getByRole('dialog', { name: 'Quest journal', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close quest journal', exact: true }).tap();
    expect(
      await page.evaluate(async () => {
        const url = '/src/stores/questStore.ts';
        return (await import(/* @vite-ignore */ url)).useQuestStore().completed;
      })
    ).toEqual(completionBefore);
    await seedBurst();
    await notices.getByRole('button', { name: 'Dismiss 3 objectives complete', exact: true }).tap();
    await expect(notices.locator('article')).toHaveCount(0);
    if (screen.name === 'tablet') {
      await page.evaluate(async () => {
        const url = '/src/stores/notificationStore.ts';
        const queue = (await import(/* @vite-ignore */ url)).useNotificationStore();
        queue.notify('quest', 'Quest complete', 'Survey ore', 'ore-survey');
        queue.notify('quest', 'Quest complete', 'Build storage', 'storage');
        queue.notify('info', 'Delivery', 'Iron arrived');
      });
      const more = notices.getByRole('button', { name: 'Show queued notices' });
      await expect(more).toHaveText('+1');
      await captureUi(page, info, '01a-mixed-notices.png');
      await more.tap();
      await expect(notices.locator('article')).toHaveCount(3);
      await captureUi(page, info, '01b-expanded-mixed-notices.png');
      await notices.getByRole('button', { name: 'Collapse notices' }).tap();
      await expect(notices.locator('article')).toHaveCount(1);
      await notices
        .getByRole('button', { name: 'Dismiss 2 objectives complete', exact: true })
        .tap();
      await expect(notices.getByText('Iron arrived', { exact: true })).toBeVisible();
      await notices.getByRole('button', { name: 'Dismiss Delivery', exact: true }).tap();
      await expect(notices.locator('article')).toHaveCount(0);
    }
    const returnManage = await countUiClicks(page);
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
    await world.getByRole('button', { name: 'Manage', exact: true }).tap();
    const manageReturnTaps = await returnManage.count();
    expect(manageReturnTaps).toBe(3);
    await returnManage.stop();
    expect(
      await page.evaluate(async () => {
        const url = '/src/stores/questStore.ts';
        return (await import(/* @vite-ignore */ url)).useQuestStore().completed;
      })
    ).toEqual(completionBefore);
    await expect(world.getByTestId('building-inspector')).toHaveCount(0);
    const tools = world.getByRole('button', { name: /^Site tools/ });
    await tools.tap();
    const menu = world.getByRole('menu', { name: 'Site tools', exact: true });
    await expect(menu).toBeVisible();
    await captureUi(page, info, '02-tools-menu.png');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(tools).toBeFocused();
    await tools.tap();
    await page.keyboard.press('Tab');
    await expect(menu).toBeHidden();
    await expect(world.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
    await tools.tap();
    await page.keyboard.press('Shift+Tab');
    await expect(menu).toBeHidden();
    await expect(tools).toBeFocused();
    await chooseWorldTool(page, 'Wire', true);
    await world.locator(`[data-pin="${ids.solar}"]`).tap();
    const source = world.getByRole('combobox', { name: 'Line source', exact: true });
    await expect(source).toHaveAttribute('data-value', ids.solar);
    await chooseWorldTool(page, 'Wire', true);
    await expect(source).toHaveAttribute('data-value', ids.solar);
    await tools.tap();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(source).toHaveAttribute('data-value', ids.solar);
    await world.getByRole('button', { name: 'Manage', exact: true }).tap();
    const pin = world.locator(`[data-pin="${ids.processor}"]`);
    await pin.tap();
    const inspector = world.getByTestId('building-inspector');
    const task = inspector.getByRole('combobox', { name: 'Building task', exact: true });
    await expect(task).toHaveAttribute('data-value', 'orders');
    await expect(
      inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true })
    ).toHaveAttribute('aria-expanded', 'false');
    await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('7');
    await task.tap();
    await page.getByRole('option', { name: 'Craft', exact: true }).tap();
    await inspector.getByRole('tab', { name: 'Inventory', exact: true }).tap();
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).tap();
    await expect(task).toHaveAttribute('data-value', 'craft');
    await task.tap();
    await page.getByRole('option', { name: 'Orders', exact: true }).tap();
    await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
      '7'
    );
    await task.tap();
    await page.keyboard.press('Escape');
    await expect(task).toHaveAttribute('data-value', 'orders');
    const close = inspector.getByRole('button', { name: 'Close building inspector', exact: true });
    await close.tap();
    await pin.tap();
    await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
      '7'
    );
    expect(await page.evaluate(() => (window as any).__ORDER_WRITES__)).toBe(0);
    await captureUi(page, info, '03-compact-inspector.png');
    const order = inspector.getByRole('button', { name: 'Add to queue', exact: true });
    const commandGeometry = await order.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        regionNode = el.closest('.inspector-content');
      if (!regionNode) throw Error('Missing inspector scroll region');
      const region = regionNode.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        regionTop: region.top,
        regionBottom: region.bottom,
        fullyVisible: r.top >= region.top && r.bottom <= region.bottom,
      };
    });
    expect(commandGeometry.fullyVisible).toBe(true);
    const goalGeometry = await inspector
      .getByRole('button', { name: 'Start auto goal', exact: true })
      .boundingBox();
    const repeatGeometry = await inspector
      .getByRole('button', { name: 'Repeat when idle', exact: true })
      .boundingBox();
    if (!goalGeometry || !repeatGeometry) throw Error('Missing production command');
    expect(goalGeometry.y).toBeGreaterThanOrEqual(commandGeometry.regionTop);
    expect(goalGeometry.y + goalGeometry.height).toBeLessThanOrEqual(commandGeometry.regionBottom);
    expect(repeatGeometry.width).toBeLessThan(200);
    expect(repeatGeometry.height).toBeGreaterThanOrEqual(44);
    await order.tap();
    expect(await page.evaluate(() => (window as any).__ORDER_WRITES__)).toBe(1);
    const unit = () =>
      page.evaluate(async (id) => {
        const url = '/src/stores/productionStore.ts';
        return (await import(/* @vite-ignore */ url)).useProductionStore().data.units[id];
      }, ids.processor);
    await expect
      .poll(async () => (await unit()).upcoming?.some((row: any) => row.batches === 7))
      .toBe(true);
    await inspector.getByRole('button', { name: 'Resume building', exact: true }).tap();
    await expect
      .poll(async () => (await unit()).stock.wire ?? 0, { timeout: 45000 })
      .toBeGreaterThanOrEqual(3);
    await captureUi(page, info, '04-production-resumed.png');
    if (screen.name === 'landscape-phone') {
      const batches = inspector.getByRole('spinbutton', { name: 'Batches', exact: true });
      const draft = await batches.inputValue();
      await task.tap();
      await page.getByRole('option', { name: 'Restock', exact: true }).tap();
      await expect(inspector.getByTestId('storage-goal')).toBeVisible();
      await expect(task).toBeInViewport({ ratio: 1 });
      await captureUi(page, info, '05-landscape-stock.png');
      await task.tap();
      await page.getByRole('option', { name: 'Orders', exact: true }).tap();
      await expect(batches).toHaveValue(draft);
    }
    await close.tap();
    await expect(
      page
        .getByTestId('command-panel')
        .getByText('Select a building or line to manage it.', { exact: true })
    ).toHaveCount(0);
    const orderWrites = await page.evaluate(() => (window as any).__ORDER_WRITES__);
    expect(orderWrites).toBe(1);
    await writeFile(
      info.outputPath('controls-results.json'),
      JSON.stringify(
        {
          screen,
          toolbar,
          entryTaps: 3,
          manageExitTaps,
          manageReturnTaps,
          deferredNoticesPreserved: true,
          taskSelectionTaps: 2,
          noticeOpenAndCloseTaps: 2,
          noticeDismissTaps: 1,
          commandGeometry,
          goalGeometry,
          repeatGeometry,
          completedQuestsPreserved: true,
          orderWrites,
          production: await unit(),
          errors,
        },
        null,
        2
      )
    );
    expect(errors).toEqual([]);
    await context.close();
  });
