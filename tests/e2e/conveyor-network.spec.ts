import { chooseOption } from './helpers/selection';
import { test, expect, type Page, type Locator, type TestInfo } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { chooseWorldTool, startAtConstructionSite } from './helpers/construction';
import { writeFile } from 'node:fs/promises';

async function launch(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click({ timeout: 60000 });
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 120000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden({ timeout: 60000 });
}

async function seed(page: Page, mode: 'repeat' | 'network' | 'silicon' | 'lost') {
  await startAtConstructionSite(page);
  await page.route('**/mars/patch_*.raw', (r) =>
    r.fulfill({
      body: Buffer.alloc(128 * 128 * 2, 136),
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    })
  );
  await launch(page);
  return page.evaluate(async (mode) => {
    const debug = (window as any).__GAME_DEBUG__;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production');
    const add = (x: number, z: number, type = 'storage_depot_01'): string =>
      debug.placeBuildingNearPlayer(type, x, z);
    const processor = 'replicator_01';
    const silicon = mode === 'silicon';
    const source = add(mode === 'lost' ? -12 : -6, 6, silicon ? 'refinery_01' : undefined),
      dest = mode === 'lost' ? add(16, 6, 'living_dome_01') : add(6, 6, processor);
    const second = mode === 'network' ? add(0, -6) : add(-6, -6);
    const target = mode === 'network' ? add(0, 18, processor) : add(6, -6, processor);
    const wind = add(-14, -4, 'wind_turbine_01');
    await (await import('/scripts/qa/seed-sites.ts' as string)).seedSites(b, [source, dest, second, target, wind]);
    await p.load();
    if (
      !(await p.transact(({ production: s, items }: any) => {
        items.splice(0);
        const unit = (stock: Record<string, number>, recipeId?: string, batches = 0) => ({
          stock,
          recipeId,
          batches,
          progress: 0,
        });
        s.units[source] = silicon
          ? {
              ...unit({ regolith: 45, water: 3 }, 'refine_silicon', 2),
              refinery: { goal: 'silicon', auto: false, allowRegolith: true },
            }
          : unit({ iron: 24, wire: 18, regolith: 6 });
        s.units[second] = unit({ iron: 18, wire: 12 });
        s.units[dest] =
          mode === 'lost' ? unit({}) : unit({}, silicon ? 'craft_silicon_wafer' : 'craft_wire', 1);
        s.units[target] = mode === 'network' ? unit({}, 'craft_wire', 1) : unit({});
        return '';
      }))
    )
      throw Error(p.message);
    debug.openMachineMenu(source, silicon ? 'refinery_01' : 'storage_depot_01');
    return { source, dest, second, target, wind };
  }, mode);
}

