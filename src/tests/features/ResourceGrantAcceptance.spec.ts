import { gameSaves, inventorySchema, terrainSchema, setGameSaveClient } from '@/services/GameSaves';
import { createTestGameClient, TestSavePort } from '@/tests/persistence/testTransport';
import { gameValidators } from '@/services/saves/gameValidators';
import { SaveClient } from '@/services/saves';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTerrainStore, type ResourceNode } from '@/stores/terrainStore';
import { IronSpawner } from '@/models/terrain/spawners/IronSpawner';
import { WaterSpawner } from '@/models/terrain/spawners/WaterSpawner';
import type { ReportResourceChange } from '@/services/ActionFeedback';

import { freshStorage, savedInventory, observeWrites } from '@/tests/persistence/gameStorage';
freshStorage();

const fault = { inventory: false, terrain: false, reverse: false };
const player = 'resource-collector';
const terrainDB = () => gameSaves().database(terrainSchema);
const claim = () => gameSaves().database(inventorySchema).readJSON('pending-shovel');
let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  fault.inventory = fault.terrain = fault.reverse = false;
  observeWrites((name) => {
    if (name === 'game-inventory' && fault.inventory) throw Error('QuotaExceededError');
    if (name === 'game-terrain' && fault.terrain) {
      if (fault.reverse) fault.inventory = true;
      throw new DOMException('Terrain full', 'QuotaExceededError');
    }
  });
  vi.spyOn(Math, 'random').mockReturnValue(0);
  engine = new NullEngine();
  scene = new Scene(engine);
  usePlayerStore().setPlayerId('resource-collector');
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  localStorage.clear();
});

const cases = [
  { title: 'loose iron', type: 'iron', loose: true, units: 1 },
  { title: 'iron deposit', type: 'iron', loose: false, units: 1 },
  { title: 'water vent', type: 'water', loose: false, units: 5 },
] as const;
async function fixture(spec: (typeof cases)[number], quantity: number = spec.units) {
  const node: ResourceNode = {
    nodeId: `${spec.type}_0_0_1`,
    type: spec.type,
    loose: spec.loose,
    quantity,
    mined: false,
    x: 0,
    y: 0,
    z: 0,
  };
  const terrain = useTerrainStore();
  terrain.chunks['0_0'] = {
    chunkId: '0_0',
    width: 128,
    height: 128,
    defaultVertexData: {
      height: 0,
      nitrates: 0,
      nutrients: 0,
      moisture: 0,
      phosphates: 0,
      perchlorates: 0,
      fungusGrowth: 0,
      fertilizationStatus: 0,
    },
    resourceNodes: [node],
    vertexData: [],
    updatedAt: '2026-12-22T00:00:00Z',
  };
  await terrainDB().put('terrain-chunks', terrain.chunks['0_0'], '0_0');
  const mesh = MeshBuilder.CreateBox('resource-fixture', { size: 1 }, scene);
  mesh.metadata = { chunkId: '0_0', resourceId: node.nodeId };
  // Keep actual resource interactions/stores, avoiding constructor-only prefab I/O and physics timers.
  const spawner = Object.create(
    spec.type === 'iron' ? IronSpawner.prototype : WaterSpawner.prototype
  ) as IronSpawner | WaterSpawner;
  Object.assign(spawner, {
    inventoryStore: useInventoryStore(),
    terrainStore: terrain,
    scene,
    particleSystems: new Map(),
    meshesAwaitingPhysics: [],
    spawnMiningChipParticles: () => undefined,
    chipDepositMesh: () => undefined,
  });
  return {
    node,
    mesh,
    collect: (report?: ReportResourceChange) =>
      spawner.interactWithResource(node.nodeId, 'resource-collector', mesh, undefined, report),
  };
}
for (const spec of cases) {
  for (const failure of ['full inventory', 'storage failure', 'terrain failure'] as const) {
    test(`${spec.title}: ${failure} preserves the resource and grants no XP`, async () => {
      const { node, mesh, collect } = await fixture(spec);
      const report = vi.fn();
      if (failure === 'full inventory') useInventoryStore().maxInventorySize = 0;
      else if (failure === 'terrain failure') fault.terrain = true;
      else fault.inventory = true;
      expect(await collect(report)).toBe(false);
      expect(report).not.toHaveBeenCalled();
      expect(node.mined).toBe(false);
      expect(node.quantity).toBe(spec.units);
      expect(mesh.isDisposed()).toBe(false);
      expect(useColonyStore().data.xp).toBe(0);
      expect(useInventoryStore().items).toHaveLength(0);
      expect((await savedInventory(player)) ?? []).toHaveLength(0);
      expect(await claim()).toBeUndefined();
    });
  }
  test(`${spec.title}: a durable grant consumes the resource and awards its XP`, async () => {
    const { mesh, collect } = await fixture(spec);
    const report = vi.fn();
    expect(await collect(report)).toBe(true);
    expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: spec.type, delta: spec.units }]);
    expect((await useTerrainStore().getResourceNode('0_0', `${spec.type}_0_0_1`))?.mined).toBe(
      true
    );
    expect(mesh.isDisposed()).toBe(true);
    expect(useColonyStore().data.xp).toBe(1);
    expect(useInventoryStore().items.reduce((sum, item) => sum + item.quantity, 0)).toBe(
      spec.units
    );
    const persisted = (await savedInventory('resource-collector')) as { quantity: number }[];
    expect(persisted.reduce((sum, item) => sum + item.quantity, 0)).toBe(spec.units);
  });
}

