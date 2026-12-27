import { chooseStructure, surfaceClick } from './helpers/construction';
import { test, expect, type Page } from '@playwright/test';

// Structure placements use CSS coordinates within the 14 m construction radius.
test.use({ viewport: { width: 1280, height: 820 } });
async function setup(page: Page, extra: Record<string, number> = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const launch = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.goto('/?quality=low');
  await launch();

  // Fund the pack only. Place through N and use the live grid, inventory
  // transactions, production clock and conveyor without staging any output.
  await page.evaluate(async (extra) => {
    const ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts';
    const inventory = (await import(ip)).useInventoryStore(),
      { productionItem } = await import(mp);
    for (const [id, q] of Object.entries({
      iron: 48,
      regolith: 90,
      rotor_blade: 6,
      power_core: 8,
      wire: 40,
      ...extra,
    })) {
      const given = await inventory.addItem(inventory.currentPlayerId, productionItem(id, q));
      if (given !== q) throw Error('Missing construction materials for ' + id);
    }
  }, extra);
  const world = page.getByTestId('world-build-view');
  const action = (name: string) => world.getByRole('button', { name, exact: true });
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  const control = (name: string) => page.getByTestId('factory-' + name);
  const openWorld = async () => {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
    await expect(world).toBeVisible();
  };
  await openWorld();
  let count = 0;
  const place = async (blueprint: string, x: number, y: number) => {
    await chooseStructure(page, blueprint);
    await surfaceClick(page, x, y);
    const build = world.getByTestId('world-place');
    await expect(build, blueprint + ' at ' + x + ', ' + y).toBeEnabled({ timeout: 7000 });
    await build.click();
    await expect(world.locator('[data-pin]')).toHaveCount(++count);
    return await page.evaluate(async (blueprint) => {
      const path = '/src/stores/buildingStore.ts';
      const b = (await import(path)).useBuildingStore();
      const site = b.placedBuildings.at(-1);
      if (site?.blueprintId !== blueprint || !site.paidMaterials)
        throw Error('Missing paid placement');
      return site.id as string;
    }, blueprint);
  };
  const cable = async (from: string, to: string, n: number) => {
    await action('Wire').click();
    await pin(from).click();
    await pin(to).click();
    await world.getByTestId('world-connect').click();
    await expect(world.locator('[data-route]')).toHaveCount(n);
  };
  return { errors, launch, world, action, pin, control, openWorld, place, cable };
}

