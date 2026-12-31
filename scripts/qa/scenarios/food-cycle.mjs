import { connectionQuote, verifyConnectionPayment } from './conveyor-common.mjs';
const count = (s, key) =>
  s.inventory.filter((i) => i.id === key).reduce((sum, i) => sum + i.quantity, 0);
export default function (options) {
  const touch = options.profile === 'touch';
  const layout = [
    ['garden', 'hydroponics', -10, 6],
    ['depot', 'storage_depot', -2, 6],
    ['chest', 'freezer', 6, 6],
    ['diner', 'restaurant', 15, 6, 180],
    ['home', 'habitat_dome', 15, -11],
    ['market', 'grocery', 23, 4, 180],
    ['bio', 'digester', -10, -4],
    ['soil', 'soil_reclaimer', -1, -4],
    ['well', 'water_extractor', 3, 13],
    ['tank', 'water_tank', -5, 14],
    ['pad', 'landing_pad', -21, 0],
    ['commons', 'commons', -18, 13],
    ...[-22, -14, -6, 2, 10, 18].map((x, i) => ['wind' + i, 'wind_turbine', x, -20]),
  ].map(([name, blueprint, x, z, yaw]) => ({ name, blueprint: blueprint + '_01', x, z, yaw }));
  return {
    mode: 'fixture',
    touch,
    timeout: 720000,
    hypothesis:
      'Soy supplies a neighborhood via paid storage belts. Digest organic material, reclaim soil and verify residents eat only once across reload.',
    layout,
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: {
      iron: 28,
      wire: 26,
      regolith: 6,
      water: 5,
      ...(touch ? { food: 3, biomass: 1 } : {}),
    },
    async run(q) {
      const { check, page, waitFor, checkpoint, aliases: id, activate: a } = q;
      page.setDefaultTimeout(15000);
      const panel = page.getByTestId('building-inspector');
      const click = (name) => a(panel.getByRole('button', { name }));
      const stock = (s, key, item) => s.production.units[id[key]]?.stock?.[item] ?? 0;
      const inspect = async (key) => {
        await q.inspect(key);
        await page.waitForTimeout(200);
      };
      const choose = async (ui, name, value) => {
        const control = ui.getByRole('combobox', { name, exact: true });
        if ((await control.getAttribute('data-value')) === value) return;
        await a(control);
        const list = page.locator('#' + (await control.getAttribute('aria-controls')));
        await a(list.locator('[role=option][data-value=' + JSON.stringify(value) + ']'));
      };
      const belt = async (from, to) => {
        const ui = await q.world();
        await q.tool('Conveyor');
        await choose(ui, 'Line source', id[from]);
        await choose(ui, 'Line destination', id[to]);
        const connect = ui.getByTestId('world-connect');
        if (await connect.isDisabled()) {
          await checkpoint('blocked-' + from);
          throw Error('Blocked ' + from + ' ' + (await ui.innerText()));
        }
        const payment = await connectionQuote(q, ui, 'belt', id[from], id[to]);
        await a(connect);
        await verifyConnectionPayment(q, payment);
      };
      await q.view('overview');
      await checkpoint('layout');
      await inspect('garden');
      await checkpoint('empty');
      await click(/Load soil.*sow 14/);
      await waitFor((s) => s.production.soy[id.garden]?.planted === 14);
      await checkpoint('sown');
      if (touch) {
        await inspect('market');
        await click('Load 1 food');
        await waitFor((s) => stock(s, 'market', 'food') === 1);
        await checkpoint('market');
        await inspect('chest');
        await click('Load 1 food');
        await waitFor((s) => stock(s, 'chest', 'food') === 1);
        await click('Take 1 food');
        await checkpoint('chest');
        await inspect('diner');
        await click('Load 1 food');
        await checkpoint('restaurant');
        await inspect('bio');
        await checkpoint('bio-empty');
        await click('Load 1 water');
        await click('Load 1 food');
        await checkpoint('digesting');
        await waitFor((s) => stock(s, 'bio', 'nutrients') === 1, 100000);
        await click('Take 1 nutrients');
        await click('Take 1 methane');
        await checkpoint('outputs');
        await inspect('soil');
        await click('Load 1 nutrients');
        await click('Load 1 regolith');
        await waitFor((s) => stock(s, 'soil', 'soil') === 2, 60000);
        await checkpoint('soil');
        await click('Take 1 soil');
        await waitFor((s) => count(s, 'soil') === 1);
        await q.walk();
        return;
      }
      await belt('garden', 'depot');
      await belt('depot', 'chest');
      await belt('chest', 'diner');
      await checkpoint('belt-route');
      await belt('bio', 'soil');
      await inspect('soil');
      await click('Load 1 regolith');
      await inspect('garden');
      await waitFor((s) => s.production.soy[id.garden]?.biomass >= 1, 90000);
      await click(/Collect .*biomass/);
      await waitFor((s) => count(s, 'biomass') > 0);
      await inspect('bio');
      await click('Load 1 water');
      await click('Load 1 biomass');
      await checkpoint('digesting');
      await waitFor((s) => stock(s, 'bio', 'methane') === 1, 90000);
      await click('Take 1 methane');
      await inspect('soil');
      await waitFor((s) => stock(s, 'soil', 'soil') === 2, 60000);
      await checkpoint('enriched');
      await click('Take 1 soil');
      await waitFor((s) => count(s, 'soil') === 1);
      await q.view('orbit');
      await inspect('diner');
      await checkpoint('restaurant');
      const fed = await waitFor((s) => s.colony.residents.some((r) => r.mealSeconds > 0), 500000);
      check(
        'soy-through-three-belts-to-resident',
        fed.production.soy[id.garden].packed >= 1 &&
          count(fed, 'methane') === 1 &&
          count(fed, 'soil') === 1,
        { residents: fed.colony.residents }
      );
      await checkpoint('meal');
      await q.walk();
    },
    async afterReload(q) {
      const s = await q.state();
      q.check(
        'retained-soil-and-methane',
        count(s, 'soil') === 1 && count(s, 'methane') === 1,
        s.inventory
      );
      if (!touch)
        q.check(
          'retained-food-route',
          s.production.lines.filter((l) => l.kind === 'belt').length === 4 &&
            s.colony.residents.some((r) => r.mealSeconds > 0),
          s.colony.residents
        );
      await q.checkpoint('restored');
    },
  };
}
