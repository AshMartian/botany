import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { graftRoute } from '@/models/biology/Grafts';
import { startDistrictTransit } from '@/services/DistrictTransit';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import BuildingPlacementService from '@/services/BuildingPlacementService';
import { BuildRegistry } from '@/models/building/BuildRegistry';

const dome = (id: string, x: number, yaw = 0) => ({
  id,
  blueprintId: DOME,
  position: { x, y: 0, z: 0 },
  anchorVersion: 2 as const,
  rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
  placedByPlayerId: 'self',
});

it('preserves the earthworks clearance and refuses a blocked, steep or ungrounded graft', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const parent = dome('parent', 0),
    child = dome('child', 26);
  useBuildingStore().placedBuildings = [parent];
  const placement = new BuildingPlacementService(scene);
  try {
    const service = placement as any;
    service.currentBlueprint = BuildRegistry.getById(DOME);
    service.targetGhostPosition = new Vector3(24, 0, 0);
    expect(service.validatePosition()).toBe(false);
    service.targetGhostPosition.x = 26;
    expect(service.validatePosition()).toBe(true);
    const route = () => graftRoute(parent, child, [parent, child], []);
    expect(route()).toBeUndefined();
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
    expect(route()?.d).toBe(26);
    expect(
      graftRoute(
        parent,
        child,
        [parent, child, { ...dome('bin', 13), blueprintId: 'storage_depot_01' }],
        []
      )
    ).toBeUndefined();
    expect(
      graftRoute(
        parent,
        child,
        [parent, child],
        [
          {
            from: 'parent',
            to: 'child',
            kind: 'belt',
            bends: [],
            fast: false,
            reserve: 0,
            item: 'soil',
          },
        ]
      )
    ).toBeUndefined();
    expect(graftRoute(dome('parent', 0, Math.PI / 2), child, [parent, child], [])).toBeUndefined();
    child.position.y = 2;
    expect(route()).toBeUndefined();
    child.position.y = 0;
    child.position.x = 34;
    expect(route()?.d).toBe(34);
    child.position.x = 35;
    expect(route()).toBeUndefined();
  } finally {
    placement.dispose();
    engine.dispose();
    vi.unstubAllGlobals();
  }
});

it('extends two living lobes, opens a continuous sloped walk and reseals when its neighbour dies', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const parent = dome('parent', 0, -0.57),
    child = dome('child', 26, 0.23);
  child.position.y = 0.32;
  const sites = useBuildingStore();
  sites.placedBuildings = [parent, child];
  const bio = newBiosphere();
  bio.beds.parent = { ...newHabitat('parent'), growth: 1, forest: 1 };
  bio.beds.child = { ...newHabitat('child'), growth: 0.85, forest: 0.4 };
  useProductionStore().data.biology = bio;
  scene.activeCamera = new FreeCamera('cam', new Vector3(12, 3, 15), scene);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(100);
  vi.stubGlobal('terrainManager', {
    sampleHeightAtEngine: (x: number) => ({ y: Math.min(0.32, Math.max(0, (x - 9) * 0.04)) }),
  });
  const advance = () => {
    for (let k = 0; k < 22; k++) scene.onBeforeRenderObservable.notifyObservers(scene);
    for (const m of scene.meshes) m.computeWorldMatrix(true);
  };
  const joints = () =>
    scene.meshes.filter((m) => m.name.includes('_graft_') && m.name.endsWith('_film'));
  const obstruction = (z: number, y: number) =>
    scene.pickWithRay(
      new Ray(new Vector3(2, y, z), new Vector3(1, 0.32 / 22, 0).normalize(), 22),
      (m) => m.checkCollisions && m.isEnabled()
    )?.pickedMesh?.name;
  try {
    for (const s of [parent, child])
      await BuildingSpawnService.spawnSingleBuilding(scene, sites, s);
    advance();
    expect(joints()).toHaveLength(2);
    expect(obstruction(0, 1)).toMatch(/_film$/);
    const [l, r] = joints().sort(
      (a, b) =>
        a.getBoundingInfo().boundingBox.minimumWorld.x -
        b.getBoundingInfo().boundingBox.minimumWorld.x
    );
    expect(l.getBoundingInfo().boundingBox.maximumWorld.x).toBeLessThan(
      r.getBoundingInfo().boundingBox.minimumWorld.x
    );
    Object.assign(bio.beds.child, { growth: 1, forest: 1 });
    advance();
    const rims = joints().map((m) => {
      const data = m.getVerticesData('position');
      if (!data) throw Error('Missing graft');
      return Array.from({ length: 41 }, (_, i) => {
        const sample = (row: number) =>
          Vector3.TransformCoordinates(
            Vector3.FromArray(data, data.length - 123 * row + i * 3),
            m.getWorldMatrix()
          );
        const point = sample(1);
        return { point, tangent: point.subtract(sample(2)).normalize() };
      });
    });
    for (const [i, p] of rims[0].entries()) {
      const q = rims[1][40 - i];
      expect(Vector3.Distance(p.point, q.point)).toBeLessThan(0.001);
      expect(Vector3.Dot(p.tangent, q.tangent)).toBeLessThan(-0.9999);
    }
    // Check the walkable surface and arched ceiling immediately either side
    // of the join. Both halves remain pickable for the player's ground rays.
    for (const x of [12.95, 13.05]) {
      const origin = new Vector3(x, 1.63, 0);
      const floor = scene.pickWithRay(new Ray(origin, Vector3.Down(), 2));
      expect(floor?.pickedPoint?.y).toBeCloseTo(0.115 + (x - 9) * 0.04, 3);
      expect(scene.pickWithRay(new Ray(origin, Vector3.Up(), 2))?.pickedMesh?.name).toMatch(
        /_graft_.*_film$/
      );
    }
    for (const z of [-0.62, 0, 0.62])
      for (const y of [0.46, 1.1, 1.92]) expect(obstruction(z, y)).toBeUndefined();
    startDistrictTransit(scene);
    advance();
    expect(scene.getMeshByName('District transit')).toBeTruthy();
    for (const z of [-0.62, 0, 0.62])
      for (const y of [0.46, 1.1, 1.92]) expect(obstruction(z, y)).toBeUndefined();
    bio.beds.child.health = 0;
    advance();
    expect(joints()).toHaveLength(0);
    expect(obstruction(0, 1)).toMatch(/_film$/);
    expect(scene.meshes.some((m) => m.name.endsWith('_passage_film'))).toBe(false);
  } finally {
    for (const s of [parent, child]) BuildingSpawnService.despawnSingleBuilding(scene, s.id);
    engine.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
