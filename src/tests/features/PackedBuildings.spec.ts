import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import WorldManager from '@/models/terrain/WorldManager';
import { POWERPACK } from '@/models/machines/Powerpack';
import { emptyBays } from '@/models/machines/FactoryBays';
import { payConstructionMaterials } from '@/models/machines/MaterialAccess';
import { productionItem, restoreProduction, unitFor } from '@/models/machines/Production';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import RecoveryActions from '@/views/gui/RecoveryActions.vue';
import RecoveryPanel from '@/views/gui/RecoveryPanel.vue';
import { restoreResidents } from '@/services/Residents';

const owner = 'carrier';
const id = 'truck';
const key = 'building:' + id;
const price = { Iron: 4, Wire: 2, 'Power Core': 1 };
const site = (blueprintId: string, siteId = id): PlacedBuildingData => ({
  id: siteId,
  blueprintId,
  anchorVersion: 2,
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 100, y: 0, z: 200 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: owner,
  paidMaterials: { ...price },
});
const here = new Vector3(100, 0, 200);
const destination = new Vector3(20, 1, 0);
const place = () => useBuildingStore().confirmPlacement(destination, Quaternion.Identity());

async function reload() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(owner);
  await useInventoryStore().initializeInventory(owner);
  await useBuildingStore().initializeBuildingStore();
  expect(await useProductionStore().load()).toBe(true);
}
async function save(...buildings: PlacedBuildingData[]) {
  // Fixtures intentionally reuse an ID for different blueprints and paid bills.
  // Seed independent records directly instead of overwriting durable receipts.
  const db = await openDB('game-buildings');
  const tx = db.transaction('placed-structures', 'readwrite');
  for (const building of buildings) await tx.store.put(building);
  await tx.done;
  db.close();
  useBuildingStore().placedBuildings = buildings;
}
beforeEach(async () => {
  localStorage.clear();
  WorldManager.setGlobalPlayerPosition(here.clone(), 'raster');
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(owner);
  await useInventoryStore().initializeInventory(owner);
  const inventory = await openDB('game-inventory');
  await inventory.clear('player-inventories');
  inventory.close();
  await useBuildingStore().initializeBuildingStore();
  const buildings = await openDB('game-buildings');
  await buildings.clear('placed-structures');
  buildings.close();
  await reload();
  await save(site('hauler_01'));
});
afterEach(() => {
  pilotedExcavator.value = null;
  vi.restoreAllMocks();
});

function start() {
  const b = useBuildingStore(),
    kit = useInventoryStore().items[0];
  if (!kit.placeableBlueprintId) throw new Error('Expected a deployable building kit.');
  expect(b.startPlacementFromInventory(kit.stackId, kit.placeableBlueprintId)).toBe(true);
  b.setPlacementStatus(true);
  return b;
}
async function carry() {
  const r = useRecoveryStore();
  expect(await r.pack(id), r.message).toBe(true);
  expect(await r.collect(key), r.message).toBe(true);
  return useInventoryStore().items[0];
}

