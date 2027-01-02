import { gameSaves } from '@/services/GameSaves';
import { freshStorage } from '../persistence/gameStorage';
import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { seedSites } from '@/tests/persistence/gameStorage';
import { checkCredit } from '@/models/machines/ConstructionHistory';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Quaternion, Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { startColonyExperience } from '@/services/ColonyExperience';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { newProduction, productionItem, unitFor } from '@/models/machines/Production';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { moveIssue, movesExcavatorHome, settleSurveys } from '@/models/machines/Relocation';
import { CONSTRUCTION_PAYMENTS_KEY } from '@/models/machines/ConstructionPayment';

freshStorage();
const { survey } = vi.hoisted(() => ({ survey: vi.fn(() => '') }));
vi.mock('@/services/BuildingPlacementService', () => ({ historyPlacementIssue: survey }));
const player = 'history-player';
const position = new Vector3(0, 0, 5);
const turn = Quaternion.Identity();
const flat = { regolithNeeded: 0, regolithYield: 0 };
const total = () => useBuildingStore().getResourceCount('Regolith');
const add = (quantity: number) =>
  useInventoryStore().addItem(player, productionItem('regolith', quantity));
async function init() {
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useProductionStore().load();
  await useBuildingStore().initializeBuildingStore();
}
beforeEach(async () => {
  localStorage.clear();
  survey.mockReturnValue('');
  await init();
  const inv = await openDB('game-inventory');
  await inv.clear('player-inventories');
  inv.close();
  const buildings = await openDB('game-buildings');
  await buildings.clear('placed-structures');
  buildings.close();
  await init();
});
afterEach(() => vi.restoreAllMocks());
function begin(move?: { id: string; planned: boolean }) {
  const b = useBuildingStore();
  b.worldBuild = { focusId: '', moving: move };
  b.selectBlueprintToBuild('replicator_01');
  b.setPlacementStatus(true);
  return b;
}
async function build() {
  const b = begin();
  expect(await b.confirmPlacement(position, turn, flat)).toBe(true);
  return b.placedBuildings[b.placedBuildings.length - 1];
}
test('one ID, one debit per move or build, undo twice and redo twice with exact durable balances', async () => {
  await add(10);
  const b = useBuildingStore();
  const { id } = await build();
  const move = { id, planned: false };
  begin(move);
  expect(await b.confirmPlacement(position, turn, flat)).toBe(false);
  expect(total()).toBe(7);
  expect(await b.confirmPlacement(new Vector3(7, 0, 0), turn, flat)).toBe(true);
  expect(b.undoLabel).toMatch(/^Undo move/);
  expect(total()).toBe(6);
  expect(
    (await Promise.all([b.undoConstruction(), b.undoConstruction()])).filter(Boolean)
  ).toHaveLength(1);
  expect(b.placedBuildings[0].position.z).toBe(5);
  expect(total()).toBe(7);
  expect(await b.undoConstruction()).toEqual({ id, removed: true, planned: false });
  expect(total()).toBe(10);
  expect(b.placedBuildings).toHaveLength(0);
  expect(b.redoLabel).toMatch(/^Redo build/);
  expect(await b.redoConstruction()).toMatchObject({ id });
  expect(total()).toBe(7);
  expect(await b.redoConstruction()).toMatchObject({ id });
  expect(total()).toBe(6);
  await init();
  expect(total()).toBe(6);
  expect(useBuildingStore().placedBuildings).toMatchObject([{ id, position: { x: 7 } }]);
  expect(useBuildingStore().undoLabel).toBe('');
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});
test('moving preserves a waiting goal and undo cannot delete its machine until stopped', async () => {
  await add(4);
  const b = useBuildingStore(),
    p = useProductionStore();
  const { id } = await build();
  expect(await p.setProductionGoal(id, 'craft_silicon_wafer')).toBe(true);
  begin({ id, planned: false });
  expect(await b.confirmPlacement(new Vector3(7, 0, 0), turn, flat)).toBe(true);
  expect(p.data.units[id].goal?.remaining).toBe(1);
  expect(await b.undoConstruction()).toMatchObject({ id, removed: false });
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/Stop the Replicator goal/);
  expect(p.data.units[id].goal?.remaining).toBe(1);
  expect(total()).toBe(1);
  expect(await p.setProductionGoal(id)).toBe(true);
  expect(await b.undoConstruction()).toMatchObject({ id, removed: true });
  expect(total()).toBe(4);
});
test('stock, unsafe ground and payment failure protect history and a new successful edit invalidates redo', async () => {
  await add(3);
  const b = useBuildingStore(),
    p = useProductionStore();
  const { id } = await build();
  await p.transact(({ production }) => {
    unitFor(production, id).stock.iron = 1;
    return '';
  });
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/Unload/);
  expect(total()).toBe(0);
  await p.transact(({ production }) => {
    delete unitFor(production, id).stock.iron;
    return '';
  });
  expect(await b.undoConstruction()).toBeTruthy();
  survey.mockReturnValue('Occupied.');
  expect(await b.redoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/Occupied/);
  expect(total()).toBe(3);
  survey.mockReturnValue('');
  await p.transact((d) => {
    d.items = [];
    return '';
  });
  expect(await b.redoConstruction()).toBeNull();
  expect(b.placedBuildings).toHaveLength(0);
  expect(b.redoLabel).toBeTruthy();
  await add(3);
  await build();
  expect(b.redoLabel).toBe('');
});
test('depot and pack get only their own debits back and redo uses the original sources', async () => {
  const b = useBuildingStore(),
    p = useProductionStore();
  b.placedBuildings.push({
    id: 'zone',
    blueprintId: 'storage_depot_01',
    placedByPlayerId: player,
    position: { x: 16, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  });
  await seedSites(b.placedBuildings);
  await add(1);
  await p.transact(({ production }) => {
    unitFor(production, 'zone').stock.regolith = 6;
    return '';
  });
  await build();
  await add(4);
  expect(await b.undoConstruction()).toBeTruthy();
  expect([total(), p.data.units.zone.stock.regolith]).toEqual([5, 6]);
  expect(await b.redoConstruction()).toBeTruthy();
  expect([total(), p.data.units.zone.stock.regolith]).toEqual([4, 4]);
});
test('a kit build refunds and reuses the same kit', async () => {
  const b = useBuildingStore(),
    inv = useInventoryStore();
  await inv.addItem(player, inv.createItemFromId('replicator_kit', 1)!);
  const stack = inv.items[0].stackId;
  expect(b.startPlacementFromInventory(stack, 'replicator_01')).toBe(true);
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(position, turn, flat)).toBe(true);
  expect(inv.items).toHaveLength(0);
  expect(await b.undoConstruction()).toBeTruthy();
  expect(inv.items).toMatchObject([{ stackId: stack, quantity: 1 }]);
  expect(await b.redoConstruction()).toBeTruthy();
  expect(inv.items).toHaveLength(0);
});
test('redo accepts an equivalent kit refunded to a free slot, preserving the new occupant', async () => {
  const b = useBuildingStore(),
    inv = useInventoryStore();
  await inv.addItem(player, inv.createItemFromId('replicator_kit', 1)!);
  const stack = inv.items[0].stackId;
  expect(b.startPlacementFromInventory(stack, 'replicator_01')).toBe(true);
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(position, turn, flat)).toBe(true);
  await add(1);
  expect(await b.undoConstruction()).toBeTruthy();
  const kit = inv.items.find((i) => i.id === 'replicator_kit')!;
  expect(kit.stackId).not.toBe(stack);
  const p = useProductionStore();
  await p.transact(({ items }) => {
    items.find((i) => i.stackId === kit.stackId)!.lineage = {
      generation: 1,
      hue: 90,
      lobes: 2,
      vigor: 1,
    };
    return 'Different lineage';
  });
  expect(await b.redoConstruction()).toBeFalsy();
  expect(inv.items.find((i) => i.stackId === kit.stackId)?.quantity).toBe(1);
  await p.transact(({ items }) => {
    delete items.find((i) => i.stackId === kit.stackId)!.lineage;
    return 'Equivalent kit';
  });
  expect(await b.redoConstruction()).toBeTruthy();
  expect(inv.items).toMatchObject([{ id: 'regolith', quantity: 1 }]);
});
test('plan history preserves ID, blocks new deliveries, and restores a moved blueprint', async () => {
  await add(2);
  const b = begin(),
    p = useProductionStore();
  const id = (await b.confirmWorksite(position, turn, 0))!;
  expect(id).toBeTruthy();
  expect(await b.undoConstruction()).toMatchObject({ id, planned: true, removed: true });
  expect(p.data.worksites?.[id]).toBeUndefined();
  expect(await b.redoConstruction()).toMatchObject({ id });
  begin({ id, planned: true });
  expect(await b.confirmPlacement(new Vector3(6, 0, 0), turn, flat)).toBe(true);
  expect(total()).toBe(1);
  expect(await b.undoConstruction()).toMatchObject({ id });
  expect(total()).toBe(2);
  expect(p.data.worksites![id].building.position.z).toBe(5);
  expect(await b.redoConstruction()).toMatchObject({ id });
  expect(total()).toBe(1);
  expect(await p.deliverWorksite(id)).toBe(true);
  expect(await b.undoConstruction()).toBeNull();
  expect(total()).toBe(0);
  expect(p.data.worksites![id].delivered.regolith).toBe(1);
});
test('a failed building deletion grants no credit, leaves history available and closes its journal', async () => {
  await add(3);
  await build();
  const b = useBuildingStore();
  const del = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange
  ) {
    if (this.name === 'placed-structures') throw Error('disk full');
    return del.call(this, key);
  });
  expect(await b.undoConstruction()).toBeNull();
  expect(total()).toBe(0);
  expect(b.undoLabel).toBeTruthy();
  expect(b.placedBuildings).toHaveLength(1);
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});
test.each([true, false])(
  'interrupted inverse credits once only after durable removal (%s)',
  async (removed) => {
    await add(3);
    const { id } = await build();
    const key = 'undo-build:operation:' + id;
    const inv = await openDB('game-inventory');
    const receipt = {
      id: key,
      buildingId: key,
      playerId: player,
      ...useBuildingStore().undoStack[0].debits,
    };
    await inv.put(
      'player-inventories',
      JSON.parse(JSON.stringify({ [key]: receipt })),
      CONSTRUCTION_PAYMENTS_KEY
    );
    inv.close();
    if (removed) {
      const db = await openDB('game-buildings');
      await db.delete('placed-structures', id);
      db.close();
    }
    await init();
    await init();
    expect(total()).toBe(removed ? 3 : 0);
    expect(await useInventoryStore().readConstructionPayments()).toEqual({});
  }
);

