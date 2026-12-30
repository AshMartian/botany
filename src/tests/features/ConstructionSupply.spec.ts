import { BuildRegistry } from '@/models/building/BuildRegistry';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { constructionSupply, enqueueSupply } from '@/models/machines/ConstructionSupply';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { emptyBays, beltError } from '@/models/machines/FactoryBays';
const replicator = { id: 'r', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
const factory = {
  ...replicator,
  id: 'f',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
};
it('schedules whole dependencies once, keeps placement stock separate, and continues a paid batch through reload', () => {
  const cost = { Iron: 3, Wire: 2, Regolith: 2 };
  let state = newProduction();
  const report = () => constructionSupply(cost, { regolith: 2 }, state, [replicator], 1);
  unitFor(state, 'r').stock.iron_ore = 10;
  const preview = report();
  expect(preview.planned.map((s) => [s.item, s.batches])).toEqual([
    ['iron', 5],
    ['wire', 1],
  ]);
  enqueueSupply(state, preview.planned);
  for (let tick = 0; tick < 120; tick++) {
    if (tick % 10 === 0 || tick === 99 || tick === 100) {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
      expect(report().planned).toHaveLength(0);
    }
    advanceProduction(state, [replicator], () => 1, {});
  }
  expect(state.units.r.stock).toMatchObject({ iron: 3, wire: 3 });
  expect(report().collect).toEqual([
    { id: 'r', item: 'iron', amount: 3 },
    { id: 'r', item: 'wire', amount: 2 },
  ]);
  expect(report().steps).toHaveLength(0);
});
it('preserves the active job and reports paused machines and unavailable capacity', () => {
  const state = newProduction();
  const u = unitFor(state, 'r');
  Object.assign(u, {
    recipeId: 'refine_iron_ore',
    batches: 1,
    progress: 9,
    status: 'Processing',
    stock: { iron_ore: 2 },
  });
  const cost = { Iron: 2 };
  const plan = constructionSupply(cost, {}, state, [replicator], 1);
  expect(plan.planned[0].batches).toBe(1);
  enqueueSupply(state, plan.planned);
  expect(u.progress).toBe(9);
  expect(constructionSupply(cost, {}, state, [replicator], 1, { r: true }).steps[0].status).toBe(
    'Powered off'
  );
  expect(() =>
    restoreProduction({
      ...state,
      units: { r: { ...u, upcoming: [{ recipeId: 'bad', batches: 1 }] } },
    })
  ).toThrow();
  expect(constructionSupply({ Wire: 1 }, {}, state, [], 1).issues.length).toBeGreaterThan(0);
});
it('uses compatible factory machines, protects queued recipes against rewiring, and exposes load or collection on raw stock', () => {
  const state = newProduction(),
    u = unitFor(state, 'f');
  u.bays = emptyBays();
  u.bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  const drill = { ...replicator, id: 'd', blueprintId: 'excavator_01' };
  unitFor(state, 'd').stock.iron_ore = 2;
  const plan = () =>
    constructionSupply(
      { Iron: 2, Silicon: 1 },
      { iron_ore: 2, silica_ore: 2 },
      state,
      [factory, drill],
      1
    );
  enqueueSupply(state, plan().planned);
  expect(plan().planned).toHaveLength(0);
  expect(plan().steps[0].load).toEqual({ iron_ore: 2 });
  expect(plan().collect).toEqual([{ id: 'd', item: 'iron_ore', amount: 2 }]);
  expect(beltError(u.bays, [], 0, -1, 'iron')).toMatch(/queued/);
  expect(
    restoreProduction(JSON.parse(JSON.stringify(state))).units.f.bays?.[0]?.upcoming
  ).toHaveLength(1);
});

it('routes a new wire order down a fitted mill and press without counting dedicated iron as build stock', () => {
  const state = newProduction(),
    unit = unitFor(state, 'f');
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  unit.bays[3] = { kind: 'press', batches: 0, progress: 0 };
  unit.belts = [{ from: 0, to: 3, item: 'iron' }];
  unit.stock.iron_ore = 4;
  const wire = () => constructionSupply({ Wire: 2 }, {}, state, [factory], 1);
  expect(wire().issues).toEqual([]);
  expect(wire().planned.map((s) => s.index)).toEqual([0, 3]);
  enqueueSupply(state, wire().planned);
  for (let t = 0; t < 66; t++) {
    expect(wire().planned).toEqual([]);
    expect(wire().issues).toEqual([]);
    advanceProduction(state, [factory], () => 1, {});
  }
  expect(wire().collect).toEqual([{ id: 'f', item: 'wire', amount: 2 }]);
  expect(constructionSupply({ Iron: 1 }, {}, state, [factory], 1).issues.length).toBeGreaterThan(0);
});

it('shows the raw source and the remaining shortfall after a partial stock delivery', () => {
  const state = newProduction(),
    drill = { ...replicator, id: 'd', blueprintId: 'excavator_01' };
  const report = () =>
    constructionSupply({ Iron: 2 }, { regolith: 1 }, state, [replicator, drill], 1);
  unitFor(state, 'd').status = 'Collecting regolith';
  Object.assign(unitFor(state, 'r'), { recipeId: 'refine_iron', batches: 2, stock: { water: 2 } });
  expect(report().planned).toEqual([]);
  expect(report().sources).toEqual([{ id: 'd', item: 'regolith', status: 'Collecting' }]);
  expect(report().gather).toEqual({ Regolith: 29 });
  state.units.d.stock.regolith = 2;
  expect(report().gather).toEqual({ Regolith: 27 });
  expect(report().collect).toEqual([{ id: 'd', item: 'regolith', amount: 2 }]);
  expect(report().steps[0].load).toEqual({ regolith: 1 });
  expect(report().planned).toEqual([]);
});

it.each(BuildRegistry.getAllBlueprints())(
  'avoids duplicate production for $name after enqueue and reload',
  ({ resourceCost }) => {
    const state = newProduction();
    const before = constructionSupply(resourceCost, {}, state, [replicator], 100);
    expect(before.issues).toEqual([]);
    if (before.planned.length) enqueueSupply(state, before.planned);
    const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
    const after = constructionSupply(resourceCost, {}, restored, [replicator], 100);
    expect(after.planned).toEqual([]);
    expect(after.gather).toEqual(before.gather);
  }
);

it('expands missing water for queued wet recovery without doubling raw debt or duplicating batches', () => {
  const state = newProduction();
  const melter = { ...replicator, id: 'melter' };
  Object.assign(unitFor(state, 'r'), { recipeId: 'refine_iron', batches: 2 });
  const report = () =>
    constructionSupply({ Iron: 2 }, { regolith: 1 }, state, [replicator, melter], 1);
  const before = structuredClone(state);
  const first = report();
  expect(first.planned.map(({ recipeId, batches, id }) => ({ recipeId, batches, id }))).toEqual([
    { recipeId: 'melt_water_ice', batches: 2, id: 'melter' },
  ]);
  expect(first.gather).toEqual({ Regolith: 29, 'Water Ice': 2 });
  expect(state).toEqual(before);
  enqueueSupply(state, first.planned);
  expect(report().planned).toEqual([]);
  expect(report().gather).toEqual(first.gather);
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(
    constructionSupply({ Iron: 2 }, { regolith: 1 }, restored, [replicator, melter], 1).gather
  ).toEqual(first.gather);
});

it('expands only relevant queued input debt and credits staged water once', () => {
  const state = newProduction();
  const other = { ...replicator, id: 'other' };
  const melter = { ...replicator, id: 'melter' };
  unitFor(state, 'r').bays = [
    { kind: 'mill', recipeId: 'refine_iron', batches: 2, progress: 0, received: { water: 1 } },
  ];
  Object.assign(unitFor(state, 'other'), { recipeId: 'refine_silicon', batches: 10 });
  const report = () => constructionSupply({ Iron: 2 }, {}, state, [replicator, other, melter], 1);
  const first = report();
  expect(first.planned.map(({ recipeId, batches }) => ({ recipeId, batches }))).toEqual([
    { recipeId: 'melt_water_ice', batches: 1 },
  ]);
  expect(first.gather).toEqual({ Regolith: 30, 'Water Ice': 1 });
});

it('does not forecast water from a retired order or mutate its retained stock and queue', () => {
  const state = newProduction();
  const retired = { ...replicator, id: 'retired' };
  const melter = { ...replicator, id: 'melter' };
  Object.assign(unitFor(state, 'r'), {
    recipeId: 'refine_iron',
    batches: 2,
    stock: { regolith: 30 },
  });
  Object.assign(unitFor(state, 'retired'), {
    recipeId: 'extract_water',
    batches: 2,
    progress: 7,
    stock: { regolith: 8 },
  });
  const before = structuredClone(state);
  const report = constructionSupply({ Iron: 2 }, {}, state, [replicator, retired, melter], 1);
  expect(report.planned.map(({ recipeId, batches }) => ({ recipeId, batches }))).toEqual([
    { recipeId: 'melt_water_ice', batches: 2 },
  ]);
  expect(report.steps.some(({ recipeId }) => recipeId === 'extract_water')).toBe(false);
  expect(report.gather).toEqual({ 'Water Ice': 2 });
  expect(report.collect.some(({ item }) => item === 'water')).toBe(false);
  expect(state).toEqual(before);
});

it.each(['replicator', 'bay'] as const)(
  'does not promise successors blocked behind a retained retired %s order',
  (kind) => {
    const state = newProduction();
    const u = unitFor(state, 'r');
    u.stock[kind === 'bay' ? 'iron_ore' : 'iron'] = 2;
    const head = {
      recipeId: 'extract_water',
      batches: 1,
      progress: 7,
      upcoming: [{ recipeId: kind === 'bay' ? 'refine_iron_ore' : 'craft_wire', batches: 1 }],
    };
    if (kind === 'bay') u.bays = [{ kind: 'mill', ...head }];
    else Object.assign(u, head);
    const before = structuredClone(state);
    const cost: Record<string, number> = kind === 'bay' ? { Iron: 1 } : { Wire: 3 };
    const report = constructionSupply(cost, {}, state, [replicator], 1);
    expect(report.steps.some(({ recipeId }) => recipeId === head.upcoming[0].recipeId)).toBe(false);
    expect(report.planned).toEqual([]);
    expect(
      report.collect.some(
        ({ item }) => item === (kind === 'bay' ? 'iron' : 'wire') || item === 'water'
      )
    ).toBe(false);
    expect(
      report.issues.some((message) => /retired/i.test(message) && /stop|cancel/i.test(message))
    ).toBe(true);
    expect(state).toEqual(before);
    const free = { ...replicator, id: 'free' };
    const alternative = constructionSupply(cost, {}, state, [replicator, free], 1);
    expect(
      alternative.planned.map(({ id, recipeId, batches }) => ({ id, recipeId, batches }))
    ).toEqual([{ id: 'free', recipeId: head.upcoming[0].recipeId, batches: 1 }]);
    expect(state).toEqual(before);
  }
);

it('keeps forecasting live successors when a retired queued order was explicitly paused', () => {
  const state = newProduction();
  Object.assign(unitFor(state, 'r'), {
    recipeId: 'refine_iron_ore',
    batches: 1,
    progress: 5,
    stock: { iron_ore: 2, iron: 1 },
    upcoming: [
      { recipeId: 'extract_water', batches: 1, paused: true },
      { recipeId: 'craft_wire', batches: 1 },
    ],
  });
  const before = structuredClone(state);
  const report = constructionSupply({ Wire: 3 }, {}, state, [replicator], 1);
  expect(report.planned).toEqual([]);
  expect(report.steps.some(({ recipeId }) => recipeId === 'craft_wire')).toBe(true);
  expect(report.issues).toEqual([]);
  expect(state).toEqual(before);
});

it('previews the whole conveyor bill, consuming iron only once and leaving excess wire', () => {
  const state = newProduction();
  const f = unitFor(state, 'f');
  f.bays = emptyBays();
  f.bays[0] = { kind: 'mill', progress: 0, batches: 0 };
  f.bays[3] = { kind: 'press', progress: 0, batches: 0 };
  const preview = () =>
    constructionSupply(
      { Iron: 2, Wire: 2 },
      { iron: 2, wire: 1, iron_ore: 4 },
      state,
      [factory, replicator],
      1,
      {},
      {},
      null
    );
  const first = preview();
  expect(first.issues).toEqual([]);
  expect(first.gather).toEqual({});
  expect(first.planned).toMatchObject([
    { id: 'r', item: 'iron', amount: 2, batches: 2 },
    { id: 'r', item: 'wire', amount: 3, batches: 1, surplus: 2 },
  ]);
  enqueueSupply(state, first.planned);
  expect(preview().planned).toEqual([]);
});