it('reserves a single local kit, carries it across reloads and redeploys without a new building bill', async () => {
  await useProductionStore().transact(({ production }) => {
    const u = unitFor(production, id);
    u.condition = 14;
    u.energyWh = 0;
    production.groundSpent.olderCell = 8;
    return '';
  });
  expect(await useRecoveryStore().pack(id)).toBe(true);
  expect(await useRecoveryStore().dismantle(id)).toBe(false);
  await reload();
  const r = useRecoveryStore(),
    inventory = useInventoryStore();
  expect(useBuildingStore().placedBuildings).toEqual([]);
  expect(useProductionStore().data.recovery?.[key]).toMatchObject({
    phase: 'ready',
    stock: {},
    kit: { paidMaterials: price, energyWh: 0, condition: 14 },
  });
  WorldManager.setGlobalPlayerPosition(here.add(new Vector3(8.1, 0, 0)), 'raster');
  expect(await r.collect(key)).toBe(false);
  expect(r.message).toMatch(/8 m/);
  WorldManager.setGlobalPlayerPosition(here.clone(), 'raster');
  inventory.maxInventorySize = 0;
  expect(await r.collect(key)).toBe(false);
  expect(r.message).toMatch(/space/);
  inventory.maxInventorySize = 1;
  expect(await Promise.all([r.collect(key), r.collect(key)])).toEqual([true, false]);
  expect(inventory.items).toHaveLength(1);
  expect(inventory.items[0]).toMatchObject({
    placeableBlueprintId: 'hauler_01',
    quantity: 1,
    stackable: false,
  });
  await reload();
  const b = start();
  expect(b.worldBuild?.blueprintId).toBe('hauler_01');
  b.exitWorldBuild();
  expect(useInventoryStore().items).toHaveLength(1);
  start();
  expect(await place(), b.placementError ?? '').toBe(true);
  const deployedId = b.placedBuildings[0].id;
  expect(await b.undoConstruction()).toBeNull();
  expect(b.placementError).toMatch(/Packed structures/);
  expect(useProductionStore().data.recovery?.[key].kit?.deployedAs).toBe(deployedId);
  expect(useInventoryStore().items).toEqual([]);
  await reload();
  const [moved] = useBuildingStore().placedBuildings;
  expect(moved.globalPosition).toEqual({ x: 120, y: 1, z: 200 });
  expect(moved.paidMaterials).toEqual(price);
  expect(useProductionStore().data.units[moved.id]).toMatchObject({ condition: 14, energyWh: 0 });
  expect(useProductionStore().data.units[id]).toBeUndefined();
  expect(useProductionStore().data.groundSpent.olderCell).toBe(8);
  expect(useInventoryStore().items).toEqual([]);
  const again = useRecoveryStore();
  expect(again.quote(moved.id)).toBe('2 Iron · 1 Wire');
  expect(await again.dismantle(moved.id)).toBe(true);
  WorldManager.setGlobalPlayerPosition(here.add(destination), 'raster');
  expect(await again.collect('building:' + moved.id)).toBe(true);
  expect(await again.collect('building:' + moved.id)).toBe(false);
  expect(useInventoryStore().items.map((s) => [s.id, s.quantity])).toEqual([
    ['iron', 2],
    ['wire', 1],
  ]);
});

it('restores a failed deployment and charges only earthworks on retry', async () => {
  const item = await carry();
  await useInventoryStore().addItem(owner, productionItem('regolith', 3));
  const b = start();
  const put = IDBObjectStore.prototype.put;
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    k?: IDBValidKey
  ) {
    if (this.name === 'placed-structures') throw new DOMException('No room', 'QuotaExceededError');
    return put.call(this, value, k as IDBValidKey);
  });
  const deploy = () =>
    b.confirmPlacement(destination, Quaternion.Identity(), { regolithNeeded: 2, regolithYield: 0 });
  try {
    expect(await deploy()).toBe(false);
  } finally {
    fail.mockRestore();
  }
  expect(useInventoryStore().getItemByStackId(item.stackId)).toMatchObject({
    position: item.position,
    quantity: 1,
  });
  expect(useProductionStore().data.recovery?.[key].kit?.deployedAs).toBeUndefined();
  expect(await deploy()).toBe(true);
  expect(useInventoryStore().items.map((s) => [s.id, s.quantity])).toEqual([['regolith', 1]]);
  expect(b.placedBuildings[0].paidMaterials).toEqual(price);
});

