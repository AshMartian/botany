import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { chooseStructure, fundDesign } from './helpers/construction';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { ready, seedLegacyTerrainLocation } from './helpers/excavatorReview';

async function target(page: Page, x: number, z: number) {
  return page.evaluate(
    ({ x, z }) => {
      const scene = window.scene;
      const camera = scene.activeCamera!;
      const V = camera.position.constructor as any;
      const M = camera.getWorldMatrix().constructor as any;
      const ground = window.terrainManager!.sampleHeightAtEngine(x, z)!;
      const p = V.Project(
        new V(x, ground.y, z),
        M.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(innerWidth, innerHeight)
      );
      return { x: p.x, y: p.y };
    },
    { x, z }
  );
}

for (const scenario of ['desktop', 'compact touch', 'steering']) {
  const touch = scenario === 'compact touch';
  const steering = scenario === 'steering';
  test.describe(scenario, () => {
    test.use({
      viewport: touch ? { width: 906, height: 566 } : { width: 1366, height: 768 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: 'reduce',
    });
    test(
      steering
        ? 'middle click replaces a blocked walk and middle drag only orbits'
        : 'drone outlines conflicts, repairs a shallow cut and builds on the restored surface',
      async ({ page, context, baseURL }, info) => {
        if (!baseURL) throw Error('Missing game URL');
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
        const raw = Buffer.alloc(128 * 128 * 2);
        for (let i = 0; i < 128 ** 2; i++) raw.writeUInt16LE(32768, 2 * i);
        await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
          r.fulfill({ body: raw, contentType: 'application/octet-stream' })
        );
        await seedLegacyTerrainLocation(page);
        await page.goto('/?quality=balanced');
        await page.getByRole('button', { name: /^play/i }).first().click();
        await ready(page);
        await fundDesign(page, 'excavator_01');
        // A prepared, persisted scoop plus enough stock for the separate repair.
        await fundDesign(page, 'replicator_01');
        const home = await page.evaluate(async (steering) => {
          const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
            .$pinia._s;
          const b = stores.get('building'),
            player = stores.get('player').selfPlayerId;
          const { x, y, z } = window.scene.getMeshByName('playerFoot_' + player)!.position;
          const site = (id: string, blueprintId: string, dx: number) => ({
            id,
            blueprintId,
            placedByPlayerId: player,
            position: { x: x + dx, y, z: z + 5 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          });
          b.placedBuildings = [
            site('rig', 'excavator_01', -3.3),
            site('depot', 'storage_depot_01', 3.3),
          ];
          const seedModule = '/scripts/qa/seed-sites.ts';
          await (await import(seedModule)).seedSites(b, ['rig', 'depot']);
          if (!steering) {
            const services = '/src/services/ExcavationService.ts',
              coordinates = '/src/models/terrain/OreCoordinates.ts';
            const service = (await import(services)).excavationService(window.scene);
            const { engineToOre } = await import(coordinates);
            const floor = window.terrainManager!.sampleHeightAtEngine(x - 8, z)!;
            const center = engineToOre({ x: x - 8, y: floor.y - 0.2, z });
            const at = { x: center.x, y: center.y, z: center.z };
            const production = stores.get('production');
            await service.prepareCut(
              JSON.parse(JSON.stringify(production.data)),
              at,
              0.95,
              'placement-scoop'
            );
            if (
              !(await production.transact((draft: any) => {
                const result = service.cut(draft.production, at, 0.95, true, 'placement-scoop');
                draft.production.excavation = result.state;
                draft.production.ore = result.ore;
                return 'Prepared shallow excavation';
              }))
            )
              throw Error(production.message);
          }
          b.enterWorldBuild();
          return { x, z };
        }, steering);
        const ui = page.getByTestId('world-build-view');
        const ring = ui.getByTestId('world-footprint');
        const rig = ui.locator('[data-pin="rig"]');
        const highlight = ui.locator('[data-site-boundary="rig"]');
        const blockers = ui.locator('[data-blocking-site]');
        const build = ui.getByTestId('world-place');
        const shot = (name: string) => captureUi(page, info, name + '.jpg', 94);
        await expect(ui).toHaveAttribute('data-camera', 'drone');
        // Frame the prepared layout through ordinary camera controls. Labels can
        // otherwise fall beneath the inspector at the drone's initial close range.
        for (let i = 0; i < 3 && !(await rig.isVisible()); i++)
          await ui
            .getByRole('button', { name: 'Zoom out', exact: true })
            [touch ? 'tap' : 'click']();
        await shot('before');
        await expect(rig).toBeVisible();
        if (steering) {
          await ui.getByRole('button', { name: 'Center on player' }).click();
          const surface = ui.getByTestId('world-ground');
          const middle = async (dx: number, dz: number) => {
            const p = await target(page, home.x + dx, home.z + dz);
            await page.mouse.click(p.x, p.y, { button: 'middle' });
          };
          const read = () =>
            page.evaluate(() => {
              const player = (
                document.querySelector('#app') as any
              ).__vue_app__.config.globalProperties.$pinia._s.get('player');
              const { x, z } = window.scene.getMeshByName(
                'playerFoot_' + player.selfPlayerId
              )!.position;
              return {
                x,
                z,
                visible: window.scene.getMeshByName('construction-trail')?.isEnabled(),
              };
            });
          await middle(3.3, 5);
          await expect(surface).toHaveAttribute('data-walk', 'blocked');
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          );
          await shot('blocked-walk');
          await middle(7, 0);
          await expect(surface).toHaveAttribute('data-walk', 'walking');
          await expect.poll(async () => (await read()).visible).toBe(true);
          await expect.poll(async () => (await read()).x - home.x).toBeGreaterThan(0.65);
          await shot('walking');
          await middle(-3, -5);
          await expect
            .poll(async () => {
              const p = await read();
              return Math.hypot(p.x - home.x + 3, p.z - home.z + 5);
            })
            .toBeLessThan(0.45);
          await expect.poll(async () => (await read()).visible).toBe(false);
          const beforeOrbit = await read();
          const anchor = await target(page, home.x, home.z);
          await page.mouse.move(anchor.x, anchor.y);
          await page.mouse.down({ button: 'middle' });
          await page.mouse.move(anchor.x - 90, anchor.y + 20, { steps: 6 });
          await page.mouse.up({ button: 'middle' });
          await expect(surface).toHaveAttribute('data-walk', 'idle');
          expect((await read()).x).toBeCloseTo(beforeOrbit.x, 1);
          await page.reload();
          await page.getByRole('button', { name: /^play/i }).first().click();
          await ready(page);
          expect((await read()).visible).toBeFalsy();
          expect(errors).toEqual([]);
          return;
        }
        const count = await countUiClicks(page, touch);
        const cdp = await context.newCDPSession(page);
        if (touch) {
          const box = (await rig.boundingBox())!;
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
          });
        } else await rig.hover();
        await expect(highlight).toBeVisible();
        await expect(highlight).toHaveCSS('pointer-events', 'none');
        expect(await count.count()).toBe(0);
        await shot('inspection');
        if (touch)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        else await page.mouse.move(1, 1);
        await expect(highlight).toBeHidden();
        await expect(page.getByTestId('building-inspector')).toBeHidden();
        await count.stop();
        await chooseStructure(page, 'excavator_01');
        await expect(ring).toBeVisible();
        const placement = await countUiClicks(page, touch);
        const pick = async (dx: number, dz: number) => {
          const p = await target(page, home.x + dx, home.z + dz);
          if (touch) await page.touchscreen.tap(p.x, p.y);
          else await page.mouse.click(p.x, p.y);
        };
        await pick(0, 5);
        await expect(blockers).toHaveCount(2);
        await expect(ring).toContainText('2 structures too close');
        await expect(build).toBeDisabled();
        await shot('conflict');
        await placement.stop();
        const fill = ui.getByTestId('fill-ground');
        const dig = ring.locator('[data-excavation="cut"]');
        const stock = () =>
          page.evaluate(async () => {
            const resource = '/src/stores/materialStore.ts';
            return (await import(resource)).useMaterialStore().count('Regolith');
          });
        const before = await stock();
        await pick(-8, 0);
        await expect(dig).toBeVisible();
        await expect(build).toBeDisabled();
        await fill[touch ? 'tap' : 'click']();
        await expect(fill).toHaveText(/Fill · 1 Regolith/);
        await expect.poll(stock).toBe(before);
        await shot('backfill');
        await fill[touch ? 'tap' : 'click']();
        await expect(dig).toHaveCount(0);
        await expect.poll(stock).toBe(before - 1);
        await expect(build).toBeEnabled();
        await pick(0, 5);
        await expect(blockers).toHaveCount(2);
        const repaired = await countUiClicks(page, touch);
        await pick(-8, 0);
        await expect(blockers).toHaveCount(0);
        await expect(build).toBeEnabled();
        await shot('clear');
        expect(await repaired.count()).toBe(1);
        await ui.getByTestId('construction-undo')[touch ? 'tap' : 'click']();
        await expect(blockers).toHaveCount(2);
        await expect(build).toBeDisabled();
        await ui.getByTestId('construction-redo')[touch ? 'tap' : 'click']();
        await expect(blockers).toHaveCount(0);
        await expect(build).toBeEnabled();
        const previousOutline = await ring
          .locator('path[stroke-dasharray="10 4"]')
          .getAttribute('d');
        await ui
          .getByRole('button', { name: 'Rotate right', exact: true })
          [touch ? 'tap' : 'click']();
        await expect(ring.locator('path[stroke-dasharray="10 4"]')).not.toHaveAttribute(
          'd',
          previousOutline!
        );
        await expect(build).toBeEnabled();
        await shot('rotated-clear');
        if (touch) await build.tap();
        else await build.click();
        await expect(page.locator('[data-pin]')).toHaveCount(3);
        expect(await repaired.count()).toBe(5);
        await repaired.stop();

        // Prepare a docked work order. Cancel, reselect and pay using the receipt.
        await fundDesign(page, 'replicator_01');
        const rigId = await page.evaluate(async () => {
          const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
            .$pinia._s;
          const site = stores
            .get('building')
            .placedBuildings.find((s: any) => s.id !== 'rig' && s.blueprintId === 'excavator_01');
          const roots = '/src/services/ExcavationRoots.ts',
            registration = '/src/models/terrain/GeologyRegistration.ts';
          const { excavationSitePoint } = await import(roots);
          const { registerPoint } = await import(registration);
          const base = excavationSitePoint(site);
          const id = 'placement-quarry';
          const production = stores.get('production');
          if (
            !(await production.configureQuarry(site.id, {
              version: 1,
              id,
              base: { x: base.x, y: base.y, z: base.z },
              frame: 'raster',
              registration: registerPoint(id, base, 'raster', base.y),
              surfaceY: base.y,
              yaw: 0,
              stageDepth: 6,
              opening: [
                [-6, 4],
                [6, 4],
                [6, 20],
                [-6, 20],
              ].map(([x, z]) => ({ x: base.x + x, z: base.z + z })),
            }))
          )
            throw Error(production.message);
          return site.id;
        });
        const assigned = () =>
          page.evaluate(
            (id) =>
              (
                document.querySelector('#app') as any
              ).__vue_app__.config.globalProperties.$pinia._s.get('production').data.units[id]
                ?.quarryPlan?.id ?? '',
            rigId
          );
        const balance = await stock();
        const aimMove = async () => {
          await ui.getByTestId('move-structure')[touch ? 'tap' : 'click']();
          await expect(ui.getByRole('button', { name: 'Cancel move' })).toBeVisible();
          await pick(-3, -5);
          await expect(build).toBeEnabled();
          await expect(ui.getByTestId('placement-reason')).toContainText('ends this quarry order');
        };
        await aimMove();
        await shot('move-warning');
        await ui.getByRole('button', { name: 'Cancel move' })[touch ? 'tap' : 'click']();
        await expect.poll(assigned).toBe('placement-quarry');
        expect(await stock()).toBe(balance);
        await aimMove();
        const quote = ui.getByTestId('move-cost');
        await expect(quote).toHaveText(/^\d+ Regolith$/);
        const charge = Number.parseInt(await quote.innerText(), 10);
        expect(charge).toBeGreaterThanOrEqual(1);
        if (charge > 1)
          await expect(ui.locator('.move-quote')).toContainText(`1 move + ${charge - 1} fill`);
        await build[touch ? 'tap' : 'click']();
        await expect.poll(assigned).toBe('');
        await expect.poll(stock).toBe(balance - charge);
        await page.reload();
        await page.getByRole('button', { name: /^play/i }).first().click();
        await ready(page);
        await expect
          .poll(() =>
            page.evaluate(() => {
              const stores = (document.querySelector('#app') as any).__vue_app__.config
                .globalProperties.$pinia._s;
              const patches = stores.get('production').data.excavation?.patches ?? {};
              const cuts = Object.values(patches)
                .flatMap((p: any) => p.cuts)
                .filter((c) => c.id === 'placement-scoop');
              return (
                cuts.length > 0 &&
                cuts.every((c) => c.backfilled) &&
                stores.get('building').placedBuildings.length === 3
              );
            })
          )
          .toBe(true);
        expect(await assigned()).toBe('');
        expect(await stock()).toBe(balance - charge);
        expect(errors).toEqual([]);
      }
    );
  });
}
