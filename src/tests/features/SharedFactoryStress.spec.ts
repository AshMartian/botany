import { expect, it } from 'vitest';
import type { SiteLine } from '@/models/building/SitePlan';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import {
  advanceProduction,
  newProduction,
  recipeInputs,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import {
  editProcessorOrder,
  processorOrders,
  queueStamp,
  scheduleOrders,
  type QueueEdit,
} from '@/models/machines/ProcessorQueue';
import { advanceTransfers } from '@/models/machines/TransferFlow';
import { planConveyors } from '@/models/machines/ConveyorRouting';

// These are prepared, powered engine fixtures. They are not evidence of a
// funded fresh-save strategy or of the build controls in the live 3D game.
const recipes = [
  'craft_wire',
  'craft_silicon_wafer',
  'craft_rotor_blade',
  'craft_solar_cell',
  'craft_battery',
  'craft_alternator',
  'craft_power_core',
  'craft_maintenance_kit',
] as const;
const workers = recipes.map((_, index) => `factory-${index}`);

function colony(reverse = false) {
  let state = newProduction();
  const sites: ProductionSite[] = [
    { id: 'supply', blueprintId: 'storage_depot_01', position: { x: 0, y: 0, z: 0 } },
    { id: 'overflow', blueprintId: 'storage_depot_01', position: { x: 24, y: 0, z: 0 } },
    { id: 'products', blueprintId: 'storage_depot_01', position: { x: 48, y: 0, z: 0 } },
    ...workers.map((id, index) => ({
      id,
      blueprintId: 'replicator_01',
      position: { x: 24 + (index % 4) * 8, y: 0, z: index < 4 ? -16 : 16 },
    })),
  ];
  const live = new Map(sites.map((site) => [site.id, site]));
  const edge = (from: string, to: string): SiteLine => ({
    id: `${from}/${to}`,
    kind: 'belt',
    from,
    to,
    fromPort: 'buffer',
    toPort: 'buffer',
    auto: true,
    item: 'iron',
    progress: 0,
    reserve: 0,
    fast: false,
    paused: false,
    sections: 1,
    surveyLength: 8,
    bends: [],
  });
  state.conveyorJunctions = ['intake', 'hub', 'north', 'south', 'out'].map((id, index) => ({
    id,
    globalPosition: { x: (index + 1) * 8, y: 0.29, z: 0 },
  }));
  state.lines = [
    edge('supply', 'intake'),
    edge('intake', 'hub'),
    edge('hub', 'north'),
    edge('hub', 'south'),
    edge('hub', 'overflow'),
    ...workers.flatMap((id, index) => [edge(index < 4 ? 'north' : 'south', id), edge(id, 'out')]),
    edge('out', 'products'),
  ];
  if (reverse) state.lines.reverse();
  const unit = (id: string) => unitFor(state, id);
  workers.forEach((id, index) =>
    scheduleOrders(unit(id), [{ recipeId: recipes[index], batches: 2 }])
  );
  const line = (from: string, to: string) =>
    state.lines!.find((span) => span.id === `${from}/${to}`)!;
  const inventory = () => {
    const result: Record<string, number> = {};
    for (const unit of Object.values(state.units))
      for (const [item, quantity] of Object.entries(unit.stock))
        result[item] = (result[item] ?? 0) + quantity;
    // External conveyor parcels each carry exactly one physical resource.
    for (const parcel of state.conveyorParcels ?? [])
      result[parcel.item] = (result[parcel.item] ?? 0) + 1;
    return result;
  };
  return {
    get state() {
      return state;
    },
    sites,
    unit,
    line,
    inventory,
    fund(batches = 2) {
      for (const recipe of recipes)
        for (const [item, quantity] of Object.entries(recipeInputs(recipe, batches)))
          unit('supply').stock[item] = (unit('supply').stock[item] ?? 0) + quantity;
    },
    edit(id: string, edit: QueueEdit) {
      const target = unit(id);
      editProcessorOrder(target, queueStamp(processorOrders(target)), 0, edit);
    },
    reload() {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    },
    read(off = '') {
      return planConveyors(state, live, (site) => (site.id === off ? 0 : 1), 1);
    },
    tick(seconds: number, produce = false, check?: () => void) {
      for (let second = 0; second < seconds; second++) {
        if (produce) advanceProduction(state, sites, () => 1, {});
        else advanceTransfers(state, live, () => 1, 1);
        check?.();
      }
    },
  };
}

type Colony = ReturnType<typeof colony>;

// Check the actual inventory against paid recipe transformations, rather than
// treating a lower raw-item count after crafting as a conveyor loss.
function ledger(n: Colony) {
  const initial = n.inventory();
  const completed = { ...n.state.completed };
  return () => {
    const expected = { ...initial };
    for (const [id, total] of Object.entries(n.state.completed)) {
      const count = total - (completed[id] ?? 0);
      if (!count) continue;
      const recipe = CraftingRegistry.getById(id)!;
      for (const [item, quantity] of Object.entries(recipeInputs(id)))
        expected[item] = (expected[item] ?? 0) - quantity * count;
      for (const [item, quantity] of Object.entries(recipeOutputs(recipe)))
        expected[item] = (expected[item] ?? 0) + quantity * count;
    }
    const actual = n.inventory();
    for (const item of new Set([...Object.keys(expected), ...Object.keys(actual)]))
      expect(actual[item] ?? 0, `physical ${item} including cargo`).toBe(expected[item] ?? 0);
  };
}

it.each([false, true])(
  'finishes eight mixed two-batch factories through shared trunks in either span order (reverse=%s)',
  (reverse) => {
    const n = colony(reverse);
    n.fund();
    const conserved = ledger(n);
    n.tick(13, true, conserved);
    expect(n.state.conveyorParcels!.length).toBeGreaterThan(0);
    n.reload();
    n.tick(1000, true, conserved);
    n.reload();
    n.tick(100, true, conserved);
    recipes.forEach((recipe, index) => {
      expect(n.unit(workers[index]).batches, workers[index]).toBe(0);
      expect(n.state.completed[recipe], recipe).toBe(2);
    });
    expect(n.state.conveyorParcels).toEqual([]);
    expect(n.unit('overflow').stock).toEqual({});
    expect(
      Object.values(n.unit('products').stock).reduce((sum, quantity) => sum + quantity, 0)
    ).toBeGreaterThan(0);
  }
);

it('shares scarce single-item arrivals among eight hungry factories without starving a late queue', () => {
  const n = colony();
  // Four iron consumers and four silicon consumers still use both shared wings.
  workers.forEach((id, index) =>
    scheduleOrders(n.unit(id), [
      {
        recipeId: index % 2 ? 'craft_silicon_wafer' : 'craft_wire',
        batches: 1,
      },
    ])
  );
  n.state.lines = n.state.lines!.filter(
    (span) => span.to !== 'overflow' && span.to !== 'out' && span.from !== 'out'
  );
  n.edit(workers[6], { type: 'pause' });
  n.edit(workers[7], { type: 'pause' });
  for (let delivery = 0; delivery < 3; delivery++) {
    n.unit('supply').stock.iron = (n.unit('supply').stock.iron ?? 0) + 1;
    n.unit('supply').stock.silicon = (n.unit('supply').stock.silicon ?? 0) + 1;
    n.tick(40);
  }
  expect(n.unit(workers[6]).stock).toEqual({});
  expect(n.unit(workers[7]).stock).toEqual({});
  n.edit(workers[6], { type: 'resume' });
  n.edit(workers[7], { type: 'resume' });
  for (let delivery = 0; delivery < 5; delivery++) {
    n.unit('supply').stock.iron = (n.unit('supply').stock.iron ?? 0) + 1;
    n.unit('supply').stock.silicon = (n.unit('supply').stock.silicon ?? 0) + 1;
    const conserved = ledger(n);
    n.tick(40, false, conserved);
    n.reload();
  }
  workers.forEach((id, index) =>
    expect(n.unit(id).stock[index % 2 ? 'silicon' : 'iron'], id).toBe(2)
  );
  expect(n.state.conveyorParcels).toEqual([]);
});

it.each(['queue', 'line', 'machine'] as const)(
  'isolates a loaded receiver after a %s change and resumes it without blocking seven peers',
  (cause) => {
    const n = colony();
    n.fund();
    n.state.lines = n.state.lines!.filter((span) => span.to !== 'overflow');
    const conserved = ledger(n);
    n.tick(1, false, conserved);
    const held = n.state.conveyorParcels![0];
    expect(held).toBeDefined();
    const receiver = held.to;
    const original = n.unit(receiver).recipeId!;
    if (cause === 'queue') scheduleOrders(n.unit(receiver), []);
    if (cause === 'line')
      n.line(
        receiver.startsWith('factory-') && Number(receiver.slice(8)) < 4 ? 'north' : 'south',
        receiver
      ).paused = true;
    if (cause === 'machine') n.edit(receiver, { type: 'pause' });
    n.tick(650, true, conserved);
    n.reload();
    expect(
      n.state.conveyorParcels?.some((parcel) => parcel.to === receiver && parcel.item === held.item)
    ).toBe(true);
    workers.filter((id) => id !== receiver).forEach((id) => expect(n.unit(id).batches, id).toBe(0));
    // A queue edit cannot teleport or relabel the already-loaded ingredient.
    expect(n.unit(receiver).stock[held.item] ?? 0).toBe(0);
    if (cause === 'line')
      n.line(Number(receiver.slice(8)) < 4 ? 'north' : 'south', receiver).paused = false;
    scheduleOrders(n.unit(receiver), [{ recipeId: original, batches: 2 }]);
    n.tick(350, true, conserved);
    expect(n.unit(receiver).batches).toBe(0);
    expect(n.state.conveyorParcels).toEqual([]);
  }
);

it('switches a loaded Wire receiver to Wafers without restoring the old queue or blocking seven peers', () => {
  const n = colony();
  n.fund();
  n.unit('supply').stock.silicon += recipeInputs('craft_silicon_wafer').silicon;
  n.state.lines = n.state.lines!.filter((span) => span.to !== 'overflow');
  const receiver = workers[0];
  // Isolate the first pickup so this is specifically an old Iron parcel,
  // independent of which eligible consumer wins an equal-priority fair turn.
  const peers = n.state.lines!.filter((span) => workers.includes(span.to) && span.to !== receiver);
  peers.forEach((span) => {
    span.paused = true;
  });
  const conserved = ledger(n);
  n.tick(1, false, conserved);
  expect(n.state.conveyorParcels).toHaveLength(1);
  expect(n.state.conveyorParcels![0]).toMatchObject({ to: receiver, item: 'iron' });
  peers.forEach((span) => {
    span.paused = false;
  });
  scheduleOrders(n.unit(receiver), [{ recipeId: 'craft_silicon_wafer', batches: 1 }]);
  n.tick(9, true, conserved);
  n.reload();
  n.tick(1000, true, conserved);
  n.reload();
  n.tick(100, true, conserved);
  expect(n.unit(receiver).recipeId).toBe('craft_silicon_wafer');
  expect(n.unit(receiver).batches).toBe(0);
  expect(n.state.completed.craft_silicon_wafer).toBe(3);
  expect(n.state.completed.craft_wire ?? 0).toBe(0);
  workers.filter((id) => id !== receiver).forEach((id) => expect(n.unit(id).batches, id).toBe(0));
  // The one grandfathered Iron ingredient lands safely inside the machine;
  // it cannot occupy the terminal indefinitely or generate more Iron demand.
  expect(n.unit(receiver).stock.iron).toBe(1);
  expect(n.state.conveyorParcels).toEqual([]);
});

it('recovers a full shared product store while preserving all producer inputs and loaded goods', () => {
  const n = colony();
  n.fund();
  n.unit('products').stock = { regolith: 240 };
  n.unit('overflow').stock = { regolith: 240 };
  // A real, previously made batch occupies the first factory's output buffer.
  // It cannot finish another Wire batch until downstream space is opened.
  n.unit(workers[0]).stock = { wire: 60, iron: 4 };
  n.unit(workers[0]).produced = { wire: 60 };
  n.unit('supply').stock.iron -= 4;
  const conserved = ledger(n);
  n.tick(650, true, conserved);
  expect(n.unit(workers[0]).status).toBe('Output buffer full');
  expect(n.unit(workers[0]).stock.iron).toBe(4);
  expect(n.read().meters.get(`${workers[0]}/out`)?.status).toBe('Destination full');
  n.reload();
  // Unload to another physical store rather than deleting the blocking stock.
  n.sites.push({
    id: 'unloaded',
    blueprintId: 'storage_depot_01',
    position: { x: 56, y: 0, z: 0 },
  });
  n.unit('unloaded').stock = n.unit('products').stock;
  n.unit('products').stock = {};
  n.tick(1100, true, conserved);
  workers.forEach((id) => expect(n.unit(id).batches, id).toBe(0));
  expect(n.unit('products').stock.wire).toBeGreaterThanOrEqual(60);
  expect(n.unit('products').stock.iron ?? 0).toBe(0);
  expect(n.unit('products').stock.silicon ?? 0).toBe(0);
  expect(n.state.conveyorParcels).toEqual([]);
});

it('distinguishes empty, paused, wrong-stock and offline branch causes in a larger idle colony', () => {
  const n = colony();
  n.state.lines = n.state.lines!.filter(
    (span) => span.to !== 'overflow' && span.to !== 'out' && span.from !== 'out'
  );
  workers.forEach((id) => scheduleOrders(n.unit(id), []));
  n.unit('supply').stock = { iron: 2 };
  const branch = n.line('south', workers[7]);
  expect(n.read().meters.get(branch.id)?.status).toBe('No work queued');
  scheduleOrders(n.unit(workers[7]), [
    { recipeId: 'craft_silicon_wafer', batches: 1, paused: true },
  ]);
  expect(n.read().meters.get(branch.id)?.status).toBe('Orders paused');
  n.edit(workers[7], { type: 'resume' });
  expect(n.read().meters.get(branch.id)?.status).toBe('No demand for this stock');
  n.unit('supply').stock = {};
  expect(n.read().meters.get(branch.id)?.status).toBe('Waiting for stock');
  n.unit('supply').stock = { silicon: 2 };
  expect(n.read(workers[7]).meters.get(branch.id)?.status).toBe('Port offline');
  branch.paused = true;
  expect(n.read().meters.get(branch.id)?.status).toBe('Paused');
  n.reload();
  n.line('south', workers[7]).paused = false;
  n.tick(50);
  expect(n.unit(workers[7]).stock.silicon).toBe(2);
  expect(n.unit('supply').stock.iron ?? 0).toBe(0);
});
