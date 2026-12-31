import { captureUi } from './helpers/uiAudit';
import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { fundDesign } from './helpers/construction';

// Explicitly funded layout fixture, not a fresh-save economy or device benchmark.
for (const screen of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'compact', width: 320, height: 640, touch: true },
  { name: 'landscape', width: 844, height: 390, touch: true },
])
  test(`anchored structure catalog stays usable on ${screen.name}`, async ({ browser }, info) => {
    const context = await browser.newContext({
      viewport: screen,
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (message) => {
      if (/Property .* was accessed during render but is not defined/.test(message.text()))
        errors.push(message.text());
    });
    try {
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(
        () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
        null,
        { timeout: 90000 }
      );
      await expect(page.locator('#loading_overlay')).toBeHidden();
      await fundDesign(page, 'replicator_01');
      // Funding this layout fixture completes the gather objective. Dismiss its
      // ordinary notice before collecting unobscured catalog captures.
      const fixtureNotice = page.getByRole('button', {
        name: /^Dismiss (Quest complete|\d+ objectives complete)$/,
        exact: true,
      });
      await expect(fixtureNotice.first()).toBeVisible();
      for (let i = 0; i < 6 && (await fixtureNotice.count()); i++)
        await fixtureNotice.first().click();
      await expect(fixtureNotice).toHaveCount(0);
      const stock = () =>
        page.evaluate(async () => {
          const bp = '/src/stores/buildingStore.ts',
            ip = '/src/stores/inventoryStore.ts';
          return JSON.stringify({
            sites: (await import(bp)).useBuildingStore().placedBuildings,
            items: (await import(ip)).useInventoryStore().items,
          });
        });
      const before = await stock();
      if (screen.touch) {
        await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
        await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
      } else {
        await page.locator('#canvas').focus();
        await page.keyboard.press('b');
      }
      const market = page.getByTestId('structure-market');
      await expect(market).toBeVisible();
      const buildMeasurements: unknown[] = [];
      const measureBuild = async (id: string, name: string) => {
        const button = market.getByTestId('build-blueprint-' + id);
        await expect(button).toHaveAccessibleName('Build ' + name + ' in 3D');
        await button.scrollIntoViewIfNeeded();
        const target = await button.evaluate((el) => {
          const box = el.getBoundingClientRect(),
            style = getComputedStyle(el);
          return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            background: style.backgroundColor,
            iconColor: getComputedStyle(el.querySelector('svg') as SVGElement).color,
            opacity: style.opacity,
            clear: el.contains(
              document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
            ),
          };
        });
        expect(target.width).toBeGreaterThanOrEqual(44);
        expect(target.height).toBeGreaterThanOrEqual(44);
        expect(target.x).toBeGreaterThanOrEqual(0);
        expect(target.y).toBeGreaterThanOrEqual(0);
        expect(target.x + target.width).toBeLessThanOrEqual(screen.width);
        expect(target.y + target.height).toBeLessThanOrEqual(screen.height);
        expect(target.background).not.toBe('transparent');
        expect(target.background).not.toBe('rgba(0, 0, 0, 0)');
        expect(target.iconColor).toBe('rgb(8, 33, 46)');
        expect(target.opacity).toBe('1');
        expect(target.clear).toBe(true);
        buildMeasurements.push({ id, ...target });
        return button;
      };
      await expect(page.getByTestId('blueprint-cost')).toHaveCount(0);
      const rack = market.locator('.rack');
      await expect
        .poll(() => rack.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      const tile = market.getByTestId('blueprint-storage_depot_01');
      await tile.scrollIntoViewIfNeeded();
      const buildStorage = market.getByTestId('build-blueprint-storage_depot_01');
      await expect(buildStorage).toBeHidden();
      await captureUi(page, info, 'structure-entry.png');
      if (screen.touch) await tile.tap({ position: { x: 8, y: 8 } });
      else {
        await tile.hover();
        await expect(buildStorage).toBeVisible();
        await page.mouse.move(1, 1);
        await expect(buildStorage).toBeHidden();
        await tile.focus();
      }
      const popover = page.getByRole('dialog', { name: 'Storage Zone', exact: true });
      await expect(popover).toBeVisible();
      await expect(page.getByTestId('blueprint-cost')).toHaveAttribute(
        'data-blueprint-id',
        'storage_depot_01'
      );
      await expect(popover.getByRole('button', { name: /^(Plan|Preview) in 3D$/ })).toHaveCount(0);
      await expect(popover.getByTestId('plan-blueprint')).toHaveCount(0);
      await expect(popover.getByTestId('preview-blueprint')).toHaveCount(0);
      // There is one floating detail renderer, rather than a permanently occupied footer.
      expect(await market.getByTestId('blueprint-cost').count()).toBe(0);
      await expect
        .poll(() => popover.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await expect
        .poll(async () => {
          const box = await popover.boundingBox();
          return (
            !!box &&
            box.x >= 7 &&
            box.y >= 7 &&
            box.x + box.width <= screen.width - 7 &&
            box.y + box.height <= screen.height - 7
          );
        })
        .toBe(true);
      if (screen.width >= 800) {
        await expect(popover).toHaveAttribute('data-placement', 'dock-left');
        const frame = await market.locator('..').boundingBox();
        const panel = await popover.boundingBox();
        expect(panel!.x + panel!.width).toBeLessThanOrEqual(frame!.x - 7);
      }
      await expect(buildStorage).toBeVisible();
      await expect(popover).toContainText('For Iron, use a Refinery');
      const art = await tile.locator('.stage').boundingBox();
      const button = await buildStorage.boundingBox();
      expect(button!.y).toBeGreaterThanOrEqual(art!.y + art!.height - 1);
      await expect(tile.locator('.caption')).toBeHidden();
      await measureBuild('storage_depot_01', 'Storage Zone');
      await captureUi(page, info, 'structure-details.png');
      const a = await tile.boundingBox(),
        p = await popover.boundingBox();
      if (!a || !p) throw Error('Missing catalog geometry');
      const overlap =
        Math.max(0, Math.min(a.x + a.width, p.x + p.width) - Math.max(a.x, p.x)) *
        Math.max(0, Math.min(a.y + a.height, p.y + p.height) - Math.max(a.y, p.y));
      expect(overlap).toBeLessThanOrEqual(1);
      expect(a.width).toBeLessThanOrEqual(150);
      if (!screen.touch) {
        await page.keyboard.press('ArrowDown');
        await expect(
          popover.getByRole('button', { name: 'Close Storage Zone', exact: true })
        ).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(tile).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(buildStorage).toBeFocused();
        await page.waitForTimeout(500); // longer than the hover-to-panel grace period
        await expect(buildStorage).toBeFocused();
        await page.keyboard.press('Shift+Tab');
      }
      // Follow an actual missing construction input without opening a second dialog.
      const ironRow = popover.getByRole('button', { name: 'How to make Iron', exact: true });
      if (screen.touch) await ironRow.tap();
      else await ironRow.click();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(popover.getByTestId('resource-recipe-guide')).toBeVisible();
      await expect(popover.getByRole('heading', { name: 'Iron', exact: true })).toBeVisible();
      await expect(
        popover.getByRole('spinbutton', { name: 'Ingredient batches', exact: true })
      ).toHaveValue('2');
      await expect
        .poll(() => popover.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath(`ingredient-guide-${screen.name}.png`) });
      expect(await stock()).toEqual(before);
      const back = popover.getByRole('button', { name: 'Back to Storage Zone', exact: true });
      // Do not let Playwright's action scrolling hide a clipped initial Back button.
      await expect
        .poll(async () => {
          const button = await back.boundingBox(),
            body = await popover.locator('.catalog-popover-body').boundingBox();
          if (!button || !body) return false;
          return (
            button.x >= body.x &&
            button.y >= body.y &&
            button.x + button.width <= body.x + body.width + 1 &&
            button.y + button.height <= body.y + body.height + 1 &&
            (await back.evaluate((el) => {
              const box = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
              );
            }))
          );
        })
        .toBe(true);
      // One UI-only synthetic event exercises real notification custody without
      // granting items, XP, or changing any production/resource state.
      const notice = await page.evaluate(async () => {
        const path = '/src/stores/notificationStore.ts';
        const notifications = (await import(path)).useNotificationStore();
        const id = notifications.notify(
          'info',
          'Catalog integration notice',
          'UI fixture only · no resource changes'
        );
        return { ...notifications.queue.find((entry: { id: number }) => entry.id === id) };
      });
      await page.waitForTimeout(220); // shared notice placement cadence is 180 ms
      const placement = await page.evaluate(async (id) => {
        const path = '/src/stores/notificationStore.ts';
        const notifications = (await import(path)).useNotificationStore();
        const panel = document.querySelector('.catalog-popover');
        if (!panel) throw Error('Ingredient popup disappeared during notice placement');
        const dialog = panel.getBoundingClientRect();
        const visible = [...document.querySelectorAll('.game-notices article')]
          .map((el) => {
            const rect = el.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          })
          .filter((rect) => rect.width > 0 && rect.height > 0);
        return {
          event: { ...notifications.queue.find((entry: { id: number }) => entry.id === id) },
          visible,
          dialog: { x: dialog.x, y: dialog.y, width: dialog.width, height: dialog.height },
        };
      }, notice.id);
      expect(placement.event).toEqual(notice);
      for (const rectangle of placement.visible) {
        expect(rectangle.x).toBeGreaterThanOrEqual(0);
        expect(rectangle.y).toBeGreaterThanOrEqual(0);
        expect(rectangle.x + rectangle.width).toBeLessThanOrEqual(screen.width);
        expect(rectangle.y + rectangle.height).toBeLessThanOrEqual(screen.height);
        const dialog = placement.dialog;
        const area =
          Math.max(
            0,
            Math.min(rectangle.x + rectangle.width, dialog.x + dialog.width) -
              Math.max(rectangle.x, dialog.x)
          ) *
          Math.max(
            0,
            Math.min(rectangle.y + rectangle.height, dialog.y + dialog.height) -
              Math.max(rectangle.y, dialog.y)
          );
        expect(area).toBeLessThanOrEqual(1);
      }
      const notificationEvidence = info.outputPath('notification-placement.json');
      writeFileSync(notificationEvidence, JSON.stringify({ notice, ...placement }, null, 2));
      await info.attach('notification-placement.json', {
        path: notificationEvidence,
        contentType: 'application/json',
      });
      const close = popover.getByRole('button', { name: 'Close Storage Zone', exact: true });
      if (screen.touch) await close.tap();
      else await close.click();
      await expect(popover).toHaveCount(0);
      const dismiss = page.getByRole('button', {
        name: 'Dismiss Catalog integration notice',
        exact: true,
      });
      // A full-width touch catalog can leave no safe notice slot even after its detail pane closes.
      // Retain the event and return to the walking HUD normally before expecting display.
      let returnedToHud = false;
      await page.waitForTimeout(220);
      if (!(await dismiss.isVisible())) {
        expect(
          await page.evaluate(async (id) => {
            const path = '/src/stores/notificationStore.ts';
            return {
              ...(await import(path))
                .useNotificationStore()
                .queue.find((entry: { id: number }) => entry.id === id),
            };
          }, notice.id)
        ).toEqual(notice);
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        await expect(page.getByTestId('world-build-view')).toBeHidden();
        returnedToHud = true;
      }
      await expect(dismiss).toBeVisible();
      await expect(dismiss).toBeInViewport();
      expect(
        await page.evaluate(async (id) => {
          const path = '/src/stores/notificationStore.ts';
          return {
            ...(await import(path))
              .useNotificationStore()
              .queue.find((entry: { id: number }) => entry.id === id),
          };
        }, notice.id)
      ).toEqual(notice);
      if (screen.touch) await dismiss.tap();
      else await dismiss.click();
      await expect
        .poll(() =>
          page.evaluate(async (id) => {
            const path = '/src/stores/notificationStore.ts';
            return (await import(path))
              .useNotificationStore()
              .queue.some((entry: { id: number }) => entry.id === id);
          }, notice.id)
        )
        .toBe(false);
      expect(await stock()).toEqual(before);
      if (returnedToHud) {
        if (screen.touch) {
          await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
          await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
        } else {
          await page.locator('#canvas').focus();
          await page.keyboard.press('b');
        }
        await expect(market).toBeVisible();
        await tile.scrollIntoViewIfNeeded();
      }
      // Return through the same ordinary catalog/material controls after dismissal.
      if (screen.touch) await tile.tap({ position: { x: 8, y: 8 } });
      else await tile.click({ position: { x: 8, y: 8 } });
      if (screen.touch) await ironRow.tap();
      else await ironRow.click();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expect(popover.getByRole('heading', { name: 'Iron', exact: true })).toBeVisible();
      if (screen.touch) await back.tap();
      else await back.click();
      await expect(popover.getByTestId('resource-recipe-guide')).toHaveCount(0);
      await expect(page.getByTestId('blueprint-cost')).toHaveAttribute(
        'data-blueprint-id',
        'storage_depot_01'
      );
      await expect(ironRow).toBeFocused();
      expect(await stock()).toEqual(before);
      await popover.getByRole('button', { name: 'How to supply' }).click();
      await expect(popover).toContainText('Iron');
      await page.screenshot({ path: info.outputPath(`structure-popover-${screen.name}.png`) });
      if (!screen.touch) {
        // Popover can be reached from the focused card without disappearing between them.
        await popover.getByRole('button', { name: 'Hide steps' }).hover();
        await page.waitForTimeout(220);
        await expect(popover).toBeVisible();
      }
      await page.keyboard.press('Escape');
      await expect(popover).toHaveCount(0);
      await expect(tile).toBeFocused();
      await captureUi(page, info, 'structure-return.png');
      await expect(market).toBeVisible();
      expect(await stock()).toEqual(before);
      if (!screen.touch) {
        // A pinned inspection can be dismissed normally and must not disable later hover.
        await tile.click({ position: { x: 8, y: 8 } });
        await expect(popover).toBeVisible();
        await page.mouse.click(100, 400);
        await expect(popover).toHaveCount(0);
        const other = market.getByTestId('blueprint-water_extractor_01');
        await other.scrollIntoViewIfNeeded();
        await other.hover();
        await expect(
          page.getByRole('dialog', { name: 'Water Extractor', exact: true })
        ).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(other).toBeFocused();
        expect(await stock()).toEqual(before);
      }
      const funded = market.getByTestId('blueprint-replicator_01');
      await funded.scrollIntoViewIfNeeded();
      if (screen.touch) await funded.tap({ position: { x: 8, y: 8 } });
      else await funded.click({ position: { x: 8, y: 8 } });
      await expect(market).toBeVisible();
      expect(await stock()).toEqual(before);
      const fundedPopover = page.getByRole('dialog', { name: 'Replicator', exact: true });
      await expect(fundedPopover).toBeVisible();
      await expect(
        fundedPopover.getByRole('button', { name: /^(Plan|Preview) in 3D$/ })
      ).toHaveCount(0);
      const build = await measureBuild('replicator_01', 'Replicator');
      if (screen.touch) await build.tap();
      else await build.click();
      await expect(market).toBeHidden();
      await expect(page.getByTestId('selected-structure')).toHaveAttribute(
        'data-blueprint-id',
        'replicator_01'
      );
      expect(await stock()).toEqual(before);
      writeFileSync(
        info.outputPath('build-targets.json'),
        JSON.stringify(buildMeasurements, null, 2)
      );
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
