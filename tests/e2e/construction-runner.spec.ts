import { expect, test } from '@playwright/test';
import { chooseStructure, fundDesign, startOnLevelPlot, surfaceMove } from './helpers/construction';

for (const touch of [false, true])
  test.describe(touch ? 'compact touch' : 'desktop', () => {
    test.use({
      viewport: touch ? { width: 906, height: 566 } : { width: 1280, height: 720 },
      hasTouch: touch,
      isMobile: touch,
    });
    test('Panning leaves Terr-A still, Approach walks to reach and footprint clearance stays automatic', async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await startOnLevelPlot(page);
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
      await fundDesign(page, 'replicator_01');
      // Include reserve fill because Approach stops at a different plot.
      await page.evaluate(async () => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const inv = stores.get('inventory');
        await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 3));
      });
      const sample = () =>
        page.evaluate(async () => {
          const pp = '/src/stores/playerStore.ts',
            bp = '/src/stores/buildingStore.ts';
          const player = (await import(pp)).usePlayerStore().selfPlayer;
          const buildings = (await import(bp)).useBuildingStore();
          const { x, z } = (window as any).scene.getMeshByName('playerFoot_' + player.id).position;
          const aim = buildings.worldAim;
          return {
            x,
            z,
            speed: player.move.speedType,
            running: player.move.forward.isMoving,
            distance: aim ? Math.hypot(x - aim.x, z - aim.z) : 0,
          };
        });
      const start = await sample();
      const travel = async () => {
        const p = await sample();
        return Math.hypot(p.x - start.x, p.z - start.z);
      };
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyN');
      const ui = page.getByTestId('world-build-view');
      await expect(ui).toHaveAttribute('data-camera', 'drone');
      await page.screenshot({ path: info.outputPath('initial.png') });
      expect(await travel()).toBeLessThan(0.05);
      if (touch) {
        const cdp = await page.context().newCDPSession(page);
        for (let i = 0; i < 6; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [
              { x: 356 - i * 28, y: 245, id: 1 },
              { x: 475 - i * 28, y: 245, id: 2 },
            ],
          });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await surfaceMove(page, 750, 345);
        await page.mouse.down({ button: 'right' });
        await surfaceMove(page, 530, 345, { steps: 5 });
        await page.mouse.up({ button: 'right' });
      }
      expect((await sample()).running).toBe(false);
      expect(await travel()).toBeLessThan(0.05);
      const hit = touch ? 'tap' : 'click';
      const center = ui.getByRole('button', { name: 'Center on player' });
      await center[hit]();
      await ui.getByRole('button', { name: 'Pan', exact: true })[hit]();
      await chooseStructure(page, 'replicator_01');
      const aim = async (offset: number) => {
        const { x, z } = await sample();
        const point = await page.evaluate(
          ({ x, z }) => {
            const scene = (window as any).scene,
              camera = scene.activeCamera;
            const v = camera.position.constructor;
            const ground = (window as any).terrainManager.sampleHeightAtEngine(x, z);
            const p = v.Project(
              new v(x, ground.y, z),
              scene.getTransformMatrix().constructor.Identity(),
              scene.getTransformMatrix(),
              camera.viewport.toGlobal(innerWidth, innerHeight)
            );
            if (!document.elementFromPoint(p.x, p.y)?.closest('[data-testid="world-ground"]'))
              throw Error('Projected plot is obscured');
            return { x: p.x, y: p.y };
          },
          { x: x + offset, z }
        );
        if (touch) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
      };
      for (let i = 0; i < 4; i++) await ui.getByRole('button', { name: 'Zoom out' })[hit]();
      await aim(-21);
      const approach = ui.getByRole('button', { name: 'Approach', exact: true });
      await expect(approach).toBeEnabled();
      expect(await travel()).toBeLessThan(0.05);
      await approach[hit]();
      await expect.poll(travel).toBeGreaterThan(3);
      await expect(approach).toBeHidden();
      await expect.poll(async () => (await sample()).running).toBe(false);
      await center[hit]();
      await aim(0);
      await expect(ui).toContainText('Moving clear');
      await page.screenshot({ path: info.outputPath('clearing.png') });
      const build = page.getByTestId('world-place');
      await expect(build).toBeEnabled();
      expect((await sample()).distance).toBeGreaterThanOrEqual(2);
      await page.screenshot({ path: info.outputPath('ready.png') });
      if (touch) await build.tap();
      else await build.click();
      await expect(ui.locator('[data-pin]')).toHaveCount(1);
      if (touch) {
        await ui.getByRole('button', { name: 'Done', exact: true }).tap();
      } else {
        await page.keyboard.down('KeyW');
        expect((await sample()).running).toBe(false);
        await page.keyboard.up('KeyW');
        await page.keyboard.press('Escape');
      }
      await expect(ui).toBeHidden();
      const finish = await sample();
      expect(finish.running).toBe(false);
      await expect
        .poll(() => page.evaluate(() => (window as any).scene.activeCamera.name))
        .not.toBe('construction-view');
      expect((await sample()).x).toBeCloseTo(finish.x, 1);
      expect((await sample()).z).toBeCloseTo(finish.z, 1);
      await page.screenshot({ path: info.outputPath('exit.png') });
      expect(errors).toEqual([]);
    });
  });