async function point(page: Page, id: string, dx: number, dz: number, deck = false) {
  return page.evaluate(
    ({ id, dx, dz, deck }) => {
      const w = window as any;
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const p = stores.get('building').placedBuildings.find((s: any) => s.id === id).position;
      const x = p.x + dx,
        z = p.z + dz;
      const camera = w.scene.activeCamera;
      const V = camera.position.constructor,
        M = camera.getWorldMatrix().constructor;
      const q = V.Project(
        new V(x, w.terrainManager.sampleHeightAtEngine(x, z).y + (deck ? 0.29 : 0), z),
        M.Identity(),
        camera.getTransformationMatrix(),
        camera.viewport.toGlobal(innerWidth, innerHeight)
      );
      return { x: q.x, y: q.y };
    },
    { id, dx, dz, deck }
  );
}
async function state(page: Page) {
  return page.evaluate(() => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const s = stores.get('production').data;
    return {
      lines: s.lines ?? [],
      nodes: s.conveyorJunctions ?? [],
      units: s.units,
      parcels: s.conveyorParcels ?? [],
    };
  });
}
async function runProduction(page: Page, id: string, item: string) {
  const result = await page.evaluate(
    async ({ id, item }) => {
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production');
      for (let i = 0; i < 100 && !p.data.units[id].stock[item]; i++) {
        while (p.busy) await new Promise((resolve) => setTimeout(resolve, 10));
        await p.tick();
      }
      return { stock: p.data.units[id].stock, lines: p.data.lines, units: p.data.units };
    },
    { id, item }
  );
  expect(result.stock[item], JSON.stringify(result)).toBeGreaterThan(0);
}
async function bounds(el: Locator) {
  const box = await el.boundingBox();
  if (!box) throw new Error('Missing interaction target: ' + el);
  return box;
}
function controls(page: Page, info: TestInfo, touch: boolean) {
  const world = page.getByTestId('world-build-view');
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  const button = (name: string) => world.getByRole('button', { name, exact: true });
  const activate = (el: Locator) => (touch ? el.tap() : el.click());
  const tap = ({ x, y }: { x: number; y: number }) =>
    touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
  const drag = async (a: Locator, b: Locator | { x: number; y: number }) => {
    if (!touch && 'dragTo' in b) return a.dragTo(b);
    const start = await bounds(a),
      end = 'dragTo' in b ? await bounds(b) : { ...b, width: 0, height: 0 };
    if (!touch) {
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 5 });
      await page.mouse.up();
      return;
    }
    const session = await page.context().newCDPSession(page);
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      const x = (1 - t) * (start.x + start.width / 2) + t * (end.x + end.width / 2);
      const y = (1 - t) * (start.y + start.height / 2) + t * (end.y + end.height / 2);
      await session.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [{ x, y }],
      });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  };
  const capture = async (name: string) => captureUi(page, info, name + '.jpg', 85);
  const start = async () => {
    await activate(page.getByRole('button', { name: 'Configure in 3D' }));
    await chooseWorldTool(page, 'Conveyor', touch);
    await expect(world).toHaveAttribute('data-camera', 'drone');
  };
  return {
    world,
    pin,
    button,
    activate,
    tap,
    drag,
    capture,
    start,
    source: world.getByLabel('Line source'),
    dest: world.getByLabel('Line destination'),
    cargo: world.getByRole('combobox', { name: 'Cargo', exact: true }),
    connect: world.getByTestId('world-connect'),
    edit: world.getByTestId('edit-route'),
  };
}
async function reachable(el: Locator) {
  await expect(el).toBeInViewport();
  expect(
    await el.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width >= 44 &&
        r.height >= 44 &&
        [r.top + 2, r.bottom - 2].every((y) =>
          el.contains(document.elementFromPoint(r.left + r.width / 2, y))
        )
      );
    }),
    await el.innerText()
  ).toBe(true);
}
for (const touch of [false, true])
  test.describe(touch ? 'phone' : 'desktop', () => {
    test.use({
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: 'reduce',
      viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    });
    test('returns stranded cargo once after cancellation, save failure and retry', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'lost');
      // Prepare paid spans and a real in-flight load, then close the receiver.
      const paid = await page.evaluate(async ({ source, dest }) => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const plan = stores.get('sitePlan'),
          production = stores.get('production');
        const path = '/src/models/';
        const { default: world } = await import(path + 'terrain/WorldManager.ts');
        const { worldPosition } = await import(path + 'machines/Spatial.ts');
        const { newBiosphere, newHabitat } = await import(path + 'biology/Biosphere.ts');
        const { injureDome } = await import(path + 'biology/DomeHealth.ts');
        const start = stores
          .get('building')
          .placedBuildings.find((s: any) => s.id === source).position;
        const x = start.x + 7;
        const y = (window as any).terrainManager.sampleHeightAtEngine(x, start.z).y + 0.29;
        const position = { x, y, z: start.z };
        const point = worldPosition({ position }, world.getSpatialOrigin());
        const belt = { bends: [], item: 'soil', auto: true, reserve: 0, fast: false };
        if (
          !(await production.transact(({ production: s }: any) => {
            s.units[source].stock.soil = 1;
            (s.biology ??= newBiosphere()).beds[dest] = newHabitat(dest);
            return '';
          }))
        )
          throw Error(production.message);
        if (!(await plan.commitConveyor({ ...belt, from: { site: source }, to: { point } })))
          throw Error(plan.message);
        if (
          !(await plan.commitConveyor({
            ...belt,
            from: { site: plan.lines[0].to },
            to: { site: dest },
          }))
        )
          throw Error(plan.message);
        for (let i = 0; i < 10 && !production.data.conveyorParcels?.[0]?.leg; i++) {
          while (production.busy) await new Promise((resolve) => setTimeout(resolve, 10));
          await production.tick();
        }
        if (
          !(await production.transact(({ production: s }: any) => {
            injureDome(s.biology.beds[dest], 200);
            return '';
          }))
        )
          throw Error(production.message);
        return production.data.conveyorParcels;
      }, ids);
      expect(paid).toMatchObject([{ from: ids.source, to: ids.dest, leg: 1, item: 'soil' }]);
      const ui = controls(page, info, touch);
      const count = await countUiClicks(page, 'pointerup');
      await ui.activate(page.getByRole('button', { name: 'Configure in 3D' }));
      await expect(ui.world).toHaveAttribute('data-camera', 'drone');
      const action = ui.world.getByTestId('return-cargo');
      const open = async () => {
        const close = ui.button('Close building inspector');
        if (touch && (await close.isVisible())) await ui.activate(close);
        await ui.tap(await point(page, ids.source, 13, 0, true));
        await expect(action).toContainText(/Return 1 Soil to Storage/);
        await reachable(action);
      };
      await open();
      await expect(ui.world).toContainText('Dome lost');
      await reachable(ui.cargo);
      await reachable(ui.button('Belt settings'));
      await expect(ui.button('Belt settings')).toHaveText(/Max 5.4\/min/);
      await ui.capture('held');
      const entry = await count.count();
      await ui.activate(ui.button('Back'));
      await expect(action).toHaveCount(0);
      await ui.capture('cancelled');
      const before = await state(page);
      expect(before.parcels).toEqual(paid);
      expect(before.units[ids.source].stock.soil).toBe(0);
      expect(before.units[ids.source].stock.wire + before.units[ids.second].stock.wire).toBe(25);
      await open();
      const header = ui.world.locator('.prompt').filter({ has: page.getByTestId('edit-route') });
      const heldHeight = (await bounds(header)).height;
      const held = await bounds(action);
      const center = { x: held.x + held.width / 2, y: held.y + held.height / 2 };
      // Gate and fail only the first write. Retry uses the real inventory lock.
      await page.evaluate(() => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const p = stores.get('production'),
          plan = stores.get('sitePlan'),
          transact = p.transact,
          w = window as any;
        w.returns = 0;
        p.transact = async (...args: any[]) => {
          if (plan.pending && !args[1] && ++w.returns === 1) {
            await new Promise((resolve) => (w.releaseReturn = resolve));
            p.message = 'Save failed. Retry.';
            return false;
          }
          return transact(...args);
        };
      });
      await ui.activate(action);
      await expect(action).toBeDisabled();
      await expect(action).toHaveText('Returning…');
      await expect(ui.button('Add auto outlet')).toBeDisabled();
      expect(await bounds(action)).toEqual(held);
      expect((await bounds(header)).height).toBe(heldHeight);
      await ui.capture('pending');
      await ui.tap(center);
      await page.keyboard.press('Escape');
      await expect(action).toBeDisabled();
      await page.evaluate(() => (window as any).releaseReturn());
      await expect(action).toBeEnabled();
      await reachable(action);
      await ui.capture('failed');
      expect((await bounds(header)).height).toBe(heldHeight);
      expect(await bounds(action)).toEqual(held);
      await expect(header).toContainText('Return failed');
      await ui.activate(ui.button('Connection details'));
      await expect(page.getByRole('tooltip')).toContainText('Save failed. Retry.');
      await ui.capture('failed-detail');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      expect((await state(page)).units[ids.source].stock).toEqual(before.units[ids.source].stock);
      await ui.activate(action);
      await expect(action).toHaveCount(0);
      await expect(ui.world).toContainText('Cargo returned.');
      expect(await page.evaluate(() => (window as any).returns)).toBe(2);
      await ui.capture('returned');
      expect((await bounds(header)).height).toBe(heldHeight);
      // A second tap at the retry position must never hit another command.
      expect(
        await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('button'), center)
      ).toBe(false);
      await ui.activate(ui.button('Remove'));
      await ui.activate(ui.button('Remove without refund'));
      await expect.poll(async () => (await state(page)).lines.length).toBe(1);
      await ui.capture('disconnected');
      const total = await count.count();
      await count.stop();
      await launch(page);
      await expect.poll(async () => (await state(page)).lines.length).toBe(1);
      const after = await state(page);
      expect(after.parcels).toHaveLength(0);
      expect(after.units[ids.source].stock).toEqual({ ...before.units[ids.source].stock, soil: 1 });
      expect(after.units[ids.dest].stock.soil ?? 0).toBe(0);
      expect(after.units[after.nodes[0].id]).toBeUndefined();
      await writeFile(
        info.outputPath('receipt.json'),
        JSON.stringify({ entry, total, heldHeight, center, paid, before, after })
      );
    });
    test('installed Cargo keeps compact manual choices and a stable Saved header', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'repeat');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      await ui.activate(ui.button('Cancel'));
      await page.waitForFunction(() =>
        (window as any).scene.meshes.some(
          (m: any) => m.metadata?.siteLineId && m.isVisible && m.isEnabled()
        )
      );
      await ui.tap(await point(page, ids.source, 6, 0, true));
      const header = ui.world.locator('.prompt').filter({ has: page.getByTestId('edit-route') });
      const before = await bounds(header);
      await ui.activate(ui.cargo);
      const manual = page.getByRole('option').filter({ hasText: 'Manual only' }).first();
      await expect(manual).toBeVisible();
      const row = await bounds(manual);
      await ui.capture('manual-options');
      expect(row.height).toBeLessThanOrEqual(60);
      await ui.activate(page.locator('[role=option][data-value=iron]'));
      await expect(header).toContainText('Saved');
      await ui.capture('saved-header');
      const after = await bounds(header);
      await writeFile(info.outputPath('saved.json'), JSON.stringify({ before, after, row }));
      expect(after.height).toBe(before.height);
    });
    test('wrong manual cargo explains the remedy and remains correctable', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'silicon');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.activate(ui.pin(ids.second));
      await chooseOption(ui.cargo, 'iron');
      await ui.activate(ui.pin(ids.source));
      await expect(ui.connect).toBeDisabled();
      await expect(ui.world).toContainText('Feed Iron Ore');
      await ui.capture('wrong-cargo');
      for (const el of [
        ui.source,
        ui.dest,
        ui.cargo,
        ui.button('Belt settings'),
        ui.connect,
        ui.button('Cancel'),
      ])
        await reachable(el);
      await chooseOption(ui.cargo, 'iron_ore');
      await expect(ui.connect).toBeEnabled();
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      expect((await state(page)).lines[0]).toMatchObject({ auto: false, item: 'iron_ore' });
    });
    test('paid repeat, duplicate, shape and restoration', async ({ page }, info) => {
      test.setTimeout(240000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const ids = await seed(page, 'repeat');
      const ui = controls(page, info, touch);
      const count = await countUiClicks(page, 'pointerup');
      await ui.start();
      await ui.capture('entry');
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await ui.capture('quote');
      await expect(ui.cargo).toHaveAttribute('data-value', '__auto__');
      for (const el of [
        ui.cargo,
        ui.button('Belt settings'),
        ui.button('How automatic cargo works'),
        ui.button('Cancel'),
        ui.connect,
        ui.world.getByTestId('plan-run'),
        ui.source,
        ui.dest,
      ])
        await reachable(el);
      await expect(ui.world.getByTestId('line-length')).toContainText('12.0 / 48');
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      await expect(ui.source).toHaveAttribute('data-value', ids.source);
      const first = await count.count();
      await ui.capture('repeat');
      await ui.drag(ui.pin(ids.second), ui.pin(ids.target));
      await expect(ui.source).toHaveAttribute('data-value', ids.second);
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      const repeat = (await count.count()) - first;
      const paid = await state(page);
      expect(paid.lines).toHaveLength(2);
      expect(paid.lines[0]).toMatchObject({
        fromPort: 'buffer',
        toPort: 'buffer',
        auto: true,
        sections: 2,
      });
      expect(paid.units[ids.source].stock.wire + paid.units[ids.second].stock.wire).toBe(26);
      await ui.activate(ui.pin(ids.target));
      await expect(ui.connect).toBeDisabled();
      await ui.capture('duplicate');
      await reachable(ui.cargo);
      await expect(ui.world).toContainText('Already linked');
      await ui.activate(ui.pin(ids.dest));
      await expect(ui.connect).toBeEnabled();
      const correction = (await count.count()) - repeat - first;
      await ui.activate(ui.button('Cancel'));
      await ui.capture('cancel');
      await count.stop();
      await writeFile(
        info.outputPath('counts.json'),
        JSON.stringify({ first, repeat, correction, paid })
      );
      expect({ first, repeat, correction }).toEqual({ first: 5, repeat: 2, correction: 2 });

      await ui.tap(await point(page, ids.second, 6, 0, true));
      await ui.capture('installed');
      await ui.activate(ui.edit);
      await ui.tap(await point(page, ids.second, 6, 0));
      await ui.capture('bend');
      const up = ui.button('Raise bend by 0.5 m');
      await reachable(up);
      await reachable(ui.button('Ground'));
      await reachable(ui.button('Remove bend'));
      await ui.activate(up);
      await expect(ui.world.getByTestId('line-length')).toContainText('12.0 / 48');
      await expect(ui.world.getByTestId('line-materials')).toContainText('No extra');
      const halfStep = Number(
        (await ui.world.locator('.bend-height output').innerText()).split('\n')[1].split(' ')[0]
      );
      await ui.capture('raised');
      for (let i = 1; i < 9; ++i) await ui.activate(up);
      await expect(ui.connect).toBeDisabled();
      for (const el of [up, ui.button('Ground'), ui.connect, ui.button('Cancel')])
        await reachable(el);
      await ui.capture('too-steep');
      await ui.activate(ui.button('Cancel'));
      expect((await state(page)).lines[1].bends).toEqual([]);
      await ui.tap(await point(page, ids.second, 6, 0, true));
      await ui.activate(ui.edit);
      await ui.tap(await point(page, ids.second, 6, 0));
      await ui.activate(up);
      await ui.activate(ui.button('Ground'));
      await ui.activate(ui.button('Remove bend'));
      await expect(ui.world.locator('[data-bend]')).toHaveCount(0);
      await ui.tap(await point(page, ids.second, 6, 0));
      if (touch) {
        await ui.activate(up);
        await ui.activate(ui.connect);
      } else {
        await page.keyboard.press('PageUp');
        const handle = await bounds(ui.world.locator('[data-bend]'));
        const x = handle.x + handle.width / 2,
          y = handle.y + handle.height / 2;
        await page.keyboard.down('Alt');
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y - 16, { steps: 2 });
        await page.mouse.up();
        await page.keyboard.up('Alt');
        await ui.connect.press('Enter');
      }
      await expect(ui.edit).toHaveCount(0);
      const savedHeight = (await state(page)).lines[1].bends[0].y;
      expect(savedHeight).toBeCloseTo(touch ? halfStep : halfStep + 0.5, 2);
      await runProduction(page, ids.dest, 'wire');
      await launch(page);
      await expect.poll(async () => (await state(page)).lines.length).toBe(2);
      const result = await state(page);
      expect(result.lines[1]).toMatchObject({
        id: paid.lines[1].id,
        bends: [{ y: savedHeight }],
        sections: 2,
      });
      expect(errors).toEqual([]);
    });
    test('intentional join into a working trunk delivers to the new consumer', async ({
      page,
    }, info) => {
      test.setTimeout(240000);
      const ids = await seed(page, 'network');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      await ui.activate(ui.button('Clear source'));
      await ui.tap(await point(page, ids.source, 6, 0, true));
      await ui.capture('tap');
      await expect(ui.source).toContainText('Join belt');
      await ui.activate(ui.pin(ids.target));
      await ui.capture('join');
      await expect(ui.world.getByTestId('line-materials')).toContainText('3/3');
      await expect(ui.world.getByTestId('plan-run')).toHaveCount(0);
      expect((await state(page)).nodes).toHaveLength(0);
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      const installed = await state(page);
      expect(installed.nodes).toHaveLength(1);
      expect(installed.lines).toHaveLength(3);
      await expect(ui.source).toHaveAttribute('data-value', installed.nodes[0].id);
      expect(installed.units[ids.source].stock.wire + installed.units[ids.second].stock.wire).toBe(
        25
      );
      await ui.activate(ui.button('Cancel'));
      const count = await countUiClicks(page, 'pointerup');
      await page.waitForFunction(() =>
        (window as any).scene.meshes.some((m: any) => m.metadata?.conveyorJunctionId)
      );
      await ui.tap(await point(page, ids.source, 6, 0, true));
      await ui.capture('junction');
      await ui.activate(ui.world.getByText('Connections · 3'));
      await ui.capture('junction-open');
      expect(await count.count()).toBe(2);
      await count.stop();
      await expect(ui.world.getByRole('button', { name: 'Move', exact: true })).toHaveCount(0);
      await runProduction(page, ids.target, 'wire');
      const result = await state(page);
      expect(result.units[ids.target].stock.regolith ?? 0).toBe(0);
      await writeFile(info.outputPath('delivery.json'), JSON.stringify(result));
    });
    test('Add supply keeps B fixed through corrections and a drag ending on terrain', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'repeat');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.activate(ui.pin(ids.source));
      await ui.tap(await point(page, ids.source, 6, 0));
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      const before = await state(page);
      expect(before.nodes).toHaveLength(1);
      const hub = before.nodes[0].id;
      await ui.activate(ui.button('Cancel'));
      await page.waitForFunction(() =>
        (window as any).scene.meshes.some((m: any) => m.metadata?.conveyorJunctionId)
      );
      await ui.tap(await point(page, ids.source, 6, 0, true));
      await ui.activate(ui.button('Add supply'));
      await expect(ui.dest).toBeDisabled();
      await ui.activate(ui.pin(ids.dest));
      await expect(ui.source).toHaveAttribute('data-value', ids.dest);
      await ui.activate(ui.pin(ids.second));
      await expect(ui.source).toHaveAttribute('data-value', ids.second);
      await expect(ui.dest).toHaveAttribute('data-value', hub);
      const ground = await point(page, ids.second, 5, 5);
      await ui.tap(ground);
      await ui.drag(ui.pin(ids.second), ground);
      await expect(ui.source).toHaveAttribute('data-value', ids.second);
      await expect(ui.dest).toHaveAttribute('data-value', hub);
      await ui.capture('fixed-hub');
      const wire = (s: typeof before) =>
        s.units[ids.source].stock.wire + s.units[ids.second].stock.wire;
      expect(wire(await state(page))).toBe(wire(before));
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      const paid = await state(page);
      expect(paid.nodes).toEqual(before.nodes);
      expect(paid.lines).toHaveLength(2);
      expect(paid.lines[1]).toMatchObject({ from: ids.second, to: hub, sections: 2 });
      expect(wire(paid)).toBe(wire(before) - 2);
    });
    test('a deferred Plan locks the submitting route and returns to its source', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'repeat');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await page.evaluate(() => {
        const p = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('production');
        const run = p.planRun;
        p.planRun = async (...args: any[]) => {
          if ((window as any).releasePlan) return run(...args);
          await new Promise((resolve) => ((window as any).releasePlan = resolve));
          p.message = 'Plan failed. Retry.';
          return undefined;
        };
      });
      const plan = ui.world.getByTestId('plan-run');
      await ui.activate(plan);
      await expect(plan).toBeDisabled();
      await expect(ui.world.getByRole('checkbox', { name: /Nearby storage/ })).toBeDisabled();
      await expect(ui.button('Cancel')).toBeDisabled();
      await expect(ui.world.getByRole('button', { name: /^Site tools/ })).toBeDisabled();
      await expect(ui.button('Done')).toBeDisabled();
      await expect(ui.edit).toBeDisabled();
      await page.keyboard.press('Escape');
      await ui.activate(ui.pin(ids.target));
      await expect(ui.dest).toHaveAttribute('data-value', ids.dest);
      await ui.capture('pending-plan');
      await page.evaluate(() => (window as any).releasePlan());
      await expect(ui.world).toContainText('Plan failed. Retry.');
      await expect(ui.dest).toHaveAttribute('data-value', ids.dest);
      const storage = ui.world.getByRole('checkbox', { name: /Nearby storage/ });
      await expect(storage).toBeEnabled();
      await expect(storage).toBeChecked();
      await ui.activate(plan);
      await expect(ui.source).toHaveAttribute('data-value', ids.source);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      await expect(ui.button('Track')).toBeVisible();
      await ui.activate(ui.pin(ids.target));
      await expect(ui.dest).toHaveAttribute('data-value', ids.target);
    });
    test('parallel and stacked independent drops never split a crossing', async ({
      page,
    }, info) => {
      test.setTimeout(240000);
      const ids = await seed(page, 'network');
      const ui = controls(page, info, touch);
      await ui.start();
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      await ui.activate(ui.button('Clear source'));
      for (const dx of [4, 8]) await ui.tap(await point(page, ids.source, dx, -1.45));
      await ui.capture('parallel');
      await expect(ui.source).toContainText('Parallel');
      await expect(ui.dest).toContainText('Parallel');
      await expect(ui.connect).toBeEnabled();
      await ui.activate(ui.button('Cancel'));
      expect((await state(page)).nodes).toHaveLength(0);
      await chooseWorldTool(page, 'Conveyor', touch);
      await ui.drag(ui.pin(ids.second), ui.pin(ids.target));
      await ui.capture('crossing');
      await reachable(ui.cargo);
      await reachable(ui.button('Belt settings'));
      await reachable(ui.connect);
      await expect(ui.connect).toBeDisabled();
      await expect(ui.world).toContainText('1.4 m');
      if (touch) {
        await ui.activate(ui.cargo);
        await ui.activate(page.locator('[role=option][data-value=mycelium_culture]'));
        await expect(ui.cargo).toContainText('Mycelium Culture');
        await expect(ui.world).toContainText('1.4 m');
        await ui.capture('crossing-long');
        expect((await bounds(ui.cargo)).height).toBeGreaterThan(44);
        for (const el of [ui.source, ui.dest, ui.cargo, ui.button('Belt settings'), ui.connect])
          await reachable(el);
        await ui.activate(ui.cargo);
        await ui.activate(page.locator('[role=option][data-value=__auto__]'));
      }
      await ui.activate(ui.edit);
      for (const dz of [8, 16]) {
        await ui.tap(await point(page, ids.second, 0, dz));
        await ui.capture('adding-' + dz);
        for (let i = 0; i < 5; i++) await ui.activate(ui.button('Raise bend by 0.5 m'));
      }
      await ui.capture('stack');
      await expect(ui.connect).toBeEnabled();
      await ui.activate(ui.connect);
      await expect(ui.dest).toHaveAttribute('data-value', '');
      const result = await state(page);
      expect(result.nodes).toHaveLength(0);
      expect(result.lines).toHaveLength(2);
      expect(result.lines[1].bends).toHaveLength(2);
      await writeFile(info.outputPath('stack.json'), JSON.stringify(result));
    });
  });

