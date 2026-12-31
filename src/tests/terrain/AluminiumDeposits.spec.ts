import { gameSaves, terrainSchema } from '@/services/GameSaves';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { useTerrainStore, type ResourceNode } from '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { AluminiumSpawner } from '@/models/terrain/spawners/AluminiumSpawner';
import { aluminiumTextureBuffers } from '@/models/terrain/spawners/AluminiumMaterial';
import { IronSpawner } from '@/models/terrain/spawners/IronSpawner';
import { generateIronOreTextureBuffers } from '@/models/terrain/spawners/ProceduralRockBuilder';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
let scene: Scene, spawner: AluminiumSpawner, player: string;
let serial = 0;
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  globalThis.scene = scene;
  player = 'aluminium-' + ++serial;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  spawner = new AluminiumSpawner(scene);
  const db = await openDB('game-terrain', 3, {
    upgrade(db) {
      db.createObjectStore('terrain-chunks');
      db.createObjectStore('terrain-metadata');
    },
  });
  await db.clear('terrain-chunks');
  db.close();
});
afterEach(() => {
  spawner.dispose();
  scene.dispose();
  scene.getEngine().dispose();
  vi.restoreAllMocks();
});
function generate(x: number, instance: IronSpawner = spawner) {
  return instance.generateResourceNodes(
    x,
    2,
    128,
    128,
    `mars_terrain_${x}_2`,
    () => 0,
    () => 0
  );
}
it('spawns deterministic aluminium more abundantly than iron with two loose pickups guaranteed in every chunk', () => {
  const iron = new IronSpawner(scene, 'data');
  const aluminium = Array.from({ length: 64 }, (_, x) => generate(x));
  const ironNodes = Array.from({ length: 64 }, (_, x) => generate(x, iron));
  expect(aluminium.flat().length).toBeGreaterThan(ironNodes.flat().length);
  for (const [x, nodes] of aluminium.entries()) {
    expect(nodes.length).toBeGreaterThanOrEqual(4);
    expect(nodes.length).toBeLessThanOrEqual(8);
    expect(nodes.slice(0, 2).every((node) => node.loose && node.quantity === 1)).toBe(true);
    expect(
      nodes.every(
        (node) =>
          node.type === 'aluminium' &&
          node.x >= 10 &&
          node.x <= 118 &&
          node.y >= 10 &&
          node.y <= 118
      )
    ).toBe(true);
    expect(generate(x)).toEqual(nodes);
  }
  iron.dispose();
});
it('appends aluminium to an old saved chunk once without rerolling mined resources, terrain or splats', async () => {
  const terrain = useTerrainStore();
  const old = await terrain.generateNewChunk(4, 2);
  old.resourceNodes = [
    {
      nodeId: 'iron_4_2_0',
      type: 'iron',
      quantity: 0,
      mined: true,
      loose: true,
      x: 10,
      y: 10,
      z: 0,
    },
    {
      nodeId: 'water_4_2_1',
      type: 'water',
      quantity: 2,
      mined: false,
      loose: false,
      x: 15,
      y: 15,
      z: 0,
    },
  ];
  delete old.aluminiumVersion;
  old.vertexData.push({ x: 3, y: 5, height: -1.4 });
  old.splatOverrides = [{ idx: 7, r: 0.3, g: 0.6 }];
  old.baseGrid = new Float32Array([1, 2, 3]);
  const before = JSON.parse(JSON.stringify(old));
  await terrain.updateResourceNode('4_2', 'iron_4_2_0', { quantity: 0 });
  setActivePinia(createPinia());
  const cold = useTerrainStore();
  const [first, second] = await Promise.all([
    cold.getOrCreateChunk(4, 2),
    cold.getOrCreateChunk(4, 2),
  ]);
  expect(first).toBe(second);
  const migrated = cold.chunks['4_2'];
  expect(migrated.resourceNodes.filter((node) => node.type !== 'aluminium')).toEqual(
    before.resourceNodes
  );
  expect(migrated.vertexData).toEqual(before.vertexData);
  expect(migrated.splatOverrides).toEqual(before.splatOverrides);
  if (!migrated.baseGrid) throw Error('Missing saved base grid');
  expect([...migrated.baseGrid]).toEqual([1, 2, 3]);
  expect(
    migrated.resourceNodes.filter((node) => node.type === 'aluminium').length
  ).toBeGreaterThanOrEqual(4);
  const node = migrated.resourceNodes.find((node) => node.type === 'aluminium');
  if (!node) throw Error('Missing appended aluminium node');
  await cold.mineResourceNode('4_2', node.nodeId);
  const count = migrated.resourceNodes.length;
  setActivePinia(createPinia());
  const restored = await useTerrainStore().getOrCreateChunk(4, 2);
  expect(restored.aluminiumVersion).toBe(1);
  expect(restored.resourceNodes).toHaveLength(count);
  expect(restored.resourceNodes.find((n) => n.nodeId === node.nodeId)?.mined).toBe(true);
});
async function sampleNode(loose = true, quantity = 1) {
  const chunk = await useTerrainStore().getOrCreateChunk(0, 2);
  const source = chunk.resourceNodes.find((n) => n.type === 'aluminium');
  if (!source) throw Error('No generated aluminium');
  const node: ResourceNode = { ...source, loose, quantity };
  chunk.resourceNodes = [node];
  await gameSaves().database(terrainSchema).put('terrain-chunks', chunk, chunk.chunkId);
  const mesh = await spawner.spawn(node, new Vector3(2, 8, 4));
  if (!mesh) throw Error('Missing aluminium mesh');
  return { node, mesh };
}
it('collects a loose piece once, reports the accepted item and preserves depletion after reload', async () => {
  const { node, mesh } = await sampleNode();
  const report = vi.fn();
  const results = await Promise.all([
    spawner.interactWithResource(node.nodeId, player, mesh, undefined, report),
    spawner.interactWithResource(node.nodeId, player, mesh, undefined, report),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(useInventoryStore().getItemById('aluminium')?.quantity).toBe(1);
  expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'aluminium', delta: 1 }]);
  expect(mesh.isDisposed()).toBe(true);
  setActivePinia(createPinia());
  expect((await useTerrainStore().getResourceNode('0_2', node.nodeId))?.mined).toBe(true);
});
it('accepts only the final free stack unit from a pickaxe strike, leaves the remainder and grants nothing when full', async () => {
  const pack = useInventoryStore();
  await pack.addItem(player, createCraftedItem('pickaxe'));
  const pick = pack.getItemById('pickaxe');
  if (!pick) throw Error('Missing owned pickaxe');
  await pack.equipItem(player, pick.stackId);
  const item = pack.createItemFromId('aluminium', 29);
  if (!item) throw Error('Aluminium factory unavailable');
  await pack.addItem(player, item);
  vi.spyOn(pack, 'maxInventorySize', 'get').mockReturnValue(pack.inventoryItemCount);
  const { node, mesh } = await sampleNode(false, 3);
  const report = vi.fn();
  expect(await spawner.interactWithResource(node.nodeId, player, mesh, undefined, report)).toBe(
    true
  );
  expect(pack.getItemById('aluminium')?.quantity).toBe(30);
  expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'aluminium', delta: 1 }]);
  expect((await useTerrainStore().getResourceNode('0_2', node.nodeId))?.quantity).toBe(2);
  expect(await spawner.interactWithResource(node.nodeId, player, mesh, undefined, report)).toBe(
    false
  );
  expect(report).toHaveBeenCalledTimes(1);
  expect((await useTerrainStore().getResourceNode('0_2', node.nodeId))?.quantity).toBe(2);
});
it('grounds pickable mineral meshes with one shared normal-mapped material and releases it with the spawner', async () => {
  const first = await sampleNode(false, 40);
  const second = await spawner.spawn(
    { ...first.node, nodeId: 'aluminium_0_2_20', loose: true },
    new Vector3(5, 8, 4)
  );
  expect(second?.material).toBe(first.mesh.material);
  const material = first.mesh.material as any;
  expect(material.albedoTexture.name).toBe('aluminium_albedo');
  expect(material.bumpTexture.name).toBe('aluminium_normal');
  expect(material.metallicTexture.name).toBe('aluminium_orm');
  expect(first.mesh.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(7.88);
  expect(first.mesh.isPickable).toBe(true);
  expect(first.mesh.metadata).toMatchObject({
    resourceType: 'aluminium',
    isResource: true,
    isLoose: false,
  });
  spawner.dispose();
  expect(scene.materials.includes(material)).toBe(false);
});
it('has deterministic mineral-specific albedo, roughness and non-flat normal detail rather than recoloured iron', () => {
  const aluminium = aluminiumTextureBuffers(32);
  expect(aluminiumTextureBuffers(32)).toEqual(aluminium);
  const iron = generateIronOreTextureBuffers(32);
  expect(aluminium.albedo).not.toEqual(iron.albedo);
  expect(aluminium.normal).not.toEqual(iron.normal);
  expect(new Set(aluminium.normal).size).toBeGreaterThan(32);
  expect(new Set(aluminium.metallicRoughness).size).toBeGreaterThan(32);
});

it('keeps the old resource list retryable when the append cannot be saved', async () => {
  const terrain = useTerrainStore();
  const chunk = await terrain.generateNewChunk(7, 2);
  chunk.resourceNodes = chunk.resourceNodes.filter((node) => node.type !== 'aluminium');
  delete chunk.aluminiumVersion;
  const before = JSON.stringify(chunk.resourceNodes);
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw Error('disk full');
  });
  const preserved = await terrain.getOrCreateChunk(7, 2);
  expect(JSON.stringify(preserved.resourceNodes)).toBe(before);
  expect(JSON.stringify(terrain.chunks['7_2'].resourceNodes)).toBe(before);
  expect(terrain.chunks['7_2'].aluminiumVersion).toBeUndefined();
  fail.mockRestore();
  const retry = await terrain.getOrCreateChunk(7, 2);
  expect(retry.aluminiumVersion).toBe(1);
  expect(new Set(retry.resourceNodes.map((node) => node.nodeId)).size).toBe(
    retry.resourceNodes.length
  );
});