test('move, undo, redo and rebuilding with a refund preserve earned experience without minting more', async () => {
  const stop = startColonyExperience();
  const b = useBuildingStore();
  const colony = useColonyStore();
  await add(10);
  const { id } = await build();
  await gameSaves().flush();
  expect(colony.data.xp).toBe(2);
  begin({ id, planned: false });
  expect(await b.confirmPlacement(new Vector3(7, 0, 0), turn, flat)).toBe(true);
  expect(await b.undoConstruction()).toBeTruthy();
  expect(await b.undoConstruction()).toBeTruthy();
  expect(await b.redoConstruction()).toBeTruthy();
  expect(await b.undoConstruction()).toBeTruthy();
  await build();
  await gameSaves().flush();
  expect(colony.data.xp).toBe(2);
  await build();
  await gameSaves().flush();
  expect(colony.data.xp).toBe(4);
  stop();
});

test('cancelling a plan retires its entry and rejects a second refund', async () => {
  await add(2);
  const b = begin(),
    p = useProductionStore();
  const id = (await b.confirmWorksite(position, turn, 0))!;
  expect(await p.deliverWorksite(id)).toBe(true);
  expect(await p.cancelWorksite(id)).toBe(true);
  expect(b.undoLabel).toBe('');
  expect(await b.undoConstruction()).toBeNull();
  expect(total()).toBe(2);
});

