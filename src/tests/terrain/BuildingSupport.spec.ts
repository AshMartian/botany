import { factoryFootprint } from '@/models/building/FactoryLayout';
import { foundationDistance } from '@/models/building/FoundationFootprint';
import { useTerrainStore } from '@/stores/terrainStore';
import WorldManager from '@/models/terrain/WorldManager';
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


it.each([0, Math.PI / 4, Math.PI / 2])(
  'levels a full expanded factory and its grid border, including small bumps, at yaw %s',
  (yaw) => {
    useBuildingStore().placedBuildings = [];
    const terrain = TerrainModificationManager.getInstance();
    const positions = mesh.getVerticesData('position')!;
    for (let i = 1; i < positions.length; i += 3) positions[i] = 10.015;
    mesh.updateVerticesData('position', positions);
    const footprint = factoryFootprint(2);
    const radius = Math.hypot(footprint.width, footprint.depth) / 2;
    const shape = { footprint, yaw };
    const quote = terrain.previewFlattenAtPoint('0_0', center, center, 10, radius, radius + 2.5, shape);
    expect(quote.vertexDeltas.length).toBeGreaterThan(250);
    const actual = terrain.flattenTerrainAtPoint('0_0', center, center, 10, radius, radius + 2.5, shape);
    expect(actual.vertexDeltas).toEqual(quote.vertexDeltas);
    const graded = mesh.getVerticesData('position')!;
    let border = 0;
    for (let i = 0; i < graded.length; i += 3) {
      const distance = foundationDistance(footprint, graded[i] - center, graded[i + 2] - center, yaw);
      if (distance <= 128 / 127) {
        expect(graded[i + 1]).toBeCloseTo(10, 5);
        if (distance > 0) border++;
      }
    }
    expect(border).toBeGreaterThan(40);
    // Every triangle interpolating a physical floor edge has level corners.
    for (const x of [-footprint.width / 2, 0, footprint.width / 2]) {
      for (const z of [-footprint.depth / 2, 0, footprint.depth / 2]) {
        const worldX = center + x * Math.cos(yaw) + z * Math.sin(yaw);
        const worldZ = center + z * Math.cos(yaw) - x * Math.sin(yaw);
        const gx = Math.floor(worldX * 127 / 128), gz = Math.floor(worldZ * 127 / 128);
        for (const dx of [0, 1]) for (const dz of [0, 1])
          expect(graded[index(gx + dx, gz + dz) + 1]).toBeCloseTo(10, 5);
      }
    }
  }
);

it('persists the same exact support height on both copies of a chunk seam', async () => {
  useBuildingStore().placedBuildings = [];
  const neighbour = mesh.clone('terrain_chunk_1_0');
  if (!neighbour) throw Error('Could not create seam fixture');
  neighbour.makeGeometryUnique();
  neighbour.position.x = 128;
  for (const [target, height] of [[mesh, 10.015], [neighbour, 9.985]] as const) {
    const positions = target.getVerticesData('position')!;
    for (let i = 1; i < positions.length; i += 3) positions[i] = height;
    target.updateVerticesData('position', positions);
  }
  const terrain = TerrainModificationManager.getInstance();
  terrain.flattenTerrainAtPoint('0_0', 127, center, 10, 4, 6.5);
  expect(mesh.getVerticesData('position')![index(127, 64) + 1]).toBe(10);
  expect(neighbour.getVerticesData('position')![index(0, 64) + 1]).toBe(10);
  await vi.waitFor(() => {
    for (const [id, x] of [['0_0', 127], ['1_0', 0]] as const) {
      const saved = useTerrainStore().chunks[WorldManager.persistenceKey(id)];
      expect(saved?.vertexData.find((p) => p.x === x && p.y === 64)?.height).toBe(10);
    }
  });
});

