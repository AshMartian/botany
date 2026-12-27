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
  unitFor(state, 'r').stock.regolith = 15;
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
    recipeId: 'refine_iron',
    batches: 1,
    progress: 9,
    status: 'Processing',
    stock: { regolith: 3 },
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
  unitFor(state, 'd').stock.regolith = 3;
  const plan = () =>
    constructionSupply({ Iron: 1, Silicon: 1 }, { regolith: 3 }, state, [factory, drill], 1);
  enqueueSupply(state, plan().planned);
  expect(plan().planned).toHaveLength(0);
  expect(plan().steps[0].load).toEqual({ regolith: 3 });
  expect(plan().collect).toEqual([{ id: 'd', item: 'regolith', amount: 3 }]);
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
  unit.stock.regolith = 6;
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
  enqueueSupply(state, report().planned);
  expect(report().sources).toEqual([{ id: 'd', item: 'regolith', status: 'Collecting' }]);
  expect(report().gather).toEqual({ Regolith: 5 });
  state.units.d.stock.regolith = 2;
  expect(report().gather).toEqual({ Regolith: 3 });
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
