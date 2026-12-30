import { captureUi } from './helpers/uiAudit';
import { expect, test } from '@playwright/test';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
test('compact mobile navigation preserves reachable actions and clear thumb space', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inventory = stores.get('inventory');
    // A representative busy belt, long scanner result, and stable two-action target.
    // Terrain picking and navigation arrival remain covered by tap-navigation.spec.ts.
    for (const [index, id] of [
      'shovel',
      'auger',
      'scanner',
      'pickaxe',
      'survey_controller',
    ].entries()) {
      await inventory.addItem(inventory.currentPlayerId, inventory.createItemFromId(id));
      await inventory.moveItem(inventory.currentPlayerId, inventory.getItemById(id).stackId, {
        type: 'hotbar',
        index,
      });
    }
    await inventory.equipItem(inventory.currentPlayerId, inventory.getItemById('scanner').stackId);
    stores.get('survey-tool').status =
      '2 new ore veins · 1 water readings saved. No materials collected.';
    const modulePath = '/src/services/TapNavigation.ts';
    const nav = (await import(/* @vite-ignore */ modulePath)).tapNavigation(w.scene);
    w.mobileHud = { stores, inventory, nav, holdWalk: true };
    w.scene.onAfterRenderObservable.add(() => {
      if (w.mobileHud.holdWalk) {
        nav.state.active = true;
        nav.state.status = 'Walking to destination';
      }
    });
    w.scene.onAfterRenderObservable.add(() =>
      stores.get('player').publishInteractions([
        { key: 'F', text: 'Open build menu', icon: 'console', priority: 999 },
        {
          key: 'E',
          text: 'Deposit from pack',
          detail: 'Finishing build',
          icon: 'transfer',
          priority: 999,
        },
      ])
    );
  });
  await expect(page.getByRole('button', { name: 'Show local map', exact: true })).toBeVisible();
  await expect(page.locator('.touch-navigation')).toHaveCount(0);
  await expect(page.locator('.tool-title')).toHaveAttribute('aria-expanded', 'false');
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 375, height: 667 },
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => {
      const h = (window as any).mobileHud;
      h.nav.state.active = true;
      h.nav.state.status = 'Walking to destination';
    });
    for (const state of ['collapsed', 'map', 'drawer', 'settings'] as const) {
      await page.evaluate((state) => {
        const app = (window as any).mobileHud.stores.get('app');
        app.miniMapExpanded = state === 'map';
        app.touchNavigationOpen = state === 'drawer';
      }, state);
      if (state === 'settings') await page.locator('.tool-title').tap();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const rect = (s: string) => document.querySelector(s)!.getBoundingClientRect();
            const dock = rect('.gameplay-action-dock'),
              jump = rect('.touch-jump'),
              stop = rect('.touch-stop'),
              move = rect('#controller_box_move'),
              belt = rect('.hotbar-container:not(.inventory-mode)'),
              quest = rect('.guidance-hud'),
              handle = rect('.touch-hud-handle');
            const overlaps = (a: DOMRect, b: DOMRect) =>
              a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            const nav = document.querySelector('.touch-navigation')?.getBoundingClientRect();
            const buttons = Array.from(
              document.querySelectorAll(
                '.touch-dock button,.tool-overlay button,.crosshair-tooltip button,.touch-actions button'
              )
            ).filter((e) => (e as HTMLElement).offsetParent !== null);
            const tools = rect('.tool-overlay'),
              actions = rect('.crosshair-tooltip');
            return {
              flowing:
                document.querySelector('.tool-overlay')!.parentElement ===
                  document.querySelector('.crosshair-tooltip')!.parentElement &&
                actions.top >= tools.bottom + 6,
              clearThumbs:
                ![jump, stop, move].some((r) => overlaps(dock, r)) &&
                ![jump, stop, move].some((r) => overlaps(belt, r)),
              clearReadout: !overlaps(dock, quest) && (!nav || !overlaps(nav, quest)),
              clearGuidanceThumbs: ![jump, stop, move].some((r) => overlaps(quest, r)),
              inBounds:
                dock.left >= 0 &&
                dock.right <= innerWidth &&
                dock.bottom <= innerHeight &&
                (!nav || (nav.left >= 0 && nav.bottom < jump.top)),
              touchTargets: buttons.every((e) => {
                const r = e.getBoundingClientRect();
                return r.width >= 44 && r.height >= 44;
              }),
              compact: handle.width <= 110 && handle.height >= 44,
              nearThumb:
                innerHeight < innerWidth ||
                Math.abs(
                  document.querySelector('.touch-actions')!.getBoundingClientRect().top -
                    dock.bottom -
                    8
                ) < 1.5,
              lowerLandscape:
                innerHeight > 540 || innerWidth < innerHeight || innerHeight - jump.bottom <= 14,
            };
          })
        )
        .toEqual({
          flowing: true,
          clearThumbs: true,
          clearReadout: true,
          clearGuidanceThumbs: true,
          inBounds: true,
          touchTargets: true,
          compact: true,
          nearThumb: true,
          lowerLandscape: true,
        });
      if (state === 'drawer')
        await page
          .locator('.touch-navigation')
          .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      if (state === 'collapsed') {
        await page.evaluate(() => {
          const notifications = (window as any).mobileHud.stores.get('notifications');
          notifications.queue = [];
          notifications.notify('info', 'Test notice', 'First notification');
          notifications.notify('info', 'Test notice', 'Second notification');
        });
      }
      await expect
        .poll(() =>
          page.evaluate(() => {
            const cards = [...document.querySelectorAll('.game-notices article')];
            const controls = [
              ...document.querySelectorAll(
                '#controller_box_move, .touch-actions button, .gameplay-action-dock button, .crosshair, .touch-hud-handle, .guidance-hud'
              ),
            ].filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            return cards.every((card) =>
              controls.every((control) => {
                const a = card.getBoundingClientRect(),
                  b = control.getBoundingClientRect();
                return (
                  a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom
                );
              })
            );
          })
        )
        .toBe(true);
      if (state === 'collapsed' && viewport.width === 390 && viewport.height === 844)
        await expect(page.locator('.game-notices article').first()).toBeVisible();
      await captureUi(page, info, `${viewport.width}x${viewport.height}-${state}.png`);
      if (state === 'settings') {
        if (
          (viewport.width === 390 && viewport.height === 844) ||
          (viewport.width === 375 && viewport.height === 667)
        ) {
          await expect(page.locator('.tool-overlay [role=status]')).toBeInViewport();
          await expect
            .poll(() =>
              page
                .locator('.tool-overlay [role=status]')
                .evaluate(
                  (el) =>
                    el.scrollHeight <= el.clientHeight &&
                    el.getBoundingClientRect().bottom <=
                      el.parentElement!.getBoundingClientRect().bottom
                )
            )
            .toBe(true);
          await expect(page.locator('.tool-overlay [role=status]')).toContainText(
            '+2 ore veins · 1 water'
          );
          await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeInViewport();
          await page.locator('.tool-overlay .more-actions > summary').tap();
          expect(
            await page.evaluate(() => {
              const cards = [...document.querySelectorAll('.game-notices article')];
              const controls = [
                ...document.querySelectorAll(
                  '.tool-overlay button, .tool-overlay .more-actions > summary, #controller_box_move, .touch-actions button, .crosshair'
                ),
              ];
              return cards.every((card) =>
                controls.every((control) => {
                  const a = card.getBoundingClientRect(),
                    b = control.getBoundingClientRect();
                  return (
                    !b.width ||
                    !b.height ||
                    a.right <= b.left ||
                    a.left >= b.right ||
                    a.bottom <= b.top ||
                    a.top >= b.bottom
                  );
                })
              );
            })
          ).toBe(true);
          await expect(
            page.getByRole('button', { name: 'Discoveries', exact: true })
          ).toBeVisible();
          await expect(page.locator('.tool-overlay .more-actions')).toContainText(
            '2 new ore veins · 1 water readings saved. No materials collected.'
          );
          await page.evaluate(() => {
            (window as any).mobileHud.stores.get('survey-tool').status =
              'Survey area is still loading. No charge spent.';
          });
          const scanStatus = page.locator('.tool-overlay [role=status]');
          await expect(scanStatus).toContainText('No charge spent');
          await expect
            .poll(() =>
              scanStatus.evaluate(
                (el) =>
                  el.getBoundingClientRect().bottom <=
                    el.parentElement!.getBoundingClientRect().bottom &&
                  el.scrollHeight <= el.clientHeight
              )
            )
            .toBe(true);
          await captureUi(page, info, `${viewport.width}x${viewport.height}-more.png`);
          await page.evaluate(() => {
            (window as any).mobileHud.stores.get('survey-tool').status =
              '2 new ore veins · 1 water readings saved. No materials collected.';
          });
          await page.locator('.tool-overlay .scan-details > summary').tap();
          await expect(page.locator('.tool-overlay .scan-details p')).toBeVisible();
          await page.locator('.tool-overlay .scan-details > summary').tap();
          await page.locator('.tool-overlay .more-actions > summary').tap();
        }
        if (viewport.height > viewport.width) {
          const fixedBottom = await page
            .locator('.crosshair-tooltip')
            .evaluate((el) => el.getBoundingClientRect().bottom);
          await page
            .locator('.tool-overlay .settings')
            .evaluate((el) => (el.scrollTop = el.scrollHeight));
          expect(
            await page
              .locator('.crosshair-tooltip')
              .evaluate((el) => el.getBoundingClientRect().bottom)
          ).toBeCloseTo(fixedBottom, 0);
          await expect(
            page.getByRole('button', { name: 'Deposit from pack', exact: true })
          ).toBeInViewport();
          const gap = await page.evaluate(
            () =>
              document.querySelector('.touch-actions')!.getBoundingClientRect().top -
              document.querySelector('.crosshair-tooltip')!.getBoundingClientRect().bottom
          );
          expect(gap).toBeGreaterThanOrEqual(7);
          expect(gap).toBeLessThanOrEqual(10);
        }
        await page
          .getByRole('button', { name: 'Deposit from pack', exact: true })
          .scrollIntoViewIfNeeded();
        await expect(
          page.getByRole('button', { name: 'Deposit from pack', exact: true })
        ).toBeInViewport();
        await page.locator('.tool-title').scrollIntoViewIfNeeded();
        await page.locator('.tool-title').tap();
        if (viewport.width === 375 && viewport.height === 667) {
          await expect
            .poll(() =>
              page.evaluate(
                () => (window as any).mobileHud.stores.get('notifications').queue.length
              )
            )
            .toBeGreaterThan(0);
          await expect(page.locator('.game-notices article').first()).toBeVisible();
        }
      }
    }
  }
  await page.evaluate(() => ((window as any).mobileHud.holdWalk = false));
  await page.getByRole('button', { name: 'Stop walking', exact: true }).tap();
  expect(await page.evaluate(() => (window as any).mobileHud.nav.state.active)).toBe(false);
  await page.getByRole('button', { name: 'Show local map', exact: true }).tap();
  await expect(
    page.getByRole('button', { name: 'Local map · Open navigation', exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Local map · Open navigation', exact: true }).tap();
  await expect(page.getByRole('navigation', { name: 'Touch shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.touch-navigation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open navigation', exact: true })).toBeFocused();
  for (const [label, store, property] of [
    ['Open mission menu', 'app', 'menuOpen'],
    ['Open quest journal', 'guidance', 'journalOpen'],
    ['Open orbital atlas', 'app', 'mapOpen'],
    ['Open performance panel', 'performance', 'panelOpen'],
    ['Inventory', 'inventory', 'isOpen'],
    ['Open construction', 'building', 'worldBuild'],
    ['Open Terr-A workshop', 'machine', 'workshop'],
  ]) {
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: label, exact: true }).tap();
    await expect
      .poll(() =>
        page.evaluate(([s, p]) => !!(window as any).mobileHud.stores.get(s)[p], [store, property])
      )
      .toBe(true);
    await expect(page.locator('.touch-navigation')).toHaveCount(0);
    await page.evaluate(() => {
      const s = (window as any).mobileHud.stores;
      s.get('guidance').closeJournal();
      s.get('app').setMenuOpen(false);
      s.get('app').setMapOpen(false);
      s.get('performance').panelOpen = false;
      s.get('inventory').isInventoryOpen = false;
      s.get('building').worldBuild = null;
      s.get('machine').closeMachine();
    });
  }
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await page.getByRole('button', { name: 'Equip scanner', exact: true }).tap();
  await expect
    .poll(() => page.evaluate(() => (window as any).mobileHud.inventory.loadout.hand?.id))
    .toBe('scanner');
  await expect(page.locator('.touch-navigation')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.tool-title').tap();
  await page.locator('.tool-overlay .more-actions > summary').tap();
  await page.getByRole('button', { name: 'Discoveries', exact: true }).tap();
  await expect
    .poll(() => page.evaluate(() => (window as any).mobileHud.stores.get('terra-ui').tab))
    .toBe('discoveries');
  expect(errors).toEqual([]);
});
