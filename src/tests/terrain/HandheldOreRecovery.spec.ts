import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  Mesh,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { computeTerrainSurfaceNormals } from '@/models/terrain/TerrainNormals';
import { initVolumeKernel, clearVolumeKernelCache } from '@/models/terrain/VolumeKernel';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  ORE_VOLUME_PER_UNIT,
} from '@/models/terrain/UndergroundOre';
import WorldManager from '@/models/terrain/WorldManager';
import { startExcavation } from '@/services/ExcavationService';
import { VolumetricExcavationHandler } from '@/services/interactionHandlers/VolumetricExcavationHandler';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import type { ResourceChange } from '@/services/ActionFeedback';

let scene: Scene,
  engine: NullEngine,
  player: string,
  ordinal = 0,
  time: number;
let previousOrigin: Vector3, previousManager: typeof window.terrainManager;
function chunk(cx: number, cz: number) {
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(17 * 17),
    chunkX: cx,
    chunkY: cz,
    chunkSize: 16,
    resolution: 17,
    heightScale: 1,
  });
  for (let i = 0; i < buffers.positions.length; i += 3)
    buffers.positions[i + 1] = i / 3 < 17 * 17 ? 0 : -12;
  const mesh = new Mesh(`native:${cx}:${cz}`, scene),
    data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.uvs = buffers.uvs;
  data.normals = computeTerrainSurfaceNormals(buffers.positions, buffers.indices, 17);
  data.applyToMesh(mesh);
  mesh.material = new StandardMaterial('native-mat', scene);
  mesh.position.set(cx * 16, 0, cz * 16);
  mesh.computeWorldMatrix(true);
  const result = {
    key: `${cx}:${cz}`,
    getMesh: () => mesh,
    getMutablePositions: () => buffers.positions,
    getResolution: () => 17,
  };
  mesh.metadata = { isTerrainChunk: true, terrainChunk: result };
  return result;
}
beforeAll(async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
});
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  time = 1800000000000;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  previousOrigin = WorldManager.getGlobalPlayerPosition();
  previousManager = window.terrainManager;
  // Engineering mesh fixtures below use legacy raster metric addresses.
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  engine = new NullEngine();
  scene = new Scene(engine);
  vi.stubGlobal('scene', scene);
  const chunks = new Map<string, ReturnType<typeof chunk>>();
  for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) chunks.set(`${x}:${z}`, chunk(x, z));
  window.terrainManager = {
    loadedChunks: chunks,
    getChunkSize: () => 16,
    getChunkKey: (x: number, z: number) => `${x}:${z}`,
    sampleHeightAtEngine: () => ({ y: 0 }),
  } as unknown as NonNullable<typeof window.terrainManager>;
  player = 'handheld-vein-' + ++ordinal;
  usePlayerStore().setPlayerId(player);
  const pack = useInventoryStore();
  await pack.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  expect(await useProductionStore().load()).toBe(true);
  const auger = pack.createItemFromId('auger');
  if (!auger) throw Error('Missing auger factory');
  await pack.addItem(player, auger);
  const owned = pack.getItemById('auger');
  if (!owned) throw Error('Missing owned auger');
  await pack.equipItem(player, owned.stackId);
  startExcavation(scene);
  await Promise.resolve();
  useExcavationToolStore().ready = true;
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  window.terrainManager = previousManager;
  WorldManager.setGlobalPlayerPosition(previousOrigin);
  clearVolumeKernelCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('bores through real overburden into a discovered vein, banks fractional ore, pays actual raw units once and restores them', async () => {
  const production = useProductionStore(),
    tool = useExcavationToolStore();
  expect(tool.radius).toBe(0.75);
  const deposit = candidatesNear({ x: 12, y: -7, z: 12 }, 24, () => 0).find(
    (d) => d.center.x > 4 && d.center.x < 28 && d.center.z > 4 && d.center.z < 28
  );
  if (!deposit) throw Error('Missing generated vein in loaded field');
  expect(
    await production.transact((draft) => {
      draft.production.ore = discoverOre(newOreState(), [deposit]);
      return 'surveyed';
    })
  ).toBe(true);
  const handler = new VolumetricExcavationHandler();
  const receipts: ResourceChange[][] = [];
  let overburden = 0,
    enteredOre = false,
    totalOre = 0,
    strokes = 0,
    lastY = 1;
  for (let strike = 0; strike < 22 && totalOre < 1; strike++) {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const ray = new Ray(
      new Vector3(deposit.center.x, lastY + 2.5, deposit.center.z),
      Vector3.Down(),
      48
    );
    const hit = pickWorldRay(
      scene,
      ray,
      (m) => m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain
    );
    if (!hit?.hit || !hit.pickedPoint) throw Error('Missing real workface ray');
    // Descend with the advancing workface: every real hit stays within handheld reach.
    expect(hit.distance).toBeLessThanOrEqual(5);
    expect(hit.pickedPoint.y).toBeLessThan(lastY);
    lastY = hit.pickedPoint.y;
    if (hit.pickedPoint.y > deposit.center.y + deposit.radius) overburden++;
    expect(handler.getActions(hit)[0]).toMatchObject({
      text: 'Bore',
      icon: 'auger',
      disabled: false,
    });
    await handler.onInteract(hit, 'F', (changes) => receipts.push([...changes]));
    expect(production.message).not.toMatch(/No removable|Inventory full|Invalid/);
    const state = production.data.excavation;
    if (!state) throw Error('No accepted real cut');
    const ore = production.data.ore;
    if (!ore) throw Error('Missing saved ore ledger');
    const mined = ore.deposits[deposit.id].spent;
    const credit = ore.loose[deposit.id] ?? 0;
    strokes++;
    enteredOre ||= credit > 0 || mined > 0;
    if (credit > 1e-6 && mined === 0) expect(production.message).toContain(' / 2 m³ toward ');
    const snapshot = JSON.stringify(production.data),
      inventory = JSON.stringify(useInventoryStore().items),
      count = receipts.length;
    expect(handler.canInteract(hit)).toBe(true);
    expect(handler.getActions(hit)[0].disabled).toBe(true);
    await handler.onInteract(hit, 'F', (changes) => receipts.push([...changes]));
    expect(JSON.stringify(production.data)).toBe(snapshot);
    expect(JSON.stringify(useInventoryStore().items)).toBe(inventory);
    expect(receipts).toHaveLength(count);
    totalOre = useInventoryStore()
      .items.filter((i) => i.id === deposit.itemId)
      .reduce((n, i) => n + i.quantity, 0);
    expect(totalOre).toBe(mined);
    expect(credit).toBeLessThan(ORE_VOLUME_PER_UNIT);
    time = Math.ceil(state.manualReadyAt ?? time) + 1;
  }
  expect(overburden).toBeGreaterThan(2);
  expect(enteredOre).toBe(true);
  expect(totalOre).toBeGreaterThan(0);
  expect(
    receipts
      .flat()
      .filter((r) => r.itemId === deposit.itemId)
      .reduce((n, r) => n + r.delta, 0)
  ).toBe(totalOre);
  console.info(
    'HANDHELD_ORE_RECOVERY',
    JSON.stringify({
      strokes,
      overburden,
      oreUnits: totalOre,
      reachedDepth: -lastY,
      veinTopDepth: -(deposit.center.y + deposit.radius),
      removedVolume: production.data.excavation?.removedVolume,
    })
  );
  const saved = JSON.parse(JSON.stringify(production.data));
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  expect(await useProductionStore().load()).toBe(true);
  expect(useProductionStore().data).toEqual(saved);
  expect(useInventoryStore().getItemById(deposit.itemId)?.quantity).toBe(totalOre);
}, 30000);
