import { expect, test } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { chooseOption } from './helpers/selection';

for (const touch of [true, false])
  test.describe(touch ? 'portrait' : 'desktop', () => {
    test.use({
      hasTouch: touch,
      viewport: touch ? { width: 390, height: 844 } : { width: 1366, height: 768 },
    });
    test('compare mixed recovery and install a shared mill for two presses', async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(
        () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
        undefined,
        { timeout: 30000 }
      );
      await expect(page.locator('#loading_overlay')).toBeHidden();
      const id = await page.evaluate(async () => {
        const game = (window as any).__GAME_DEBUG__,
          base = '/src/stores/',
          model = '/src/models/machines/Production.ts';
        const b = (await import(base + 'buildingStore.ts')).useBuildingStore();
        const p = (await import(base + 'productionStore.ts')).useProductionStore();
        const factory = game.placeBuildingNearPlayer('industrial_factory_01', 10, 8);
        const store = game.placeBuildingNearPlayer('storage_depot_01', -7, -8);
        b.placedBuildings.find((s: any) => s.id === factory).factoryLayout = 1;
        const fixture = '/scripts/qa/seed-sites.ts';
        const { seedSites } = await import(fixture);
        await seedSites(b, [factory, store]);
        await p.load();
        const { unitFor } = await import(model);
        if (
          !(await p.transact(({ production: s }: any) => {
            unitFor(s, store).stock = { iron: 60, wire: 60, power_core: 10 };
            return '';
          }))
        )
          throw Error(p.message);
        game.openMachineMenu(factory, 'industrial_factory_01');
        return factory;
      });
      const starter = page.getByTestId('factory-starter');
      await expect(starter).toBeVisible();
      const hits = await countUiClicks(page);
      if (!(await starter.evaluate((n) => n.hasAttribute('open'))))
        await starter.locator('summary').click();
      const select = starter.getByTestId('factory-starter-select');
      await select.click();
      const ore = page.getByRole('option', { name: /^Wire from ore/ });
      await expect(ore).toContainText('4 Iron Ore');
      await captureUi(page, info, 'picker.jpg', 85);
      await page.keyboard.press('Escape');
      await expect(starter).toBeVisible();
      await chooseOption(select, 'both');
      await expect(starter).toContainText('30 Regolith');
      await expect(starter).toContainText('2 Water');
      await expect(starter).toContainText('1 Silicon stays');
      await captureUi(page, info, 'starter.jpg', 85);
      const install = starter.getByTestId('install-line');
      if (touch) await install.tap();
      else await install.click();
      await expect(page.getByTestId('factory-bays')).toContainText('3 / 6 fitted');
      console.log('Factory decisions with picker cancellation', await hits.count());
      await hits.stop();
      await captureUi(page, info, 'installed.jpg', 85);
      const saved = await page.evaluate(async (id) => {
        const path = '/src/stores/productionStore.ts';
        const p = (await import(path)).useProductionStore();
        await p.load();
        return p.data.units[id].belts.map((b: any) => [b.from, b.to, b.item]);
      }, id);
      expect(saved).toEqual(
        expect.arrayContaining([
          [0, 3, 'iron'],
          [0, 4, 'silicon'],
        ])
      );
      // Run three fully funded wet batches through the actual installed floor.
      await page.evaluate(async (id) => {
        const path = '/src/stores/productionStore.ts',
          model = '/src/models/machines/Production.ts',
          buildings = '/src/stores/buildingStore.ts';
        const p = (await import(path)).useProductionStore();
        const { advanceProduction } = await import(model);
        const site = (await import(buildings))
          .useBuildingStore()
          .placedBuildings.find((s: any) => s.id === id);
        if (
          !(await p.transact(({ production: s }: any) => {
            const mill = s.units[id];
            mill.bays[0].batches = 3;
            mill.bays[4].batches = 2;
            mill.stock = { regolith: 45, water: 3 };
            for (let i = 0; i < 140; i++) advanceProduction(s, [site], () => 1, {});
            if (mill.stock.lithium !== 1 || mill.residue.lithium !== 5)
              throw Error('Missing trace recovery ' + JSON.stringify(mill));
            return 'Done';
          }))
        )
          throw Error(p.message);
      }, id);
      const collect = page.getByTestId('factory-collect-lithium');
      await collect.scrollIntoViewIfNeeded();
      await expect(collect).toBeEnabled();
      await captureUi(page, info, 'partial.jpg', 85);
      if (touch) await collect.tap();
      else await collect.click();
      await expect(collect).toHaveCount(0);
      expect(
        await page.evaluate(async (id) => {
          const path = '/src/stores/productionStore.ts';
          const p = (await import(path)).useProductionStore();
          await p.load();
          return [p.data.units[id].stock.lithium, p.data.units[id].residue.lithium];
        }, id)
      ).toEqual([0, 5]);
      expect(errors).toEqual([]);
    });
  });
