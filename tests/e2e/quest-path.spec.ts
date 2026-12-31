import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 906, height: 566 }, hasTouch: true });
test('follow the mission guide from the field to a marked dome, harvest and splice', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const field = page.getByTestId('tracked-quest'),
    guide = page.getByTestId('quest-guide');
  await expect(field).toContainText('Craft your first shovel');
  await field.tap();
  await expect(guide).toBeVisible();
  await expect(guide.getByTestId('quest-detail')).toContainText('0 / 2 Iron');
  await page.getByRole('button', { name: 'Close quest journal' }).tap();
  // Advance to the first mature forest. Harvest and splice use the real
  // inventory, the real powered lab and the same controls as on touch devices.
  await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      cp = '/src/stores/colonyStore.ts',
      pp = '/src/stores/productionStore.ts',
      qp = '/src/stores/questStore.ts',
      residents = '/src/services/Residents.ts',
      bio = '/src/models/biology/Biosphere.ts',
      genes = '/src/models/biology/FlowerGenes.ts';
    const buildings = (await import(bp)).useBuildingStore(),
      c = (await import(cp)).useColonyStore(),
      p = (await import(pp)).useProductionStore(),
      q = (await import(qp)).useQuestStore();
    const { newBiosphere, newHabitat } = await import(bio),
      { flowerBeds, wildFlower } = await import(genes);
    const game = (window as any).__GAME_DEBUG__;
    const put = (name: string, x: number, z: number) => game.placeBuildingNearPlayer(name, x, z);
    const lab = put('biology_lab_01', 8, 7),
      dome = put('living_dome_01', -18, 8),
      home = put('habitat_dome_01', 6, -10),
      power = put('wind_turbine_01', 18, -3),
      tank = put('water_tank_01', 15, 10);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [lab, dome, home, power, tank]);
    const { allocateBeds } = await import(residents);
    if (!(await c.edit((d: any) => {
      Object.assign(d, { settlers: 1, clock: 0, food: 6, stored: { [tank]: 12 } });
      allocateBeds(d, [home]);
    }))) throw Error(c.message);
    await p.transact(({ production }: any) => {
      const b = (production.biology = newBiosphere());
      b.research = 96;
      const h = (b.beds[dome] = newHabitat(dome));
      Object.assign(h, {
        growth: 1,
        forest: 1,
        nutrients: 100,
        contained: true,
        flowers: flowerBeds.map((_: unknown, i: number) => ({
          genes: wildFlower(dome, i),
          growth: 1,
        })),
      });
      return '';
    });
    q.completed = q.objectives
      .filter((o: any) => !o.optional && !['seeds', 'splice'].includes(o.id))
      .map((o: any) => o.id);
  });
  await expect(field).toContainText('Harvest');
  await field.tap();
  await page.screenshot({ path: info.outputPath('guide.png') });
  await guide.getByRole('button', { name: 'Mark destination', exact: true }).first().tap();
  await expect(page.getByTestId('guidance-waypoint')).toContainText('Harvest');
  await page.getByRole('button', { name: 'Clear waypoint' }).tap();
  await field.tap();
  await guide.getByRole('button', { name: 'Open Living Spore Dome' }).tap();
  const cue = page.locator('.quest-focus');
  await expect(cue).toContainText('Garden');
  await cue.tap();
  await expect(cue).toContainText('Flower beds');
  await cue.tap();
  await expect(cue).toHaveAttribute('aria-label', /Harvest .* seeds/);
  await expect(cue).toBeInViewport();
  await page.screenshot({ path: info.outputPath('flowers.png') });
  await cue.tap();
  await page.getByRole('button', { name: 'Close building inspector' }).tap();
  await expect(field).toContainText('Splice');
  await field.tap();
  await guide.getByRole('button', { name: 'Open Biological Research Center' }).tap();
  await expect(cue).toContainText('Splice seeds');
  await expect(cue).toBeInViewport();
  await page.screenshot({ path: info.outputPath('bench.png') });
  await cue.tap();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const p = '/src/stores/productionStore.ts';
        return (await import(p)).useProductionStore().data.biology?.spliced;
      })
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Close building inspector' }).tap();
  await expect(field).toBeHidden();
  expect(errors).toEqual([]);
});

