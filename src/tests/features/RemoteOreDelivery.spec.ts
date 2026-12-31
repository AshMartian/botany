import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { unitFor, type ProductionState } from '@/models/machines/Production';
import { setManualFreight } from '@/models/machines/FreightOrders';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  ORE_VOLUME_PER_UNIT,
  validOreState,
} from '@/models/terrain/UndergroundOre';
import { initVolumeKernel } from '@/models/terrain/VolumeKernel';
import WorldManager from '@/models/terrain/WorldManager';
import { colonyNavigation } from '@/services/ColonyNavigation';
import { ExcavationService } from '@/services/ExcavationService';
import { remoteHeight, warmRemoteTerrain } from '@/services/RemoteTerrain';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useTerrainStore } from '@/stores/terrainStore';

const pilot = 'remote-ore';
const load = async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(pilot);
  await useInventoryStore().initializeInventory(pilot);
  const store = useProductionStore();
  expect(await store.load(), store.message).toBe(true);
  return store;
};

it('drills through native terrain with no loaded chunks, reloads a truck in transit and delivers the finite vein exactly once', async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const origin = WorldManager.getGlobalPlayerPosition();
  vi.stubGlobal('terrainManager', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  try {
    WorldManager.setGlobalPlayerPosition(new Vector3(14500, 0, 7200));
    let store = await load();
    const x = 21 * 128 + 60,
      z = 24 * 128 + 60;
    const source = Float32Array.from(
      { length: 128 ** 2 },
      (_, i) => (212 + (i % 128) * 0.022 - Math.floor(i / 128) * 0.016) / 512
    );
    await useTerrainStore().pinTerrainBase('21_24', source);
    await warmRemoteTerrain(x, z);
    const at = (x: number, z: number) => {
      const y = remoteHeight(x, z);
      if (y === null) throw new Error('Missing native ground');
      return { x, y, z };
    };
    const vein = candidatesNear(at(x, z), 18, remoteHeight).find(
      (d) => d.id === 'ore-v1:raster:114:130'
    );
    if (!vein) throw new Error('Expected a surveyed vein');
    const { itemId, capacity, id } = vein;
    const sites = [
      ['rig', 'excavator_01', 12, 0],
      ['truck', 'hauler_01', 19, 5],
      ['depot', 'storage_depot_01', 25, 0],
      ['pad', 'rover_pad_01', 22, 14],
      ['power', 'solar_array_01', 19, -20],
    ] as const;
    const anchors = sites.map(([id, blueprintId, dx, dz]) => ({
      id,
      blueprintId,
      globalPosition: at(vein.center.x + dx, vein.center.z + dz),
    }));
    const mount = () => {
      const eye = WorldManager.getGlobalPlayerPosition();
      useBuildingStore().placedBuildings = anchors.map(({ globalPosition: p, ...site }) => ({
        ...site,
        globalPosition: p,
        position: { x: p.x - eye.x, y: p.y, z: p.z - eye.z },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: pilot,
        anchorVersion: 2,
      }));
    };
    mount();
    expect(
      await store.transact(({ production }) => {
        production.ore = discoverOre(newOreState(), [vein]);
        unitFor(production, 'rig').oreDepositId = id;
        setManualFreight(unitFor(production, 'truck'), {
          sourceId: 'rig',
          destinationId: 'depot',
          itemId,
        });
        return '';
      })
    ).toBe(true);
    const excavation = new ExcavationService(scene);
    const tick = () => store.tick((state) => colonyNavigation(scene, state, excavation));
    const check = (state: ProductionState) => {
      const { ore, excavation } = state;
      if (!ore || !excavation) throw new Error('Expected a cut and ore ledger');
      const { truck, rig, depot } = state.units;
      const spent = ore.deposits[id].spent;
      expect(validOreState(JSON.parse(JSON.stringify(ore)))).toBe(true);
      expect(spent).toBe(
        (rig.stock[itemId] ?? 0) + (truck.cargo?.quantity ?? 0) + (depot.stock[itemId] ?? 0)
      );
      expect(ore.delivered[itemId]).toBe(depot.stock[itemId] ?? 0);
      const rubble = Object.values(excavation.autoRemainder ?? {}).reduce((a, b) => a + b, 0);
      expect(excavation.removedVolume).toBeCloseTo(
        rubble + spent * ORE_VOLUME_PER_UNIT + (ore.loose[id] ?? 0),
        4
      );
    };
    for (let i = 0; i < 5; i++) await tick();
    expect(store.data.units.rig.status).toContain('Boring access');
    expect(store.data.ore?.deposits[id].spent).toBe(0);
    expect(store.data.excavation?.removedVolume).toBeGreaterThan(0);
    for (let i = 0; i < 200 && !store.data.units.truck.cargo; i++) await tick();
    expect(store.data.units.truck.cargo?.itemId, JSON.stringify(store.data.units)).toBe(itemId);
    expect(store.data.ore?.delivered[itemId]).toBe(0);
    check(store.data);
    const loadedDistance = store.data.units.truck.motion?.odometer ?? 0;
    const cuts = JSON.stringify(store.data.excavation);
    WorldManager.setGlobalPlayerPosition(new Vector3(12800, 0, 6900));
    store = await load();
    mount();
    expect(remoteHeight(x, z)).toBeNull();
    expect(JSON.stringify(store.data.excavation)).toBe(cuts);
    expect(store.data.units.truck.cargo?.itemId).toBe(itemId);
    check(store.data);
    for (let i = 0; i < 1200 && store.data.hauled < capacity; i++) await tick();
    expect(store.data.hauled, JSON.stringify(store.data.units)).toBe(capacity);
    expect(store.data.units.truck.motion?.odometer).toBeGreaterThan(loadedDistance);
    expect(store.data.ore?.deposits[id].spent).toBe(capacity);
    expect(store.data.units.depot.stock[itemId]).toBe(capacity);
    const finalVolume = store.data.excavation?.removedVolume;
    for (let i = 0; i < 12; i++) await tick();
    expect(store.data.excavation?.removedVolume).toBe(finalVolume);
    expect(store.data.units.truck.cargo).toBeUndefined();
    check(store.data);
    expect(fetch).not.toHaveBeenCalled();
    expect(scene.meshes).toHaveLength(0);
  } finally {
    vi.unstubAllGlobals();
    WorldManager.setGlobalPlayerPosition(origin);
    scene.dispose();
    engine.dispose();
  }
}, 60000);
