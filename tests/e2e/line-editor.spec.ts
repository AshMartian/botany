import { chooseWorldTool } from './helpers/construction';
import { test, expect, type Page, type Locator } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 906, height: 568 },
  reducedMotion: 'reduce',
});
/** Tap the visible scene anchor when crowded inspection hides the offset label. */
async function tapMapTarget(page: Page, target: Locator) {
  await expect(target).toBeAttached();
  if (!(await target.evaluate((element) => element.classList.contains('muted')))) {
    await target.tap();
    return;
  }
  const anchor = await target.evaluate((element) => {
    const x = Number.parseFloat(element.style.left), y = Number.parseFloat(element.style.top);
    const surface = element.closest('[data-testid="world-ground"]');
    const line = Array.from(surface?.querySelectorAll<SVGLineElement>('svg.leaders g line') ?? [])
      .find((candidate) => Math.abs(Number(candidate.getAttribute('x2')) - x) < 0.1 &&
        Math.abs(Number(candidate.getAttribute('y2')) - y) < 0.1);
    if (!surface || !line?.ownerSVGElement) throw Error('Map target anchor unavailable');
    const rect = line.ownerSVGElement.getBoundingClientRect();
    const point = { x: rect.left + Number(line.getAttribute('x1')), y: rect.top + Number(line.getAttribute('y1')) };
    const hit = document.elementFromPoint(point.x, point.y);
    if (!hit || !surface.contains(hit)) throw Error('Map target anchor is covered by another control');
    return point;
  });
  await page.touchscreen.tap(anchor.x, anchor.y);
}
async function wireDraft(page: Page, auto = false) {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/mars/patch_*.raw', (r) =>
    r.fulfill({
      body: Buffer.alloc(128 * 128 * 2, 136),
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async (auto) => {
    const debug = (window as any).__GAME_DEBUG__;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production');
    const source = debug.placeBuildingNearPlayer('storage_depot_01', -6, 6);
    const dest = debug.placeBuildingNearPlayer('replicator_01', 6, 6);
    const solar = debug.placeBuildingNearPlayer('solar_array_01', -6, -5);
    const pump = debug.placeBuildingNearPlayer('water_extractor_01', 6, -5);
    const tank = debug.placeBuildingNearPlayer('water_tank_01', 16, -5);
    const truck = auto ? debug.placeBuildingNearPlayer('hauler_01', 0, 14) : '';
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [source, dest, solar, pump, tank, truck].filter(Boolean));
    await p.load();
    await p.transact(({ production, items }: any) => {
      items.splice(0);
      production.units[source] = { stock: { iron: 2, wire: 1 }, batches: 0, progress: 0 };
      return '';
    });
    debug.openMachineMenu(source, 'storage_depot_01');
    return { source, dest, solar, pump, tank, truck };
  }, auto);
  await page.getByRole('button', { name: 'Configure in 3D' }).tap();
  const world = page.getByTestId('world-build-view');
  const button = (name: string) => world.getByRole('button', { name, exact: true });
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  const source = world.getByLabel('Line source'),
    dest = world.getByLabel('Line destination');
  const quote = world.getByTestId('line-materials'),
    connect = world.getByTestId('world-connect');
  await expect(world).toBeVisible();
  await chooseWorldTool(page, 'Wire', true);
  await expect(quote).toHaveCount(0);
  await pin(ids.solar).tap();
  await expect(source).toHaveAttribute('data-value', ids.solar);
  await expect(dest).toHaveAttribute('data-value', '');
  await pin(ids.pump).tap();
  await expect(dest).toHaveAttribute('data-value', ids.pump);
  await expect(world.getByTestId('line-length')).toContainText('12.0 / 24');
  await expect(quote).toContainText('Missing 1');
  await expect(quote.locator('img[data-item-id=wire]')).toBeVisible();
  await expect(connect).toBeDisabled();
  await expect(world.getByTestId('plan-run')).toBeEnabled();

  return { errors, ids, world, button, pin, source, dest, quote, connect };
}
test('pins and pickers share a live quote with exact shortages, storage and one save', async ({
  page,
}, info) => {
  const { errors, ids, world, button, pin, source, dest, quote, connect } = await wireDraft(page);
  await page.screenshot({ path: info.outputPath('wire.png') });
  await button('Clear source').tap();
  await expect(quote).toHaveCount(0);
  await expect(dest).toHaveAttribute('data-value', ids.pump);
  await chooseOption(source, ids.solar);
  await expect(quote).toContainText('Missing 1');
  await chooseWorldTool(page, 'Conveyor', true);
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toContainText('Auto');
  const routeEdit = world.getByTestId('edit-route');
  await expect(routeEdit).toHaveAttribute('aria-pressed', 'false');
  await routeEdit.tap();
  await expect(routeEdit).toHaveAttribute('aria-pressed', 'true');
  await routeEdit.tap();
  await pin(ids.source).dragTo(pin(ids.dest));
  if (process.env.CONVEYOR_CAPTURE_DIR) {
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/touch.png',
      timeout: 30000,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/desktop.png',
      timeout: 30000,
    });
    await page.setViewportSize({ width: 906, height: 568 });
  }
  await button('Cancel').tap();
  await expect(world.getByTestId('edit-route')).toHaveCount(0);
  await chooseWorldTool(page, 'Conveyor', true);
  await pin(ids.source).dragTo(pin(ids.dest));
  await expect(quote.locator('[data-material=iron]')).toContainText('Ready');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 1');
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = world.getByTestId('command-panel');
  await panel.evaluate((element) => { element.scrollTop = 0; });
  const checkout = world.getByTestId('line-checkout');
  for (const control of [quote, world.getByTestId('plan-run'), world.getByTestId('world-connect'), button('Cancel')]) {
    await expect(control).toBeInViewport();
    const bounds = await control.boundingBox();
    const panelBounds = await panel.boundingBox();
    expect(bounds && panelBounds && bounds.y >= panelBounds.y && bounds.y + bounds.height <= panelBounds.y + panelBounds.height).toBeTruthy();
  }
  await expect(checkout).toBeVisible();
  const hit = await world.getByTestId('plan-run').evaluate((element) => {
    const r = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit).toBe(true);
  const cargoBottomHit = await world.getByRole('combobox', { name: 'Cargo', exact: true }).evaluate((element) => {
    const r = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2));
  });
  expect(cargoBottomHit).toBe(true);
  await page.setViewportSize({ width: 906, height: 568 });
  await expect(world.getByTestId('plan-run')).toBeInViewport();
  await expect(world.getByTestId('line-direction')).toBeVisible();
  await page.screenshot({ path: info.outputPath('conveyor.png') });
  await quote.locator('[data-material=wire]').tap();
  await expect(world.getByTestId('line-dispatch')).toContainText('Build or enable a Refinery');
  await button('Close supply preview').tap();
  await button('How to supply').tap();
  await expect(world.getByLabel('Supply steps')).toBeInViewport();
  await button('Hide steps').tap();
  await quote.getByRole('checkbox').uncheck();
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toContainText('Missing 2');
  // Add these only after checking the genuinely missing-refinery supply guidance.
  const refineries = await page.evaluate(async () => {
    const debug = (window as any).__GAME_DEBUG__;
    const buildings = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get('building');
    const source = debug.placeBuildingNearPlayer('refinery_01', -14, -6);
    const destination = debug.placeBuildingNearPlayer('refinery_01', -14, -14);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [source, destination]);
    return { source, destination };
  });
  await chooseOption(source, refineries.source);
  await chooseOption(dest, refineries.destination);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(world.getByTestId('belt-incompatible')).toBeInViewport();
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toContainText('no compatible output');
  const reachable = async (control: typeof source) => {
    await expect(control).toBeInViewport();
    expect(await control.evaluate((element) => {
      const r = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2));
    })).toBe(true);
  };
  await reachable(world.getByRole('combobox', { name: 'Cargo', exact: true }));
  await reachable(world.getByTestId('plan-run'));
  await button('Change endpoints').tap();
  await reachable(source);
  await reachable(dest);
  await reachable(world.getByTestId('plan-run'));
  await button('Back to cargo').tap();
  await expect(world.getByTestId('plan-run')).toBeDisabled();
  await expect(connect).toBeDisabled();
  await page.setViewportSize({ width: 906, height: 568 });
  await chooseOption(world.getByRole('combobox', { name: 'Cargo', exact: true }), 'silica_ore');
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  await chooseOption(world.getByRole('combobox', { name: 'Cargo', exact: true }), '__auto__');
  await expect(world.getByTestId('plan-run')).toBeDisabled();
  await button('Change endpoints').tap();
  await chooseOption(dest, ids.dest);
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(world.getByTestId('plan-run')).toBeEnabled();
  const cargo = world.getByRole('combobox', { name: 'Cargo', exact: true });
  await expect(cargo).toHaveText('Auto · no demand');
  const previousUnit = await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const production = stores.get('production');
    let before: any = null;
    if (!(await production.transact(({ production: state }: any) => {
      before = state.units[id] ? JSON.parse(JSON.stringify(state.units[id])) : null;
      return '';
    }))) throw Error(production.message);
    if (!(await production.configureProcessor(id, 'craft_silicon_wafer', 1)))
      throw Error(production.message);
    return before;
  }, ids.dest);
  await expect(cargo).toHaveText('Auto');
  await cargo.tap();
  await expect(page.locator('[role="option"][data-value="silicon"]')).toContainText('requested');
  await page.keyboard.press('Escape');
  await page.evaluate(async ({ id, previous }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const production = stores.get('production');
    if (!(await production.transact(({ production: state }: any) => {
      if (previous) state.units[id] = previous;
      else delete state.units[id];
      return '';
    }))) throw Error(production.message);
  }, { id: ids.dest, previous: previousUnit });
  await expect(cargo).toHaveText('Auto · no demand');
  await chooseWorldTool(page, 'Pipe', true);
  await chooseOption(source, ids.pump);
  await chooseOption(dest, ids.tank);
  await expect(world.getByTestId('belt-incompatible')).toHaveCount(0);
  await expect(quote.locator('[data-material=iron]')).toContainText('Missing 2');
  await expect(quote.locator('[data-material=wire]')).toHaveCount(0);
  await expect(connect).toBeDisabled();
  await quote.getByRole('checkbox').check();
  await expect(connect).toBeEnabled();
  await connect.tap();
  await expect(world.locator('[data-route]')).toHaveCount(1);
  await page.evaluate(async ({ source, dest }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    await stores.get('production').transact(({ production }: any) => {
      production.lines.push({
        id: 'test-auto-belt',
        kind: 'belt',
        from: source,
        to: dest,
        item: 'regolith',
        auto: true,
        reserve: 0,
        fast: false,
        bends: [],
        sections: 2,
        progress: 2,
        paused: true,
      });
      return '';
    });
  }, ids);
  await chooseWorldTool(page, 'Conveyor', true);
  await button('Manage').tap();
  await tapMapTarget(page, world.locator('[data-route="test-auto-belt"]'));
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toContainText('Auto');
  await world.getByRole('combobox', { name: 'Cargo', exact: true }).tap();
  await page.keyboard.press('Escape');
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toContainText('Auto');
  await chooseOption(world.getByRole('combobox', { name: 'Cargo', exact: true }), 'wire');
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toContainText('Wire');
  await expect(world.getByTestId('world-connect')).toHaveCount(0);
  const beltState = () =>
    page.evaluate(() => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      return stores.get('production').data.lines.find((line: any) => line.id === 'test-auto-belt');
    });
  await expect.poll(beltState).toMatchObject({ auto: false, item: 'wire', progress: 2 });
  await button('Belt settings').tap();
  const reserve = world.getByRole('spinbutton', { name: 'Keep at A' });
  await reserve.fill('9');
  await reserve.press('Escape');
  await expect(reserve).toHaveValue('0');
  await expect(world.getByRole('combobox', { name: 'Cargo', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    (window as any).__beltOriginalTransact = p.transact;
    p.transact = async () => {
      p.message = 'Belt could not be saved';
      return false;
    };
  });
  await chooseOption(world.getByLabel('Rate'), true);
  await expect(world.getByTestId('belt-setting-error')).toContainText('Belt could not be saved');
  await expect(world.getByTestId('belt-setting-error')).toBeInViewport();
  expect(await beltState()).toMatchObject({ fast: false, progress: 2 });
  await page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    p.transact = (window as any).__beltOriginalTransact;
  });
  if (process.env.CONVEYOR_CAPTURE_DIR) {
    await page.screenshot({
      path: process.env.CONVEYOR_CAPTURE_DIR + '/installed-touch.png',
      timeout: 30000,
    });
  }
  await button('Resume').tap();
  await expect.poll(async () => (await beltState()).paused).toBe(false);
  await world.getByRole('combobox', { name: 'Cargo', exact: true }).tap();
  await page.keyboard.press('Escape');
  expect(await beltState()).toMatchObject({ auto: false, item: 'wire', paused: false });
  await chooseOption(world.getByRole('combobox', { name: 'Cargo', exact: true }), '__auto__');
  await expect.poll(beltState).toMatchObject({ auto: true, paused: false });
  // Stop scene ticks so the saved idle and queued phases can be checked independently.
  await page.evaluate(() => (globalThis as any).scene.getEngine().stopRenderLoop());
  const delivery = await page.evaluate(async ({ source, dest }) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const p = stores.get('production');
    const wait = async () => {
      const started = Date.now();
      while (p.busy) {
        if (Date.now() - started > 30_000) throw Error('Production remained busy: ' + p.message);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const tick = async () => { await wait(); await p.tick(); };
    await wait();
    if (!(await p.transact(({ production }: any) => {
      production.units[source].stock = { iron: 2, wire: 2 };
      production.units[dest] = { stock: {}, batches: 0, progress: 0 };
      return '';
    }))) throw Error(p.message);
    for (let i = 0; i < 8; i++) await tick();
    const idle = { from: { ...p.data.units[source].stock }, to: { ...p.data.units[dest].stock } };
    await wait();
    if (!(await p.configureProcessor(dest, 'craft_wire', 1))) throw Error(p.message);
    for (let i = 0; i < 16 && !(p.data.units[dest].stock.iron > 0); i++) await tick();
    const queued = {
      from: { ...p.data.units[source].stock },
      to: { ...p.data.units[dest].stock },
      line: { ...p.data.lines.find((line: any) => line.id === 'test-auto-belt') },
    };
    await wait();
    if (!(await p.load())) throw Error(p.message);
    return { idle, queued, restored: { from: { ...p.data.units[source].stock }, to: { ...p.data.units[dest].stock } } };
  }, ids);
  expect(delivery.idle.from).toMatchObject({ iron: 2, wire: 2 });
  expect(delivery.idle.to.iron ?? 0).toBe(0);
  expect(delivery.idle.to.wire ?? 0).toBe(0);
  expect(delivery.queued.line).toMatchObject({ auto: true, paused: false });
  expect(delivery.queued.to.iron, JSON.stringify(delivery)).toBeGreaterThan(0);
  expect(delivery.queued.from.iron, JSON.stringify(delivery)).toBeLessThan(2);
  expect(delivery.queued.from.wire).toBe(2);
  expect(delivery.queued.to.wire ?? 0).toBe(0);
  expect(delivery.restored).toEqual({ from: delivery.queued.from, to: delivery.queued.to });
  expect(errors).toEqual([]);
});