test('a connected, stocked machine preserves its line and cargo through Move and Undo', async () => {
  await add(5);
  const b = useBuildingStore(),
    p = useProductionStore();
  const { id } = await build();
  b.placedBuildings.push({
    id: 'feed',
    blueprintId: 'storage_depot_01',
    placedByPlayerId: player,
    position: { x: 10, y: 0, z: 5 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  });
  await seedSites(b.placedBuildings.filter((site) => site.id === 'feed'));
  expect(
    await p.transact(({ production }) => {
      unitFor(production, id).stock.iron = 1;
      production.lines = [
        {
          id: 'belt',
          from: 'feed',
          to: id,
          kind: 'belt',
          bends: [],
          item: 'iron',
          reserve: 0,
          fast: false,
          sections: 2,
          paused: false,
          progress: 0,
        },
      ];
      return '';
    })
  ).toBe(true);
  begin({ id, planned: false });
  expect(await b.confirmPlacement(new Vector3(-9, 0, 5), turn, flat)).toBe(false);
  expect(b.placementError).toMatch(/closer/);
  expect(total()).toBe(2);
  expect(await b.confirmPlacement(new Vector3(1, 0, 0), turn, flat)).toBe(true);
  expect(total()).toBe(1);
  expect(await b.undoConstruction()).toMatchObject({ id });
  expect(total()).toBe(2);
  expect(p.data.lines).toMatchObject([{ id: 'belt', to: id, sections: 2 }]);
  expect(p.data.units[id].stock.iron).toBe(1);
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/Disconnect/);
  await init();
  expect(useProductionStore().data.units[id].stock.iron).toBe(1);
  expect(useProductionStore().data.lines).toMatchObject([{ id: 'belt', to: id }]);
});

