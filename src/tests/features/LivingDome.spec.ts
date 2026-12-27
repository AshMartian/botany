import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import {
  DOME,
  newBiosphere,
  newHabitat,
  sporeSites,
  sporeMaturity,
} from '@/models/biology/Biosphere';
import { traceVeins } from '@/models/biology/Membrane';
import { budAngles } from '@/models/biology/Fusion';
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
    expect(model.veins.growth).toBe(0);
    const membrane = model.bell.getChildMeshes(true).find((m) => m.name.endsWith('_film'));
    if (!membrane) throw Error('No membrane');
    expect(model.bell.position.y).toBeLessThan(0);
    expect(model.doors.isEnabled()).toBe(false);
    expect(model.fan.isEnabled()).toBe(true);
    expect(model.fan.isPickable).toBe(false);
    const radiusAt = (y: number) => {
      const p = membrane.getVerticesData('position');
      if (!p) throw Error('Missing membrane vertices');
      let nearest = Infinity,
        r = 0;
      for (let i = 0; i < p.length; i += 3) {
        const delta = Math.abs(p[i + 1] - y);
        if (delta >= nearest) continue;
        nearest = delta;
        r = Math.hypot(p[i], p[i + 2]);
      }
      return r;
    };
    bed.growth = 0.18;
    step(22);
    expect(model.bell.position.y).toBeCloseTo(0);
    expect(radiusAt(2)).toBeLessThan(0.4 * radiusAt(5.7));
    bed.growth = 0.5;
    step(18);
    expect(model.veins.growth).toBeCloseTo(0.5);
    expect(radiusAt(2)).toBeGreaterThan(0.88 * radiusAt(5.7));
    expect(model.doors.isEnabled()).toBe(false);
    bed.growth = 0.63;
    step(22);
    expect(model.doors.isEnabled()).toBe(true);
    expect(model.fan.isEnabled()).toBe(false);
    expect(model.brood.every((n) => !n.isEnabled())).toBe(true);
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

    // A section through either bud must have no internal wall, and must
    // still encounter the far side of the pressure envelope.
    for (const a of budAngles) {
      const axis = new Vector3(Math.sin(a), 0, Math.cos(a));
      for (const y of [0.45, 1.86]) {
        for (const x of [-0.52, 0.52]) {
          const origin = axis.scale(1.7).add(new Vector3(Math.cos(a) * x, y, -Math.sin(a) * x));
          const hit = scene.pickWithRay(new Ray(origin, axis, 12));
          expect(hit?.pickedMesh?.name).toMatch(/_mantle_film$/);
          expect(hit?.distance).toBeGreaterThan(8.1);
        }
      }
    }
    expect(model.veins.growth).toBeCloseTo(1);
    // Interlock both ways, including a stop in the centre of the chamber.
    const [outside, inside] = model.folds;
    for (const [z, outerOpen, innerOpen] of [
      [6.25, false, true],
      [3.1, false, true],
      [6.2, true, false],
      [10, true, false],
      [17, false, false],
    ] as const) {
      camera.position.z = z;
      for (let i = 0; i < 13; i++) {
        step(1);
        const radius = (m: typeof outside) =>
          m.isEnabled() ? Math.abs(m.getVerticesData('position')?.[0] ?? 0) : 1;
        expect(Math.min(radius(outside), radius(inside))).toBeLessThan(0.001);
      }
      expect(outside.isEnabled()).toBe(!outerOpen);
      expect(inside.isEnabled()).toBe(!innerOpen);
    }
    const rest = outside.getVerticesData('position')?.[2];
    step(5);
    expect(outside.getVerticesData('position')?.[2]).not.toEqual(rest);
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
    const second = {
      ...site,
      id: 'east',
      position: { x: 30, y: 1, z: 0 },
      rotation: { x: 0, y: Math.sin(0.36), z: 0, w: Math.cos(0.36) },
    };
    buildings.placedBuildings = [site, second];
    bio.beds.east = { ...newHabitat('east'), growth: 1 };
    await BuildingSpawnService.spawnSingleBuilding(scene, buildings, second);
    lanes.set(
      scene,
      districtRoutes([site, second], () => 0)
    );
    step(12);
    const joints = scene.meshes.filter((m) => m.name.endsWith('_passage_film'));
    expect(joints).toHaveLength(2);
    // Compare the actual world-space boundary samples, including grade
    // and rotated building anchors.
    const rims = joints.map((m) => {
      const data = m.getVerticesData('position');
      if (!data) throw Error('Missing connecting membrane');
      const world = m.computeWorldMatrix(true);
      return Array.from({ length: 41 }, (_, i) =>
        Vector3.TransformCoordinates(Vector3.FromArray(data, data.length - 123 + 3 * i), world)
      );
    });
    expect(Math.max(...rims[0].map((p, i) => Vector3.Distance(p, rims[1][40 - i])))).toBeLessThan(
      0.001
    );
    const crossing = new Ray(new Vector3(5, 6.95, 0), new Vector3(1, 1 / 14, 0).normalize(), 20);
    expect(scene.pickWithRay(crossing, (m) => m.name.endsWith('_film'))?.hit).toBe(false);
    lanes.delete(scene);
    step(8);
    expect(joints.every((m) => m.isDisposed())).toBe(true);
    BuildingSpawnService.despawnSingleBuilding(scene, 'east');
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
    bio.patches.living = { x: 400, z: 50, quality: 0.4, radius: 18, carry: 0 };
    const key = sporeSites('living')[0];
    bio.patches[key] = { x: 400, z: 80, quality: 0, radius: 0, carry: 0, sporeAge: 3 };
    step(2);
    const spores = scene.getMeshByName(key + '_spores_tissue');
    expect(spores?.isEnabled()).toBe(true);
    expect(spores?.checkCollisions).toBe(false);
    Object.assign(bio.patches[key], { quality: 0.58, radius: 6, sporeAge: sporeMaturity });
    step(1);
    expect(spores?.isDisposed()).toBe(true);
    const patch = scene.getMeshByName(key + '_nursery_tissue');
    expect(patch?.isEnabled()).toBe(true);
    expect(patch?.isPickable).toBe(false);
    buildings.placedBuildings.push({ ...site, id: 'sprout', position: { x: 0, y: 0, z: 30 } });
    step(12);
    expect(patch?.isEnabled()).toBe(false);
    BuildingSpawnService.despawnSingleBuilding(scene, 'living');
    step(8);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('feeds a lateral fork through the connected vein before crossing a cell centre', () => {
  const size = 32;
  const pixels = new Uint8ClampedArray(4 * size * size).fill(255);
  const at = (x: number, y: number) => 4 * (y * size + x);
  for (let y = 0; y < size; y++) pixels[at(2, y)] = 0;
  for (let x = 2; x < 18; x++) pixels[at(x, 14)] = 0;
  traceVeins(pixels, size);
  const age = (x: number, y: number) => pixels[at(x, y) + 1];
  expect(age(2, 0)).toBe(0);
  expect(age(2, 14)).toBeLessThan(age(14, 14));
  expect(age(14, 14)).toBeLessThan(age(14, 8));
  expect(age(2, 30)).toBeGreaterThan(age(2, 14));
  // The longer side branch finishes after the direct route to the crown.
  expect(age(16, 14)).toBe(255);
});
