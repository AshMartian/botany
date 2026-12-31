import { registerPoint } from '@/models/terrain/GeologyRegistration';
import type { QuarryPlan } from '@/models/terrain/QuarryPlan';
import { useColonyStore } from '@/stores/colonyStore';
import { failRecord } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { Iron, Regolith, Water } from '@/models/inventory/items';

beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('production-console');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('production-console');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'production-console');
  db.close();
  inventory.items = [];
  useBuildingStore().placedBuildings.push({
    id: 'b',
    blueprintId: 'replicator_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'production-console',
  });
});
it('funds and runs a job through normal inventory transfers, then restores and collects the result', async () => {
  const production = useProductionStore(),
    inventory = useInventoryStore();
  expect(await production.load()).toBe(true);
  await inventory.addItem('production-console', new Regolith(15));
  expect(await production.transfer('b', 'regolith', 15, 'deposit')).toBe(true);
  await inventory.addItem('production-console', new Water(1));
  expect(await production.transfer('b', 'water', 1, 'deposit')).toBe(true);
  expect(inventory.items).toEqual([]);
  expect(await production.configureProcessor('b', 'refine_iron', 1)).toBe(false);
  expect(production.message).toContain('Refinery');
  expect(production.data.units.b.stock).toMatchObject({ regolith: 15, water: 1 });
  expect(await production.transfer('b', 'regolith', 15, 'withdraw')).toBe(true);
  expect(await production.transfer('b', 'water', 1, 'withdraw')).toBe(true);
  useBuildingStore().placedBuildings.push({
    ...useBuildingStore().placedBuildings[0],
    id: 'refinery',
    blueprintId: 'refinery_01',
    position: { x: 6, y: 0, z: 0 },
  });
  expect(await production.transfer('refinery', 'regolith', 15, 'deposit')).toBe(true);
  expect(await production.transfer('refinery', 'water', 1, 'deposit')).toBe(true);
  expect(
    await production.configureRefinery('refinery', { auto: false }, { goal: 'iron', batches: 1 })
  ).toBe(true);
  for (let i = 0; i < 20; i++) await production.tick();
  expect(production.data.units.refinery.stock.iron).toBe(1);
  expect(production.canDismantle('refinery')).toBe(false);
  expect(await production.load()).toBe(true);
  expect(await production.transfer('refinery', 'iron', 1, 'withdraw')).toBe(true);
  expect(inventory.items[0].id).toBe('iron');
  expect(inventory.items[0].quantity).toBe(1);
  expect(production.canDismantle('refinery')).toBe(false);
  for (const id of ['silicon', 'aluminium']) {
    expect(await production.transfer('refinery', id, 1, 'withdraw')).toBe(true);
  }
  expect(production.canDismantle('refinery')).toBe(true);
});
it('rejects unavailable stock and full inventories without losing buffered output', async () => {
  const production = useProductionStore(),
    inventory = useInventoryStore();
  await production.load();
  expect(await production.transfer('b', 'regolith', 1, 'deposit')).toBe(false);
  await inventory.addItem('production-console', new Regolith(3));
  await production.transfer('b', 'regolith', 3, 'deposit');
  inventory.maxInventorySize = 0;
  expect(await production.transfer('b', 'regolith', 3, 'withdraw')).toBe(false);
  expect(production.data.units.b.stock.regolith).toBe(3);
});
it('recovers stranded rover cargo atomically and protects endpoints while cargo is in transit', async () => {
  const production = useProductionStore(),
    buildings = useBuildingStore();
  await production.load();
  buildings.placedBuildings.push({
    id: 'd',
    blueprintId: 'hauler_01',
    position: { x: 5, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'production-console',
  });
  await production.transact(({ production: data }) => {
    data.units.d = {
      stock: {},
      batches: 0,
      progress: 0,
      sourceId: 'b',
      destinationId: 'removed',
      itemId: 'iron',
      cargo: { itemId: 'iron', quantity: 4, remaining: 10 },
    };
    return '';
  });
  expect(production.canDismantle('b')).toBe(false);
  expect(await production.transfer('d', 'iron', 4, 'withdraw')).toBe(true);
  expect(useInventoryStore().items.find((item) => item.id === 'iron')?.quantity).toBe(4);
  expect(production.data.units.d.cargo).toBeUndefined();
  expect(production.canDismantle('d')).toBe(true);
});
it('keeps transfers locked until every queued production transaction finishes', async () => {
  const production = useProductionStore();
  await production.load();
  const first = production.transact(() => 'first');
  const second = production.transact(() => 'second');
  await first;
  expect(production.busy).toBe(true);
  await second;
  expect(production.busy).toBe(false);
});

it('protects active road stops, manual route and cargo until the vehicle exits the carriageway', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  await p.load();
  for (const [id, blueprintId] of [
    ['rig', 'hauler_01'],
    ['depot', 'storage_depot_01'],
  ])
    b.placedBuildings.push({ ...b.placedBuildings[0], id, blueprintId });
  expect(await p.configureRoute('rig', 'b', 'depot', 'iron')).toBe(true);
  await p.transact(({ production }) => {
    const point = { x: 0, y: 0, z: 0, lane: true as const };
    production.units.rig.motion = {
      version: 1,
      phase: 'to-source',
      position: point,
      heading: 0,
      odometer: 1,
      dockSeconds: 2,
      path: [point, { ...point, x: 4 }],
      waypoint: 1,
    };
    return '';
  });
  expect(p.canDismantle('depot')).toBe(false);
  expect(p.canDismantle('b')).toBe(false);
  expect(await p.setAutopilot('rig', true)).toBe(false);
  expect(p.message).toMatch(/road/);
  expect(await p.configureRoute('rig', 'depot', 'b', 'iron')).toBe(false);
  await p.transact(({ production }) => {
    production.units.rig.cargo = { itemId: 'iron', quantity: 2, remaining: 0 };
    return '';
  });
  expect(await p.transfer('rig', 'iron', 2, 'withdraw')).toBe(false);
  expect(p.data.units.rig.cargo?.quantity).toBe(2);
  await p.transact(({ production }) => {
    const truck = production.units.rig;
    if (truck.motion) truck.motion.waypoint = truck.motion.path.length;
    return '';
  });
  expect(await p.transfer('rig', 'iron', 2, 'withdraw')).toBe(true);
  expect(p.canDismantle('depot')).toBe(true);
  expect(await p.setAutopilot('rig', true)).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.units.rig.manualRoute?.destinationId).toBe('depot');
  expect(await p.setAutopilot('rig', false)).toBe(true);
  expect(p.data.units.rig.destinationId).toBe('depot');
});