test('tap a shortage to make one batch and auto-connect with a real rover', async ({
  page,
}, info) => {
  const { errors, ids, world, quote } = await wireDraft(page, true);
  await quote.locator('[data-material=wire]').tap();
  const preview = world.getByTestId('line-dispatch');
  await expect(preview).toContainText('1 Wire');
  await expect(preview).toContainText('Make 3 Wire');
  await expect(preview).toContainText('Terr-D');
  await expect(preview).toContainText('2 extra');
  await page.screenshot({ path: info.outputPath('dispatch.png') });
  await preview.getByTestId('dispatch-line').tap();
  await expect(world.getByTestId('supply-tracker')).toBeVisible();
  const step = async (phase: string) =>
    page.evaluate(
      async ({ phase, ids }) => {
        const r = '/src/services/RoverService.ts';
        const { sceneGroundNavigation } = await import(r);
        const prod = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('production');
        for (let i = 0; i < 180; i++) {
          const rover = prod.data.units[ids.truck];
          if (
            prod.data.lines?.length ||
            phase === 'start' ||
            (phase === 'cargo' &&
              rover?.cargo?.itemId === 'wire' &&
              rover.motion?.path[rover.motion.waypoint])
          )
            break;
          while (prod.busy) await new Promise((resolve) => setTimeout(resolve, 8));
          await prod.tick(() => sceneGroundNavigation(window.scene));
          if (i % 8 === 7) await new Promise((resolve) => setTimeout(resolve, 96));
        }
        return {
          line: prod.data.lines,
          ghosts: Object.values(prod.data.lineSites ?? {}),
          truck: prod.data.units[ids.truck],
          machine: prod.data.units[ids.dest],
          depot: prod.data.units[ids.source],
          hauled: prod.data.hauled,
        };
      },
      { phase, ids }
    );
  const start = await step('start');
  expect(start.ghosts).toHaveLength(1);
  expect(start.machine).toMatchObject({ recipeId: 'craft_wire', batches: 1 });
  await world.getByRole('button', { name: /Review delivery for Wire/ }).tap();
  await expect(preview).toContainText('Queued 3 Wire');
  await preview.getByTestId('dispatch-line').tap();
  await expect(preview).toHaveCount(0);
  const refreshed = await step('start');
  expect(refreshed.ghosts).toHaveLength(1);
  expect(refreshed.machine.upcoming ?? []).toHaveLength(0);
  const trip = await step('cargo');
  expect(trip.truck.cargo, JSON.stringify(trip)).toMatchObject({ itemId: 'wire' });
  await expect(world.locator('path.supply-trail')).toBeVisible();
  await page.screenshot({ path: info.outputPath('delivery.png') });
  const done = await step('done');
  expect(done.line, JSON.stringify(done)).toMatchObject([
    { kind: 'wire', from: ids.solar, to: ids.pump, sections: 2 },
  ]);
  expect(done.ghosts).toHaveLength(0);
  expect((done.machine.stock.wire ?? 0) + (done.depot.stock.wire ?? 0)).toBe(2);
  await expect(world.locator('[data-route]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('auto-connected.png') });
  expect(errors).toEqual([]);
});

test('moving a wired Solar Array checks the paid length and keeps the same cable', async ({
  page,
}, info) => {
  const { errors, world, ids, pin, button, connect } = await wireDraft(page);
  const stock = () =>
    page.evaluate(({ source, solar }) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const p = stores.get('production').data;
      const panel = stores
        .get('building')
        .placedBuildings.find((s: { id: string }) => s.id === solar);
      return {
        regolith: p.units[source].stock.regolith ?? 0,
        lines: p.lines,
        position: panel.position,
      };
    }, ids);
  await page.evaluate(async (id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    await stores.get('production').transact(({ production }: any) => {
      Object.assign(production.units[id].stock, { wire: 2, regolith: 1 });
      return '';
    });
  }, ids.source);
  await connect.tap();
  await expect(world.locator('[data-route]')).toHaveCount(1);
  const before = await stock();
  await button('Manage').tap();
  await tapMapTarget(page, pin(ids.solar));
  await expect(world.getByTestId('building-inspector')).toHaveAttribute('aria-label', /^Solar Array(?:-\d+)? inspector$/);
  await expect.poll(() => page.evaluate(() =>
    (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get('building-inspector').activeId
  )).toBe(ids.solar);
  await world.getByTestId('move-structure').tap();
  await page.touchscreen.tap(55, 262);
  const confirm = button('Place here');
  await expect(world.getByTestId('placement-reason')).toContainText('Move closer', {
    timeout: 4500,
  });
  await expect(confirm).toBeDisabled();
  expect((await stock()).regolith).toBe(1);
  await page.screenshot({ path: info.outputPath('move-too-far.png') });
  // Shift the array toward its pump, keeping the landing point clear of the suit.
  await page.touchscreen.tap(154, 335);
  await expect(confirm).toBeEnabled({ timeout: 4500 });
  await confirm.tap();
  await expect(world.getByTestId('move-structure')).toBeVisible({ timeout: 60_000 });
  const after = await stock();
  expect(after.regolith).toBe(0);
  expect(after.position).not.toEqual(before.position);
  expect(after.lines.map((l: any) => l.id)).toEqual(before.lines.map((l: any) => l.id));
  expect(after.lines[0]).toMatchObject({ from: ids.solar, to: ids.pump, sections: 2 });
  // Reprojecting global anchors to local metres introduces tiny rounding differences.
  const pose = ({ x, y, z }: { x: number; y: number; z: number }) => ({
    x: expect.closeTo(x, 6),
    y: expect.closeTo(y, 6),
    z: expect.closeTo(z, 6),
  });
  await world.getByTestId('construction-undo').tap();
  await expect.poll(stock).toMatchObject({
    regolith: 1,
    position: pose(before.position),
    lines: [{ id: before.lines[0].id }],
  });
  await world.getByTestId('construction-redo').tap();
  await expect.poll(stock).toMatchObject({
    regolith: 0,
    position: pose(after.position),
    lines: [{ id: before.lines[0].id }],
  });
  await expect(world.getByTestId('move-structure')).toBeVisible();
  await page.screenshot({ path: info.outputPath('move-redone.png') });
  expect(errors).toEqual([]);
});