it('quotes and funds expansion grading once, rejecting a shortage or changed fill quote before touching ground', async () => {
  const { useProductionStore } = await import('@/stores/productionStore');
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { usePlayerStore } = await import('@/stores/playerStore');
  const player = 'factory-ground';
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 100;
  for (const [id, q] of [['iron', 30], ['wire', 20], ['power_core', 4]] as const)
    await inventory.addItem(player, createCraftedItem(id, q));
  useBuildingStore().placedBuildings = [{
    id: 'factory', blueprintId: 'industrial_factory_01', factoryLayout: 1,
    position: { x: center, y: 10.3, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: player,
  }];
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: () => ({ y: 10, chunkId: '0_0' }),
  });
  const production = useProductionStore();
  const quote = production.factoryExpansionQuote('factory');
  expect(quote.fill).toBeGreaterThan(0);
  expect(quote.cost.Regolith).toBe(quote.fill);
  expect(await production.expandFactory('factory', 0, quote.fill)).toBe(false);
  expect(production.message).toMatch(/Not enough materials/i);
  expect(mesh.getVerticesData('position')![index(64, 64) + 1]).toBe(10);
  await inventory.addItem(player, createCraftedItem('regolith', quote.fill));
  expect(await production.expandFactory('factory', 0, quote.fill + 1)).toBe(false);
  expect(production.message).toMatch(/Ground changed/);
  expect(await production.expandFactory('factory', 0, quote.fill, quote.yieldQty + 1)).toBe(false);
  expect(production.message).toMatch(/Ground changed/);
  const quantity = (id: string) => inventory.items.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
  expect(quantity('iron')).toBe(30);
  expect(await production.expandFactory('factory', 0, quote.fill), production.message).toBe(true);
  expect(production.data.units.factory.expanded).toBe(true);
  expect(quantity('iron')).toBe(24);
  expect(quantity('regolith')).toBe(0);
  expect(mesh.getVerticesData('position')![index(64, 64) + 1]).toBeCloseTo(10.3, 5);
  await vi.waitFor(() => {
    const row = useTerrainStore().chunks[WorldManager.persistenceKey('0_0')];
    expect(row?.vertexData.find((p) => p.x === 64 && p.y === 64)?.height).toBeCloseTo(10.3, 5);
  });
  expect(await production.load()).toBe(true);
  expect(production.data.units.factory.expanded).toBe(true);
});

it('refuses an expansion whose level border would alter protected ground beneath a nearby structure', async () => {
  const { useProductionStore } = await import('@/stores/productionStore');
  const { useInventoryStore } = await import('@/stores/inventoryStore');
  const { usePlayerStore } = await import('@/stores/playerStore');
  const { BuildRegistry } = await import('@/models/building/BuildRegistry');
  const player = 'factory-neighbour';
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 100;
  for (const [id, q] of [['iron', 30], ['wire', 20], ['power_core', 4], ['regolith', 100]] as const)
    await inventory.addItem(player, createCraftedItem(id, q));
  const factory = {
    id: 'factory', blueprintId: 'industrial_factory_01', factoryLayout: 1 as const,
    position: { x: center, y: 10.3, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: player,
  };
  const radius = BuildRegistry.getById('water_tank_01')?.footprintRadius ?? 2;
  const neighbour = {
    id: 'nearby', blueprintId: 'water_tank_01',
    position: { x: center + factoryFootprint(true).width / 2 + radius + 0.31, y: 10, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: player,
  };
  useBuildingStore().placedBuildings = [factory, neighbour];
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 10, chunkId: '0_0' }) });
  const production = useProductionStore();
  expect(production.factoryExpansionQuote('factory').issue).toMatch(/clear ground/);
  expect(await production.expandFactory('factory')).toBe(false);
  expect(production.message).toMatch(/clear ground/);
  expect(inventory.items.filter((i) => i.id === 'iron').reduce((n, i) => n + i.quantity, 0)).toBe(30);
  expect(production.data.units.factory?.expanded).toBeUndefined();
  expect(mesh.getVerticesData('position')![index(72, 64) + 1]).toBe(10);
  useBuildingStore().placedBuildings = [factory];
  expect(production.factoryExpansionQuote('factory').issue).toBeUndefined();
  expect(production.factoryExpansionQuote('factory').fill).toBeGreaterThan(0);
});


it('keeps a cross-chunk border blocked until both terrain grids are ready', () => {
  useBuildingStore().placedBuildings = [];
  const neighbour = mesh.clone('terrain_chunk_1_0');
  if (!neighbour) throw Error('Could not create loading seam fixture');
  neighbour.makeGeometryUnique();
  neighbour.position.x = 128;
  let ready = false;
  neighbour.metadata = { terrainChunk: { isFullyReady: () => ready } };
  const terrain = TerrainModificationManager.getInstance();
  expect(terrain.previewFlattenAtPoint('0_0', 127, center, 12, 4, 6.5).blocked).toBe('loading');
  ready = true;
  const quote = terrain.previewFlattenAtPoint('0_0', 127, center, 12, 4, 6.5);
  expect(quote.blocked).toBeUndefined();
  expect(quote.regolithNeeded).toBeGreaterThan(0);
});