test('generic inspector shortcut offers silicon and supplies wafers without moving refinery feed', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const ids = await seed(page, 'silicon');
  const ui = controls(page, info, false);
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Conveyor out', exact: true }).click();
  await reachable(ui.world.getByTestId('connection-back'));
  await expect(ui.cargo).toHaveAttribute('data-value', '__auto__');
  await ui.pin(ids.dest).click();
  await ui.cargo.click();
  const silicon = page.locator('[role=option][data-value=silicon]');
  await expect(silicon).toContainText('requested');
  await ui.capture('silicon');
  await page.keyboard.press('Escape');
  await expect(ui.cargo).toBeFocused();
  await expect(ui.cargo).toHaveAttribute('data-value', '__auto__');
  await ui.connect.click();
  await expect(ui.dest).toHaveAttribute('data-value', '');
  await runProduction(page, ids.dest, 'silicon_wafer');
  const s = await state(page);
  expect(s.units[ids.source].stock).toMatchObject({ regolith: 15, water: 1 });
  expect(s.units[ids.dest].stock.silicon_wafer).toBe(2);
  expect(s.units[ids.dest].stock.water ?? 0).toBe(0);
  expect(s.units[ids.dest].stock.regolith ?? 0).toBe(0);
  await writeFile(info.outputPath('silicon-delivery.json'), JSON.stringify(s));
});