it('transfers only the requested pack stack and rejects stale or oversized stack requests', async () => {
  const production = useProductionStore(), inventory = useInventoryStore();
  await production.load();
  await inventory.addItem('production-console', new Regolith(25));
  const first = inventory.items[0], second = inventory.items[1];
  expect(second).toBeTruthy();
  const original = inventory.items.map((item) => ({ id: item.stackId, quantity: item.quantity }));
  expect(await production.transfer('b', 'regolith', second.quantity + 1, 'deposit', undefined, second.stackId)).toBe(false);
  expect(inventory.items.map((item) => ({ id: item.stackId, quantity: item.quantity }))).toEqual(original);
  expect(await production.transfer('b', 'regolith', 1, 'deposit', undefined, second.stackId)).toBe(true);
  expect(inventory.items.find((item) => item.stackId === first.stackId)?.quantity).toBe(first.quantity);
  expect(inventory.items.find((item) => item.stackId === second.stackId)?.quantity).toBe(second.quantity - 1);
  expect(production.data.units.b.stock.regolith).toBe(1);
});

it('restores a repeating processor, consumes every batch and stops without deleting its stock', async () => {
  const production = useProductionStore(),
    inventory = useInventoryStore();
  await production.load();
  expect(await production.configureProcessor('b', 'craft_wire', 'continuous')).toBe(true);
  await inventory.addItem('production-console', new Iron(7));
  expect(await production.transfer('b', 'iron', 4, 'deposit')).toBe(true);
  for (let i = 0; i < 20; i++) await production.tick();
  expect(await production.load()).toBe(true);
  expect(production.data.units.b.repeatRecipe).toBe('craft_wire');
  expect(production.data.units.b.continuous).toBeUndefined();
  for (let i = 0; i < 50; i++) await production.tick();
  expect(production.data.units.b.stock.wire).toBe(6);
  expect(production.data.units.b.batches).toBe(1);
  expect(await production.configureProcessor('b', 'craft_wire', 0)).toBe(true);
  expect(await production.transfer('b', 'iron', 3, 'deposit')).toBe(true);
  for (let i = 0; i < 25; i++) await production.tick();
  expect(production.data.units.b.continuous).toBeUndefined();
  expect(production.data.units.b.stock).toMatchObject({ wire: 6, iron: 3 });
});


it('migrates a saved repeat, finishes its batch, runs queued work and stops repeat safely', async () => {
  const production = useProductionStore(), inventory = useInventoryStore();
  await production.load();
  await inventory.addItem('production-console', new Iron(8));
  expect(await production.transfer('b', 'iron', 8, 'deposit')).toBe(true);
  expect(await production.transact(({ production: state }) => {
    Object.assign(state.units.b, { recipeId: 'craft_wire', batches: 1, progress: 5, continuous: true });
    return '';
  })).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.b).toMatchObject({ recipeId: 'craft_wire', repeatRecipe: 'craft_wire', automatic: true, batches: 1, progress: 5 });
  expect(production.data.units.b.continuous).toBeUndefined();
  expect(await production.configureProcessor('b', 'craft_wire', 1, 'append')).toBe(true);
  expect(await production.load()).toBe(true);
  for (let i = 0; i < 40; i++) await production.tick();
  expect(production.data.completed.craft_wire).toBe(2);
  expect(production.data.units.b.progress).toBe(5);
  expect(await production.setRepeatRecipe('b')).toBe(true);
  expect(await production.load()).toBe(true);
  for (let i = 0; i < 40; i++) await production.tick();
  expect(production.data.completed.craft_wire).toBe(3);
  expect(production.data.units.b.stock).toMatchObject({ iron: 2, wire: 9 });
  expect(production.data.units.b.repeatRecipe).toBeUndefined();
  expect(production.data.units.b.continuous).toBeUndefined();
  expect(await production.load()).toBe(true);
});

