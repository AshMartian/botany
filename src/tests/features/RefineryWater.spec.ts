import { hydrateRecords } from '@/services/GameRecords';
import { failRecord, freshStorage, seedColony } from '../persistence/gameStorage';
import { restoreLegacyColony } from '@/models/ColonyState';
import { ColonyDraft } from '@/services/ColonySession';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useUtilityStore } from '@/stores/utilityStore';
import { automationFlow } from '@/models/machines/AutomationFlow';
import {
  advanceProduction,
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
  type ProductionUnit,
} from '@/models/machines/Production';
import { refineryWater } from '@/models/machines/RefineryWater';
import { CELL, survey, surveyIntakeCells } from '@/models/machines/Irrigation';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { quoteLine } from '@/models/building/SitePlan';
import type { SiteLine } from '@/models/building/SitePlan';

freshStorage();

const player = 'water-test';
const tank = {
  id: 'tank',
  blueprintId: 'water_tank_01',
  position: { x: 6, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
};
const sites = [
  tank,
  { ...tank, id: 'plant', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 } },
];
function pipe(): SiteLine {
  return {
    id: 'feed',
    kind: 'pipe',
    from: 'tank',
    to: 'plant',
    item: 'water',
    bends: [],
    reserve: 0,
    paused: false,
    fast: false,
    sections: 1,
    progress: 0,
  };
}
async function load() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  useBuildingStore().placedBuildings = sites;
  expect(await useProductionStore().load()).toBe(true);
}
beforeEach(async () => {
  localStorage.clear();
  await load();
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], player);
  db.close();
  useInventoryStore().items = [];
  await useProductionStore().load();
  await useColonyStore().edit((data) => {
    Object.assign(data, { stored: { tank: 2.5 } });
  });
});
async function seed(edit?: (unit: ProductionUnit, line: SiteLine) => void) {
  const p = useProductionStore();
  const result = await p.transact(({ production }) => {
    const unit = unitFor(production, 'plant');
    unit.stock.regolith = 30;
    production.lines = [pipe()];
    edit?.(unit, production.lines[0]);
    return '';
  });
  expect(result, p.message).toBe(true);
}
function lineSignal() {
  return automationFlow({
    sites,
    data: useProductionStore().data,
    level: 1,
    efficiency: 1,
    stored: useColonyStore().data.stored,
    disabled: {},
    circuits: new Map(),
  }).lines.get('feed');
}

