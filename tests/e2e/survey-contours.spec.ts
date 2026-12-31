import { expect, test } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { chooseStructure } from './helpers/construction';

for (const touch of [false, true]) {
  test.describe(touch ? 'touch' : 'desktop', () => {
    test.use({
      hasTouch: touch,
      isMobile: touch,
      viewport: touch ? { width: 906, height: 568 } : { width: 1280, height: 720 },
    });
    test('a paid scan shows terrain heat and build contours with live reserves', async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (e) => {
        if (e.type() === 'error' && /shader|WebGL|GL_INVALID/i.test(e.text()))
          errors.push(e.text());
      });
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
      // Fixture owns a scanner but no discoveries. Only a real scan may reveal a contour.
      await page.evaluate(async () => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const inv = stores.get('inventory');
        await inv.addItem(inv.currentPlayerId, inv.createItemFromId('scanner'));
        await inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
      });
      const layers = () =>
        page.evaluate(
          () =>
            (window as any).scene.meshes.filter(
              (m: any) =>
                /^Surveyed (ore veins|water cells)$/.test(m.name) &&
                !m.isPickable &&
                m.isVisible &&
                m.getTotalIndices() > 0
            ).length
        );
      const legend = page.getByTestId('water-survey-legend');
      await expect(legend).toContainText('Scan nearby');
      expect(await layers()).toEqual(0);
      const clicks = await countUiClicks(page, touch);
      if (touch) await page.getByRole('button', { name: 'Nearby scan', exact: true }).tap();
      else await page.getByRole('button', { name: 'Scan', exact: true }).click();
      await expect.poll(layers).toBe(2);
      await expect(legend).toContainText('Iron Ore');
      await expect(legend).toContainText('Silica Ore');
      await captureUi(page, info, 'scanner.png');
      if (touch && info.project.metadata.uiAudit) {
        await page.setViewportSize({ width: 390, height: 844 });
        await captureUi(page, info, 'portrait-scanner.png');
        await page.setViewportSize({ width: 906, height: 568 });
      }
      if (touch) await page.getByRole('button', { name: 'Empty hands (0)' }).tap();
      else await page.keyboard.press('Digit0');
      await expect.poll(layers).toBe(0);
      if (touch) {
        await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
        await page.getByRole('button', { name: 'Manage', exact: true }).tap();
      } else await page.keyboard.press('KeyN');
      await expect(page.getByTestId('world-build-view')).toHaveAttribute('data-camera', 'drone');
      await expect.poll(layers).toBe(2);
      await captureUi(page, info, 'build.png');
      // Project an actual saved vein to an unobstructed patch of terrain.
      const vein = await page.evaluate(async () => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const coords = '/src/models/terrain/OreCoordinates.ts';
        const { oreToEngine } = await import(coords);
        const scene = (window as any).scene,
          camera = scene.activeCamera;
        const Vector3 = camera.position.constructor;
        const viewport = camera.viewport.toGlobal(innerWidth, innerHeight);
        const deposits = Object.values(stores.get('production').data.ore.deposits) as any[];
        for (const deposit of deposits) {
          const point = oreToEngine(deposit);
          point.y = (window as any).terrainManager.sampleHeightAtEngine(point.x, point.z).y;
          const { x, y } = Vector3.Project(
            point,
            scene.getTransformMatrix().constructor.Identity(),
            camera.getTransformationMatrix(),
            viewport
          );
          if (
            document.elementFromPoint(x, y)?.matches('.surface') &&
            y > 120 &&
            y < innerHeight - 70
          )
            return { x, y, item: deposit.itemId, id: deposit.id };
        }
        throw Error('No exposed vein');
      });
      if (touch) await page.touchscreen.tap(vein.x, vein.y);
      else await page.mouse.move(vein.x, vein.y);
      const tip = page.getByTestId('survey-tip');
      await expect(tip).toContainText('48 left');
      await expect(tip.locator('[data-item-id="' + vein.item + '"]')).toBeVisible();
      await expect
        .poll(() =>
          tip
            .locator('img')
            .evaluateAll(
              (images) =>
                images.length > 0 &&
                images.every((img) => (img as HTMLImageElement).naturalWidth > 0)
            )
        )
        .toBe(true);
      await captureUi(page, info, 'vein.png');
      if (!touch) {
        // Stress depletion without waiting for a dig. The display must refresh on stationary hover.
        await page.evaluate(async (id) => {
          const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
            .$pinia._s;
          const p = stores.get('production');
          if (
            !(await p.transact(({ production }: any) => {
              production.ore.deposits[id].spent = 41;
              return '';
            }))
          )
            throw Error(p.message);
        }, vein.id);
        await expect(tip).toContainText('7 left');
        await captureUi(page, info, 'depletion.png');
        const panel = await page.getByTestId('command-panel').boundingBox();
        if (!panel) throw Error('Missing site inspector');
        await page.mouse.move(panel.x - 8, panel.y + panel.height / 2);
        await expect(tip).toContainText('Water');
        await expect(tip).not.toContainText('Iron Ore');
        await expect
          .poll(() => tip.evaluate((el) => el.getBoundingClientRect().right))
          .toBeLessThan(panel.x);
        await captureUi(page, info, 'inspector-edge.png');
        await page.mouse.move(1, 1);
      }
      await expect(tip).toBeHidden();
      const done = page.getByRole('button', { name: 'Done', exact: true });
      if (touch) await done.tap();
      else await done.click();
      await expect(page.getByTestId('world-build-view')).toBeHidden();
      await expect.poll(layers).toBe(0);
      expect(await clicks.count()).toBe(touch ? 6 : 2);
      await clicks.stop();
      if (touch) await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
      else await page.keyboard.press('KeyN');
      await chooseStructure(page, 'water_tank_01');
      const footprint = page.getByTestId('world-footprint');
      await expect(footprint).toBeVisible();
      const [x, y] = touch ? [155, 167] : [322, 223];
      if (touch) await page.touchscreen.tap(x, y);
      else {
        await page.mouse.click(x, y);
        await page.mouse.move(x + 1, y);
      }
      await expect(tip).toContainText('Water');
      await expect(tip).toContainText('Iron Ore');
      await expect(page.getByTestId('rotation-handle')).toBeVisible();
      await expect(footprint.locator('text')).toContainText('Plan only');
      await expect
        .poll(() =>
          tip.evaluate((el) => {
            const t = el.getBoundingClientRect();
            return Array.from(
              document.querySelectorAll('.footprint > polygon, .footprint > g')
            ).every((element) => {
              const b = element.getBoundingClientRect();
              return b.right < t.left || b.left > t.right;
            });
          })
        )
        .toBe(true);
      await captureUi(page, info, 'preview.png');
      if (touch) await done.tap();
      if (!touch) {
        // A pump still owns its full placement map and on/off switch, even after a paid scan.
        await chooseStructure(page, 'water_extractor_01');
        const map = page.getByTestId('ice-map');
        await expect(map).toHaveAttribute('aria-pressed', 'true');
        await expect(page.getByTestId('placement-survey')).toContainText('Surveyed in reach');
        await expect.poll(layers).toBe(1);
        await expect(page.locator('.ice-reading').first()).toBeVisible();
        await captureUi(page, info, 'pump.png');
        await map.click();
        await expect(page.locator('.ice-reading')).toHaveCount(0);
        await expect.poll(layers).toBe(1);
        await map.click();
        await expect(page.locator('.ice-reading').first()).toBeVisible();
        await done.click();
        await expect.poll(layers).toBe(0);
      }
      expect(errors).toEqual([]);
    });
  });
}
