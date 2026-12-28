import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { MeshBuilder, NullEngine, Scene } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useTerrainStore, type ResourceNode } from '@/stores/terrainStore';
import { IronSpawner } from '@/models/terrain/spawners/IronSpawner';
import { WaterSpawner } from '@/models/terrain/spawners/WaterSpawner';
import type { ReportResourceChange } from '@/services/ActionFeedback';

const { fault, saved } = vi.hoisted(() => ({
  fault: { inventory: false },
  saved: new Map<string, unknown>(),
}));
vi.mock('idb', () => ({
  openDB: vi.fn(async (database: string) => ({
    put: async (_store: string, value: unknown, key: string) => {
      if (database === 'game-inventory' && fault.inventory) throw new Error('QuotaExceededError');
      saved.set(`${database}:${key}`, structuredClone(value));
    },
    get: async (_store: string, key: string) => saved.get(`${database}:${key}`),
  })),
}));
let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  saved.clear();
  fault.inventory = false;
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
function fixture(spec: (typeof cases)[number]) {
  const node: ResourceNode = {
    nodeId: `${spec.type}_0_0_1`,
    type: spec.type,
    loose: spec.loose,
    quantity: spec.units,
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
  for (const failure of ['full inventory', 'storage failure'] as const) {
    test(`${spec.title}: ${failure} preserves the resource and grants no XP`, async () => {
      const { node, mesh, collect } = fixture(spec);
      const report = vi.fn();
      if (failure === 'full inventory') useInventoryStore().maxInventorySize = 0;
      else fault.inventory = true;
      expect(await collect(report)).toBe(false);
      expect(report).not.toHaveBeenCalled();
      expect(node.mined).toBe(false);
      expect(node.quantity).toBe(spec.units);
      expect(mesh.isDisposed()).toBe(false);
      expect(useColonyStore().data.xp).toBe(0);
      expect(useInventoryStore().items).toHaveLength(0);
    });
  }
  test(`${spec.title}: a durable grant consumes the resource and awards its XP`, async () => {
    const { mesh, collect } = fixture(spec);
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
    const persisted = saved.get('game-inventory:resource-collector') as { quantity: number }[];
    expect(persisted.reduce((sum, item) => sum + item.quantity, 0)).toBe(spec.units);
  });
}

test('water collection with room for only part of the grant preserves inventory and resource', async () => {
  const { Water } = await import('@/models/inventory/items/resources/Water');
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  expect(await inventory.addItem('resource-collector', new Water(18).serialize())).toBe(18);
  const { node, mesh, collect } = fixture(cases[2]);
  expect(await collect()).toBe(false);
  expect(inventory.items[0].quantity).toBe(18);
  expect(
    (saved.get('game-inventory:resource-collector') as { quantity: number }[])[0].quantity
  ).toBe(18);
  expect(node.quantity).toBe(5);
  expect(node.mined).toBe(false);
  expect(mesh.isDisposed()).toBe(false);
  expect(useColonyStore().data.xp).toBe(0);
});

test('selected pickaxe depletes only accepted iron, including a partial last strike', async () => {
  const inventory = useInventoryStore();
  const { node, collect } = fixture(cases[1]);
  const report = vi.fn();
  node.quantity = 5;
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
