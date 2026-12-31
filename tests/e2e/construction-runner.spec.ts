import { expect, test } from '@playwright/test';
import { chooseStructure, fundDesign, surfaceClick, surfaceMove } from './helpers/construction';

for (const touch of [false, true])
  test.describe(touch ? 'compact touch' : 'desktop', () => {
    test.use({
      viewport: touch ? { width: 906, height: 566 } : { width: 1280, height: 720 },
      hasTouch: touch,
      isMobile: touch,
    });
    test('Terr-A runs with a manual pan, clears the ghost and stops on exit', async ({
      page,
    }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
      await fundDesign(page, 'replicator_01');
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
      await expect.poll(async () => (await sample()).speed).toBe('Run');
      await page.screenshot({ path: info.outputPath('run.png') });
      await expect.poll(travel).toBeGreaterThan(3);
      await expect.poll(async () => (await sample()).running).toBe(false);
      await ui.getByRole('button', { name: 'Center on player' }).click();
      await chooseStructure(page, 'replicator_01');
      await expect(ui).toHaveAttribute('data-camera', 'drone');
      if (touch) {
        const width = parseFloat((await ui.getAttribute('data-ground-width')) ?? '');
        await page.touchscreen.tap(width / 2, 300);
      } else await surfaceClick(page, 640, 387);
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
        await expect.poll(async () => (await sample()).running).toBe(true);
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