it('makes wire from a water-fed regolith refinery and an automatic conveyor', () => {
  const colony = new ColonyDraft(useColonyStore().data);
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: 0, y: 0, z: 0 },
  };
  const junction = {
    ...tank,
    id: 'junction',
    blueprintId: 'pipe_joint_01',
    position: { x: 4, y: 0, z: 0 },
  };
  const plant = { ...sites[1], position: { x: 8, y: 0, z: 0 } };
  const bench = {
    ...tank,
    id: 'bench',
    blueprintId: 'replicator_01',
    position: { x: 16, y: 0, z: 0 },
  };
  const network = [pump, junction, plant, bench];
  const state = newProduction();
  const mill = unitFor(state, plant.id),
    replicator = unitFor(state, bench.id);
  mill.stock.regolith = 30;
  mill.refinery = { auto: true, goal: 'iron', allowRegolith: true };
  replicator.goal = { recipeId: 'craft_wire', batches: 1, remaining: 1, routes: [] };
  state.lines = [
    { ...pipe(), id: 'pump-run', from: pump.id, to: junction.id },
    { ...pipe(), id: 'feed', from: junction.id, to: plant.id },
    {
      ...pipe(),
      id: 'iron-belt',
      kind: 'belt',
      from: plant.id,
      to: bench.id,
      item: 'iron',
      auto: true,
    },
  ];
  for (let i = 0; i < 300; i++)
    advanceProduction(
      state,
      network,
      () => 1,
      {},
      undefined,
      undefined,
      1,
      1,
      undefined,
      undefined,
      refineryWater(state, network, colony, () => 1)
    );
  expect(state.completed.refine_iron).toBe(2);
  expect(state.completed.craft_wire).toBe(1);
  expect(replicator.goal?.remaining).toBe(0);
  // The automatic refinery may prefill one litre for its next wet batch.
  expect(Object.values(colony.data.spent).reduce((sum, amount) => sum + amount, 0)).toBe(
    2 + (mill.stock.water ?? 0)
  );
});
it('feeds a refinery from a powered extractor through a junction and refunds an interrupted draw', () => {
  const c = new ColonyDraft(useColonyStore().data);
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: 0, y: 0, z: 0 },
  };
  const junction = { ...tank, id: 'junction', blueprintId: 'pipe_joint_01' };
  const plant = sites[1];
  const network = [pump, junction, plant];
  const state = newProduction();
  state.lines = [
    { ...pipe(), id: 'pump-run', from: 'pump', to: 'junction' },
    { ...pipe(), id: 'feed', from: 'junction', to: 'plant' },
  ];
  const unit = unitFor(state, plant.id);
  unit.recipeId = 'refine_silicon';
  unit.batches = 1;
  for (let i = 0; i < 9; i++) refineryWater(state, network, c, () => 1)?.(plant, unit);
  expect(unit.stock.water ?? 0).toBe(0);
  expect(Object.values(c.data.spent).reduce((a, b) => a + b, 0)).toBe(0);
  refineryWater(state, network, c, () => 1)?.(plant, unit);
  expect(unit.stock.water).toBe(1);
  expect(Object.values(c.data.spent).reduce((a, b) => a + b, 0)).toBe(1);
  expect(c.data.refineryDraws?.wells).toHaveLength(1);
  setActivePinia(createPinia());
  const recovered = new ColonyDraft(restoreLegacyColony(c.data));
  expect(recovered.data.refineryDraws?.wells).toHaveLength(1);
  state.refineryReceipt = undefined;
  refineryWater(state, network, recovered, () => 1);
  expect(Object.values(recovered.data.spent).reduce((a, b) => a + b, 0)).toBe(0);
  expect(recovered.data.refineryDraws).toBeNull();
});
it('combines fractional water from touching cells and refunds each lens after an interrupted draw', () => {
  const c = new ColonyDraft(useColonyStore().data);
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: 0, y: 0, z: 0 },
  };
  const plant = sites[1],
    state = newProduction();
  state.lines = [{ ...pipe(), from: pump.id, to: plant.id }];
  const unit = unitFor(state, plant.id);
  unit.recipeId = 'refine_silicon';
  unit.batches = 1;
  const spent: Record<string, number> = {};
  for (let z = -1; z <= 1; z++)
    for (let x = -1; x <= 1; x++) {
      const cell = survey({ x: x * CELL, z: z * CELL });
      spent[cell.key] = cell.capacity;
    }
  spent['0,0'] -= 0.6;
  spent['1,0'] -= 0.4;
  c.stage({ spent });
  for (let i = 0; i < 10; i++) refineryWater(state, [pump, plant], c, () => 1)?.(plant, unit);
  expect(unit.stock.water).toBe(1);
  expect(c.data.refineryDraws?.wells).toHaveLength(2);
  state.refineryReceipt = undefined;
  refineryWater(state, [pump, plant], c, () => 1);
  expect(c.data.spent['0,0']).toBeCloseTo(spent['0,0']);
  expect(c.data.spent['1,0']).toBeCloseTo(spent['1,0']);
});
it('does not build extractor throughput when the path is closed, unpowered, or already allocated', () => {
  const c = new ColonyDraft(useColonyStore().data);
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: -9, y: 0, z: 0 },
  };
  const plant = sites[1];
  const state = newProduction();
  state.lines = [{ ...pipe(), from: pump.id, to: plant.id, split: { weight: 0, priority: 1 } }];
  expect(quoteLine(state.lines[0], [pump, plant], []).issue).toBe('');
  for (let i = 0; i < 20; i++) refineryWater(state, [pump, plant], c, () => 1);
  expect(state.units.pump?.waterExtractionCredit ?? 0).toBe(0);
  state.lines[0].split = undefined;
  for (let i = 0; i < 20; i++) refineryWater(state, [pump, plant], c, () => 0);
  expect(state.units.pump?.waterExtractionCredit ?? 0).toBe(0);
  const used = new Map([
    [
      'pump',
      {
        clients: 0,
        litresPerMinute: 6,
        status: 'Irrigating',
        links: [],
        storedDelta: 0,
        drawn: 0.1,
      },
    ],
  ]);
  for (let i = 0; i < 20; i++) refineryWater(state, [pump, plant], c, () => 1, used);
  expect(state.units.pump?.waterExtractionCredit ?? 0).toBe(0);
});
it('shares one extractor credit across refineries and retains it after a failed water save', () => {
  const c = new ColonyDraft(useColonyStore().data);
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: 0, y: 0, z: 0 },
  };
  const a = sites[1];
  const b = { ...a, id: 'other' };
  let state = newProduction();
  state.lines = [
    { ...pipe(), from: pump.id, to: a.id },
    { ...pipe(), id: 'other-feed', from: pump.id, to: b.id },
  ];
  for (const id of [a.id, b.id]) {
    const u = unitFor(state, id);
    u.recipeId = 'refine_silicon';
    u.batches = 1;
  }
  for (let i = 0; i < 10; i++) refineryWater(state, [pump, a, b], c, () => 1);
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  const fail = vi.spyOn(c, 'stage').mockImplementationOnce(() => {
    throw Error('Abort');
  });
  expect(() => refineryWater(state, [pump, a, b], c, () => 1)?.(a, unitFor(state, a.id))).toThrow(
    'Abort'
  );
  expect(unitFor(state, pump.id).waterExtractionCredit).toBe(1);
  expect(unitFor(state, a.id).stock.water ?? 0).toBe(0);
  fail.mockRestore();
  const feed = refineryWater(state, [pump, a, b], c, () => 1)!;
  feed(a, unitFor(state, a.id));
  feed(b, unitFor(state, b.id));
  expect(unitFor(state, a.id).stock.water).toBe(1);
  expect(unitFor(state, b.id).stock.water ?? 0).toBe(0);
  expect(Object.values(c.data.spent).reduce((x, y) => x + y, 0)).toBe(1);
});
it('refunds an interrupted refinery draw into the actual upgraded tank capacity', () => {
  const c = new ColonyDraft(useColonyStore().data);
  c.stage({ stored: { tank: 200 }, refineryDraws: { id: 'pending', tanks: ['tank'] } });
  refineryWater(newProduction(), [{ ...tank, upgradeLevel: 2 }, sites[1]], c);
  expect(c.data.stored.tank).toBe(201);
  expect(c.data.waterOutbox).toEqual({});
  expect(c.data.refineryDraws).toBeNull();
});
it('draws one litre per powered wet batch, exposes flow and respects the remaining reserve', async () => {
  await seed((u, l) => {
    u.refinery = { goal: 'silicon', auto: true, allowRegolith: true };
    l.reserve = 1;
  });
  const p = useProductionStore();
  await p.tick();
  expect(lineSignal()).toMatchObject({ state: 'running', label: 'Fed 1 L', speed: 0.32 });
  expect(p.data.units.plant).toMatchObject({
    recipeId: 'refine_silicon',
    stock: { water: 1 },
    progress: 1,
  });
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  for (let i = 1; i <= 20; i++) await p.tick();
  expect(p.data.units.plant.stock).toMatchObject({ water: 0, regolith: 15, silicon: 1 });
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  expect(lineSignal()).toMatchObject({ state: 'blocked', label: 'Need 1 L', follow: 'tank' });
});
it('prefills an empty powered refinery from a connected tank before regolith arrives', async () => {
  await seed((u) => {
    u.stock.regolith = 0;
  });
  await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  for (let i = 0; i < 3; i++) await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
});
it('transfers from a tank through bidirectional junction pipes and retains the source reserve', async () => {
  await seed((u) => {
    u.stock.regolith = 0;
  });
  const junction = {
    ...tank,
    id: 'junction',
    blueprintId: 'pipe_joint_01',
    position: { x: 3, y: 0, z: 0 },
  };
  useBuildingStore().placedBuildings = [...sites, junction];
  const p = useProductionStore();
  expect(
    await p.transact(({ production }) => {
      production.lines = [
        { ...pipe(), id: 'trunk', from: 'junction', to: 'tank', reserve: 1 },
        { ...pipe(), id: 'feed', from: 'junction', to: 'plant' },
      ];
      return '';
    })
  ).toBe(true);
  await p.tick();
  expect(p.data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  expect(p.data.lines?.find((l) => l.id === 'trunk')?.status).toBe('Fed 1 L reverse');
  const signals = automationFlow({
    sites: [...sites, junction],
    data: p.data,
    level: 1,
    efficiency: 1,
    stored: useColonyStore().data.stored,
    disabled: {},
    circuits: new Map(),
  });
  expect(signals.lines.get('trunk')).toMatchObject({
    state: 'running',
    speed: -0.32,
    reverse: true,
  });
  expect(signals.lines.get('feed')).toMatchObject({ state: 'running', label: 'Fed 1 L' });
  await p.tick();
  expect(useColonyStore().data.stored.tank).toBe(1.5);
});
it.each(['paused', 'closed', 'disabled'] as const)(
  'does not draw through a %s junction path',
  async (reason) => {
    await seed((u) => {
      u.stock.regolith = 0;
    });
    const junction = {
      ...tank,
      id: 'junction',
      blueprintId: 'pipe_joint_01',
      position: { x: 3, y: 0, z: 0 },
    };
    useBuildingStore().placedBuildings = [...sites, junction];
    const p = useProductionStore();
    expect(
      await p.transact(({ production }) => {
        const trunk = { ...pipe(), id: 'trunk', from: 'tank', to: 'junction' };
        if (reason === 'paused') trunk.paused = true;
        if (reason === 'closed') trunk.split = { weight: 0, priority: 1 };
        production.lines = [trunk, { ...pipe(), from: 'junction', to: 'plant' }];
        return '';
      })
    ).toBe(true);
    if (reason === 'disabled') useColonyStore().data.disabled.junction = true;
    await seedColony();
    await p.tick();
    expect(p.data.units.plant.stock.water).toBeUndefined();
    expect(useColonyStore().data.stored.tank).toBe(2.5);
    expect(p.data.lines?.find((l) => l.id === 'feed')?.status).toBe('No connected water source');
  }
);
it.each<[string, (u: ProductionUnit, l: SiteLine) => void]>([
  ['dry ore', (u: ProductionUnit) => (u.stock.iron_ore = 2)],
  [
    'dry only',
    (u: ProductionUnit) => (u.refinery = { goal: 'iron', auto: true, allowRegolith: false }),
  ],
  [
    'idle',
    (u: ProductionUnit) => (u.refinery = { goal: 'iron', auto: false, allowRegolith: true }),
  ],
  ['full', (u: ProductionUnit) => (u.stock.regolith = 64)],
  ['pipe paused', (_u: ProductionUnit, l: SiteLine) => (l.paused = true)],
  ['closed', (_u: ProductionUnit, l: SiteLine) => (l.split = { weight: 0, priority: 1 })],
  ['tank paused', () => (useColonyStore().data.disabled.tank = true)],
  ['plant paused', () => (useColonyStore().data.disabled.plant = true)],
])('leaves stored water alone when %s', async (_, edit) => {
  await seed(edit);
  await seedColony();
  await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBeUndefined();
  expect(useColonyStore().data.stored.tank).toBe(2.5);
});
it('aborts a failed refinery debit and production receipt together, then commits both on retry', async () => {
  await seed();
  const c = useColonyStore(),
    p = useProductionStore();
  const save = failRecord();
  await p.tick(undefined, 'colony');
  expect(c.data.clock).toBe(0);
  expect(p.data.units.plant.stock.water).toBeUndefined();
  expect(c.data.stored.tank).toBe(2.5);
  save.mockRestore();
  await hydrateRecords();
  await load();
  expect(useProductionStore().data.units.plant.stock.water).toBeUndefined();
  expect(useColonyStore().data.stored.tank).toBe(2.5);
  await useProductionStore().tick(undefined, 'colony');
  expect(useProductionStore().data.refineryReceipt).toBeTruthy();
  await hydrateRecords();
  await load();
  await useProductionStore().tick(undefined, 'colony');
  expect(useProductionStore().data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  expect(useColonyStore().data.refineryDraws).toBeNull();
});
it('recovers an interrupted unpaid draw to the source even after dismantling the refinery', async () => {
  await seed();
  const c = useColonyStore();
  // An interrupted two-phase debit from a pre-worker save.
  expect(
    await c.edit((d) => {
      d.stored.tank = 1.5;
      d.refineryDraws = { id: 'legacy', tanks: ['tank'] };
    })
  ).toBe(true);
  expect(c.data.stored.tank).toBe(1.5);
  expect(c.data.refineryDraws?.tanks).toEqual(['tank']);
  await load();
  useBuildingStore().placedBuildings = [tank];
  await useProductionStore().tick();
  expect(useColonyStore().data.stored.tank).toBe(2.5);
  expect(useColonyStore().data.refineryDraws).toBeNull();
  expect(useProductionStore().data.units.plant.stock.water).toBeUndefined();
});
it('recovers to the existing bottle outbox if the tank no longer exists', async () => {
  await useColonyStore().edit((data) => {
    Object.assign(data, { refineryDraws: { id: 'recovered', tanks: ['lost'] } });
  });
  await useProductionStore().tick();
  await useUtilityStore().reconcile();
  await useUtilityStore().reconcile();
  expect(useInventoryStore().items.find((i) => i.id === 'water')?.quantity).toBe(1);
  expect(useColonyStore().data.refineryDraws).toBeNull();
});
it('reports a passive tank as available when the refinery runs without grid power', async () => {
  const { routeWater } = await import('@/models/machines/Irrigation');
  const routes = routeWater(sites, {}, 0, {}, { tank: 2.5 });
  const reading = automationFlow({
    sites,
    data: useProductionStore().data,
    level: 1,
    efficiency: 0,
    stored: { tank: 2.5 },
    disabled: {},
    circuits: routes,
    siteEfficiency: new Map([['tank', 0]]),
  }).machines.get('tank');
  expect(reading).toMatchObject({ state: 'ready', label: '2.5 L' });
  expect(reading?.detail).toContain('Passive storage');
});
it('never duplicates the last litre when two refineries draw from one tank', async () => {
  const p = useProductionStore();
  const second = { ...sites[1], id: 'plant-2', position: { x: 0, y: 0, z: 8 } };
  useBuildingStore().placedBuildings = [...sites, second];
  expect(
    await useColonyStore().edit((data) => {
      Object.assign(data, { stored: { tank: 1 } });
    })
  ).toBe(true);
  expect(
    await p.transact(({ production }) => {
      production.lines = [pipe(), { ...pipe(), id: 'feed-2', to: second.id }];
      for (const id of ['plant', second.id]) unitFor(production, id).stock.regolith = 0;
      return '';
    })
  ).toBe(true);
  await p.tick();
  const buffered =
    (p.data.units.plant.stock.water ?? 0) + (p.data.units[second.id].stock.water ?? 0);
  expect(buffered).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(0);
});

it('pays for a refinery pipe, reloads it, and transfers water without extra action', async () => {
  const inventory = useInventoryStore(),
    production = useProductionStore(),
    plan = useSitePlanStore();
  await inventory.addItem(player, productionItem('iron', 5));
  const cost = quoteLine(pipe(), sites, []).cost.Iron;
  expect(cost).toBeGreaterThan(0);
  expect(await plan.commitLine(pipe()), plan.message).toBe(true);
  expect(
    inventory.items.filter((i) => i.id === 'iron').reduce((sum, i) => sum + i.quantity, 0)
  ).toBe(5 - cost);
  expect(await production.load()).toBe(true);
  expect(production.data.lines?.some((l) => l.from === 'tank' && l.to === 'plant')).toBe(true);
  await production.tick();
  expect(production.data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
});
it('fills a tank from an extractor and automatically feeds the connected refinery without duplicating water', async () => {
  const { routeWater } = await import('@/models/machines/Irrigation');
  const pump = {
    ...tank,
    id: 'pump',
    blueprintId: 'water_extractor_01',
    position: { x: 0, y: 0, z: 12 },
  };
  const network = [pump, ...sites];
  useBuildingStore().placedBuildings = network;
  const colony = useColonyStore(),
    production = useProductionStore();
  expect(
    await colony.edit((data) => {
      Object.assign(data, { stored: { tank: 0 }, spent: {} });
    })
  ).toBe(true);
  expect(
    await production.transact(({ production: draft }) => {
      draft.lines = [{ ...pipe(), id: 'inlet', from: 'pump', to: 'tank' }, pipe()];
      unitFor(draft, 'plant').stock = {};
      return '';
    })
  ).toBe(true);
  for (let i = 0; i < 15; i++) {
    const routes = routeWater(
      network,
      {},
      1,
      colony.data.spent,
      colony.data.stored,
      1,
      true,
      {},
      undefined,
      {},
      2,
      production.data.lines
    );
    await colony.tick(network, routes, 1, 0);
    await production.tick();
  }
  expect(production.data.units.plant.stock.water).toBe(1);
  const drawn = Object.values(colony.data.spent).reduce((sum, n) => sum + n, 0);
  expect(drawn).toBeCloseTo(
    (colony.data.stored.tank ?? 0) + production.data.units.plant.stock.water
  );
  expect(drawn).toBeCloseTo(1.5);
});

it('meters three litres for lithium across reload without draining a reserve or overflowing the hopper', async () => {
  await seed((u, line) => {
    u.refinery = { goal: 'lithium', auto: true, allowRegolith: false };
    u.stock = { regolith: 45, iron: 17 };
    line.reserve = 1;
  });
  expect(
    await useColonyStore().edit((data) => {
      Object.assign(data, { stored: { tank: 4 } });
    })
  ).toBe(true);
  for (let i = 0; i < 4; i++) await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBe(2);
  expect(useColonyStore().data.stored.tank).toBe(2);
  await load();
  const p = useProductionStore();
  expect(
    await p.transact(({ production }) => {
      production.units.plant.stock.iron--;
      return '';
    })
  ).toBe(true);
  await p.tick();
  expect(p.data.units.plant.stock.water).toBe(3);
  expect(useColonyStore().data.stored.tank).toBe(1);
  for (let i = 0; i < 60; i++) await p.tick();
  expect(p.data.units.plant.stock).toEqual({
    regolith: 0,
    water: 0,
    iron: 19, silicon: 4, aluminium: 5, lithium: 1,
  });
  expect(useColonyStore().data.stored.tank).toBe(1);
});

it.each(['tank', 'shared lens'])(
  'conserves the last litre between a farm and refinery in joint mode from %s',
  async (source) => {
    const c = useColonyStore(),
      p = useProductionStore();
    const farm = {
      ...tank,
      id: 'farm',
      blueprintId: 'hydroponics_01',
      position: { x: 4, y: 0, z: 4 },
    };
    const pump = {
      ...tank,
      id: 'pump',
      blueprintId: 'water_extractor_01',
      position: { x: 0, y: 0, z: 0 },
    };
    const second = { ...pump, id: 'irrigation' };
    const grid = { ...tank, id: 'solar', blueprintId: 'solar_array_01' };
    const network = [farm, grid, sites[1], ...(source === 'tank' ? [tank] : [second, pump])];
    useBuildingStore().placedBuildings = network;
    const cells = surveyIntakeCells(pump, {}, c.waterContext());
    const key = cells[0].key,
      capacity = cells[0].capacity;
    expect(
      await c.edit((d) => {
        d.stored = { tank: 1 };
        d.inlets.farm = source === 'tank' ? tank.id : second.id;
        for (const cell of cells) d.spent[cell.key] = cell.capacity;
        d.spent[key]--;
      })
    ).toBe(true);
    await seed((unit, feed) => {
      unit.recipeId = 'refine_silicon';
      unit.batches = 1;
      if (source !== 'tank') feed.from = 'pump';
    });
    if (source !== 'tank')
      await p.transact(({ production }) => {
        unitFor(production, pump.id).waterExtractionCredit = 1;
        return '';
      });
    await p.tick(undefined, 'colony');
    expect(c.data.clock, p.message).toBe(1);
    const balance = source === 'tank' ? c.data.stored.tank : capacity - c.data.spent[key];
    expect(balance).toBeGreaterThan(0);
    expect(balance).toBeLessThan(1);
    expect(p.data.units.plant.stock.water ?? 0).toBe(0);
    await hydrateRecords();
    await load();
    useBuildingStore().placedBuildings = network;
    await useProductionStore().tick(undefined, 'colony');
    const d = useColonyStore().data;
    expect(d.clock).toBe(2);
    expect(source === 'tank' ? d.stored.tank : capacity - d.spent[key]).toBeCloseTo(
      2 * balance - 1
    );
    expect(useProductionStore().data.units.plant.stock.water ?? 0).toBe(0);
  }
);

it('does not enumerate retired pump or lens histories during a single feed', () => {
  const c = new ColonyDraft(useColonyStore().data),
    state = newProduction();
  const pump = { ...tank, id: 'pump', blueprintId: 'water_extractor_01' };
  const history = Object.fromEntries(Array.from({ length: 20000 }, (_, i) => ['retired' + i, 1]));
  const ownKeys = () => {
    throw Error('History walk');
  };
  c.data.spent = new Proxy({ ...history }, { ownKeys });
  c.data.waterProduced = new Proxy({ ...history }, { ownKeys });
  state.lines = [{ ...pipe(), from: pump.id }];
  unitFor(state, pump.id).waterExtractionCredit = 1;
  const unit = unitFor(state, 'plant');
  unit.recipeId = 'refine_silicon';
  unit.batches = 1;
  refineryWater(state, [pump, sites[1]], c)?.(sites[1], unit);
  expect(unit.stock.water).toBe(1);
  expect(c.data.waterProduced.pump).toBe(1);
  expect(c.data.spent.retired1).toBe(1);
});

it('continues consecutive simulation seconds with an unfillable pending refill', async () => {
  const { reconcileBeforeTick } = await import('@/services/IrrigationService');
  const p = useProductionStore();
  await p.transact(({ production }) => {
    production.waterCredits = {
      pending: { id: 'pending', litres: 2, tankId: 'gone', status: 'pending' },
    };
    return '';
  });
  for (let i = 0; i < 3; i++) {
    await reconcileBeforeTick();
    await p.tick(undefined, 'colony');
  }
  expect(useColonyStore().data.clock).toBe(3);
  expect(p.data.waterCredits?.pending.status).toBe('pending');
});