it('rolls back a crash after debit and rejects stale inventory copies after deployment', async () => {
  await useProductionStore().transact(({ production }) => {
    unitFor(production, id).condition = 70;
    return '';
  });
  const item = await carry();
  const result = await useInventoryStore().withExclusiveProductionAccess(owner, (commit) =>
    commit((draft) => {
      payConstructionMaterials(draft, {}, [], {
        id: 'interrupted',
        playerId: owner,
        kit: { stackId: item.stackId, blueprintId: 'hauler_01', recoveredFrom: key },
      });
      return '';
    })
  );
  expect(result.success).toBe(true);
  expect(useInventoryStore().items).toHaveLength(0);
  await reload();
  expect(useProductionStore().data.units.interrupted).toBeUndefined();
  expect(useInventoryStore().items[0].stackId).toBe(item.stackId);
  const b = start();
  expect(await place()).toBe(true);
  await useProductionStore().transact((draft) => {
    draft.items = [JSON.parse(JSON.stringify(item))];
    return '';
  });
  start();
  expect(await place()).toBe(false);
  expect(b.placementError).toMatch(/already deployed/);
  expect(b.placedBuildings).toHaveLength(1);
});

it('never switches a pending kit to parts, and allows canceling a failed deletion', async () => {
  const b = useBuildingStore(),
    r = useRecoveryStore();
  const fail = vi.spyOn(b, 'removeBuilding').mockResolvedValueOnce(false);
  expect(await r.pack(id)).toBe(false);
  fail.mockRestore();
  expect(await r.dismantle(id)).toBe(false);
  expect(await r.collect(key)).toBe(false);
  expect(await r.cancel(key)).toBe(true);
  expect(b.placedBuildings).toHaveLength(1);
  expect(await r.dismantle(id)).toBe(true);
  expect(useProductionStore().data.recovery?.[key]?.kit).toBeUndefined();
});

it('reconciles a kit after a committed deletion, before a final claim was saved', async () => {
  const r = useRecoveryStore();
  vi.spyOn(r, 'finish').mockResolvedValueOnce(false);
  expect(await r.pack(id)).toBe(false);
  await reload();
  await useRecoveryStore().reconcile();
  expect(await useRecoveryStore().collect(key)).toBe(true);
  expect(useInventoryStore().items).toHaveLength(1);
  expect(useInventoryStore().items[0].placeableBlueprintId).toBe('hauler_01');
});

it.each([0, 0.37])(
  'redeploys a pylon bank with %s kWh and counts its parts only once',
  async (charge) => {
    await save({ ...site('power_pylon_01'), paidMaterials: { Iron: 2, Wire: 3 } });
    await useProductionStore().transact(({ production }) => {
      unitFor(production, id).reserveKwh = charge;
      return '';
    });
    expect(useRecoveryStore().quote(id)).toBe('1 Iron · 2 Wire');
    await carry();
    start();
    expect(await place()).toBe(true);
    await reload();
    const [pylon] = useBuildingStore().placedBuildings;
    expect(useProductionStore().data.units[pylon.id].reserveKwh).toBe(charge);
    expect(useRecoveryStore().quote(pylon.id)).toBe('1 Iron · 2 Wire');
  }
);

it('preserves a charged Powerpack through a move, packing and reload and credits each module once', async () => {
  await save({ ...site(POWERPACK.host), paidMaterials: { ...POWERPACK.cost } });
  const stack = { powerpackModules: 3, reserveKwh: 251.75 };
  expect(await useProductionStore().transact(({ production }) => {
    Object.assign(unitFor(production, id), stack);
    return '';
  })).toBe(true);
  const buildings = useBuildingStore();
  await useInventoryStore().addItem(owner, productionItem('regolith'));
  buildings.worldBuild = { focusId: id, moving: { id, planned: false } };
  buildings.selectBlueprintToBuild(POWERPACK.host);
  buildings.setPlacementStatus(true);
  const flat = { regolithNeeded: 0, regolithYield: 0 };
  expect(await buildings.confirmPlacement(new Vector3(4, 0, 0), Quaternion.Identity(), flat), buildings.placementError ?? '').toBe(true);
  await reload();
  expect(useProductionStore().data.units[id]).toMatchObject(stack);
  await carry();
  await reload();
  expect(useProductionStore().data.recovery?.[key].kit).toMatchObject(stack);
  start();
  expect(await place()).toBe(true);
  await reload();
  const [moved] = useBuildingStore().placedBuildings;
  expect(useProductionStore().data.units[moved.id]).toMatchObject(stack);
  expect(await useRecoveryStore().dismantle(moved.id)).toBe(true);
  expect(useProductionStore().data.recovery?.['building:' + moved.id].stock).toEqual({
    battery: 18, aluminium: 12, iron: 9,
  });
});