it('restores a stopped legacy continuous order without discarding its stock', async () => {
  const production = useProductionStore();
  await production.load();
  expect(await production.transact(({ production: state }) => {
    state.units.b = { stock: { iron: 2 }, recipeId: 'craft_wire', batches: 0, progress: 0, continuous: true };
    return '';
  })).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.b.stock.iron).toBe(2);
  expect(production.data.units.b.continuous).toBeUndefined();
});


it('preserves an existing repeat selection when migrating a different legacy running batch', async () => {
  const production = useProductionStore();
  await production.load();
  expect(await production.transact(({ production: state }) => {
    state.units.b = {
      stock: { iron: 4 }, recipeId: 'craft_wire', batches: 1, progress: 7,
      continuous: true, repeatRecipe: 'craft_silicon_wafer',
    };
    return '';
  })).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.b).toMatchObject({
    recipeId: 'craft_wire', repeatRecipe: 'craft_silicon_wafer', progress: 7, automatic: true,
  });
  expect(production.data.units.b.continuous).toBeUndefined();
  expect(await production.configureProcessor('b', 'craft_wire', 2)).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.b).toMatchObject({ recipeId: 'craft_wire', batches: 2, progress: 0 });
  expect(production.data.units.b.repeatRecipe).toBeUndefined();
});

it('commits a sloped quarry order and its required machine enablement together', async () => {
  const base = { x: 0, y: 0, z: 0 };
  const plan: QuarryPlan = {
    version: 1,
    id: 'test-quarry',
    frame: 'raster',
    base,
    surfaceY: 0,
    yaw: 0,
    stageDepth: 6,
    registration: registerPoint('test', base, 'raster', 0),
    opening: [
      { x: -7, z: 3 },
      { x: 7, z: 3 },
      { x: 7, z: 23 },
      { x: -7, z: 23 },
    ],
  };
  const production = useProductionStore();
  const colony = useColonyStore();
  useBuildingStore().placedBuildings[0].blueprintId = 'excavator_01';
  await production.load();
  expect(
    await colony.edit((d) => {
      d.disabled.b = true;
    })
  ).toBe(true);
  const quota = failRecord();
  try {
    expect(await production.configureQuarry('b', plan)).toBe(false);
  } finally {
    quota.mockRestore();
  }
  expect(colony.data.disabled.b).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.b?.quarryPlan).toBeUndefined();
  expect(await production.configureQuarry('b', plan)).toBe(true);
  expect(colony.data.disabled.b).toBeUndefined();
  expect(await production.load()).toBe(true);
  expect(production.data.units.b.quarryPlan).toEqual(plan);
  expect(await colony.edit((d) => !d.disabled.b)).toBe(true);
});

it('keeps a manual cut in flight while the terrain worker prepares, then acknowledges once', async () => {
  const { operator } = await import('@/models/machines/ToolControl');
  const production = useProductionStore();
  await production.load();
  useBuildingStore().placedBuildings[0].blueprintId = 'excavator_01';
  useBuildingStore().placedBuildings.push({ ...useBuildingStore().placedBuildings[0], id: 'wind', blueprintId: 'wind_turbine_01', position: { x: 12, y: 0, z: 12 } });
  const shot = { tool: 'bucket' as const, heading: 180, reach: 5, pitch: 30 };
  operator.value = { id: 'b', tool: 'bucket', shot };
  let calls = 0;
  try {
    const navigation = () => ({ engineOrigin: { x: 0, z: 0 }, ground: { obstacles: [], sample: () => 0 }, operate: () => { calls++; return calls === 1 ? { pending: true, status: 'Preparing terrain' } : { credited: true, status: 'One committed cut' }; } });
    for (let i = 0; i < 5; i++) await production.tick(navigation);
    expect(operator.value?.shot).toEqual(shot);
    expect(production.data.units.b.progress).toBe(5);
    expect(production.data.units.b.stock.regolith).toBeUndefined();
    await production.tick(navigation);
    expect(operator.value?.shot).toBeUndefined();
    expect(operator.value?.tool).toBe('bucket');
    expect(production.data.units.b.stock.regolith).toBe(1);
    await production.tick(navigation);
    expect(calls).toBe(2);
    expect(production.data.units.b.stock.regolith).toBe(1);
  } finally { operator.value = undefined; }
});
