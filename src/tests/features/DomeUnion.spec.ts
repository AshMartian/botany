import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore, type PlacedBuildingData as Site } from '@/stores/buildingStore';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { budAngles, shellSegments } from '@/models/biology/DomeProfile';
import { archRows, domeNeighbors } from '@/models/biology/Union';
import BuildingSpawnService from '@/services/BuildingSpawnService';

function site(id: string, yaw: number, x = 0, z = 0): Site {
  return {
    id,
    blueprintId: DOME,
    position: { x, y: 0, z },
    anchorVersion: 2,
    rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    placedByPlayerId: 'self',
  };
}
it('welds the real shells at both moving daughter rims and clears the interior without a tunnel', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine),
    sites = useBuildingStore(),
    bio = newBiosphere();
  scene.activeCamera = new FreeCamera('camera', new Vector3(0, 2, 12), scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(100);
  const parent = site('source', 0.41);
  const daughters = budAngles.map((angle, i) => {
    const heading = angle + 0.41;
    const side = site(
      'child' + i,
      heading + Math.sign(angle) * (Math.PI - Math.abs(angle)),
      13.4 * Math.sin(heading),
      13.4 * Math.cos(heading)
    );
    side.parentDomeId = parent.id;
    side.position.y = i * 0.15;
    return side;
  });
  const family = [parent, ...daughters];
  sites.placedBuildings = family;
  bio.beds.source = { ...newHabitat('source'), growth: 1, forest: 1 };
  useProductionStore().data.biology = bio;
  const step = () => {
    for (let k = 0; k < 6; k++) scene.onBeforeRenderObservable.notifyObservers(scene);
    for (const m of scene.meshes) m.computeWorldMatrix(true);
  };
  const rim = (s: Site, index: number) => {
    const joint = domeNeighbors(s, family, bio).joints[index];
    const film = scene.getMeshByName('placed_' + s.id + '_root_mantle_film');
    const points = film?.getVerticesData('position');
    if (!film || !points || !joint) throw Error('No seam on ' + s.id);
    return Array.from({ length: 2 * (archRows + 1) }, (_, i) => {
      const j = joint.column + Math.floor(i / 2) * (shellSegments + 1) + (i % 2);
      return Vector3.TransformCoordinates(Vector3.FromArray(points, 3 * j), film.getWorldMatrix());
    });
  };
  try {
    for (const s of family) await BuildingSpawnService.spawnSingleBuilding(scene, sites, s);
    for (const age of [0, 0.22, 0.33, 0.45, 0.54, 0.62, 0.7, 0.81, 1]) {
      for (const child of daughters)
        if (age)
          bio.beds[child.id] = { ...newHabitat(child.id), growth: age, forest: age === 1 ? 1 : 0 };
      step();
      for (const [i, child] of daughters.entries()) {
        const a = rim(parent, i),
          b = rim(child, 0);
        expect(
          Math.max(...a.map((p, j) => Vector3.Distance(p, b[j ^ 1]))),
          String(age)
        ).toBeLessThan(0.001);
        const heading = budAngles[i] + 0.41;
        const axis = new Vector3(Math.sin(heading), 0, Math.cos(heading));
        for (const lateral of [-0.5, 0, 0.5])
          for (const y of [0.46, 1.83]) {
            const start = axis
              .scale(2)
              .add(new Vector3(Math.cos(heading) * lateral, y, -Math.sin(heading) * lateral));
            const hit = scene.pickWithRay(
              new Ray(start, axis, age === 1 ? 9.4 : 6.7),
              (m) => m.checkCollisions && m.isEnabled()
            );
            expect(hit?.pickedMesh?.name, age + ' ' + i + ' ' + lateral + ' ' + y).toBeUndefined();
          }
      }
    }
    expect(scene.meshes.some((m) => m.name.includes('_graft_'))).toBe(false);
    bio.beds.child0.health = 0;
    step();
    const heading = budAngles[0] + 0.41;
    const axis = new Vector3(Math.sin(heading), 0, Math.cos(heading));
    expect(
      scene.pickWithRay(new Ray(new Vector3(0, 1.4, 0), axis, 10), (m) => m.name.endsWith('_film'))
        ?.hit
    ).toBe(true);
  } finally {
    for (const s of family) BuildingSpawnService.despawnSingleBuilding(scene, s.id);
    engine.dispose();
    vi.restoreAllMocks();
  }
  // Real shell construction and cold scene setup need headroom on the shared QA host.
}, 15000);

it('carries a player across the soil at equator-only contact between independently planted domes', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine),
    sites = useBuildingStore(),
    bio = newBiosphere();
  scene.activeCamera = new FreeCamera('visitor', new Vector3(4, 2, 9), scene);
  const pair = [site('west', -0.45), site('east', 0.33, 16.6)];
  pair[1].position.y = 0.12;
  sites.placedBuildings = pair;
  for (const s of pair) bio.beds[s.id] = { ...newHabitat(s.id), growth: 1 };
  useProductionStore().data.biology = bio;
  try {
    for (const s of pair) await BuildingSpawnService.spawnSingleBuilding(scene, sites, s);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    for (const m of scene.meshes) m.computeWorldMatrix(true);
    for (const x of [7.37, 7.8, 8.29, 8.31, 8.8, 9.23]) {
      const floor = scene.pickWithRay(new Ray(new Vector3(x, 1, 0), Vector3.Down(), 1), (m) =>
        m.name.endsWith('_floor_tissue')
      );
      expect(floor?.hit, String(x)).toBe(true);
    }
    for (const z of [-0.6, 0, 0.6]) {
      const hit = scene.pickWithRay(
        new Ray(new Vector3(1, 2, z), Vector3.Right(), 14.2),
        (m) => m.checkCollisions && m.isEnabled()
      );
      expect(hit?.pickedMesh?.name).toBeUndefined();
    }
    sites.placedBuildings = [pair[0]];
    BuildingSpawnService.despawnSingleBuilding(scene, 'east');
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(
      scene.pickWithRay(new Ray(new Vector3(1, 2, 0), Vector3.Right(), 10), (m) =>
        m.name.endsWith('_film')
      )?.hit
    ).toBe(true);
  } finally {
    for (const s of pair) BuildingSpawnService.despawnSingleBuilding(scene, s.id);
    engine.dispose();
  }
});