test('a higher tier replacement earns only the additional construction XP', async () => {
  const stop = startColonyExperience();
  const colony = useColonyStore();
  const b = useBuildingStore();
  await add(3);
  await build();
  expect(await b.undoConstruction()).toBeTruthy();
  await gameSaves().flush();
  expect(colony.data.xp).toBe(2);
  const inv = useInventoryStore();
  for (const [item, n] of Object.entries({ iron: 6, silicon: 3, wire: 4, power_core: 1 }))
    await inv.addItem(player, productionItem(item, n));
  b.selectBlueprintToBuild('moxie_01');
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(position, turn, flat)).toBe(true);
  await gameSaves().flush();
  expect(colony.data.xp).toBe(4);
  expect(await b.undoConstruction()).toBeTruthy();
  expect(await b.redoConstruction()).toBeTruthy();
  await gameSaves().flush();
  expect(colony.data.xp).toBe(4);
  expect(colony.data.deliveryRecords['refunded-build-xp']).toBeUndefined();
  stop();
});
test('earlier build credits carry through reload and offset only the refunded XP', async () => {
  const colony = useColonyStore();
  expect(await colony.edit(d=>{ d.xp=2; d.deliveryRecords['refunded-build']=1; })).toBe(true);
  await init();
  const stop = startColonyExperience();
  await add(6);
  await build();
  await gameSaves().flush();
  expect(useColonyStore().data.xp).toBe(2);
  expect(useColonyStore().data.deliveryRecords['refunded-build']).toBeUndefined();
  await build();
  await gameSaves().flush();
  expect(useColonyStore().data.xp).toBe(4);
  stop();
});

test('stale build history cannot refund a structure after its upgrade or furnishing state changes', async () => {
  await add(3);
  const b = useBuildingStore();
  const building = await build();
  building.upgradeLevel = 1;
  building.upgradeReceipt = 'upgrade:paid:' + building.id;
  const db = await openDB('game-buildings');
  await db.put('placed-structures', JSON.parse(JSON.stringify(building)));
  db.close();
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placedBuildings).toHaveLength(1);
  expect(total()).toBe(0);
  expect(b.placementError).toMatch(/changed/i);
});

