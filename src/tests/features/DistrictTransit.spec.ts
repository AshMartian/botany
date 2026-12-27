import { expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import {
  FreeCamera,
  NullEngine,
  PBRMaterial,
  Ray,
  Scene,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import {
  districtRoutes,
  commute,
  lanes,
  point,
  trip,
  shuttleOffset,
  shuttleObstruction,
  TOWER,
} from '@/services/DistrictRoutes';
import { startDistrictTransit } from '@/services/DistrictTransit';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useTransitStore } from '@/stores/transitStore';
import { useColonyStore } from '@/stores/colonyStore';
import { restoreResidents } from '@/services/Residents';

const site = (id: string, x: number, z: number, blueprintId = TOWER) => ({
  id,
  position: { x, y: 0, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  blueprintId,
  placedByPlayerId: 'test',
});
const a = site('a', 0, 0),
  b = site('b', 30, 0, 'industrial_factory_01'),
  c = site('c', 30, 30, 'mycelium_dome_01');
test('district routes are sparse, independent of input order, and bounded by terrain and reach', () => {
  const routes = districtRoutes([a, b, c], () => 0);
  expect(routes).toHaveLength(2);
  expect(districtRoutes([c, a, b], () => 0)).toEqual(routes);
  expect(districtRoutes([a, site('d', 49, 0)], () => 0)).toHaveLength(0);
  expect(districtRoutes([a, b, site('obstacle', 12, 0, 'habitat_dome_01')], () => 0)).toHaveLength(
    0
  );
  expect(districtRoutes([a, b], () => undefined)).toHaveLength(0);
  expect(districtRoutes([a, b], () => 5)).toHaveLength(0);
  const line = districtRoutes([a, b], (x) => x / 20)[0];
  expect(line.road[0]).toBeCloseTo(line.start.x / 20 + 0.145);
  expect(line.road.at(-1)).toBeCloseTo(point(line, line.length).x / 20 + 0.145);
  expect(trip(5, 4, 1)).toMatchObject({ forward: false, d: 3.75 });
});

test('an angled factory span leaves the loaded belt and shuttle kerb clear of its footings', () => {
  setActivePinia(createPinia());
  const scene = new Scene(new NullEngine());
  scene.activeCamera = new FreeCamera('cam', Vector3.Zero(), scene);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  useBuildingStore().placedBuildings = [
    site('mill', -11.21, 6.86, 'industrial_factory_01'),
    site('press', 11.71, -5.36, 'industrial_factory_01'),
  ];
  try {
    startDistrictTransit(scene);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const [line] = lanes.get(scene) ?? [];
    const network = scene.getMeshByName('District transit');
    if (!line || !network) throw Error('Expected a factory connection');
    network.computeWorldMatrix(true);
    const direction = point(line, 1).subtract(line.start);
    const hits = (side: number, height: number) => {
      const start = point(line, 0, side);
      start.y = height;
      return new Ray(start, direction, line.length).intersectsMesh(network).hit;
    };
    // Probe the actual triangles along the full route, including the flared bases.
    for (const height of [0.1, 0.29, 0.46, 0.8, 1.2]) {
      for (const side of [-0.44, 0, 0.44, 1.89]) expect(hits(side, height)).toBe(false);
      expect(hits(1.2, height)).toBe(true);
    }
  } finally {
    scene.getEngine().dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

test('two connected stations use one paid asynchronous launch, with no duplicate or free flight', async () => {
  setActivePinia(createPinia());
  const scene = new Scene(new NullEngine());
  scene.activeCamera = new FreeCamera('cam', Vector3.Zero(), scene);
  vi.spyOn(scene.getEngine(), 'getDeltaTime').mockReturnValue(250);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  const sites = useBuildingStore(),
    machines = useMachineStore(),
    deck = useTransitStore(),
    colony = useColonyStore();
  sites.placedBuildings = [a, b];
  colony.data.residents = restoreResidents([{ id: 1, home: a.id, bed: 0 }], 1);
  vi.spyOn(machines, 'powerGridStats', 'get').mockReturnValue({
    ...machines.powerGridStats,
    efficiency: 1,
    totalGenerationKw: 24,
  });
  vi.spyOn(deck, 'fuel', 'get').mockReturnValue(2);
  const enabled = vi.spyOn(deck, 'enabled', 'get').mockReturnValue(false);
  let authorize!: (ok: boolean) => void;
  const charge = vi.spyOn(deck, 'burn').mockImplementation(
    () =>
      new Promise((resolve) => {
        authorize = resolve;
      })
  );
  const advance = (count: number) => {
    for (let i = 0; i < count; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  try {
    startDistrictTransit(scene);
    startDistrictTransit(scene);
    advance(4);
    const network = scene.getMeshByName('District transit');
    if (!network) throw Error('Missing network');
    expect(network.metadata).toMatchObject({ links: 1, shuttles: 1, flights: 0, commuters: 1 });
    expect(charge).not.toHaveBeenCalled();
    const person = colony.data.residents[0];
    expect(commute(scene, person, 1)?.y).toBeCloseTo(5.4);
    expect(commute(scene, person, 1)?.x).not.toBe(commute(scene, person, 2)?.x);
    enabled.mockReturnValue(true);
    advance(10);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(scene.getMeshByName('Methalox drone')).toBeNull();
    authorize(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    advance(13);
    expect(charge).toHaveBeenCalledTimes(2);
    expect(scene.getMeshByName('Methalox drone')).toBeNull();
    authorize(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    advance(1);
    expect(network.metadata.flights).toBe(1);
    const drone = scene.getMeshByName('Methalox drone');
    if (!drone) throw Error('Missing drone');
    expect(drone.position.y).toBeGreaterThan(8);
    // Opaque traffic shares one detail tile, while the glass and emitters stay clear.
    expect(scene.meshes).toHaveLength(6);
    const road = network.getVerticesData('ttLane');
    if (!road) throw Error('Missing pavement coordinates');
    expect(road.length).toBe(network.getTotalVertices() * 3);
    const roles = new Set<number>();
    for (let i = 0; i < road.length; i += 3) {
      roles.add(road[i + 2]);
      if (road[i + 2]) expect(Math.abs(road[i])).toBeLessThan(1.77);
      if (road[i + 2] === 2) expect(Math.abs(road[i])).toBeGreaterThan(1.35);
    }
    expect(roles).toEqual(new Set([0, 1, 2]));
    const windows = scene.getMeshByName('Pressurised walkways');
    const panes = windows?.getVerticesData('ttLane');
    if (!windows || !panes) throw Error('Missing glass seal coordinates');
    expect(panes.length).toBe(windows.getTotalVertices() * 3);
    expect(Array.from(panes).every(Number.isFinite)).toBe(true);
    expect(panes.some((v, i) => i % 3 === 0 && v > 2)).toBe(true);
    setSurfaceQuality(scene, 'high');
    for (const mesh of scene.meshes) {
      expect(mesh.subMeshes).toHaveLength(1);
      const mat = mesh.material;
      if (!(mat instanceof PBRMaterial)) throw Error(mesh.name);
      if (mat.unlit || mat.alpha < 1) {
        expect(mat.detailMap.isEnabled).toBe(false);
        continue;
      }
      expect(mat.detailMap.isEnabled).toBe(true);
      expect(mat.detailMap.bumpLevel).toBeGreaterThan(0);
      expect(mat.detailMap.roughnessBlendLevel).toBeGreaterThan(0);
      const uv = mesh.getVerticesData(VertexBuffer.UVKind),
        indices = mesh.getIndices();
      if (!uv || !indices) throw Error(mesh.name);
      expect(uv.length).toBe(mesh.getTotalVertices() * 2);
      let smallest = Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 2,
          b = indices[i + 1] * 2,
          c = indices[i + 2] * 2;
        const area =
          (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[c] - uv[a]) * (uv[b + 1] - uv[a + 1]);
        smallest = Math.min(smallest, Math.abs(area));
      }
      expect(smallest, mesh.name).toBeGreaterThan(1e-8);
    }
    setSurfaceQuality(scene, 'low');
    expect((drone.material as PBRMaterial).detailMap.isEnabled).toBe(false);
    enabled.mockReturnValue(false);
    advance(30);
    expect(drone.isEnabled()).toBe(false);
    expect(charge).toHaveBeenCalledTimes(2);
    machines.disabledBuildingIds[a.id] = true;
    advance(4);
    expect(network.metadata.shuttles).toBe(0);
    expect(commute(scene, person, 10)).toBeUndefined();
    sites.placedBuildings = [];
    advance(4);
    expect(network.isDisposed()).toBe(true);
  } finally {
    scene.getEngine().dispose();
    expect(lanes.has(scene)).toBe(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

test('a shuttle eases into both stops on a short spur and a full run', () => {
  for (const length of [5, 12, 37]) {
    let previous = shuttleOffset(0, length);
    expect(previous).toBeCloseTo(2.28);
    let max = 0,
      speed = 0;
    for (let i = 1; i < 1800; i++) {
      const next = shuttleOffset(i / 60, length);
      const v = (next - previous) * 60;
      if (Math.abs(v) > 4.1001 || Math.abs(v - speed) > 3.201 / 60)
        throw new Error('Carriage jumped');
      speed = v;
      max = Math.max(max, next);
      previous = next;
    }
    expect(max).toBeCloseTo(length - 2.28);
  }
});

test('the shoulder boom respects a passing cabin without adding a pick target', () => {
  const scene = new Scene(new NullEngine());
  const line = districtRoutes([a, b], () => 0)[0];
  line.powered = true;
  line.shuttle = point(line, 5, 3.55);
  line.shuttle.y = 0;
  lanes.set(scene, [line]);
  const ray = new Ray(line.shuttle.add(new Vector3(0, 1.9, 3.55)), new Vector3(0, 0, -1), 4);
  expect(shuttleObstruction(scene, ray)).toBeCloseTo(2.43);
  line.shuttle.x += 3;
  expect(shuttleObstruction(scene, ray)).toBe(Infinity);
  scene.dispose();
});