it('keeps paid expansion and battery, without counting expansion twice on salvage', async () => {
  await save({ ...site('industrial_factory_01'), factoryLayout: 1, paidMaterials: { Iron: 10 } });
  await useProductionStore().transact(({ production }) => {
    const unit = unitFor(production, id);
    unit.expanded = true;
    unit.residue = { iron: 7900, silicon: 42, aluminium: 100, lithium: 222 };
    unit.bays = emptyBays(true);
    unit.meter = {
      chargeKwh: 0.15,
      usedKwh: 2,
      inputKw: 0,
      demandKw: 0,
      drawKw: 0,
      connected: false,
      powered: [],
      runningBelts: [],
      runningLines: [],
    };
    return '';
  });
  expect(useRecoveryStore().quote(id)).toBe('8 Iron · 1 Wire');
  await carry();
  start();
  expect(await place()).toBe(true);
  await reload();
  const [factory] = useBuildingStore().placedBuildings;
  expect(useProductionStore().data.units[factory.id]).toMatchObject({
    expanded: true,
    residue: { iron: 7900, silicon: 42, aluminium: 100, lithium: 222 },
    bays: emptyBays(true),
    meter: { chargeKwh: 0.15 },
  });
  expect(useRecoveryStore().quote(factory.id)).toBe('8 Iron · 1 Wire');
});

it('requires idle, disconnected equipment and checks the saved buffer even when the UI is stale', async () => {
  const p = useProductionStore(),
    r = useRecoveryStore(),
    c = useColonyStore(),
    b = useBuildingStore();
  const truck = site('hauler_01');
  const origin = site('excavator_01', 'quarry'),
    dest = site('storage_depot_01', 'zone');
  await save(truck, origin, dest);
  expect(await p.configureRoute(id, origin.id, dest.id, 'regolith')).toBe(true);
  expect(await r.pack(id)).toBe(false);
  expect(await r.dismantle(origin.id)).toBe(false);
  expect(await r.pack(dest.id)).toBe(false);
  expect(await p.clearRoute(id)).toBe(true);
  pilotedExcavator.value = origin.id;
  expect(await r.pack(origin.id)).toBe(false);
  pilotedExcavator.value = null;
  c.data.residents = restoreResidents([{ id: 1, home: id, bed: 1 }], 1);
  expect(await r.pack(id)).toBe(false);
  c.data.residents = [];
  b.placedBuildings[1].foundationId = id;
  expect(await r.dismantle(id)).toBe(false);
  delete b.placedBuildings[1].foundationId;
  await p.transact(({ production }) => {
    unitFor(production, dest.id).stock = { iron: 2 };
    return '';
  });
  p.data.units[dest.id].stock = {};
  expect(await r.pack(dest.id)).toBe(false);
  expect(r.message).toMatch(/stock/);
  await p.load();
  expect(p.data.units[dest.id].stock.iron).toBe(2);
  expect(b.placedBuildings).toHaveLength(3);
});

