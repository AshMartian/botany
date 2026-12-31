import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { Mesh, NullEngine, Scene, VertexData } from '@babylonjs/core';
import { updateExcavationDetails } from '@/services/ExcavationDetailService';
import type { ViewResult } from '@/models/terrain/ExcavationView';

// Geometry is deterministic and tiny; the service, mesh parenting and observer
// lifecycles are real. CSG/ambient visibility geometry has separate coverage.
vi.mock('@/models/terrain/ExcavationDetail', () => ({
  excavationRimSupport: (_surfaces: unknown[], sample: unknown) => sample,
  surfaceOcclusion: (surfaces: unknown[]) => surfaces.map(() => new Float32Array(3).fill(1)),
  buildRimGeometry: () => ({
    positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
    indices: [0, 1, 2],
    occlusion: [1, 1, 1],
    segments: 1,
    rocks: 0,
  }),
}));
vi.mock('@/models/scene/ObjectShadows', () => ({ registerObjectShadow: () => undefined }));

const evidence: unknown[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(() => {
  if (process.env.GEOLOGY_RETENTION_EVIDENCE)
    writeFileSync(process.env.GEOLOGY_RETENTION_EVIDENCE, JSON.stringify(evidence, null, 2) + '\n');
});
function fixture() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sector = (key: string) => {
    const mesh = new Mesh(key, scene),
      data = new VertexData();
    data.positions = [0, 0, 0, 1, 0, 0, 0, 0, 1];
    data.indices = [0, 1, 2];
    data.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0];
    data.applyToMesh(mesh);
    mesh.setVerticesData('tbCutDepth', [1, 1, 1], false, 1);
    mesh.metadata = {
      volumeFrame: 'raster',
      volumeOriginX: 0,
      volumeOriginZ: 0,
      volumeWidth: 8,
      volumeDepth: 8,
      patchKey: key,
      nativeTerrainOffset: { x: 0, y: 0, z: 0 },
    };
    return mesh;
  };
  return {
    engine,
    scene,
    sector,
    dispose: () => {
      scene.dispose();
      engine.dispose();
    },
  };
}

test.each([12, 100])(
  'keeps one owned listener through %i neighboring sector rebuilds',
  async (rebuilds) => {
    const world = fixture();
    const unchanged = world.sector('unchanged');
    let neighbor = world.sector('neighbor-0');
    updateExcavationDetails(world.scene, [unchanged, neighbor], () => 0);
    const firstRim = world.scene.getMeshByName('excavation-rim:unchanged') as Mesh;
    const disposeFirst = vi.spyOn(firstRim, 'dispose');
    const counts = [unchanged.onDisposeObservable.observers.length];
    const meshCounts = [world.scene.meshes.length];
    try {
      for (let i = 1; i <= rebuilds; i++) {
        neighbor.dispose();
        neighbor = world.sector(`neighbor-${i}`);
        updateExcavationDetails(world.scene, [unchanged, neighbor], () => 0);
        // Observable.remove unregisters at task completion to avoid skipping
        // unrelated callbacks when cleanup runs inside parent notification.
        await vi.runAllTimersAsync();
        counts.push(unchanged.onDisposeObservable.observers.length);
        meshCounts.push(world.scene.meshes.length);
      }
      const oldDisposed = firstRim.isDisposed();
      const before = disposeFirst.mock.calls.length;
      unchanged.dispose();
      const after = disposeFirst.mock.calls.length;
      world.scene.dispose();
      await vi.runAllTimersAsync();
      evidence.push({
        rebuilds,
        counts,
        meshCounts,
        oldDisposed,
        firstRimDisposeCallsBeforeParent: before,
        firstRimDisposeCallsAfterParent: after,
        parentObserversAfterCleanup: unchanged.onDisposeObservable.observers.length,
        sceneMeshesAfterCleanup: world.scene.meshes.length,
      });
      expect.soft(counts).toEqual(Array(rebuilds + 1).fill(1));
      expect(meshCounts).toEqual(Array(rebuilds + 1).fill(4));
      expect(oldDisposed).toBe(true);
      expect(before).toBe(1);
      expect.soft(after).toBe(1);
      expect(unchanged.onDisposeObservable.observers).toHaveLength(0);
      expect(world.scene.meshes).toHaveLength(0);
    } finally {
      world.dispose();
    }
  }
);