test('a bend drag owns its keys and Alt-Escape restores the previous shape', async ({
  page,
}, info) => {
  const ids = await seed(page, 'repeat');
  const ui = controls(page, info, false);
  await ui.start();
  await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
  await ui.edit.click();
  for (const x of [4, 8]) await ui.tap(await point(page, ids.source, x, 0));
  const first = ui.world.locator('[data-bend="0"]'),
    second = ui.world.locator('[data-bend="1"]');
  const neighbor = await bounds(second);
  const grab = async () => {
    const box = await bounds(first);
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    return { x, y };
  };
  const start = await grab();
  await page.mouse.move(start.x, start.y + 8);
  for (const key of ['Delete', 'Backspace', 'PageDown']) await page.keyboard.press(key);
  await page.mouse.move(start.x, start.y + 16);
  await page.mouse.up();
  await expect(ui.world.locator('[data-bend]')).toHaveCount(2);
  expect(await bounds(second)).toEqual(neighbor);
  const previous = await bounds(first);
  const height = ui.world.locator('.bend-height output');
  await expect(height).toContainText('Ground');
  await page.keyboard.down('Alt');
  const handle = await grab();
  await page.mouse.move(handle.x, handle.y - 32, { steps: 2 });
  await expect(height).not.toContainText('Ground');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(height).toContainText('Ground');
  expect(await bounds(first)).toEqual(previous);
  expect(await bounds(second)).toEqual(neighbor);
  await ui.connect.click();
  await expect(ui.dest).toHaveAttribute('data-value', '');
  const [a, b] = (await state(page)).lines[0].bends;
  expect(a.y).toBeUndefined();
  expect(b).toEqual({ x: 8, z: 0 });
});
test('shortage, plan and retained source give optional tracking', async ({ page }, info) => {
  test.setTimeout(240000);
  const ids = await seed(page, 'repeat');
  const ui = controls(page, info, false);
  await ui.start();
  await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
  await ui.world.getByRole('checkbox', { name: /Nearby storage/ }).uncheck();
  await ui.capture('shortage');
  await expect(ui.connect).toBeDisabled();
  await expect(ui.world.getByTestId('line-materials')).toContainText('Missing 2');
  await ui.world.getByTestId('plan-run').click();
  await expect(ui.dest).toHaveAttribute('data-value', '');
  await expect(ui.source).toHaveAttribute('data-value', ids.source);
  await ui.capture('planned');
  await ui.button('Track').click();
  await expect(ui.world.getByTestId('supply-tracker')).toBeVisible();
});

