import { factoryUi } from './shared-factory-ui.mjs';

export default function scenario(options = {}) {
  const spread = options.variant === 'spread';
  const inlet = spread ? [8, 20, 32, 44, 56, 68] : [6, 12, 18, 24, 30, 36];
  const outlet = inlet.slice(1);
  const halfWidth = spread ? 14 : 7,
    outside = spread ? 30 : 16;
  const collectorZ = spread ? 84 : 38;
  const names = Array.from({ length: 8 }, (_, i) => 'factory' + i);
  const generators = Array.from({ length: 8 }, (_, i) => 'generator' + i);
  const recipes = names.map((_, i) =>
    i % 3 === 0 ? 'craft_rotor_blade' : i % 2 ? 'craft_silicon_wafer' : 'craft_wire'
  );
  const layout = [
    { name: 'supply', blueprint: 'storage_depot_01', x: 0, z: 0 },
    { name: 'products', blueprint: 'storage_depot_01', x: 0, z: spread ? 100 : 44 },
    { name: 'isolated', blueprint: 'replicator_01', x: -halfWidth, z: 0 },
    ...names.map((name, i) => ({
      name,
      blueprint: 'replicator_01',
      x: i % 2 ? halfWidth : -halfWidth,
      z: outlet[Math.floor(i / 2)],
    })),
    ...[-12, 20].flatMap((x, i) =>
      [-24, -44].map((z, j) => ({ name: `wind${i}${j}`, blueprint: 'wind_turbine_01', x, z }))
    ),
    { name: 'generationLeft', blueprint: 'power_pylon_01', x: -12, z: -32 },
    { name: 'generationRight', blueprint: 'power_pylon_01', x: 20, z: -32 },
    ...generators.map((name, i) => ({
      name,
      blueprint: 'methane_generator_01',
      x: [-20, -4, 12, 28][i % 4],
      z: i < 4 ? -18 : -50,
    })),
    ...[-20, -4, 12, 28].map((x, i) => ({
      name: 'fuel' + i,
      blueprint: 'storage_depot_01',
      x,
      z: -42,
    })),
    ...Array.from({ length: 7 }, (_, i) => ({
      name: 'pylon' + i,
      blueprint: 'power_pylon_01',
      x: 4,
      z: (spread ? [-32, -12, 8, 28, 48, 68, 88] : [-32, -12, 8, 20, 32, 44, 56])[i],
    })),
  ];
  const nodes = [
    ...inlet.map((z, i) => ({ name: 'in' + i, x: 0, z })),
    ...[-outside, outside].flatMap((x, side) =>
      outlet.map((z, i) => ({ name: `out${side}${i}`, x, z }))
    ),
    { name: 'corner0', x: -outside / 2, z: collectorZ },
    { name: 'corner1', x: outside / 2, z: collectorZ },
    { name: 'collector', x: 0, z: collectorZ },
  ];
  const belt = (from, to) => ({ kind: 'belt', from, to, auto: true });
  const wire = (from, to) => ({ kind: 'wire', from, to });
  const lines = [
    wire('generationLeft', 'pylon0'),
    wire('generationRight', 'pylon0'),
    ...generators.map((name, i) => wire(name, i % 4 < 2 ? 'generationLeft' : 'generationRight')),
    ...generators.map((name, i) => belt('fuel' + (i % 4), name)),
    ...['wind00', 'wind01', 'wind10', 'wind11'].map((n) => wire(n, 'pylon0')),
    ...Array.from({ length: 6 }, (_, i) => wire('pylon' + i, 'pylon' + (i + 1))),
    wire('pylon1', 'isolated'),
    ...names.map((n, i) => wire('pylon' + (Math.floor(i / 2) + 2), n)),
    belt('supply', 'in0'),
    ...Array.from({ length: 5 }, (_, i) => belt('in' + i, 'in' + (i + 1))),
    ...names.flatMap((n, i) => [
      belt('in' + (Math.floor(i / 2) + 1), n),
      belt(n, `out${i % 2}${Math.floor(i / 2)}`),
    ]),
    ...[0, 1].flatMap((side) => [
      ...Array.from({ length: 4 }, (_, i) => belt(`out${side}${i}`, `out${side}${i + 1}`)),
      belt(`out${side}4`, 'corner' + side),
      belt('corner' + side, 'collector'),
    ]),
    belt('collector', 'products'),
  ];
  return {
    mode: 'fixture',
    timeout: spread ? 2400000 : 1200000,
    hypothesis:
      'Eight factories share real input and product trunks, retain useful service through queue changes and pauses, explain full storage, and resume when a player frees space. A nearby unconnected machine never automates from storage or player inventory.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { wire: 40, iron: 6 },
    paused: [...names, 'isolated'],
    layout,
    prepared: {
      nodes,
      lines,
      stock: {
        supply: { iron: 76, silicon: 80, regolith: 20, enriched_soil: 20 },
        products: { enriched_soil: 240 },
        factory2: { wire: 60, iron: 4 },
        ...Object.fromEntries(generators.map((name) => [name, { methane: 5, oxygen: 10 }])),
        ...Object.fromEntries([0, 1, 2, 3].map((i) => ['fuel' + i, { methane: 80, oxygen: 160 }])),
      },
    },
    async run(qa) {
      const ui = await factoryUi(qa),
        ids = qa.aliases;
      const stock = (s, name, item) => s.production.units[ids[name]]?.stock[item] ?? 0;
      const inventory = (s) => {
        const totals = {};
        const add = (id, quantity) => {
          totals[id] = (totals[id] ?? 0) + quantity;
        };
        for (const item of s.inventory) add(item.id, item.quantity);
        for (const unit of Object.values(s.production.units)) {
          for (const [id, quantity] of Object.entries(unit.stock)) add(id, quantity);
          for (const bay of unit.bays ?? [])
            for (const [id, quantity] of Object.entries(bay?.received ?? {})) add(id, quantity);
          for (const belt of unit.belts ?? []) if (belt.cargo) add(belt.item, belt.cargo.quantity);
          if (unit.cargo) add(unit.cargo.itemId, unit.cargo.quantity);
        }
        for (const parcel of s.production.conveyorParcels ?? []) add(parcel.item, 1);
        return totals;
      };
      const baseline = await qa.state(),
        initial = inventory(baseline);
      const conserved = (s, label, paidSections = 0) => {
        const expected = { ...initial },
          actual = inventory(s);
        const add = (id, quantity) => {
          expected[id] = (expected[id] ?? 0) + quantity;
        };
        for (const [recipe, inputs, outputs] of [
          ['craft_wire', { iron: 2 }, { wire: 3 }],
          ['craft_silicon_wafer', { silicon: 2 }, { silicon_wafer: 2 }],
          ['craft_rotor_blade', { iron: 2, regolith: 2 }, { rotor_blade: 2 }],
        ]) {
          const count =
            (s.production.completed[recipe] ?? 0) - (baseline.production.completed[recipe] ?? 0);
          for (const [id, q] of Object.entries(inputs)) add(id, -q * count);
          for (const [id, q] of Object.entries(outputs)) add(id, q * count);
        }
        add('iron', -paidSections);
        add('wire', -paidSections);
        const elapsed = s.colony.clock - baseline.colony.clock;
        const fuel = generators.map((name) => {
          const start = baseline.production.units[ids[name]],
            now = s.production.units[ids[name]];
          const phases = elapsed + (now.burnSeconds ?? 0) - (start.burnSeconds ?? 0);
          const charges = Math.round(phases / 60);
          const runtime =
            (now.burnSeconds ?? 0) +
            60 * Math.floor(Math.min(now.stock.methane ?? 0, (now.stock.oxygen ?? 0) / 2));
          add('methane', -charges);
          add('oxygen', -2 * charges);
          return {
            name,
            charges,
            runtime,
            phaseError: Math.abs(phases - 60 * charges),
            elapsed,
            oxygen: now.stock.oxygen,
            methane: now.stock.methane,
          };
        });
        qa.check(
          label + '-finite-generator-fuel',
          fuel.every(
            (f) =>
              f.charges >= 0 &&
              f.charges <= Math.ceil(f.elapsed / 60) + 1 &&
              f.phaseError <= 2 &&
              f.methane >= 0 &&
              f.oxygen >= 0 &&
              f.runtime > 0
          ),
          fuel
        );
        qa.check(
          label,
          [...new Set([...Object.keys(expected), ...Object.keys(actual)])].every(
            (id) => (expected[id] ?? 0) === (actual[id] ?? 0)
          ),
          { expected, actual }
        );
      };
      await qa.view('overview');
      await qa.checkpoint('large-overview');
      await qa.view('orbit');
      await qa.checkpoint('large-oblique');
      await qa.view('ground');
      await qa.checkpoint('large-ground');
      await ui.queue('isolated', 'craft_wire');
      await ui.pause('isolated', false);
      await qa.page.waitForTimeout(5000);
      let state = await qa.state();
      qa.check(
        'nearby-storage-and-pack-not-automation-sources',
        !stock(state, 'isolated', 'iron') && !stock(state, 'isolated', 'wire'),
        state.production.units[ids.isolated]
      );
      await ui.capture('unconnected-machine-wait');
      for (const [i, name] of names.entries()) await ui.queue(name, recipes[i], 2);
      await ui.pause('factory1', false);
      await ui.pause('factory1', true);
      await ui.pause('factory0', false);
      await qa.waitFor((s) => s.production.conveyorParcels?.some((p) => p.to === ids.factory0));
      const powerState = await qa.state();
      const moving = powerState.production.conveyorParcels.find((p) => p.to === ids.factory0);
      const activeLine = powerState.production.lines.find((l) => l.id === moving.path[moving.leg]);
      qa.check(
        'declared-generation-runs-live-cargo-at-full-speed',
        activeLine.drive >= 0.99,
        activeLine
      );
      await ui.pause('factory0', true);
      const committed = (await qa.state()).production.conveyorParcels.filter(
        (p) => p.to === ids.factory0
      );
      qa.log('committed-before-recipe-change', { parcels: committed });
      await ui.task('factory0', 'queue');
      const cancel = ui.panel.getByRole('button', {
        name: 'Cancel Craft Rotor Blade',
        exact: true,
      });
      await qa.activate(cancel);
      await qa.activate(ui.panel.getByRole('button', { name: 'Cancel order', exact: true }));
      await ui.queue('factory0', 'craft_silicon_wafer', 2);
      await ui.capture('recipe-replaced-with-committed-input');
      await ui.pause('factory0', false);
      for (const name of names.filter((name) => !['factory0', 'factory1'].includes(name)))
        await ui.pause(name, false);
      await ui.task('factory1', 'queue');
      await ui.capture('paused-with-active-neighbours');
      state = await qa.waitFor(
        (s) =>
          names
            .filter((n) => !['factory1', 'factory2'].includes(n))
            .every((n) => !s.production.units[ids[n]]?.batches),
        spread ? 1200000 : 480000
      );
      qa.check(
        'other-factories-complete-while-one-paused',
        !!state.colony.disabled[ids.factory1],
        state.production.units
      );
      const oldItem = committed[0].item;
      qa.check(
        'replacement-recipe-clears-old-cargo-without-continued-intake',
        stock(state, 'factory0', oldItem) > 0 &&
          stock(state, 'factory0', oldItem) <= committed.length &&
          state.production.units[ids.factory0].recipeId === 'craft_silicon_wafer',
        state.production.units[ids.factory0]
      );
      await ui.inventory('factory0');
      await ui.capture('replacement-finished-leftover-input');
      await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
      await ui.capture('replacement-finished-inlet');
      await ui.pause('factory1', false);
      await qa.waitFor((s) => !s.production.units[ids.factory1]?.batches, spread ? 300000 : 180000);
      state = await qa.waitFor(
        (s) => s.production.units[ids.factory2]?.status === 'Output buffer full',
        300000
      );
      await ui.task('factory2', 'queue');
      await ui.capture('full-output-buffer');
      qa.check(
        'full-storage-preserves-unprocessed-inputs',
        stock(state, 'factory2', 'iron') > 0 && stock(state, 'products', 'enriched_soil') === 240,
        state.production.units[ids.factory2]
      );
      await qa.inspect('products');
      await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
      await ui.capture('full-storage-connections');
      await ui.move('products', 'enriched_soil', 'take');
      await qa.waitFor(
        (s) => !s.production.units[ids.factory2]?.batches,
        spread ? 1200000 : 480000
      );
      await qa.waitFor((s) => stock(s, 'products', 'wire') > 0, 120000);
      state = await qa.state();
      qa.check(
        'storage-recovery-drains-produced-goods-only',
        !stock(state, 'products', 'iron') &&
          !stock(state, 'products', 'silicon') &&
          stock(state, 'supply', 'enriched_soil') === 20,
        state.production.units[ids.products]
      );
      conserved(state, 'large-colony-conserves-materials-through-recovery');
      const world = await qa.world();
      qa.check(
        'unconnected-order-remains-unfunded-through-peer-production',
        !stock(state, 'isolated', 'iron') &&
          !stock(state, 'isolated', 'wire') &&
          state.production.units[ids.isolated].batches === 1,
        state.production.units[ids.isolated]
      );
      await qa.tool('Conveyor');
      await ui.pick(world.getByRole('combobox', { name: 'Line source', exact: true }), ids.supply);
      await ui.pick(
        world.getByRole('combobox', { name: 'Line destination', exact: true }),
        ids.isolated
      );
      await qa.activate(world.getByTestId('world-connect'));
      await qa.waitFor((s) => stock(s, 'isolated', 'wire') === 3, 120000);
      state = await qa.state();
      const paid = state.production.lines.find(
        (l) => l.kind === 'belt' && l.from === ids.supply && l.to === ids.isolated
      );
      conserved(state, 'paid-repair-and-final-batch-conserve-materials', paid.sections);
      qa.check(
        'physical-belt-resumes-existing-order',
        true,
        (await qa.state()).production.units[ids.isolated]
      );
      await qa.inspect('supply');
      await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
      await ui.capture('large-colony-recovered');
      qa.note(
        'Prepared network and finite stock: factory2 has 60 Wire and 4 Iron; eight generators start with 5 Methane + 10 Oxygen each, and four fuel depots hold 80 Methane + 160 Oxygen each. Auto fuel belts replenish only a missing cycle. The 96 kW reserve exceeds 84.5 kW worst-case demand; declared fuel funds 45 minutes. Combustion charges are derived from elapsed clock and saved burn phase for the material ledger. All post-setup actions use normal controls; no fresh-save economy claim.'
      );
    },
    async afterReload(qa, before, after) {
      qa.check(
        'shared-network-and-queues-survive-reload',
        before.production.lines.length === after.production.lines.length &&
          names.every((n) => !after.production.units[qa.aliases[n]]?.batches),
        { before: before.production.lines.length, after: after.production.lines.length }
      );
    },
  };
}
