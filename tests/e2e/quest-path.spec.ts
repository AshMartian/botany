import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 906, height: 566 }, hasTouch: true });
test('follow the mission guide from the field to a marked dome, harvest and splice', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const field = page.getByTestId('tracked-quest'),
    guide = page.getByTestId('quest-guide');
  await expect(field).toContainText('Gather');
  await field.tap();
  await expect(guide).toBeVisible();
  await expect(guide.getByTestId('quest-detail')).toContainText('0 / 3 Regolith');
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
    await buildings.saveIrrigation([lab, dome, home, power, tank]);
    Object.assign(c.data, { settlers: 1, clock: 0, food: 6, stored: { [tank]: 12 } });
    (await import(residents)).allocateBeds(c.data, [home]);
    c.save();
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
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      pp = '/src/stores/playerStore.ts',
      item = '/src/models/machines/Production.ts';
    const i = (await import(ip)).useInventoryStore(),
      player = (await import(pp)).usePlayerStore();
    const { productionItem } = await import(item);
    for (const [key, count] of [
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
  await expect(drone).toBeVisible();
  await page.touchscreen.tap(200, 255);
  await expect(cue).toHaveAttribute('data-testid', 'world-place');
  await cue.tap();
  await expect(drone.locator('[data-pin]').first()).toBeVisible();
  await drone.getByRole('button', { name: 'Done', exact: true }).tap();
  await expect(field).toContainText('Craft your first Wire');
  for (const [name, id] of [
    ['Craft Wire', 'craft_wire'],
    ['Assemble Field Auger', 'assemble_field_auger'],
    ['Craft Portable Scanner', 'craft_scanner'],
  ]) {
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
  ).toBe(5);
});

// Supply the mined ore, then use only the real journal and paid craft controls.
test('follow the remaining solar recipes without reopening the journal', async ({ page }, info) => {
  // Five paid recipe transitions plus gather/journal navigation are one functional journey.
  test.setTimeout(180000);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const path = '/src/stores/questStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      pp = '/src/stores/playerStore.ts',
      item = '/src/models/machines/Production.ts';
    const q = (await import(path)).useQuestStore();
    q.completed = [
      'gather',
      'replicator',
      'first-wire',
      'field-tools',
      'ore-survey',
      'ore-extraction',
    ];
    const i = (await import(ip)).useInventoryStore(),
      player = (await import(pp)).usePlayerStore();
    const { productionItem } = await import(item);
    for (const [key, count] of [
      ['iron_ore', 1],
      ['wire', 1],
    ])
      await i.addItem(player.selfPlayerId, productionItem(key, count));
  });
  const field = page.getByTestId('tracked-quest');
  await expect(field).toContainText('Build a Solar Array');
  await field.tap();
  const iron = page.getByTestId('gather-iron_ore');
  await expect(iron).toContainText('Gather 9 Iron Ore');
  await expect(page.getByTestId('gather-silica_ore')).toContainText('Gather 8 Silica Ore');
  await iron.locator('summary').tap();
  await expect(iron.locator('.gather-hint')).toContainText('Pack 1 · Storage 0');
  await page.screenshot({ path: info.outputPath('ore-gather.png') });
  await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts',
      pp = '/src/stores/playerStore.ts',
      item = '/src/models/machines/Production.ts';
    const i = (await import(ip)).useInventoryStore(),
      player = (await import(pp)).usePlayerStore();
    const { productionItem } = await import(item);
    await i.addItem(player.selfPlayerId, productionItem('iron_ore', 9));
    await i.addItem(player.selfPlayerId, productionItem('silica_ore', 8));
  });
  await expect(iron).toHaveCount(0);
  await expect(page.getByTestId('gather-silica_ore')).toHaveCount(0);
  await expect(page.getByTestId('quest-ingredient')).toContainText('Refine Silica Ore × 4');
  await page.screenshot({ path: info.outputPath('solar-guide.png') });
  await page.getByTestId('quest-ingredient').tap();
  for (const [i, recipe] of [
    'refine_silica_ore',
    'craft_silicon_wafer',
    'refine_iron_ore',
    'craft_wire',
    'craft_solar_cell',
  ].entries()) {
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
        const path = '/src/stores/inventoryStore.ts';
        const items = (await import(path)).useInventoryStore().items;
        return Object.fromEntries(
          ['iron_ore', 'silica_ore', 'iron', 'silicon', 'silicon_wafer', 'wire', 'solar_cell'].map(
            (id) => [
              id,
              items
                .filter((item: any) => item.id === id)
                .reduce((n: number, item: any) => n + item.quantity, 0),
            ]
          )
        );
      })
    )
    .toEqual({
      iron_ore: 0,
      silica_ore: 0,
      iron: 1,
      silicon: 0,
      silicon_wafer: 0,
      wire: 3,
      solar_cell: 2,
    });
  await page.getByRole('button', { name: 'Close build menu' }).tap();
  await field.tap();
  const guide = page.getByTestId('quest-detail');
  await expect(guide.getByTestId('quest-ingredient')).toHaveCount(0);
  await expect(guide.getByLabel('Information about Photovoltaic Cell')).toContainText(
    '2 / 2 available'
  );
  await guide.getByRole('button', { name: 'Open build menu' }).tap();
  await expect(page.getByTestId('world-build-view')).toBeVisible();
});

