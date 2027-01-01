import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  Mesh,
  NullEngine,
  Quaternion,
  Scene,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { domeOverlapIssue, naturalDomeElevation } from '@/models/biology/DomeSpacing';
import { DomeSpore } from '@/models/inventory/items/Biology';
import { Regolith } from '@/models/inventory/items';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingPlacementService from '@/services/BuildingPlacementService';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';

const player = 'spore-planter';
const site = (id: string, x: number, z = 0, yaw = 0, y = 0) => ({
  id,
  blueprintId: DOME,
  position: { x, y, z },
  rotation: Quaternion.FromEulerAngles(0, yaw, 0),
  placedByPlayerId: player,
});

it('checks door clearance, grade and seam angles at both ends of a shared wall', () => {
  const parent = site('a', 0),
    side = site('b', 14);
  for (const d of [12, 14, 16.6]) expect(domeOverlapIssue(parent, site('next', d))).toBe('');
  for (const d of [11.99, 16.61]) expect(domeOverlapIssue(parent, site('next', d))).toMatch(/12/);
  expect(domeOverlapIssue(parent, site('above', 14, 0, 0, 0.19))).toMatch(/level/);
  expect(domeOverlapIssue(parent, site('front', 0, 14))).toMatch(/airlock/);
  expect(domeOverlapIssue(parent, site('turn', 14, 0, -Math.PI / 2))).toMatch(/airlock/);
  expect(domeOverlapIssue(parent, side, [parent, side, site('c', -14)])).toBe('');
  for (const x of [0, 14]) {
    const branch = site('c', x, -14);
    expect(domeOverlapIssue(parent, side, [parent, side, branch])).toMatch(/seams/);
    expect(domeOverlapIssue(side, parent, [parent, side, branch])).toMatch(/seams/);
  }
});

it('permits natural growth only over loaded ground within reach of the roots', () => {
  const p = { x: 27, y: 2, z: 48 };
  expect(naturalDomeElevation(p, () => 2)).toBe(2);
  // A gently tilting site can shift its floor up 6.5 cm without grading.
  expect(naturalDomeElevation(p, (x) => 2 + 0.015 * (x - p.x))).toBeCloseTo(2.065);
  expect(naturalDomeElevation(p, (x) => (x > 36 ? undefined : 2))).toBeUndefined();
  expect(naturalDomeElevation(p, (_, z) => (z < 40 ? 1 : 2))).toBeUndefined();
  expect(naturalDomeElevation(p, (x) => (x < 24 ? 2.3 : 2))).toBeUndefined();
});