test('water collection with room for only part of the grant preserves inventory and resource', async () => {
  const { Water } = await import('@/models/inventory/items/resources/Water');
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  expect(await inventory.addItem('resource-collector', new Water(18).serialize())).toBe(18);
  const { node, mesh, collect } = await fixture(cases[2]);
  expect(await collect()).toBe(false);
  expect(inventory.items[0].quantity).toBe(18);
  expect(((await savedInventory('resource-collector')) as { quantity: number }[])[0].quantity).toBe(
    18
  );
  expect(node.quantity).toBe(5);
  expect(node.mined).toBe(false);
  expect(mesh.isDisposed()).toBe(false);
  expect(useColonyStore().data.xp).toBe(0);
});

test('selected pickaxe depletes only accepted iron, including a partial last strike', async () => {
  const inventory = useInventoryStore();
  const { node, collect } = await fixture(cases[1], 5);
  const report = vi.fn();
  const id = 'resource-collector';
  await inventory.addItem(id, createCraftedItem('pickaxe'));
  await inventory.equipItem(id, inventory.items[0].stackId);
  expect(await Promise.all([collect(report), collect(report)])).toEqual([true, false]);
  expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'iron', delta: 2 }]);
  expect(inventory.getItemById('iron')?.quantity).toBe(2);
  expect((await useTerrainStore().getResourceNode('0_0', node.nodeId))?.quantity).toBe(3);
  inventory.setActiveHotbarSlot(2);
  await collect();
  expect(inventory.getItemById('iron')?.quantity).toBe(3);
  inventory.setActiveHotbarSlot(0);
  await inventory.addItem(id, createCraftedItem('iron'));
  inventory.maxInventorySize = 1;
  await collect();
  expect(inventory.getItemById('iron')?.quantity).toBe(5);
  expect((await useTerrainStore().getResourceNode('0_0', node.nodeId))?.quantity).toBe(1);
  report.mockClear();
  inventory.maxInventorySize = 2;
  await collect(report);
  expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'iron', delta: 1 }]);
});

async function pageWithVent() {
  const pinia = createPinia();
  setActivePinia(pinia);
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  const terrain = useTerrainStore();
  const node = (await terrain.loadPersistedChunk('0_0'))?.resourceNodes[0];
  if (!node) throw Error('Missing saved vent');
  const spawner = new WaterSpawner(scene);
  const mesh = await spawner.spawn(node, Vector3.Zero());
  if (!mesh) throw Error('Missing water mesh');
  const report = vi.fn();
  return {
    inventory,
    terrain,
    node,
    mesh,
    report,
    pinia,
    collect: () => spawner.interactWithResource(node.nodeId, player, mesh, undefined, report),
  };
}

async function durableWater() {
  const chunk = await terrainDB().get('terrain-chunks', '0_0');
  return {
    inventory: (await savedInventory(player))?.reduce((n, item) => n + item.quantity, 0) ?? 0,
    remaining: chunk.resourceNodes[0].quantity,
    mined: chunk.resourceNodes[0].mined,
  };
}

test('two real water spawners spend only the durable remainder despite a stale cached vent', async () => {
  await fixture(cases[2], 20);
  const stale = await pageWithVent();
  const other = await pageWithVent();
  expect(await other.collect()).toBe(true);
  vi.mocked(Math.random).mockReturnValue(0.99);
  expect(await other.collect()).toBe(true);
  expect(await durableWater()).toEqual({ inventory: 15, remaining: 5, mined: false });
  expect(stale.node.quantity).toBe(20);
  setActivePinia(stale.pinia);
  expect(await stale.collect()).toBe(true);
  expect(stale.report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'water', delta: 5 }]);
  expect(await stale.collect()).toBe(false);
  expect(await other.collect()).toBe(false);
  expect(await durableWater()).toEqual({ inventory: 20, remaining: 0, mined: true });
  setGameSaveClient(createTestGameClient());
  const reloaded = await pageWithVent();
  expect(await reloaded.collect()).toBe(false);
  expect(reloaded.inventory.getItemById('water')?.quantity).toBe(20);
});

test('two real vent commands serialize the last partial draw across separate stores', async () => {
  await fixture(cases[2], 3);
  const a = await pageWithVent(),
    b = await pageWithVent();
  expect((await Promise.all([a.collect(), b.collect()])).filter(Boolean)).toHaveLength(1);
  expect(await durableWater()).toEqual({ inventory: 3, remaining: 0, mined: true });
  expect(a.report.mock.calls.length + b.report.mock.calls.length).toBe(1);
});