it('blocks links, pending handoffs, paid work and rooted habitats', async () => {
  const r = useRecoveryStore(),
    state = useProductionStore().data;
  state.lines = [
    {
      id: 'a',
      kind: 'wire',
      from: 'generator',
      to: id,
      item: 'regolith',
      reserve: 0,
      bends: [],
      fast: false,
      sections: 1,
      progress: 0,
      paused: true,
    },
  ];
  expect(r.blocked(id, 'salvage')).toMatch(/lines/);
  state.lines = [];
  state.transitPlans = [
    { from: id, to: 'tower', levelA: 0, levelB: 0, kind: 'bridge', rise: 0, roadLift: 0 },
  ];
  expect(r.blocked(id, 'pack')).toMatch(/Passages/);
  state.transitPlans = [];
  state.quarryFreight = [
    {
      truckId: id,
      sourceId: 'pit',
      replacementId: 'new',
      destinationId: 'zone',
      kind: 'manual',
      itemId: 'regolith',
      phase: 'waiting',
    },
  ];
  expect(r.blocked(id, 'pack')).toMatch(/handoff/);
  state.quarryFreight = [];
  unitFor(state, id).supplyFor = 'active-goal';
  expect(r.blocked(id, 'pack')).toMatch(/goal/);
  delete state.units[id].supplyFor;
  unitFor(state, id).goalHaul = true;
  expect(r.blocked(id, 'pack')).toMatch(/goal delivery/);
  delete state.units[id].goalHaul;
  unitFor(state, id).planetSeconds = 6;
  expect(r.blocked(id, 'pack')).toMatch(/cycle/);
  delete state.units[id];
  unitFor(state, id).oreDepositId = 'vein';
  expect(r.blocked(id, 'pack')).toMatch(/local quarry/);
  delete state.units[id];
  await save(site('terrain_pad_01'));
  expect(await r.pack(id)).toBe(false);
  await save(site('living_dome_01'));
  expect(await r.pack(id)).toBe(false);
  expect(useProductionStore().data.recovery).toBeUndefined();
});

it('shows a real part quote, supports backing out and exposes a collectible kit', async () => {
  const m = useMachineStore();
  m.openMachine(id, 'hauler_01');
  const page = render(RecoveryActions, { props: { buildingId: id } });
  expect(page.getByTestId('salvage-quote').textContent).toContain('2 Iron · 1 Wire');
  await fireEvent.click(page.getByTestId('machine-action-dismantle'));
  await fireEvent.click(page.getByRole('button', { name: 'Cancel' }));
  expect(useBuildingStore().placedBuildings).toHaveLength(1);
  await fireEvent.click(page.getByTestId('machine-action-pack'));
  await fireEvent.click(page.getByTestId('confirm-pack'));
  await waitFor(() => expect(m.isOpen).toBe(false));
  const recovery = render(RecoveryPanel);
  await fireEvent.click(recovery.getByTestId('collect-packed'));
  await waitFor(() => expect(useInventoryStore().items).toHaveLength(1));
  expect(recovery.queryByTestId('recovery-panel')).toBeNull();
});

it('rejects incompatible kit receipts so corrupted saves cannot grant kits and salvage', async () => {
  await useRecoveryStore().pack(id);
  const copy = JSON.parse(JSON.stringify(useProductionStore().data));
  copy.recovery[key].stock = { iron: 1 };
  expect(() => restoreProduction(copy)).toThrow(/recovery/);
  copy.recovery[key].stock = {};
  copy.recovery[key].kit.condition = 101;
  expect(() => restoreProduction(copy)).toThrow(/recovery/);
  delete copy.recovery[key].kit.condition;
  copy.recovery[key].kit.upgradeLevel = 1; // Haulers have no upgrade stages.
  expect(() => restoreProduction(copy)).toThrow(/recovery/);
});

it('holds a stale rig reservation until the saved anchor is reloaded', async () => {
  const r = useRecoveryStore();
  await save(site('excavator_01'));
  const db = await openDB('game-buildings');
  const saved = await db.get('placed-structures', id);
  saved.globalPosition.x += 10;
  await db.put('placed-structures', saved);
  expect(await r.pack(id)).toBe(false);
  expect(await db.get('placed-structures', id)).toEqual(saved);
  db.close();
  expect(await r.collect(key)).toBe(false);
  await reload();
  expect(await useRecoveryStore().pack(id)).toBe(false);
  expect(await useRecoveryStore().cancel(key)).toBe(true);
  expect(await useRecoveryStore().pack(id)).toBe(true);
  expect(useProductionStore().data.recovery?.[key]?.position.x).toBe(saved.globalPosition.x);
});