it('previews and pays for a joined dome, preserving the parent, blocked paths and other buildings', async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    inventory = useInventoryStore();
  usePlayerStore().setPlayerId(player);
  const center = (64 * 128) / 127;
  const anchor = site('parent', center, center, 0, 10);
  const x = center + 14;
  const surface = new Mesh('terrain_chunk_0_0', scene);
  const terrain = TerrainModificationManager.getInstance();
  const manager = window.terrainManager;
  const service = new BuildingPlacementService(scene);
  try {
    new FreeCamera('camera', new Vector3(center, 20, center), scene);
    // The existing plot has a small irregularity where both radii overlap.
    // Only the depression beyond the protected footprint should be filled.
    const data = new VertexData();
    data.positions = [];
    data.indices = [];
    for (let z = 0; z < 128; z++)
      for (let c = 0; c < 128; c++) {
        const i = z * 128 + c;
        const old = c === 70 && z === 64;
        const fill = c >= 81 && c <= 83 && z >= 63 && z <= 65;
        data.positions.push((c * 128) / 127, old ? 9.95 : fill ? 9.5 : 10, (z * 128) / 127);
        if (z < 127 && c < 127) data.indices.push(i, i + 128, i + 1, i + 1, i + 128, i + 129);
      }
    data.normals = [];
    VertexData.ComputeNormals(data.positions, data.indices, data.normals);
    data.applyToMesh(surface, true);
    terrain.setScene(scene);
    const height = (i: number) => surface.getVerticesData('position')?.[(64 * 128 + i) * 3 + 1];
    const original = height(70);
    const radius = buildings.availableBlueprints.find((b) => b.id === DOME)?.footprintRadius ?? 2.2;
    buildings.placedBuildings = [anchor];
    expect(terrain.previewFlattenAtPoint('0_0', x, center, 10, radius, radius + 2.5).blocked).toBe('foundation');
    expect(terrain.previewFlattenAtPoint('0_0', x, center, 10, radius, radius + 2.5, undefined, undefined, true).blocked).toBeUndefined();
    window.terrainManager = {
      sampleHeightAtEngine: () => ({ y: 10, chunkId: '0_0' }),
    } as unknown as typeof manager;
    buildings.placedBuildings = [anchor];
    const bio = (production.data.biology = newBiosphere());
    const parent = (bio.beds.parent = newHabitat(anchor.id));
    parent.growth = 1;
    buildings.worldBuild = { focusId: anchor.id };
    await inventory.initializeInventory(player);
    await inventory.addItem(player, new DomeSpore());
    await inventory.addItem(player, new Regolith(12));
    const item = inventory.items.find((i) => i.id === 'dome_spore');
    if (!item) throw Error('No spore');
    expect(buildings.startPlacementFromInventory(item.stackId, DOME)).toBe(true);
    await vi.waitFor(() => expect(service.getGhostMesh()).not.toBeNull());
    const aim = (px = x, pz = center) => {
      buildings.worldAim = { x: px, z: pz };
      scene.onBeforeRenderObservable.notifyObservers(scene);
      return buildings.canPlace;
    };
    expect(aim(center + 10)).toBe(false);
    expect(aim(center + 26)).toBe(true);
    expect(aim(center, center + 14)).toBe(false);
    expect(service.routeConflict).toMatch(/airlock/);
    expect(aim()).toBe(true);
    service.rotateGhost(-Math.PI / 2);
    expect(buildings.canPlace).toBe(false);
    service.rotateGhost(Math.PI / 2);
    expect(buildings.canPlace).toBe(true);
    buildings.placedBuildings.push({
      ...site('tank', x + 7, center),
      blueprintId: 'water_tank_01',
    });
    expect(terrain.previewFlattenAtPoint('0_0', x, center, 10, radius, radius + 2.5, undefined, undefined, true).blocked).toBe('foundation');
    expect(aim()).toBe(false);
    buildings.placedBuildings.pop();
    buildings.placedBuildings.push({
      ...site('storage', x + 27, center),
      blueprintId: 'storage_depot_01',
    });
    production.data.lines = [
      {
        kind: 'belt',
        id: 'feed',
        from: 'storage',
        to: 'parent',
        item: 'soil',
        bends: [],
        reserve: 0,
        paused: false,
        fast: false,
        progress: 0,
        sections: 5,
      },
    ];
    expect(aim()).toBe(false);
    expect(service.routeConflict).toMatch(/reroute/);
    production.data.lines = [];
    expect(aim()).toBe(true);
    parent.health = 0;
    service.confirmPlacementAttempt();
    expect(buildings.canPlace).toBe(false);
    expect(inventory.getItemById('dome_spore')).toBeDefined();
    parent.health = 1;
    expect(aim()).toBe(true);
    service.rotateGhost(0);
    const fill = buildings.earthworksPreview.regolithNeeded;
    expect(fill).toBeGreaterThan(0);
    service.confirmPlacementAttempt();
    await vi.waitFor(() => expect(buildings.placedBuildings).toHaveLength(3));
    expect(inventory.getItemById('dome_spore')).toBeUndefined();
    expect(inventory.getItemById('regolith')?.quantity).toBe(12 - fill);
    expect(height(70)).toBe(original);
    expect(height(82)).toBeCloseTo(10);
  } finally {
    window.terrainManager = manager;
    terrain.flush();
    service.dispose();
    scene.dispose();
    engine.dispose();
  }
});