test('two paid factories turn regolith into wire over a saved conveyor', async ({ page }, info) => {
  test.setTimeout(180000);
  const { errors, launch, world, action, pin, control, openWorld, place, cable } =
    await setup(page);
  const source = await place('industrial_factory_01', 305, 410);
  await expect(control('bays')).toContainText('0 / 6 fitted');
  await expect(control('install')).toBeEnabled();
  await control('bays').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('world-layout.png') });
  await control('install').click();
  await expect(control('recipe')).toHaveValue('refine_iron');
  await control('batches').fill('2');
  await control('load-regolith').click();
  await expect(control('buffer')).toContainText('6 / 192');
  await control('order').click();
  await expect(control('progress')).toBeVisible();
  const destination = await place('industrial_factory_01', 975, 410);
  await expect(control('bays')).toContainText('0 / 6 fitted');
  const turbine = await place('wind_turbine_01', 570, 247);
  const other = await place('wind_turbine_01', 710, 247);
  await cable(turbine, source, 1);
  await cable(other, destination, 2);
  await pin(destination).click();
  await control('bay-4').click();
  await control('kind-press').click();
  await control('install').click();
  await expect(control('recipe')).toHaveValue('craft_wire');
  await control('order').click();
  await expect(control('progress')).toBeVisible();
  await control('feed-iron').click();
  await expect(world.getByLabel('Cargo', { exact: true })).toHaveValue('iron');
  await pin(source).click();
  await world.getByTestId('world-connect').click();
  await expect(world.locator('[data-route]')).toHaveCount(3);

  await pin(destination).click();
  await action('Full console ↗').click();
  await expect(world).toBeHidden();
  await control('bay-4').click();
  await control('bays').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('console-order.png') });
  await expect(control('collect-wire')).toBeVisible({ timeout: 95000 });
  await expect(control('buffer')).toContainText('3 / 192');
  const ledger = () =>
    page.evaluate(
      async ({ source, destination }) => {
        const pp = '/src/stores/productionStore.ts',
          bp = '/src/stores/buildingStore.ts';
        const p = (await import(pp)).useProductionStore(),
          b = (await import(bp)).useBuildingStore();
        const mill = p.data.units[source],
          press = p.data.units[destination];
        return {
          installed: (window as any).scene.transformNodes
            .filter(
              (n: any) =>
                [source, destination].includes(n.metadata?.buildingId) &&
                n.metadata.factoryBay !== undefined &&
                n.getChildMeshes().length &&
                n.getChildMeshes().every((m: any) => m.checkCollisions && m.isPickable)
            )
            .map((n: any) => n.metadata.kind + ':' + n.metadata.factoryBay)
            .sort(),
          layouts: b.placedBuildings
            .filter((s: any) => [source, destination].includes(s.id))
            .map((s: any) => s.factoryLayout),
          mill: mill?.bays?.[0]?.kind,
          press: press?.bays?.[4]?.kind,
          processed: p.data.completed.refine_iron,
          drawn: p.data.completed.craft_wire,
          regolith: mill?.stock.regolith,
          remaining: mill?.stock.iron,
          iron: press?.stock.iron,
          wire: press?.stock.wire,
          connected: p.data.lines?.some(
            (l: any) =>
              l.kind === 'belt' &&
              l.from === source &&
              l.to === destination &&
              l.item === 'iron' &&
              !l.paused
          ),
        };
      },
      { source, destination }
    );
  const expected = {
    installed: ['mill:0', 'press:4'],
    layouts: [1, 1],
    mill: 'mill',
    press: 'press',
    processed: 2,
    drawn: 1,
    regolith: 0,
    remaining: 0,
    iron: 0,
    wire: 3,
    connected: true,
  };
  await expect.poll(ledger).toEqual(expected);
  await page.reload();
  await launch();
  await expect.poll(ledger).toEqual(expected);
  await openWorld();
  await pin(destination).click();
  await control('bay-4').click();
  await expect(control('collect-wire')).toBeEnabled();
  await control('bays').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('world-saved.png') });
  await control('collect-wire').click();
  await expect(control('buffer')).toContainText('0 / 192');
  expect(errors).toEqual([]);
});

