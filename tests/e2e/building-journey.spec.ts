import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { chooseWorldTool } from './helpers/construction';
import { captureUi } from './helpers/uiAudit';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fundDesign } from './helpers/construction';

// Seeded catalog presentation check only. Uses the dev source/debug interface;
// not a paid fresh-start, resource progression, physical-device or timing claim.
// Run against the release owner's isolated source host with
// VUE_APP_RESOURCES_PATH=/resources/. This file does not start/stop any host.
const profiles = [
  { name: 'desktop', viewport: { width: 1280, height: 820 }, touch: false },
  { name: 'touch', viewport: { width: 344, height: 740 }, touch: true },
  { name: 'landscape', viewport: { width: 844, height: 390 }, touch: true },
];

async function stock(page: Page) {
  return page.evaluate(async () => {
    const buildingPath = '/src/stores/buildingStore.ts';
    const inventoryPath = '/src/stores/inventoryStore.ts';
    const building = (await import(buildingPath)).useBuildingStore();
    const inventory = (await import(inventoryPath)).useInventoryStore();
    return {
      sites: building.placedBuildings.map((s: { id: string }) => s.id).sort(),
      pack: inventory.items.map((item: { id: string; quantity: number; stackId: string }) => [
        item.id,
        item.quantity,
        item.stackId,
      ]),
    };
  });
}
async function target(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  if (!box) throw Error('No control bounds');
  expect(box.height).toBeGreaterThanOrEqual(43.9);
  expect(box.width).toBeGreaterThanOrEqual(43.9);
  expect(
    await locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return hit === el || (!!hit && el.contains(hit));
    })
  ).toBe(true);
}
async function rightDock(dialog: Locator, width: number, height: number) {
  const box = await dialog.boundingBox();
  if (!box) throw Error('Missing creation dialog');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  expect(width - box.x - box.width).toBeLessThanOrEqual(20);
  expect(box.width).toBeLessThanOrEqual(440.5);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

for (const profile of profiles) {
  test.describe(`building journey · ${profile.name}`, () => {
    test.use({ viewport: profile.viewport, hasTouch: profile.touch, isMobile: profile.touch });
    test('shares prerequisite order, preserves planning and reveals optional kit recipes', async ({
      page,
    }, info) => {
      test.setTimeout(240_000);
      page.setDefaultTimeout(20_000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.stack || e.message));
      await seedLegacyTerrainLocation(page);
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(
        () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
        null,
        { timeout: 90_000 }
      );
      await expect(page.locator('#loading_overlay')).toBeHidden();
      if (process.env.BUILDING_QA_SHADER_DIAGNOSTIC === '1')
        await page.evaluate(() => {
          const main = (window as any).scene.getEngine(),
            proto = main.constructor.prototype;
          const data: any[] = [];
          (window as any).__catalogShaderTrace = data;
          const state = (engine: any) => ({
            main: engine === main,
            disposed: engine.isDisposed,
            scenes: engine.scenes.map((s: any) => ({ id: s.uid, disposed: s.isDisposed })),
            virtual: engine._virtualScenes?.map((s: any) => ({
              id: s.uid,
              disposed: s.isDisposed,
              meshes: s.meshes.length,
            })),
          });
          const bind = proto.bindSamplers;
          proto.bindSamplers = function (effect: any) {
            if (!effect.getPipelineContext() && data.length < 50)
              data.push({
                op: 'null-pipeline',
                time: performance.now(),
                engine: state(this),
                effect: { name: effect.name, disposed: effect.isDisposed },
              });
            return bind.call(this, effect);
          };
          const dispose = proto.dispose;
          proto.dispose = function (...args: any[]) {
            if (data.length < 50)
              data.push({ op: 'dispose-engine', time: performance.now(), engine: state(this) });
            return dispose.apply(this, args);
          };
        });

      await fundDesign(page, 'replicator_01');
      const before = await stock(page);
      if (profile.touch) {
        await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
        await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
      } else {
        await page.locator('#canvas').focus();
        await page.keyboard.press('b');
      }
      const world = page.getByTestId('world-build-view');
      await expect(world).toHaveAttribute('data-camera', 'drone');
      const market = world.getByTestId('structure-market');
      await expect(market).toBeVisible();
      const marketOrder = await market
        .locator('button[data-testid^="blueprint-"]')
        .evaluateAll((cards) =>
          cards.map((card) => (card.getAttribute('data-testid') ?? '').slice('blueprint-'.length))
        );
      expect(marketOrder.slice(0, 8)).toEqual([
        'replicator_01',
        'refinery_01',
        'wind_turbine_01',
        'solar_array_01',
        'power_pylon_01',
        'floodlight_01',
        'powerpack_01',
        'water_extractor_01',
      ]);
      for (const id of ['restaurant_01', 'grocery_01', 'freezer_01', 'digester_01']) {
        expect(marketOrder.indexOf(id)).toBeGreaterThan(marketOrder.indexOf('hydroponics_01'));
      }
      expect(new Set(marketOrder).size).toBe(marketOrder.length);
      expect(marketOrder.indexOf('water_extractor_01')).toBeLessThan(
        marketOrder.indexOf('terrain_pad_01')
      );
      expect(marketOrder.indexOf('excavator_01')).toBeGreaterThan(
        marketOrder.indexOf('storage_depot_01')
      );
      expect(marketOrder.indexOf('industrial_factory_01')).toBeGreaterThan(
        marketOrder.indexOf('terrain_pad_01')
      );
      const quote = page.getByTestId('blueprint-cost');
      const inspect = async (id: string) => {
        const card = market.getByTestId('blueprint-' + id);
        await card.scrollIntoViewIfNeeded();
        if (profile.touch) await card.tap();
        else await card.hover();
        await expect(quote).toHaveAttribute('data-blueprint-id', id);
        await expect(page.locator('.catalog-popover')).toBeVisible();
      };
      const collapse = async () => {
        await page.locator('.catalog-popover > header button')[profile.touch ? 'tap' : 'click']();
        await expect(quote).toHaveCount(0);
      };
      await inspect('replicator_01');
      await expect(quote).toContainText('Survey Shovel from 2 loose Iron');
      await expect(quote).toContainText('5 kW internal RTG');
      await collapse();
      await inspect('storage_depot_01');
      await expect(quote).toContainText('300 m');
      await expect(quote).toContainText('80 m');
      await collapse();
      await market.getByLabel('Search structures').fill('moxie');
      await expect(market.locator('button[data-testid^="blueprint-"]')).toHaveCount(1);
      await expect(market.getByTestId('blueprint-moxie_01')).toBeVisible();
      await market.getByLabel('Search structures').fill('');
      await captureUi(page, info, 'journey-market.png');
      await chooseWorldTool(page, 'Craft', profile.touch);
      const hub = page.getByTestId('build-menu-overlay');
      await expect(hub).toBeVisible();
      await hub.getByTestId('tab-build')[profile.touch ? 'tap' : 'click']();
      const dialog = hub.getByRole('dialog');
      await rightDock(dialog, profile.viewport.width, profile.viewport.height);
      const hubOrder = await hub
        .locator('[data-testid^="blueprint-card-"]')
        .evaluateAll((cards) =>
          cards.map((card) =>
            (card.getAttribute('data-testid') ?? '').slice('blueprint-card-'.length)
          )
        );
      expect(hubOrder).toEqual(marketOrder);
      await expect(hub.getByTestId('blueprint-card-excavator_01')).toContainText('6 kW demand');
      await expect(hub.getByTestId('blueprint-card-water_extractor_01')).toContainText(
        '8 kW demand'
      );
      await expect(hub.getByTestId('blueprint-card-rover_pad_01')).toContainText('5 kW demand');
      await expect(hub.getByTestId('blueprint-card-terrain_pad_01')).toContainText(
        'Concrete needs water'
      );
      if (info.project.metadata.uiAudit) await captureUi(page, info, 'journey-build-entry.png');
      await target(hub.getByTestId('place-button-replicator_01'));
      await captureUi(page, info, 'journey-build-dock.png');
      await hub.getByTestId('tab-craft')[profile.touch ? 'tap' : 'click']();
      expect(
        await hub
          .locator('[data-testid^="recipe-card-"]')
          .evaluateAll((cards) =>
            cards
              .slice(0, 6)
              .map((card) => (card.getAttribute('data-testid') ?? '').slice('recipe-card-'.length))
          )
      ).toEqual([
        'craft_shovel',
        'craft_wire',
        'craft_scanner',
        'craft_alternator',
        'craft_battery',
        'craft_rotor_blade',
      ]);
      await expect(hub.getByTestId('recipe-card-craft_solar_array_kit')).toHaveCount(0);
      const search = hub.getByLabel('Search recipes');
      await search.fill('solar array kit');
      await expect(hub.getByTestId('recipe-card-craft_solar_array_kit')).toBeVisible();
      await expect(
        hub.getByRole('button', { name: 'Show portable kits (optional)', exact: true })
      ).toHaveCount(0);
      await hub.getByTestId('recipe-card-craft_solar_array_kit').scrollIntoViewIfNeeded();
      await rightDock(dialog, profile.viewport.width, profile.viewport.height);
      await captureUi(page, info, 'journey-craft-kits.png');
      expect(await stock(page)).toEqual(before);
      if (process.env.BUILDING_QA_SHADER_DIAGNOSTIC === '1') {
        const fs = await import('node:fs');
        fs.writeFileSync(
          info.outputPath('shader-diagnostic.json'),
          JSON.stringify(await page.evaluate(() => (window as any).__catalogShaderTrace), null, 2)
        );
      }
      expect(errors).toEqual([]);
    });
  });
}