test.describe('checkout safety', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('releases, cancelled and multi-touch gestures cannot pay, a pending tap charges once', async ({
    page,
  }, info) => {
    test.setTimeout(240000);
    const ids = await seed(page, 'repeat');
    const ui = controls(page, info, true);
    await ui.start();
    await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
    await expect(ui.connect).toBeEnabled();
    const r = await bounds(ui.connect);
    const tap = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
    const second = { ...tap, id: 2, x: tap.x - 42 };
    const session = await page.context().newCDPSession(page);
    const dispatch = (
      type: 'touchStart' | 'touchMove' | 'touchCancel' | 'touchEnd',
      ...touchPoints: (typeof tap)[]
    ) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    await dispatch('touchStart', tap);
    await dispatch('touchCancel');
    await dispatch('touchStart', tap);
    await dispatch('touchMove', { ...tap, x: tap.x + 22 });
    await dispatch('touchMove', tap);
    await dispatch('touchEnd');
    await dispatch('touchStart', tap);
    await dispatch('touchStart', tap, second);
    await dispatch('touchEnd');
    await session.detach();
    await ui.drag(ui.pin(ids.source), ui.connect);
    await expect(ui.connect).toBeEnabled();
    expect((await state(page)).lines).toHaveLength(0);
    // Hold only the first checkout, then let it run against the actual save.
    await page.evaluate(() => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const p = stores.get('production'),
        plan = stores.get('sitePlan'),
        transact = p.transact,
        w = window as any;
      w.calls = 0;
      plan.$onAction(({ name }: any) => {
        if (name === 'commitConveyor') ++w.calls;
      });
      p.transact = async (...args: any[]) => {
        if (plan.pending && !w.releasePayment)
          await new Promise((resolve) => (w.releasePayment = resolve));
        return transact(...args);
      };
    });
    await ui.connect.tap();
    await expect(ui.connect).toBeDisabled();
    await ui.capture('pending-connect');
    await expect(ui.world.getByRole('checkbox', { name: /Nearby storage/ })).toBeDisabled();
    await ui.tap(tap);
    await page.evaluate(() => (window as any).releasePayment());
    await expect(ui.dest).toHaveAttribute('data-value', '');
    expect(await page.evaluate(() => (window as any).calls)).toBe(1);
    const paid = await state(page);
    expect(paid.lines).toHaveLength(1);
    expect(paid.units[ids.source].stock.wire + paid.units[ids.second].stock.wire).toBe(28);
  });
});
test('a raised world draft survives Site Plan and paid editing reopens locked', async ({
  page,
}, info) => {
  const ids = await seed(page, 'repeat');
  const ui = controls(page, info, false);
  await ui.start();
  await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
  await ui.edit.click();
  await ui.tap(await point(page, ids.source, 6, 0));
  await ui.button('Raise bend by 0.5 m').click();
  await chooseWorldTool(page, 'Site Plan');
  const plan = page.getByTestId('site-planner');
  await expect(plan.getByLabel('A · From')).toHaveAttribute('data-value', ids.source);
  await ui.capture('planner');
  await plan.getByRole('button', { name: 'Connect ports' }).click();
  await expect.poll(async () => (await state(page)).lines.length).toBe(1);
  const line = (await state(page)).lines[0];
  expect(line).toMatchObject({
    auto: true,
    fromPort: 'buffer',
    toPort: 'buffer',
    bends: [{ y: expect.any(Number) }],
  });
  await plan.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(ui.edit).toHaveAttribute('aria-pressed', 'false');
  await expect(ui.source).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(ui.edit).toHaveCount(0);
  await expect(ui.world).toBeVisible();
  expect((await state(page)).lines[0].bends).toEqual(line.bends);
});