test('paid floor layout, switches and paused cargo survive reload and resume production', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const { errors, launch, action, pin, control, openWorld, place, cable } = await setup(page);
  const site = await place('industrial_factory_01', 305, 410);
  const turbine = await place('wind_turbine_01', 570, 247);
  await cable(turbine, site, 1);
  const openFloor = async () => {
    await pin(site).click();
    await action('Full console ↗').click();
    await control('floor-toggle').click();
    await expect(control('floor')).toBeVisible();
  };
  const inventory = () =>
    page.evaluate(async () => {
      const path = '/src/stores/inventoryStore.ts';
      const store = (await import(path)).useInventoryStore();
      return ['iron', 'wire', 'power_core'].map((id) =>
        store.items.reduce((q: number, i: any) => q + (i.id === id ? i.quantity : 0), 0)
      );
    });
  const ledger = () =>
    page.evaluate(async (site) => {
      const path = '/src/stores/productionStore.ts';
      const unit = (await import(path)).useProductionStore().data.units[site];
      return {
        slots: unit.bays?.length,
        expanded: unit.expanded,
        pose: unit.bays?.[0]?.pose,
        press: unit.bays?.[7]?.kind,
        standby: !!unit.bays?.[7]?.off,
        cargo: unit.belts?.[0]?.cargo?.quantity,
        paused: !!unit.belts?.[0]?.off,
        powered: unit.meter?.usedKwh > 0 && unit.meter?.connected,
      };
    }, site);
  await openFloor();
  const before = await inventory();
  await control('expand').click();
  await expect(control('bays')).toContainText('0 / 8 fitted');

  const drag = async (x: number, z: number) => {
    await control('floor').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const rect = await control('floor').boundingBox();
    const cell = await control('floor-bay-0').boundingBox();
    if (!rect || !cell) throw Error('Missing floor geometry');
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      rect.x + rect.width * (0.5 + x / 15),
      rect.y + rect.height * (0.5 + z / 10.8),
      { steps: 8 }
    );
    await page.mouse.up();
  };
  await drag(-4.6, 1.6);
  await control('rotate').click();
  await control('install').click();
  await expect(control('recipe')).toHaveValue('refine_iron');
  const first = (await ledger()).pose;
  expect(first.x).toBeCloseTo(-4.6, 0);
  expect(first.z).toBeCloseTo(1.6, 0);
  expect(first.turn).toBe(2);
  await drag(-4.9, -2.2);
  await control('move').click();
  await expect(control('move')).toBeDisabled();
  await expect.poll(async () => (await ledger()).pose.z).toBeCloseTo(-2.2, 0);
  const pose = (await ledger()).pose;
  await control('bay-7').click();
  await control('kind-press').click();
  await control('install').click();
  await expect(control('recipe')).toHaveValue('craft_wire');
  await control('power').click();
  await expect(control('power')).toContainText('Turn on');
  await control('belt-from').selectOption('0');
  await control('belt-to').selectOption('7');
  await control('belt-item').selectOption('iron');
  await control('connect').click();
  const beltPower = control('belt-power-0-7-iron');
  await beltPower.click();
  await expect(beltPower).toContainText('Turn on');
  await expect.poll(inventory).toEqual(before.map((v: number, i: number) => v - [12, 7, 1][i]));

  await control('bay-0').click();
  await control('batches').fill('2');
  await control('load-regolith').click();
  await expect(control('buffer')).toContainText('6 / 192');
  await control('order').click();
  await expect(control('progress')).toBeVisible();
  await control('floor-toggle').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: info.outputPath('floor.png') });
  const persisted = {
    slots: 8,
    expanded: true,
    pose,
    press: 'press',
    standby: true,
    cargo: 1,
    paused: true,
    powered: true,
  };
  await expect.poll(ledger, { timeout: 50000 }).toEqual(persisted);
  await control('belts').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('cargo.png') });
  await page.reload();
  await launch();
  await expect.poll(ledger).toEqual(persisted);
  await openWorld();
  await openFloor();
  await control('bay-7').click();
  await expect(control('power')).toContainText('Turn on');
  await control('power').click();
  await control('order').click();
  await expect(control('progress')).toBeVisible();
  await beltPower.click();
  await expect(control('belts')).toContainText('1 received', { timeout: 18000 });
  await control('floor-toggle').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: info.outputPath('floor-resumed.png') });
  await expect(control('collect-wire')).toBeVisible({ timeout: 74000 });
  await expect(control('buffer')).toContainText('3 / 192');
  await expect(control('energy')).toContainText('Grid connected');
  await page.keyboard.press('Escape');
  await page.locator('#canvas').focus();
  await page.keyboard.press('Shift+KeyB');
  const grid = page.getByTestId('build-menu-overlay').getByTestId('factory-grid');
  await expect(grid).toBeVisible();
  await expect(grid).toContainText('0.25 kWh');
  await expect(grid.getByRole('progressbar')).toHaveAccessibleName('Total factory charge');
  await expect(grid).toContainText('0.7 kW demand');
  await expect(grid).toContainText('Factory draw last second · 0.7 kW');
  await page.screenshot({ path: info.outputPath('grid.png') });
  expect(errors).toEqual([]);
});