test('direct rim disposal removes only its owned parent callback', async () => {
  const world = fixture(),
    parent = world.sector('parent');
  const unrelated = vi.fn();
  parent.onDisposeObservable.add(unrelated);
  updateExcavationDetails(world.scene, [parent], () => 0);
  const rim = world.scene.getMeshByName('excavation-rim:parent') as Mesh;
  const dispose = vi.spyOn(rim, 'dispose');
  try {
    rim.dispose();
    await vi.runAllTimersAsync();
    expect.soft(parent.onDisposeObservable.observers).toHaveLength(1);
    parent.dispose();
    expect(unrelated).toHaveBeenCalledTimes(1);
    expect.soft(dispose).toHaveBeenCalledTimes(1);
  } finally {
    world.dispose();
  }
});

test('parent and scene teardown preserve unrelated callbacks and clear all owned state', async () => {
  const world = fixture(),
    first = world.sector('first'),
    second = world.sector('second');
  const callbacks = [vi.fn(), vi.fn(), vi.fn()];
  first.onDisposeObservable.add(callbacks[0]);
  updateExcavationDetails(world.scene, [first, second], () => 0);
  first.onDisposeObservable.add(callbacks[1]);
  second.onDisposeObservable.add(callbacks[2]);
  const rims = world.scene.meshes.filter((mesh) => mesh.name.startsWith('excavation-rim:'));
  try {
    world.scene.dispose();
    await vi.runAllTimersAsync();
    callbacks.forEach((callback) => expect(callback).toHaveBeenCalledTimes(1));
    expect(rims.every((rim) => rim.isDisposed())).toBe(true);
    expect(first.onDisposeObservable.observers).toHaveLength(0);
    expect(second.onDisposeObservable.observers).toHaveLength(0);
    expect(world.scene.meshes).toHaveLength(0);
  } finally {
    world.dispose();
  }
});

test('partial worker publications preserve distant rims and retire them on unload', async () => {
  const world = fixture(),
    near = world.sector('near'),
    far = world.sector('far');
  updateExcavationDetails(world.scene, [near, far], () => 0);
  const farRim = world.scene.getMeshByName('excavation-rim:far') as Mesh;
  const disposed = vi.spyOn(farRim, 'dispose');
  const detail = {
    ao: new Float32Array(3).fill(1),
    rim: {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      uvs: new Float32Array(6),
      native: new Float32Array(9),
      occlusion: new Float32Array(3).fill(1),
      rocks: 0,
      segments: 1,
    },
  };
  const prepared: ViewResult = {
    parts: { near: { normals: new Float32Array(9), detail, geometry: undefined } },
    masks: {},
  };
  try {
    for (let i = 0; i < 100; i++) {
      updateExcavationDetails(world.scene, [near, far], () => 0, prepared);
      await vi.runAllTimersAsync();
      expect(world.scene.getMeshByName('excavation-rim:far')).toBe(farRim);
      expect(far.onDisposeObservable.observers).toHaveLength(1);
      expect(near.onDisposeObservable.observers).toHaveLength(1);
      expect(world.scene.meshes).toHaveLength(4);
    }
    expect(disposed).not.toHaveBeenCalled();
    updateExcavationDetails(world.scene, [near], () => 0, { parts: {}, masks: {} });
    await vi.runAllTimersAsync();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(far.onDisposeObservable.observers).toHaveLength(0);
  } finally {
    world.dispose();
  }
});
