import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { models } from '@/models/biology/FungalGeometry';
import { districtRoutes, lanes, TOWER } from '@/services/DistrictRoutes';
import BuildingSpawnService from '@/services/BuildingSpawnService';

it('opens a clear entrance, branches at maturity and grows removable belt and walkway openings', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(100);
  try {
    const buildings = useBuildingStore(),
      production = useProductionStore();
    const site = {
      id: 'living',
      blueprintId: DOME,
      position: { x: 0, y: 0, z: 0 },
      anchorVersion: 2 as const,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'self',
    };
    const tower = { ...site, id: 'tower', blueprintId: TOWER, position: { x: -32, y: 0, z: 0 } };
    const storage = {
      ...site,
      id: 'buffer',
      blueprintId: 'storage_depot_01',
      position: { x: 30, y: 0, z: 0 },
    };
    buildings.placedBuildings = [site, storage, tower];
    const bio = newBiosphere();
    const bed = (bio.beds.living = newHabitat(site.id));
    production.data.biology = bio;
    const camera = new FreeCamera('visitor', new Vector3(0, 1.5, 22), scene);
    const step = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        camera.getViewMatrix(true);
        scene.onBeforeRenderObservable.notifyObservers(scene);
      }
    };
    await BuildingSpawnService.spawnSingleBuilding(scene, buildings, site);
    const root = scene.getTransformNodeByName('placed_living_root');
    const model = root && models.get(root);
    if (!model) throw Error('No living model');
    expect(model.bell.scaling.y).toBeLessThan(0.12);
    expect(model.brood[0].isEnabled()).toBe(false);
    expect(model.forest.trees.isEnabled()).toBe(false);
    Object.assign(bed, { growth: 1, forest: 1, pods: 2, cycles: 1, pollinators: 1 });
    step(22);
    expect(model.brood.every((n) => n.isEnabled())).toBe(true);
    expect(model.pods.filter((n) => n.isEnabled())).toHaveLength(2);
    expect(model.forest.trees.isEnabled()).toBe(true);
    expect(model.folds[0].isEnabled()).toBe(true);
    camera.position.set(0, 1.5, 9);
    step(12);
    expect(model.folds[0].isEnabled()).toBe(false);
    for (const m of scene.meshes) m.computeWorldMatrix(true);
    for (const x of [-0.6, 0, 0.6])
      for (const y of [0.5, 1.8]) {
        const hit = scene.pickWithRay(new Ray(new Vector3(x, y, 11), new Vector3(0, 0, -1), 6));
        expect(hit?.pickedMesh?.name).toBeUndefined();
      }
    const membrane = model.bell.getChildMeshes(true).find((m) => m.name.endsWith('_film'));
    if (!membrane) throw Error('No membrane');
    const original = membrane.getTotalIndices();
    production.data.lines = [
      {
        kind: 'belt',
        from: 'buffer',
        to: 'living',
        item: 'soil',
        sections: 4,
        progress: 0,
        paused: false,
        fast: false,
        reserve: 0,
        id: 'feed',
        bends: [],
      },
    ];
    step(8);
    const belt = membrane.getTotalIndices();
    expect(belt).toBeLessThan(original);
    lanes.set(
      scene,
      districtRoutes([site, tower], () => 0)
    );
    step(8);
    expect(membrane.getTotalIndices()).toBeLessThan(belt);
    lanes.delete(scene);
    production.data.lines = [];
    step(8);
    expect(membrane.getTotalIndices()).toBe(original);
    BuildingSpawnService.despawnSingleBuilding(scene, 'living');
    step(8);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
  }
});
