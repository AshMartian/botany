import { test, expect } from '@playwright/test';

for (const belt of [false, true])
  test(
    belt
      ? 'resume a blocked construction belt and use Terr-D to collect the output'
      : 'stage pack inputs and follow a real two-way Terr-D construction delivery',
    async ({ page }, info) => {
      test.setTimeout(160000);
      const errors: string[] = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.route('**/mars/patch_29_29.raw', (route) =>
        route.fulfill({
          contentType: 'application/octet-stream',
          headers: { 'access-control-allow-origin': '*' },
          body: Buffer.alloc(128 * 128 * 2, 136),
        })
      );
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
      const ids = await page.evaluate(async (belt) => {
        const files = [
          '/src/stores/buildingStore.ts',
          '/src/stores/productionStore.ts',
          '/src/stores/inventoryStore.ts',
          '/src/models/machines/Production.ts',
        ];
        const b = (await import(files[0])).useBuildingStore(),
          p = (await import(files[1])).useProductionStore(),
          inv = (await import(files[2])).useInventoryStore();
        const place = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer;
        const ids = {
          source: place('storage_depot_01', -12, 7),
          truck: place('hauler_01', -2, -9),
          factory: place('refinery_01', 12, 7),
          grid: place('solar_array_01', -20, -8),
        };
        const seedModule = '/scripts/qa/seed-sites.ts';
        await (await import(seedModule)).seedSites(b, Object.values(ids));
        await p.load();
        await inv.addItem(
          inv.currentPlayerId,
          (await import(files[3])).productionItem('regolith', 2)
        );
        // Two batches smelt four ore into the two Iron required by the Storage Zone.
        await inv.addItem(
          inv.currentPlayerId,
          (await import(files[3])).productionItem('iron_ore', 4)
        );
        if (belt) {
          const sp = '/src/stores/sitePlanStore.ts';
          const plan = (await import(sp)).useSitePlanStore();
          await inv.addItem(
            inv.currentPlayerId,
            (await import(files[3])).productionItem('iron', 3)
          );
          await inv.addItem(
            inv.currentPlayerId,
            (await import(files[3])).productionItem('wire', 12)
          );
          if (
            !(await plan.commitLine({
              kind: 'belt',
              item: 'iron_ore',
              from: ids.source,
              to: ids.factory,
              bends: [],
              reserve: 0,
              fast: false,
            }))
          )
            throw Error(plan.message);
          if (!(await plan.changeLine(plan.lines[0].id))) throw Error(plan.message);
        }
        return ids;
      }, belt);
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyN');
      const world = page.getByTestId('world-build-view');
      await world.getByRole('button', { name: 'Structures', exact: true }).click();
      const market = world.getByTestId('structure-market');
      await market.getByTestId('blueprint-storage_depot_01').hover();
      await page.mouse.down();
      await page.mouse.up();
      // The shared catalog popover is teleported outside the scrollable market.
      const quote = page.getByTestId('blueprint-cost');
      await expect(quote).toHaveAttribute('data-blueprint-id', 'storage_depot_01');
      await expect(quote.getByRole('checkbox', { name: 'Auto haul' })).toBeChecked();
      await quote.getByRole('button', { name: 'Queue missing materials' }).click();
      const tracker = world.getByTestId('supply-tracker');
      await expect(tracker).toBeVisible();
      const tick = (until: string) =>
        page.evaluate(
          async ({ ids, until }) => {
            const pp = '/src/stores/productionStore.ts',
              rp = '/src/services/RoverService.ts';
            const p = (await import(pp)).useProductionStore();
            const { sceneGroundNavigation } = await import(rp);
            for (let i = 0; i < 165; i++) {
              const u = p.data.units;
              if (
                until === 'done'
                  ? u[ids.source]?.stock.iron === 2
                  : u[ids.truck]?.cargo?.itemId === until && u[ids.truck]?.motion?.path.length
              )
                break;
              while (p.busy) await new Promise((r) => setTimeout(r, 12));
              await p.tick(() => sceneGroundNavigation(window.scene));
            }
            const u = p.data.units;
            return {
              truck: u[ids.truck],
              depot: u[ids.source],
              factory: u[ids.factory],
              hauled: p.data.hauled,
            };
          },
          { ids, until }
        );
      if (belt) {
        const resume = tracker.getByRole('button', { name: 'Resume belt' });
        await expect(resume).toBeVisible();
        await world.locator('[data-route]').hover();
        await expect(tracker.locator('article.stuck')).toHaveClass(/lit/);
        await page.screenshot({ path: info.outputPath('blocked.png') });
        await resume.click();
        await expect(resume).toHaveCount(0);
        await expect(world.locator('[data-route] .flow-glyph.go')).toBeVisible();
        await page.screenshot({ path: info.outputPath('belt.png') });
      }
      for (const id of belt ? ['iron'] : ['iron_ore', 'iron']) {
        const result = await tick(id);
        expect(result, JSON.stringify(result)).toMatchObject({ truck: { cargo: { itemId: id } } });
        const row = tracker.locator('[data-supply-site="' + ids.truck + '"]');
        await row.hover({ timeout: 4000 });
        await expect(world.locator('[data-pin="' + ids.truck + '"]')).toHaveClass(/lit/);
        await page.screenshot({ path: info.outputPath(id + '.png') });
      }
      expect(await tick('done')).toMatchObject({
        depot: { stock: { iron: 2 } },
        hauled: belt ? 2 : 6,
      });
      const ready = tracker.getByRole('button', { name: 'Ready to place' });
      await expect(ready).toBeVisible();
      await page.screenshot({ path: info.outputPath('delivered.png') });
      await ready.click();
      await expect(world.getByTestId('world-place')).toBeVisible();
      expect(errors).toEqual([]);
    }
  );