test('use the guide to craft the first prospecting tools and find Equip', async ({
  page,
}, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      pp = '/src/stores/playerStore.ts',
      item = '/src/models/machines/Production.ts';
    const i = (await import(ip)).useInventoryStore(),
      player = (await import(pp)).usePlayerStore();
    const { productionItem } = await import(item);
    for (const [key, count] of [
      ['shovel', 1],
      ['iron', 7],
      ['regolith', 12],
    ])
      await i.addItem(player.selfPlayerId, productionItem(key, count));
  });
  const field = page.getByTestId('tracked-quest'),
    guide = page.getByTestId('quest-guide'),
    cue = page.locator('.quest-focus');
  await expect(field).toContainText('Deploy Terr-B');
  await field.tap();
  await guide.getByRole('button', { name: 'Open build menu' }).tap();
  const drone = page.getByTestId('world-build-view');
  await expect(drone).toHaveAttribute('data-camera', 'drone');
  await page.getByTestId('world-ground').tap({ position: { x: 200, y: 255 } });
  await expect(cue).toHaveAttribute('data-testid', 'world-place');
  await cue.tap();
  await expect(drone.locator('[data-pin]').first()).toBeVisible();
  await drone.getByRole('button', { name: 'Done', exact: true }).tap();
  await expect(field).toContainText('Craft your first Wire');
  for (const [name, id] of [
    ['Craft Wire', 'craft_wire'],
    ['Craft Portable Scanner', 'craft_scanner'],
  ]) {
    if (id === 'craft_scanner') {
      await expect(field).toContainText('Build a Refinery');
      await field.tap();
      await guide.getByRole('button', { name: 'Open build menu' }).tap();
      await expect(drone).toHaveAttribute('data-camera', 'drone');
      // Stay above the previous quest completion notices on short touch viewports.
      await page.getByTestId('world-ground').tap({ position: { x: 390, y: 168 } });
      await expect(cue).toHaveAttribute('data-testid', 'world-place');
      await cue.tap();
      await drone.getByRole('button', { name: 'Done', exact: true }).tap();
      await expect(field).toContainText('Build your first wind generator');
      // The next case exercises the actual wind part purchases.
      await page.evaluate(() =>
        (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('wind_turbine_01', 15, 9)
      );
    }
    await field.tap();
    await expect(guide).toContainText(name);
    await guide.getByRole('button', { name: 'Show craft recipe', exact: true }).tap();
    await expect(cue).toHaveAttribute('data-testid', 'craft-button-' + id);
    await expect(cue).toBeInViewport();
    await expect(cue).toBeEnabled();
    await cue.tap();
    await expect(cue).toHaveCount(0);
    await page.getByRole('button', { name: 'Close build menu' }).tap();
  }
  await expect(field).toContainText('Portable Scanner');
  await field.tap();
  await guide.getByRole('button', { name: 'Open ore survey' }).tap();
  await expect(cue).toContainText(/Equip|Scan/);
  await expect(cue).toBeInViewport();
  await page.screenshot({ path: info.outputPath('survey.png') });
  expect(
    await page.evaluate(async () => {
      const c = '/src/stores/colonyStore.ts';
      return (await import(c)).useColonyStore().data.xp;
    })
  ).toBeGreaterThanOrEqual(5);
});