test('spins fiber and supplies a factory by conveyor to build an Atmospheric Exchange', async ({
  page,
}, info) => {
  test.setTimeout(330000);
  const { errors, world, action, pin, control, place, cable } = await setup(page, {
    silicon_wafer: 5,
    alloy_frame: 3,
    water: 4,
  });
  const source = await place('replicator_01', 305, 410);
  const menu = world.getByLabel('Automatic recipe');
  await expect(menu.locator('option[value="laminate_membrane"]')).toHaveCount(0);
  await menu.selectOption('spin_fiber');
  await world.getByLabel('Batches', { exact: true }).fill('4');
  await action('Save order').click();
  await expect(world).toContainText('Order saved');
  await action('Move items').click();
  for (const [item, qty] of [
    ['regolith', '12'],
    ['water', '4'],
  ]) {
    await world.getByLabel('Transfer item').selectOption(item);
    await world.getByLabel('Quantity', { exact: true }).fill(qty);
    await action('Load from pack').click();
    await expect(action('Take to pack')).toBeEnabled();
  }
  await page.screenshot({ path: info.outputPath('replicator.png') });
  const factory = await place('industrial_factory_01', 975, 410);
  const turbine = await place('wind_turbine_01', 710, 247);
  await cable(turbine, factory, 1);
  await pin(factory).click();
  await control('bay-4').click();
  await control('kind-assembler').click();
  await control('install').click();
  await expect(control('recipe').locator('option[value="spin_fiber"]')).toHaveCount(0);
  await control('recipe').selectOption('laminate_membrane');
  await control('batches').fill('4');
  await control('load-silicon_wafer').click();
  await control('order').click();
  await control('feed-fiber_roll').click();
  await expect(world.getByLabel('Cargo', { exact: true })).toHaveValue('fiber_roll');
  await pin(source).click();
  await world.getByTestId('world-connect').click();
  await expect(world.locator('[data-route]')).toHaveCount(2);
  await pin(factory).click();
  await control('bay-4').click();
  await control('buffer').scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('assembly.png') });
  const ledger = () =>
    page.evaluate(
      async ({ source, factory }) => {
        const path = '/src/stores/productionStore.ts';
        const p = (await import(path)).useProductionStore();
        return {
          spun: p.data.completed.spin_fiber,
          membranes: p.data.completed.laminate_membrane,
          stock: p.data.units[factory]?.stock,
          replicator: p.data.units[source]?.stock,
          progress: p.data.units[factory]?.bays?.[4]?.progress,
          status: p.data.units[factory]?.bays?.[4]?.status,
        };
      },
      { source, factory }
    );
  await expect
    .poll(ledger, { timeout: 210000, intervals: [1000, 4000, 5000] })
    .toMatchObject({
      spun: 4,
      membranes: 4,
      stock: { exchange_membrane: 4, silicon_wafer: 0, fiber_roll: 0 },
      replicator: { water: 0, regolith: 0, fiber_roll: 0 },
    });
  await page.screenshot({ path: info.outputPath('assembly-complete.png') });
  await control('collect-exchange_membrane').click();
  await expect(control('collect-exchange_membrane')).toHaveCount(0);
  await chooseStructure(page, 'atmosphere_exchange_01');
  await page.screenshot({ path: info.outputPath('exchange.png') });
  await surfaceClick(page, 570, 640);
  await expect(world.getByTestId('world-place')).toBeEnabled();
  await world.getByTestId('world-place').click();
  await expect(world.locator('[data-pin]')).toHaveCount(4);
  const paid = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      ip = '/src/stores/inventoryStore.ts';
    const site = (await import(bp)).useBuildingStore().placedBuildings.at(-1);
    const inventory = (await import(ip)).useInventoryStore();
    return {
      id: site.blueprintId,
      bill: site.paidMaterials,
      leftover: inventory.items.some((i: { id: string }) => i.id === 'exchange_membrane'),
    };
  });
  expect(paid).toMatchObject({
    id: 'atmosphere_exchange_01',
    bill: { 'Exchange Membrane': 4, 'Alloy Frame': 3 },
    leftover: false,
  });
  await page.screenshot({ path: info.outputPath('built.png') });
  expect(errors).toEqual([]);
});
