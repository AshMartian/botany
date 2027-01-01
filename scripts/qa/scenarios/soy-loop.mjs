// Fund construction only. Soy, soil and biomass must come from the game.
const stock = (s, id) => s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
export default {
  mode: 'fixture',
  hypothesis:
    'Build a bare garden, grow soy, replant, reclaim soil and craft fuel without a resident.',
  location: { latitude: 16.875, longitude: -106.875 },
  inventory: { iron: 46, silicon: 2, water: 1, regolith: 5 },
  layout: [
    { name: 'power', blueprint: 'solar_array_01', x: 10, z: -8 },
    { name: 'reserve', blueprint: 'solar_array_01', x: -11, z: -7 },
    { name: 'water', blueprint: 'water_extractor_01', x: 3, z: 9 },
    { name: 'reclaimer', blueprint: 'soil_reclaimer_01', x: 10, z: 4 },
  ],
  async run(qa) {
    const { page, check, waitFor, checkpoint } = qa;
    page.setDefaultTimeout(8000);
    const start = await qa.state();
    check(
      'starter-kit',
      stock(start, 'soy_seed') === 48 && stock(start, 'soil') === 1,
      start.inventory
    );
    await qa.view('overview');
    const id = await qa.place('hydroponics_01', { name: 'garden', x: -6, z: 7, turns: 1 });
    const tray = (s) => s.production.soy[id];
    await qa.view('orbit');
    await qa.inspect('garden');
    const button = (name) => page.getByRole('button', { name }).click(),
      close = () => button('Close building inspector');
    await page.getByTestId('soy-tray').waitFor();
    const empty = await checkpoint('empty');
    check(
      'paid',
      empty.sites.find((s) => s.id === id)?.paidMaterials?.Water === 1 &&
        stock(empty, 'iron') === 44,
      empty.inventory
    );
    check(
      'bare',
      (await page.locator('[data-cup=empty]').count()) === 14 &&
        !tray(empty)?.planted &&
        !empty.colony.food,
      empty.colony.food
    );
    await button(/Load soil.*sow 14/);
    const started = await waitFor((s) => tray(s)?.planted === 14);
    check(
      'charged-once',
      stock(started, 'soy_seed') === 34 && !stock(started, 'soil'),
      started.inventory
    );
    await checkpoint('seeded');
    await waitFor((s) => tray(s).progress >= 8);
    await button('Pause building');
    const paused = await checkpoint('paused');
    await page.waitForTimeout(2200);
    const held = await qa.state();
    check(
      'paused',
      tray(held).progress === tray(paused).progress && held.colony.food === 0,
      tray(held)
    );
    await button('Resume building');
    await waitFor((s) => tray(s).progress >= 20);
    await checkpoint('growing');
    const first = await waitFor((s) => s.colony.food >= 1);
    check(
      'harvest',
      tray(first).biomass === 1 &&
        tray(first).planted === 14 &&
        first.colony.atmosphere.oxygen > empty.colony.atmosphere.oxygen &&
        stock(first, 'soy_seed') === 34,
      tray(first)
    );
    await checkpoint('first-ration');
    await waitFor((s) => tray(s).harvests === 2, 60000);
    await page.getByRole('checkbox', { name: /Auto-sow/ }).uncheck();
    await waitFor((s) => !tray(s).auto);
    await close();
    const craft = async (query, recipe, batches) => {
      await qa.tool('Craft');
      const hub = page.getByTestId('build-menu-overlay');
      await hub.getByLabel('Search recipes').fill(query);
      await hub.getByRole('spinbutton', { name: 'Batches', exact: true }).fill(String(batches));
      await hub.getByTestId('recipe-card-' + recipe).hover();
      await hub.getByTestId('craft-button-' + recipe).click();
    };
    await craft('wire', 'craft_wire', 22);
    await waitFor((s) => stock(s, 'wire') === 66);
    await button('Close build menu');
    await qa.inspect('garden');
    const manual = await waitFor((s) => tray(s).harvests >= 3 && !tray(s).planted, 50000);
    check(
      'saved-seeds',
      stock(manual, 'soy_seed') === 48 && tray(manual).biomass === 3,
      tray(manual)
    );
    await checkpoint('stopped');
    await button(/^Sow 14/);
    await waitFor((s) => tray(s).planted === 14 && stock(s, 'soy_seed') === 34);
    await waitFor((s) => tray(s).biomass === 4, 60000);
    await button(/Collect 4/);
    await waitFor((s) => stock(s, 'biomass') === 4);
    await close();
    await qa.inspect('reclaimer');
    await button('Load 1 biomass');
    await button('Load 1 regolith');
    await waitFor((s) => s.production.units[qa.aliases.reclaimer].stock.soil === 1);
    await checkpoint('compost');
    await button('Take 1 soil');
    await waitFor((s) => stock(s, 'soil') === 1);
    await close();
    await craft('soy', 'sort_soy_seeds', 1);
    const expansion = await waitFor((s) => stock(s, 'soy_seed') === 62);
    check('expansion-seeds', stock(expansion, 'biomass') === 2, expansion.inventory);
    await button('Close build menu');
    await craft('biomass', 'digest_biomass', 1);
    const fuel = await waitFor((s) => stock(s, 'methane') === 1);
    check(
      'biomass-spent-once',
      !stock(fuel, 'biomass') && !tray(fuel).biomass && fuel.colony.food === 1 && fuel.production.units[id].stock.food === 3,
      fuel.inventory
    );
    await checkpoint('fuel');
    await button('Close build menu');
  },
  async afterReload(qa) {
    await qa.inspect('garden');
    const s = await qa.checkpoint('restored');
    const tray = s.production.soy[qa.aliases.garden];
    qa.check(
      'no-duplicate-kit-or-harvest',
      !tray.auto &&
        tray.soil &&
        !tray.planted &&
        tray.harvests === 4 &&
        s.colony.food === 1 && s.production.units[qa.aliases.garden].stock.food === 3 &&
        stock(s, 'soy_seed') === 62 &&
        stock(s, 'soil') === 1 &&
        stock(s, 'methane') === 1,
      tray
    );
  },
};
