import { createCraftedItem } from '@/models/building/CraftingRecipe';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Mesh, NullEngine, Scene, VertexData, Vector3 } from '@babylonjs/core';
import { useBuildingStore } from '@/stores/buildingStore';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { saveRootStroke } from '@/services/ExcavationRoots';
import { freshStorage, observeWrites } from '@/tests/persistence/gameStorage';
freshStorage();
let engine: NullEngine, scene: Scene, mesh: Mesh;
const center = (64 * 128) / 127;
const index = (x: number, z: number) => (z * 128 + x) * 3;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  mesh = new Mesh('terrain_chunk_0_0', scene);
  const data = new VertexData();
  data.positions = [];
  data.indices = [];
  for (let z = 0; z < 128; z++)
    for (let x = 0; x < 128; x++) {
      data.positions.push((x * 128) / 127, 10, (z * 128) / 127);
      if (x < 127 && z < 127) {
        const i = z * 128 + x;
        data.indices.push(i, i + 128, i + 1, i + 1, i + 128, i + 129);
      }
    }
  data.normals = [];
  VertexData.ComputeNormals(data.positions, data.indices, data.normals);
  data.applyToMesh(mesh, true);
  TerrainModificationManager.getInstance().setScene(scene);
  useBuildingStore().placedBuildings.push({
    id: 'support',
    blueprintId: 'water_tank_01',
    position: { x: center, y: 10, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'support',
  });
});
afterEach(() => {
  TerrainModificationManager.getInstance().flush();
  scene.dispose();
  engine.dispose();
});
it('keeps foundation vertices stable when scooping beside or underneath a structure', () => {
  const terrain = TerrainModificationManager.getInstance();
  terrain.modifyTerrainAtPoint('0_0', center, center, 9, -1);
  terrain.flush();
  const positions = mesh.getVerticesData('position')!;
  expect(positions[index(64, 64) + 1]).toBe(10);
  expect(positions[index(69, 64) + 1]).toBeLessThan(10);
});
it('excludes existing support surfaces from neighboring earthworks while preparing the new building', () => {
  const terrain = TerrainModificationManager.getInstance(),
    x = center + (4 * 128) / 127;
  useBuildingStore().placedBuildings.push({
    id: 'new',
    blueprintId: 'pipe_joint_01',
    position: { x, y: 12, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'support',
  });
  terrain.flattenTerrainAtPoint('0_0', x, center, 12, 1, 6);
  const positions = mesh.getVerticesData('position')!;
  expect(positions[index(64, 64) + 1]).toBe(10);
  expect(positions[index(68, 64) + 1]).toBeCloseTo(12);
});

it('uses the selected shovel to dig and raise, protecting foundations and requiring stock', async () => {
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { usePlayerStore } = await import('@/stores/playerStore');
  const { default: collector } = await import('@/services/RegolithCollector');
  const { PickingInfo } = await import('@babylonjs/core');
  const player = 'shovel-user';
  usePlayerStore().setPlayerId(player);
  const inv = useInventoryStore();
  await inv.addItem(player, createCraftedItem('shovel'));
  await inv.equipItem(player, inv.items[0].stackId);
  mesh.metadata = { isTerrainChunk: true };
  const hit = new PickingInfo();
  hit.pickedMesh = mesh;
  hit.pickedPoint = new Vector3((74 * 128) / 127, 10, center);
  let time = Date.now();
  const now = vi.spyOn(Date, 'now').mockImplementation(() => time);
  const apply = async () => {
    time += 510;
    await collector.onInteract(hit);
    TerrainModificationManager.getInstance().flush();
    return mesh.getVerticesData('position')?.[index(74, 64) + 1];
  };
  try {
    expect(await apply()).toBeCloseTo(9.62);
    expect(inv.getItemById('regolith')?.quantity).toBe(1);
    inv.cycleShovel();
    expect(inv.shovelMode).toBe('Raise');
    hit.pickedPoint.x = center;
    await apply();
    expect(inv.getItemById('regolith')?.quantity).toBe(1);
    hit.pickedPoint.x = (74 * 128) / 127;
    expect(await apply()).toBeCloseTo(9.97);
    expect(inv.getItemById('regolith')).toBeUndefined();
    expect(await apply()).toBeCloseTo(9.97);
  } finally {
    now.mockRestore();
  }
});

it('warns at a living skirt, accounts only for lowered samples and reverses a cancelled stroke', async () => {
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { usePlayerStore } = await import('@/stores/playerStore');
  const { useProductionStore } = await import('@/stores/productionStore');
  const { default: collector } = await import('@/services/RegolithCollector');
  const { PickingInfo } = await import('@babylonjs/core');
  const player = 'root-shovel',
    pack = useInventoryStore(),
    p = useProductionStore();
  usePlayerStore().setPlayerId(player);
  useBuildingStore().placedBuildings[0].blueprintId = DOME;
  await pack.addItem(player, createCraftedItem('shovel'));
  await pack.equipItem(player, pack.items[0].stackId);
  expect(
    await p.transact(({ production, items }) => {
      const bio = (production.biology = newBiosphere());
      bio.beds.support = { ...newHabitat('support'), growth: 1 };
      production.excavation = undefined;
      expect(items.some((i) => i.id === 'shovel')).toBe(true);
      return '';
    })
  ).toBe(true);
  const point = new Vector3((74 * 128) / 127, 10, center);
  const terrain = TerrainModificationManager.getInstance();
  const plan = terrain.planShovel('0_0', point, 'Dig');
  if (!plan) throw Error('Root skirt blocked');
  expect(plan.changed).toBe(true);
  expect(terrain.planShovel('0_0', { x: center, y: 10, z: center }, 'Dig')).toBeUndefined();
  expect(
    await pack.withExclusiveAccess(player, (_commit, owned) =>
      saveRootStroke(owned, player, createCraftedItem('regolith'), plan.lowered, () => false)
    )
  ).toBe(false);
  expect(await p.load()).toBe(true);
  expect(p.data.biology?.beds.support.rootIntegrity).toBeUndefined();
  expect(pack.getItemById('regolith')).toBeUndefined();
  mesh.metadata = { isTerrainChunk: true };
  const hit = new PickingInfo();
  hit.pickedMesh = mesh;
  hit.pickedPoint = point;
  expect(collector.getInteractionText(hit)[0]).toContain('Risk to living roots');
  const fault = observeWrites((_db, store) => {
    if (store === 'terrain-metadata') throw Error('Failed to save terrain proof');
  });
  await collector.onInteract(hit);
  fault.mockRestore();
  expect(await p.load()).toBe(true);
  expect(mesh.getVerticesData('position')?.[index(74, 64) + 1]).toBe(10);
  expect(p.data.biology?.beds.support.rootIntegrity).toBeUndefined();
  expect(pack.getItemById('regolith')).toBeUndefined();
  await collector.onInteract(hit);
  terrain.flush();
  expect(mesh.getVerticesData('position')?.[index(74, 64) + 1]).toBeCloseTo(9.62);
  expect(await p.load()).toBe(true);
  expect(pack.getItemById('regolith')?.quantity).toBe(1);
  expect(p.data.biology?.beds.support.rootIntegrity).toBeCloseTo(
    1 - plan.lowered.reduce((n, v) => n + v.depth * v.area, 0) / 100,
    6
  );
});

it('protects the rotated ends of sized foundations while allowing excavation outside their narrow sides', () => {
  useBuildingStore().placedBuildings = [
    {
      id: 'sized-support',
      blueprintId: 'terrain_pad_01',
      position: { x: center, y: 10, z: center },
      foundationFootprint: { shape: 'rectangle', width: 12, depth: 4 },
      rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
      placedByPlayerId: 'support',
    },
  ];
  const terrain = TerrainModificationManager.getInstance();
  terrain.modifyTerrainAtPoint('0_0', center, center, 9, -1);
  terrain.flush();
  const positions = mesh.getVerticesData('position')!;
  expect(positions[index(64, 69) + 1]).toBe(10);
  expect(positions[index(68, 64) + 1]).toBeLessThan(10);
});

it('keeps immutable excavation-sector heights and shared border vertices unchanged during native sculpting and flattening', async () => {
  const { useProductionStore } = await import('@/stores/productionStore');
  const { newExcavation } = await import('@/models/terrain/ExcavationState');
  const { default: WorldManager } = await import('@/models/terrain/WorldManager');
  const origin = WorldManager.getGlobalPlayerPosition(),
    spacing = 128 / 127;
  useBuildingStore().placedBuildings = [];
  const excavation = newExcavation(),
    heights = Array(81).fill(10);
  excavation.patches.sector = {
    key: 'sector',
    origin: { x: origin.x + center, y: -22, z: origin.z + center },
    width: 8 * spacing,
    depth: 8 * spacing,
    heights: [...heights],
    cuts: [
      {
        id: 'deep-tunnel',
        center: { x: origin.x + center + 4, y: -8, z: origin.z + center + 4 },
        radius: 1.5,
      },
    ],
  } as any;
  const terrain = TerrainModificationManager.getInstance();
  // The native stroke was queued before the CSG snapshot became durable.
  terrain.modifyTerrainAtPoint('0_0', center, center, 9, -1);
  useProductionStore().data.excavation = excavation;
  terrain.flush();
  expect(mesh.getVerticesData('position')![index(64, 64) + 1]).toBe(10);
  expect(terrain.planShovel('0_0', { x: center, y: 10, z: center }, 'Dig')).toBeUndefined();
  terrain.modifyTerrainAtPoint('0_0', center, center, 9, -1);
  terrain.flush();
  let positions = mesh.getVerticesData('position')!;
  expect(positions[index(64, 64) + 1]).toBe(10);
  expect(positions[index(63, 64) + 1]).toBe(10);
  expect(positions[index(62, 64) + 1]).toBeLessThan(10);
  const quote = terrain.previewFlattenAtPoint('0_0', center, center, 12, 6, 9);
  expect(quote.vertexDeltas.some((v) => v.vertexIndex === 64 * 128 + 64)).toBe(false);
  terrain.flattenTerrainAtPoint('0_0', center, center, 12, 6, 9);
  positions = mesh.getVerticesData('position')!;
  expect(positions[index(64, 64) + 1]).toBe(10);
  expect(positions[index(63, 64) + 1]).toBe(10);
  expect(positions[index(62, 64) + 1]).toBe(12);
  expect(useProductionStore().data.excavation?.patches.sector.heights).toEqual(heights);
});

it('quotes the same fill after a short move as the vacated terrain requires', () => {
  const terrain = TerrainModificationManager.getInstance();
  const x = center + 1;
  const placed = useBuildingStore().placedBuildings;
  const protectedQuote = terrain.previewFlattenAtPoint('0_0', x, center, 11, 2, 4.5);
  const moveQuote = terrain.previewFlattenAtPoint(
    '0_0',
    x,
    center,
    11,
    2,
    4.5,
    undefined,
    'support'
  );
  expect(moveQuote.fillVolume).toBeGreaterThan(protectedQuote.fillVolume);
  expect(placed[0].position.x).toBe(center);
  placed[0].position.x = x;
  const actual = terrain.flattenTerrainAtPoint('0_0', x, center, 11, 2, 4.5);
  expect(actual.fillVolume).toBeCloseTo(moveQuote.fillVolume);
  expect(actual.regolithNeeded).toBe(moveQuote.regolithNeeded);
});