const rig = {
  id: 'rig:1',
  blueprintId: 'excavator_01',
  placedByPlayerId: player,
  position: { x: 0, y: 0, z: 5 },
  globalPosition: { x: 0, y: 0, z: 5 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};

function quarry(id: string, base = rig.globalPosition) {
  return {
    id,
    version: 1 as const,
    frame: 'raster' as const,
    base,
    surfaceY: 0,
    registration: registerPoint(id, base, 'raster', 0),
    yaw: 0,
    stageDepth: 6,
    opening: [
      { x: -7, z: 3 },
      { x: 7, z: 3 },
      { x: 7, z: 36 },
      { x: -7, z: 36 },
    ].map(({ x, z }) => ({ x: x + base.x, z: z + base.z })),
    mine: { version: 1 as const, pattern: 'spiral' as const, depth: 60 },
  };
}

test('moving Terr-C releases only the old work order through undo, redo and reload', async () => {
  const { id } = rig;
  const b = useBuildingStore(),
    p = useProductionStore();
  await add(3);
  await seedSites([rig]);
  b.placedBuildings.push(structuredClone(rig));
  const cuts = newExcavation();
  cuts.autoOrdinal.old = 2;
  cuts.removedVolume = 4;
  cuts.patches.pit = {
    key: 'pit',
    registration: registerPoint('pit', { x: 0, y: 0, z: 12 }, 'raster', 0),
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 2,
    origin: { x: -4, y: -10, z: 8 },
    width: 8,
    depth: 8,
    nx: 2,
    nz: 2,
    heights: [0, 0, 0, 0],
    cuts: [{ id: 'scoop', center: { x: 0, y: -1, z: 12 }, radius: 1 }],
  };
  expect(await p.configureQuarry(id, quarry('first')), p.message).toBe(true);
  expect(
    await p.transact(({ production }) => {
      production.excavation = structuredClone(cuts);
      production.groundSpent.old = 1;
      Object.assign(unitFor(production, id), {
        stock: { regolith: 1 },
        progress: 3,
        excavationResourceKey: 'old',
        excavationWorkKey: 'old',
      });
      return '';
    }),
    p.message
  ).toBe(true);
  b.worldBuild = { focusId: '', moving: { id, planned: false } };
  b.selectBlueprintToBuild(rig.blueprintId);
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(new Vector3(7, 0, 5), turn, flat), b.placementError ?? '').toBe(
    true
  );
  function checkReleased() {
    const state = useProductionStore().data;
    const unit = state.units[id];
    expect(unit.quarryPlan).toBeUndefined();
    expect(unit.mine).toBeUndefined();
    expect(unit.excavationPlan).toBeUndefined();
    expect(unit.excavationResourceKey).toBeUndefined();
    expect(unit.excavationWorkKey).toBeUndefined();
    expect(unit.progress).toBe(0);
    expect(unit.stock.regolith).toBe(1);
    expect(state.excavation).toEqual(cuts);
    expect(state.groundSpent.old).toBe(1);
  }
  checkReleased();
  expect(await b.undoConstruction()).toMatchObject({ id });
  checkReleased();
  expect(await b.redoConstruction()).toMatchObject({ id });
  checkReleased();
  await init();
  checkReleased();
});

test('turning, interrupted receipt recovery and deployed equipment protect current mine plans', () => {
  const state = newProduction(),
    unit = unitFor(state, rig.id);
  unit.quarryPlan = quarry('new');
  expect(movesExcavatorHome(rig, { ...rig, position: { x: 1, y: 0, z: 5 } })).toBe(false);
  const id = 'move:paid:' + rig.id;
  const receipt = { id, buildingId: id, playerId: player, personal: [], storage: [] };
  settleSurveys(state, { ...receipt, quarryPlanId: 'old' });
  expect(unit.quarryPlan?.id).toBe('new');
  const issue = () => moveIssue(state, [rig], { id: rig.id, planned: false }, { x: 0, z: 0 });
  unit.mine = {
    enabled: false,
    frontier: 0,
    lift: { built: 0, sections: 15, assembly: 0, parcels: [] },
  };
  expect(issue()).toMatch(/lift/i);
  delete unit.mine.lift;
  const work = { x: 0, y: 0, z: 8 };
  unit.terrC = {
    position: work,
    work,
    trail: [rig.position, work],
    cursor: 1,
    phase: 'working',
    yaw: 0,
  };
  expect(issue()).toMatch(/home/i);
  delete unit.terrC;
  expect(issue()).toBe('');
  settleSurveys(state, { ...receipt, quarryPlanId: 'new' });
  expect(unit.quarryPlan).toBeUndefined();
});