it('quotes parts for recorded crafted kits but never invents a legacy price', async () => {
  const r = useRecoveryStore();
  await save({ ...site('wind_turbine_01'), paidMaterials: { 'Wind Turbine Kit': 1 } });
  expect(r.quote(id)).toBe('1 Rotor Blade · 1 Wire');
  await save({ ...site('wind_turbine_01'), paidMaterials: { 'Wind Turbine Kit': 1, Iron: 4 } });
  expect(r.quote(id)).toContain('2 Iron');
  expect(r.quote(id)).toContain('1 Rotor Blade');
  await save({ ...site('wind_turbine_01'), paidMaterials: undefined });
  expect(r.quote(id)).toMatch(/no parts/i);
  await carry();
  const b = start();
  expect(await place()).toBe(true);
  expect(b.placedBuildings[0].paidMaterials).toEqual({});
  expect(await r.dismantle(b.placedBuildings[0].id)).toBe(true);
  expect(useInventoryStore().items).toHaveLength(0);
  expect(
    Object.values(useProductionStore().data.recovery ?? {}).every((c) => c.phase === 'claimed')
  ).toBe(true);
});

it('allows recovery after an old survey, and warns before draining a sub-bottle remainder', async () => {
  const c = useColonyStore().data,
    r = useRecoveryStore();
  await save(site('excavator_01'));
  c.mines[id] = { x: 0, z: 0, cells: ['0,0'] };
  expect(r.blocked(id, 'pack')).toBe('');
  await save(site('water_tank_01'));
  c.stored[id] = 1;
  expect(r.blocked(id, 'pack')).toContain('Bottle');
  c.stored[id] = 0.4;
  const view = render(RecoveryActions, { props: { buildingId: id } });
  await fireEvent.click(view.getByTestId('machine-action-pack'));
  expect(view.getByText(/drains 0.40 L/)).toBeDefined();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect(c.stored[id]).toBe(0.4);
  expect(await r.pack(id), r.message).toBe(true);
  expect(useColonyStore().data.stored[id]).toBeUndefined();
});

it('preserves a paid tank upgrade in its durable kit across reload and redeployment', async () => {
  const tank = {
    ...site('water_tank_01'),
    upgradeLevel: 2,
    paidMaterials: { Iron: 24, Silicon: 9 },
  };
  await save(tank);
  expect(await useRecoveryStore().pack(id)).toBe(true);
  expect(useProductionStore().data.recovery?.[key]?.kit).toMatchObject({
    upgradeLevel: 2,
    paidMaterials: tank.paidMaterials,
  });
  const tampered = JSON.parse(JSON.stringify(useProductionStore().data));
  tampered.recovery[key].kit.paidMaterials.Silicon = 1;
  expect(() => restoreProduction(tampered)).toThrow(/recovery/);
  await reload();
  expect(await useRecoveryStore().collect(key)).toBe(true);
  await reload();
  start();
  expect(await place(), useBuildingStore().placementError ?? '').toBe(true);
  await reload();
  expect(useBuildingStore().placedBuildings[0]).toMatchObject({
    blueprintId: 'water_tank_01',
    upgradeLevel: 2,
    paidMaterials: tank.paidMaterials,
  });
});

it('keeps an upgraded anchor while its upgrade payment remains unsettled', async () => {
  const receipt = 'upgrade:pending:' + id;
  await save({ ...site('water_tank_01'), upgradeLevel: 1, upgradeReceipt: receipt });
  vi.spyOn(useInventoryStore(), 'readConstructionPayments').mockResolvedValue({
    [receipt]: { id: receipt, storage: [], personal: [] },
  } as any);
  expect(await useRecoveryStore().pack(id)).toBe(false);
  expect(useRecoveryStore().message).toMatch(/settle outstanding construction payments/);
  expect(useBuildingStore().placedBuildings.some((building) => building.id === id)).toBe(true);
});