test.each([false, true])(
  'terrain quota after a durable grant compensates, including a failed reversal (%s)',
  async (reverse) => {
    await fixture(cases[2], 5);
    const owner = await pageWithVent();
    const update = owner.terrain.consumeResourceNode.bind(owner.terrain);
    let observed = 0;
    vi.spyOn(owner.terrain, 'consumeResourceNode').mockImplementation(async (...args) => {
      observed = (await savedInventory(player))?.[0]?.quantity ?? 0;
      return update(...args);
    });
    fault.terrain = true;
    fault.reverse = reverse;
    expect(await owner.collect()).toBe(false);
    expect(observed).toBe(5);
    expect(await owner.collect()).toBe(false);
    expect(owner.report).not.toHaveBeenCalled();
    expect(owner.mesh.isDisposed()).toBe(false);
    expect(owner.inventory.items).toHaveLength(0);
    expect(useColonyStore().data.xp).toBe(0);
    if (reverse)
      expect(await claim()).toMatchObject({
        player,
        experience: { source: 'terrain.water', amount: 1 },
      });
    else expect(await claim()).toBeUndefined();
    fault.inventory = fault.terrain = false;
    setGameSaveClient(createTestGameClient());
    const next = await pageWithVent();
    expect(await durableWater()).toEqual({ inventory: 0, remaining: 5, mined: false });
    expect(await claim()).toBeUndefined();
    expect(await next.collect()).toBe(true);
    expect(await next.collect()).toBe(false);
    expect(await durableWater()).toEqual({ inventory: 5, remaining: 0, mined: true });
  }
);

test('lost native terrain acknowledgement leaves exactly one durable vent grant and an XP payload', async () => {
  await fixture(cases[2], 5);
  const owner = await pageWithVent();
  const port = new TestSavePort(gameValidators);
  setGameSaveClient(new SaveClient(port));
  let proof = false;
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (this.name === 'terrain-metadata') proof = true;
    return put.call(this, value, key);
  });
  const respond = port.respond.bind(port);
  vi.spyOn(port, 'respond').mockImplementation((frame) => {
    if (
      proof &&
      frame.kind === 'output' &&
      frame.chunk.tokens.some((token) => token[0] === 'value' && token[2] === 'committed')
    )
      throw Error('Lost commit acknowledgement');
    respond(frame);
  });
  expect(await owner.collect()).toBe(false);
  expect(port.closed).toBe(true);
  expect(owner.report).not.toHaveBeenCalled();
  expect(useColonyStore().data.xp).toBe(0);
  setGameSaveClient(createTestGameClient());
  const pending = await claim();
  expect(pending).toMatchObject({
    player,
    experience: { source: 'terrain.water', amount: 1 },
  });
  const next = await pageWithVent();
  expect(await next.collect()).toBe(false);
  expect(await durableWater()).toEqual({ inventory: 5, remaining: 0, mined: true });
  expect(await claim()).toBeUndefined();
  expect(useColonyStore().data.xp).toBe(1);
  expect(useColonyStore().data.activityAwards[pending!.id]).toBe(true);
});

test('a conflicting depletion between inventory and terrain commits reverses the grant', async () => {
  await fixture(cases[2], 7);
  const first = await pageWithVent(),
    other = await pageWithVent();
  const consume = first.terrain.consumeResourceNode.bind(first.terrain);
  vi.spyOn(first.terrain, 'consumeResourceNode').mockImplementationOnce(async (...args) => {
    await other.terrain.updateResourceNode('0_0', other.node.nodeId, { quantity: 2 });
    return consume(...args);
  });
  setActivePinia(first.pinia);
  expect(await first.collect()).toBe(false);
  expect(first.report).not.toHaveBeenCalled();
  expect(useColonyStore().data.xp).toBe(0);
  expect(await durableWater()).toEqual({ inventory: 0, remaining: 2, mined: false });
  expect(await first.collect()).toBe(true);
  expect(first.report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'water', delta: 2 }]);
  expect(await durableWater()).toEqual({ inventory: 2, remaining: 0, mined: true });
});

test('a cached vent cannot authorize collection when its durable record is missing', async () => {
  await fixture(cases[2], 5);
  const owner = await pageWithVent();
  await terrainDB().delete('terrain-chunks', '0_0');
  expect(await owner.collect()).toBe(false);
  expect(owner.report).not.toHaveBeenCalled();
  expect(owner.inventory.items).toHaveLength(0);
  expect(useColonyStore().data.xp).toBe(0);
});

test.each([
  { source: 'terrain.iron', amount: 3 },
  { source: 'terrain.water', amount: 2 },
  { source: 'terrain.regolith', amount: -1 },
  { source: 'unknown', amount: 1 },
])('the worker rejects malformed terrain experience $source $amount', async (experience) => {
  const draft = {
    id: 'claim',
    player,
    revision: 'rev',
    previousProof: null,
    previousItems: [],
    previousBeds: {},
    experience,
  };
  await expect(
    gameSaves().database(inventorySchema).saveJSON('pending-shovel', draft, 'pendingShovel')
  ).rejects.toThrow(/Invalid terrain experience/);
  expect(await claim()).toBeUndefined();
});