test('undoing an excavator move cannot orphan a successor paid by another session', async () => {
  await add(3);
  const b = useBuildingStore();
  const source = {
    id: 'quarry-history-source', blueprintId: 'excavator_01', placedByPlayerId: player,
    position: { x: 0, y: 0, z: 5 }, globalPosition: { x: 0, y: 0, z: 5 },
    rotation: { x: 0, y: 0, z: 0, w: 1 }, paidMaterials: { Iron: 3, Wire: 2, Regolith: 2 },
  };
  const db = await openDB('game-buildings');
  await db.put('placed-structures', source);
  b.placedBuildings.push(source);
  b.worldBuild = { focusId: '', moving: { id: source.id, planned: false } };
  b.selectBlueprintToBuild('excavator_01');
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(new Vector3(7, 0, 0), turn, flat), b.placementError ?? '').toBe(true);
  const moved = JSON.parse(JSON.stringify(b.placedBuildings.find((site) => site.id === source.id)));
  const successor = { ...source, id: 'paid-quarry-successor', replacesQuarryId: source.id,
    position: { x: 20, y: 0, z: 0 }, globalPosition: { x: 20, y: 0, z: 0 } };
  await db.put('placed-structures', successor); // Another session's already-paid deployment.
  const beforeStock = total();
  await useProductionStore().transact(({ production }) => {
    unitFor(production, source.id).stock = { regolith: 5 };
    return '';
  });
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/quarry handoff/i);
  expect(total()).toBe(beforeStock);
  expect(useProductionStore().data.units[source.id].stock).toEqual({ regolith: 5 });
  expect(await db.get('placed-structures', source.id)).toEqual(moved);
  expect(await db.get('placed-structures', successor.id)).toEqual(successor);
  expect(b.undoLabel).toMatch(/^Undo move/);
  db.close();
});

test('undo preflight reads only the affected stock and leaves the live draft untouched', () => {
  const production = newProduction();
  const depot = unitFor(production, 'depot');
  depot.stock.regolith = 4;
  Object.defineProperty(production.units, 'unrelated', {
    enumerable: true,
    get() {
      throw Error('Unrelated unit traversed');
    },
  });
  const receipt = {
    id: 'receipt',
    playerId: player,
    buildingId: 'building',
    personal: [],
    storage: [{ source: 'depot', itemId: 'regolith', quantity: 2 }],
  };
  const preview = () =>
    checkCredit({ production, items: [], colony: new ColonyDraft(initial()), polarSpent: {} }, receipt, new Set(['depot']), 10);
  preview();
  expect(depot.stock.regolith).toBe(4);
  depot.stock.regolith = 100000;
  expect(preview).toThrow(/make room/);
  expect(depot.stock.regolith).toBe(100000);
});