test('follow the remaining wind recipes without reopening the journal', async ({ page }, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const supply = (stock: Record<string, number>) =>
    page.evaluate(async (stock) => {
      const ip = '/src/stores/inventoryStore.ts',
        pp = '/src/stores/playerStore.ts',
        item = '/src/models/machines/Production.ts';
      const i = (await import(ip)).useInventoryStore(),
        player = (await import(pp)).usePlayerStore();
      const { productionItem } = await import(item);
      for (const [key, count] of Object.entries(stock))
        await i.addItem(player.selfPlayerId, productionItem(key, count));
    }, stock);
  await page.evaluate(() => {
    const game = (window as any).__GAME_DEBUG__;
    game.placeBuildingNearPlayer('replicator_01', 6, 4);
    game.placeBuildingNearPlayer('refinery_01', 10, 8);
  });
  await supply({ iron: 1, wire: 3, regolith: 4 });
  const field = page.getByTestId('tracked-quest');
  await expect(field).toContainText('Build your first wind generator');
  await field.tap();
  const iron = page.getByTestId('gather-iron');
  await expect(iron).toContainText('Gather 5 Iron');
  await expect(page.getByTestId('gather-aluminium')).toContainText('Gather 4 Aluminium');
  await iron.locator('summary').tap();
  await expect(iron.locator('.gather-hint')).toContainText('Pack 1 · Storage 0');
  await page.screenshot({ path: info.outputPath('wind-gather.png') });
  await supply({ iron: 5, aluminium: 4 });
  await expect(iron).toHaveCount(0);
  await expect(page.getByTestId('gather-aluminium')).toHaveCount(0);
  await expect(page.getByTestId('quest-ingredient')).toContainText('Craft Rotor Blade × 2');
  await page.getByTestId('quest-ingredient').tap();
  for (const [i, recipe] of ['craft_rotor_blade', 'craft_alternator', 'craft_wire'].entries()) {
    if (i) await page.getByTestId('quest-next-recipe').tap();
    const action = page.getByTestId('craft-button-' + recipe);
    await expect(action).toBeEnabled();
    await expect(action).toHaveClass(/quest-focus/);
    await action.tap();
    await expect(action).not.toHaveClass(/quest-focus/);
  }
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/stores/buildingStore.ts';
        const buildings = (await import(path)).useBuildingStore();
        return ['Iron', 'Aluminium', 'Regolith', 'Rotor Blade', 'Wire', 'Alternator'].map((name) =>
          buildings.getResourceCount(name)
        );
      })
    )
    .toEqual([0, 0, 0, 4, 4, 1]);
  await page.getByRole('button', { name: 'Close build menu' }).tap();
  await field.tap();
  const guide = page.getByTestId('quest-detail');
  await expect(guide.getByTestId('quest-ingredient')).toHaveCount(0);
  await expect(guide.getByLabel('Information about Alternator')).toContainText('1 / 1 available');
  await guide.getByRole('button', { name: 'Open build menu' }).tap();
  await expect(page.getByTestId('world-build-view')).toBeVisible();
});

test('turn in mining, follow Refinery hints and finish a real automatic batch', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    undefined,
    { timeout: 30000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Start immediately after mining. The only inputs are two units of silica ore.
  const site = await page.evaluate(async () => {
    const base = '/src/stores/',
      item = '/src/models/machines/Production.ts';
    const q = (await import(base + 'questStore.ts')).useQuestStore(),
      i = (await import(base + 'inventoryStore.ts')).useInventoryStore(),
      player = (await import(base + 'playerStore.ts')).usePlayerStore(),
      inspector = (await import(base + 'buildingInspectorStore.ts')).useBuildingInspectorStore(),
      g = (await import(base + 'guidanceStore.ts')).useGuidanceStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('refinery_01', 6, 4);
    inspector.session(id).tab = 'manage';
    await i.addItem(player.selfPlayerId, (await import(item)).productionItem('silica_ore', 2));
    q.completed = [
      'gather',
      'replicator',
      'first-wire',
      'field-tools',
      'ore-survey',
      'ore-extraction',
      'power',
    ];
    g.openJournal('ore-extraction');
    return id;
  });
  const detail = page.getByTestId('quest-detail');
  await detail.getByTestId('quest-submit').tap();
  const next = detail.getByTestId('quest-continue');
  await expect(next).toContainText('Run your first refining batch');
  await next.tap();
  await expect(detail.getByTestId('show-recipe-refine_silica_ore')).toHaveText('Open Refinery');
  await page.screenshot({ path: info.outputPath('batch.png') });
  await detail.getByRole('button', { name: /Open Refinery.*Silica/ }).tap();
  const inspector = page.getByTestId('building-inspector');
  await expect(inspector.getByTestId('refinery-panel')).toBeVisible();
  await expect(page.getByTestId('build-menu-overlay')).toHaveCount(0);
  const state = () =>
    page.evaluate(async (id) => {
      const path = '/src/stores/productionStore.ts';
      const p = (await import(path)).useProductionStore().data;
      return {
        ore: p.units[id]?.stock.silica_ore ?? 0,
        silicon: p.units[id]?.stock.silicon ?? 0,
        completed: p.completed.refine_silica_ore ?? 0,
      };
    }, site);
  expect(await state()).toEqual({ ore: 0, silicon: 0, completed: 0 });
  const cue = inspector.locator('.quest-focus');
  await expect(cue).toHaveAccessibleName('Silicon');
  await cue.tap();
  await expect(cue).toHaveAccessibleName('Load 2 Silica Ore');
  await cue.tap();
  await expect.poll(state).toMatchObject({ ore: 2, completed: 0 });
  await inspector.getByRole('button', { name: 'Close building inspector' }).tap();
  await expect.poll(state, { timeout: 60000 }).toEqual({ ore: 0, silicon: 1, completed: 1 });
  await expect(page.getByTestId('tracked-quest')).toContainText('Place a Water Extractor');
  expect(errors).toEqual([]);
});