for (const touch of [false, true])
  test.describe(touch ? 'phone Site Plan' : 'desktop Site Plan', () => {
    test.use({
      hasTouch: touch,
      isMobile: touch,
      viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    });
    test('raised checkout locks its draft and storage through failure, retry and handoff', async ({
      page,
    }, info) => {
      const ids = await seed(page, 'repeat'),
        ui = controls(page, info, touch);
      await ui.start();
      await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
      await ui.activate(ui.edit);
      await ui.tap(await point(page, ids.source, 6, 0));
      await ui.activate(ui.button('Raise bend by 0.5 m'));
      await page.evaluate(() => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        stores.get('sitePlan').$onAction(({ name, args }: any) => {
          if (name === 'open' && !(window as any).beforeMap)
            (window as any).beforeMap = JSON.parse(JSON.stringify(args[2].draft));
        });
      });
      const counter = await countUiClicks(page, 'pointerup');
      await chooseWorldTool(page, 'Site Plan', touch);
      const panel = page.getByTestId('site-planner');
      const a = panel.getByLabel('A · From'),
        b = panel.getByLabel('B · To');
      const connect = panel.getByRole('button', { name: 'Connect ports' }),
        pay = panel.getByRole('checkbox', { name: /Nearby storage/ });
      await expect(a).toHaveAttribute('data-value', ids.source);
      await expect(page.getByTestId('notifications').locator('article')).toHaveCount(0);
      await ui.capture('planner-entry');
      const entry = await counter.count();
      const handoff = page.getByRole('button', { name: /Continue in 3D/ });
      await expect(page.getByRole('button', { name: 'Build in 3D' })).toHaveCount(0);
      await expect(handoff).toHaveCount(1);
      for (const control of [a, b, handoff, connect, pay.locator('..')]) await reachable(control);
      expect(
        await connect.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [r.left + 6, r.right - 6].every((x) =>
            [r.top + 6, r.bottom - 6].every((y) => el.contains(document.elementFromPoint(x, y)))
          );
        })
      ).toBe(true);
      const geometry = panel.getByTestId('site-map').locator('[marker-end]');
      const points = await geometry.getAttribute('points');
      if (!points) throw Error('Raised line did not render');
      const invoice = await panel.getByTestId('line-materials').innerText();
      for (const [picker, id] of [
        [a, ids.source],
        [b, ids.dest],
      ] as const) {
        await ui.activate(picker);
        await page.keyboard.press('Escape');
        await ui.activate(picker);
        await ui.activate(page.locator('[role=option][data-value="' + id + '"]'));
        await expect(geometry).toHaveAttribute('points', points);
        expect(await panel.getByTestId('line-materials').innerText()).toBe(invoice);
      }
      await ui.activate(panel.getByRole('button', { name: 'More tools' }));
      for (const name of ['Shape terrain', 'Dig tunnels', 'Plan rooms'])
        await expect(panel.getByText(name, { exact: false }).first()).toBeVisible();
      await ui.capture('planner-tools');
      await page.keyboard.press('Escape');
      await expect(a).toBeVisible();
      await ui.activate(panel.getByRole('button', { name: 'Belt settings' }));
      await ui.capture('planner-settings');
      await panel.locator('input[type=number]').focus();
      await page.keyboard.press('b');
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Belt settings' })).toBeFocused();
      await expect(panel.locator('input[type=number]')).toHaveCount(0);
      await expect(geometry).toHaveAttribute('points', points);
      expect(await panel.getByTestId('line-materials').innerText()).toBe(invoice);
      await ui.capture('planner-escape');
      if (touch) await ui.activate(handoff);
      else await page.keyboard.press('b');
      await expect(ui.source).toHaveAttribute('data-value', ids.source);
      await ui.activate(ui.edit);
      await expect(ui.world.locator('[data-bend]')).toHaveCount(1);
      const { before, after } = await page.evaluate(() => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        // Compare in save format to normalise signed zero and omitted port IDs.
        const after = JSON.parse(JSON.stringify(stores.get('building').worldBuild.draft));
        return { before: (window as any).beforeMap, after };
      });
      expect(after).toEqual(before);
      expect(before.bends).toEqual([{ x: 6, y: expect.any(Number), z: 0 }]);
      await chooseWorldTool(page, 'Site Plan', touch);
      await expect(geometry).toHaveAttribute('points', points);
      await page.evaluate(() => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const p = stores.get('production'),
          plan = stores.get('sitePlan'),
          transact = p.transact,
          w = window as any;
        w.submissions = 0;
        p.transact = async (...args: any[]) => {
          if (plan.pending && !args[1] && ++w.submissions === 1) {
            await new Promise((resolve) => (w.releaseOrder = resolve));
            p.message = 'Payment unavailable. Retry.';
            return false;
          }
          return transact(...args);
        };
      });
      await ui.activate(panel.locator('[data-port="' + ids.wind + '"] circle'));
      await expect(panel).toContainText('Incompatible port.');
      await expect(geometry).toHaveAttribute('points', points);
      await expect(connect).toBeEnabled();
      await ui.capture('planner-incompatible');
      await ui.activate(connect);
      await expect(connect).toBeDisabled();
      const box = await bounds(connect);
      for (const el of [
        a,
        b,
        pay,
        handoff,
        panel.getByRole('button', { name: 'Wire', exact: true }),
        panel.getByRole('button', { name: 'Reset' }),
        page.getByTestId('tab-build'),
        page.getByRole('button', { name: 'Close build menu' }),
      ])
        await expect(el).toBeDisabled();
      await ui.tap({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await page.keyboard.press('Escape');
      await page.keyboard.press('b');
      await expect(pay).toBeChecked();
      await expect(geometry).toHaveAttribute('points', points);
      await ui.capture('planner-pending');
      await page.evaluate(() => (window as any).releaseOrder());
      await expect(panel).toContainText('Payment unavailable. Retry.');
      await expect(panel).not.toContainText('Incompatible port.');
      await expect(pay).toBeEnabled();
      await expect(geometry).toHaveAttribute('points', points);
      await ui.capture('planner-retry');
      await reachable(connect);
      expect((await state(page)).lines).toHaveLength(0);
      const count = await counter.count();
      await ui.activate(connect);
      await expect(b).toHaveAttribute('data-value', '');
      const retry = (await counter.count()) - count;
      await counter.stop();
      const paid = await state(page);
      expect(await page.evaluate(() => (window as any).submissions)).toBe(2);
      expect(paid.lines).toHaveLength(1);
      expect(paid.lines[0]).toMatchObject({
        fromPort: 'buffer',
        toPort: 'buffer',
        bends: before.bends,
      });
      expect(paid.units[ids.source].stock.wire + paid.units[ids.second].stock.wire).toBe(28);
      await expect(panel).toContainText('Line connected');
      await ui.capture('planner-paid');
      if (touch) await ui.activate(page.getByRole('button', { name: 'Close build menu' }));
      else await page.keyboard.press('Escape');
      await expect(page.getByTestId('notifications').locator('article').first()).toBeVisible();
      await ui.capture('planner-resumed');
      if (touch) {
        const ship = page.getByRole('region', { name: 'Pioneer shuttle' });
        for (const name of ['Board ship', /^Refuel/]) {
          const button = ship.getByRole('button', { name });
          await reachable(button);
          expect(
            await button.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            })
          ).toBe(true);
        }
      }
      await writeFile(info.outputPath('planner-paid.json'), JSON.stringify({ entry, retry, paid }));
      expect({ entry, retry }).toEqual({ entry: 2, retry: 1 });
      await launch(page);
      await expect
        .poll(async () => (await state(page)).lines[0]?.bends)
        .toEqual(paid.lines[0].bends);
    });
  });