test('turn in storage, follow Orders from Quest journal and finish a real automatic batch', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Start immediately after storage. The only inputs are two units of silica ore.
  const site = await page.evaluate(async () => {
    const base = '/src/stores/',
      item = '/src/models/machines/Production.ts';
    const q = (await import(base + 'questStore.ts')).useQuestStore(),
      i = (await import(base + 'inventoryStore.ts')).useInventoryStore(),
      player = (await import(base + 'playerStore.ts')).usePlayerStore(),
      inspector = (await import(base + 'buildingInspectorStore.ts')).useBuildingInspectorStore(),
      g = (await import(base + 'guidanceStore.ts')).useGuidanceStore();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 4);
    inspector.session(id).operation = 'craft';
    await i.addItem(player.selfPlayerId, (await import(item)).productionItem('silica_ore', 2));
    q.completed = [
      'gather',
      'replicator',
      'first-wire',
      'field-tools',
      'ore-survey',
      'ore-extraction',
      'power',
      'ice-access',
      'water',
      'storage',
    ];
    g.openJournal('storage');
    return id;
  });
  const detail = page.getByTestId('quest-detail');
  await detail.getByTestId('quest-submit').tap();
  const next = detail.getByTestId('quest-continue');
  await expect(next).toContainText('Run your first automatic batch');
  await next.tap();
  await expect(detail.getByTestId('show-recipe-refine_silica_ore')).toHaveText('Open in Orders');
  await page.screenshot({ path: info.outputPath('batch.png') });
  await detail.getByRole('button', { name: /Open Orders.*Silica/ }).tap();
  const inspector = page.getByTestId('building-inspector');
  await expect(inspector.getByRole('button', { name: 'Orders', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(inspector.getByRole('combobox', { name: 'Automatic recipe' })).toContainText(
    'Refine Silica Ore'
  );
  await expect(page.getByTestId('build-menu-overlay')).toHaveCount(0);
  const state = () =>
    page.evaluate(async (id) => {
      const path = '/src/stores/productionStore.ts';
      const p = (await import(path)).useProductionStore().data;
      return {
        batches: p.units[id]?.batches ?? 0,
        silicon: p.units[id]?.stock.silicon ?? 0,
        completed: p.completed.refine_silica_ore ?? 0,
      };
    }, site);
  expect(await state()).toEqual({ batches: 0, silicon: 0, completed: 0 });
  const cue = inspector.locator('.quest-focus');
  await expect(cue).toHaveAccessibleName('Load 2 Silica Ore');
  await cue.tap();
  await expect(cue).toHaveAccessibleName('Save order');
  await cue.tap();
  await expect.poll(state).toMatchObject({ batches: 1, completed: 0 });
  await inspector.getByRole('button', { name: 'Close building inspector' }).tap();
  await expect.poll(state, { timeout: 60000 }).toEqual({ batches: 0, silicon: 1, completed: 1 });
  await expect(page.getByTestId('tracked-quest')).toContainText('Make room for the excavator');
  expect(errors).toEqual([]);
});