test('verified conveyor move, undo and redo keep the same load, edit credit and receipt across a crash', async () => {
  const { worldPosition } = await import('@/models/machines/Spatial');
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  try {
    await add(9);
    const b = useBuildingStore(),
      p = useProductionStore();
    const { id } = await build();
    const origin = WorldManager.getSpatialOrigin();
    await p.transact(({ production }) => {
      const base = {
        kind: 'belt' as const,
        fromPort: 'buffer',
        toPort: 'buffer',
        item: 'iron',
        auto: true,
        reserve: 0,
        fast: false,
        paused: false,
        sections: 1,
        progress: 0,
        bends: [],
        surveyLength: 8,
      };
      production.conveyorJunctions = [
        { id: 'j', globalPosition: worldPosition({ position: { x: 8, y: 0.29, z: 5 } }, origin) },
      ];
      production.lines = [
        { ...base, id: 'first', from: id, to: 'j', progress: 2, paidSections: 1 },
        { ...base, id: 'last', from: 'j', to: 'depot' },
      ];
      production.conveyorParcels = [
        {
          from: id,
          to: 'depot',
          item: 'iron',
          auto: true,
          path: ['first', 'last'],
          leg: 0,
          progress: 0.5,
        },
      ];
      return '';
    });
    b.placedBuildings.push({
      ...b.placedBuildings[0],
      id: 'depot',
      blueprintId: 'storage_depot_01',
      position: { x: 16, y: 0, z: 5 },
      globalPosition: undefined,
    });
    const move = { id, planned: false };
    const check = (length: number) => {
      expect(p.data.lines?.[0].surveyLength).toBeCloseTo(length);
      expect(p.data.lines?.[0]).toMatchObject({
        id: 'first',
        from: id,
        to: 'j',
        paidSections: 1,
        progress: 2,
      });
      expect(p.data.conveyorParcels).toMatchObject([
        { progress: 0.5, leg: 0, from: id, item: 'iron' },
      ]);
    };
    begin(move);
    expect(await b.confirmPlacement(new Vector3(-2, 0, 5), turn, flat)).toBe(false);
    expect(await b.confirmPlacement(new Vector3(6, 3, 5), turn, flat)).toBe(false);
    b.cancelPlacement();
    check(8);
    expect(total()).toBe(6);
    begin(move);
    expect(await b.confirmPlacement(new Vector3(1, 0, 5), turn, flat), b.placementError ?? '').toBe(
      true
    );
    check(7);
    expect(await b.undoConstruction()).toMatchObject({ id });
    check(8);
    expect(await b.redoConstruction()).toMatchObject({ id });
    check(7);
    expect(total()).toBe(5);
    // Recreate the interruption immediately after a successful pose write.
    const key = b.placedBuildings[0].moveReceipt;
    if (!key || !p.data.lines) throw Error('Missing move receipt');
    const surveys = {};
    const old = { ...p.data, lines: p.data.lines.map((l) => ({ ...l, surveyLength: 8 })) };
    expect(
      moveIssue(old, b.placedBuildings, move, origin, { x: 1, y: 0, z: 5 }, turn, surveys)
    ).toBe('');
    const receipt = {
      id: key,
      buildingId: key,
      playerId: player,
      personal: [],
      storage: [],
      surveys,
    };
    await p.transact(({ production }) => {
      if (!production.lines) throw Error('Lost attached line');
      production.lines[0].surveyLength = 8;
      return '';
    });
    const inv = await openDB('game-inventory');
    await inv.put('player-inventories', { [key]: receipt }, CONSTRUCTION_PAYMENTS_KEY);
    inv.close();
    await init();
    await init();
    const restored = useProductionStore().data;
    if (!restored.lines) throw Error('Lost attached line');
    expect(restored.lines[0].surveyLength).toBeCloseTo(7);
    expect(restored.lines[0].paidSections).toBe(1);
    expect(restored.conveyorParcels).toMatchObject([{ progress: 0.5, leg: 0, from: id }]);
    expect(total()).toBe(5);
    expect(await useInventoryStore().readConstructionPayments()).toEqual({});
    expect(useBuildingStore().undoLabel).toBe('');
    const newer = restored.lines[0];
    newer.surveyLength = 8;
    newer.bends = [{ x: 4, y: 1, z: 0 }];
    settleSurveys(restored, receipt);
    expect(newer.surveyLength).toBe(8);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('durably raises a structure in place, charges its displayed earthworks once and rejects an unchanged retry', async () => {
  await add(30);
  const source=await build();
  const before={...source.position}, target=new Vector3(before.x,before.y+0.3,before.z);
  const b=begin({id:source.id,planned:false}), funds=total(), flattenTerrain=vi.fn();
  expect(await b.confirmPlacement(target,turn,{regolithNeeded:2,regolithYield:0,flattenTerrain}),b.placementError??'').toBe(true);
  expect(total()).toBe(funds-3);
  expect(flattenTerrain).toHaveBeenCalledOnce();
  await b.initializeBuildingStore();
  expect(b.placedBuildings.find(s=>s.id===source.id)?.position).toEqual({x:before.x,y:before.y+0.3,z:before.z});
  begin({id:source.id,planned:false});
  expect(await b.confirmPlacement(target,turn,flat)).toBe(false);
  expect(total()).toBe(funds-3);
});

for (const action of ['undo', 'redo'] as const)
  test(action + ' cannot silently cancel a newer Terr-C order', async () => {
    const { id } = rig;
    const b = useBuildingStore(),
      p = useProductionStore();
    await add(3);
    await seedSites([rig]);
    b.placedBuildings.push(structuredClone(rig));
    b.worldBuild = { focusId: '', moving: { id, planned: false } };
    b.selectBlueprintToBuild(rig.blueprintId);
    b.setPlacementStatus(true);
    expect(await b.confirmPlacement(new Vector3(7, 0, 5), turn, flat)).toBe(true);
    if (action === 'redo') expect(await b.undoConstruction()).toMatchObject({ id });
    const base = { x: action === 'redo' ? 0 : 7, y: 0, z: 5 };
    expect(await p.configureQuarry(id, quarry('new', base))).toBe(true);
    const balance = total();
    expect(await (action === 'redo' ? b.redoConstruction() : b.undoConstruction())).toBeNull();
    expect(b.placementError).toMatch(/Quarry assigned.*Move/);
    expect(p.data.units[id].quarryPlan?.id).toBe('new');
    expect(total()).toBe(balance);
    expect(b.placedBuildings[0].position.x).toBe(base.x);
  });