test('stale tap hides the failed survey and reselecting restores shared rates and cost', async ({
  page,
}, info) => {
  const ids = await seed(page, 'network'),
    ui = controls(page, info, false);
  await ui.start();
  await ui.drag(ui.pin(ids.source), ui.pin(ids.dest));
  const settings = ui.button('Belt settings');
  await expect(settings).toContainText('Max 15/min');
  await ui.connect.click();
  await expect(ui.dest).toHaveAttribute('data-value', '');
  await ui.button('Clear source').click();
  // The projected tap lands just beyond a six-tick delivery distance.
  // Check the real survey before asserting the standard and Fast limits.
  await page.evaluate(() => {
    const plan = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('sitePlan');
    plan.$onAction(({ name, after }: any) => {
      if (name === 'quoteConveyor') after((quote: any) => ((window as any).survey = quote.length));
    });
  });
  await ui.tap(await point(page, ids.source, 6, 0, true));
  await ui.pin(ids.target).click();
  const survey = await page.evaluate(() => (window as any).survey);
  await writeFile(info.outputPath('survey.json'), JSON.stringify({ survey }));
  expect(survey).toBeGreaterThan(12);
  expect(survey).toBeLessThan(14);
  await expect(settings).toContainText('Max 8.5/min');
  await page.evaluate(async () => {
    const plan = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('sitePlan');
    if (!(await plan.changeLine(plan.lines[0].id, false, plan.lines[0]))) throw Error(plan.message);
  });
  await expect(ui.connect).toBeDisabled();
  await expect(ui.world).toContainText('Belt changed. Select it again.');
  await ui.capture('stale');
  await expect(ui.world.getByTestId('line-length')).toContainText('Recheck route');
  await expect(ui.world.getByTestId('line-materials')).toHaveCount(0);
  await ui.button('Clear source').click();
  await ui.tap(await point(page, ids.source, 6, 0, true));
  await expect(ui.connect).toBeEnabled();
  await expect(ui.world.getByTestId('line-materials')).toContainText('3/3');
  await settings.click();
  await chooseOption(ui.world.getByLabel('Rate', { exact: true }), 'true');
  await expect(settings).toContainText('Max 15/min');
  await ui.capture('reselected');
  await ui.button('Cancel').click();
  const result = await state(page);
  expect(result.nodes).toHaveLength(0);
  expect(result.lines).toHaveLength(1);
  expect(result.lines[0].paused).toBe(true);
  expect(result.units[ids.source].stock.wire + result.units[ids.second].stock.wire).toBe(28);
});
