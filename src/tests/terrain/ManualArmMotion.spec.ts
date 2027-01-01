import { describe, expect, it, vi } from 'vitest';
import {
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
  StandardMaterial,
} from '@babylonjs/core';
import { buildBackhoe } from '@/models/building/BackhoeRig';
import { BackhoeSoilView } from '@/services/BackhoeSoilView';
import { mountWorkArm, workArmReady, workArmVisible, type ArmPose } from '@/services/WorkArm';

const detachedState = vi.hoisted(() => ({ clock: 0, rate: 1, enabled: true }));
vi.mock('@/stores/machineStore', () => ({
  useMachineStore: () => ({
    isMachineEnabled: () => detachedState.enabled,
    isMachinePowered: () => detachedState.rate > 0,
    powerDispatch: { siteEfficiency: new Map([['C', detachedState.rate]]) },
    powerGridStats: { efficiency: detachedState.rate },
  }),
}));
vi.mock('@/stores/productionStore', () => ({
  useProductionStore: () => ({ data: { units: { C: { condition: 100 } } } }),
}));
vi.mock('@/stores/colonyStore', () => ({
  useColonyStore: () => ({ data: { clock: detachedState.clock } }),
}));

vi.mock('@/models/terrain/WorldManager', async () => {
  const { Vector3 } = await import('@babylonjs/core');
  return { default: { getGlobalPlayerPosition: () => Vector3.Zero() } };
});
vi.mock('@/models/scene/SurfaceMaterials', async () => {
  const { PBRMaterial } = await import('@babylonjs/core');
  return {
    coatedMetal: (scene: Scene, name: string) => new PBRMaterial(name, scene),
    detailSurface: vi.fn(),
    projectDetailUVs: (positions: number[]) =>
      positions.flatMap((v, i) => (i % 3 === 0 ? [v, positions[i + 2]] : [])),
  };
});
vi.mock('@/models/scene/ObjectShadows', () => ({
  registerObjectShadow: vi.fn(),
}));
import {
  advanceManualArm,
  manualArmState,
  manualBucketStroke,
  type ManualArmInput,
} from '@/models/terrain/ManualArmMotion';

const input: ManualArmInput = {
  tool: 'bucket',
  cutting: false,
  active: true,
  reach: 5,
  floor: -0.4,
};
const ready = () => {
  const state = manualArmState('bucket');
  for (let i = 0; i < 100; i++) advanceManualArm(state, input, 0.016);
  expect(state.stage).toBe('ready');
  return state;
};
describe('manual Terr-C contact and attachment handoff', () => {
  it('crowds toward the chassis with the inward mouth leading, on the actual target floor', () => {
    let previous = manualBucketStroke(0.7, 5, -2.1);
    for (let t = 0.72; t <= 4.8; t += 0.02) {
      const next = manualBucketStroke(t, 5, -2.1);
      expect(next.y).toBe(-2.1);
      expect(next.z).toBeLessThanOrEqual(previous.z);
      // The manual mesh mouth is local -Z. Reversing either anatomy or
      // trajectory flips the projection even though endpoints remain valid.
      const travel = next.z - previous.z;
      expect(travel * -Math.cos(next.pitch)).toBeGreaterThanOrEqual(0);
      if (travel < -1e-6) expect(travel * Math.cos(next.pitch)).toBeLessThan(0);
      previous = next;
    }
    expect(manualBucketStroke(4.8, 5, -2.1).z).toBeCloseTo(4.45);
    expect(manualBucketStroke(0.7, 5, -2.1).z).toBeCloseTo(5.55);
  });
  it('keeps the outgoing tool visible until retracted and swaps only at the raised dock', () => {
    const state = ready();
    const before = { ...state.contact };
    advanceManualArm(state, { ...input, tool: 'drill' }, 0.016);
    expect(state.tool).toBe('bucket');
    expect(state.stage).toBe('stowing');
    expect(Math.hypot(state.contact.y - before.y, state.contact.z - before.z)).toBeLessThan(0.15);
    for (let i = 0; i < 100 && state.tool === 'bucket'; i++)
      advanceManualArm(state, { ...input, tool: 'drill', floor: -20, reach: 20 }, 0.016);
    expect(state.tool).toBe('drill');
    expect(state.deployment).toBe(0);
    expect(state.contact).toEqual({ y: 2.05, z: 2.15 });
    expect(state.stage).toBe('deploying');
  });
  it('honours a changed request during retraction without exchanging extended attachments', () => {
    const state = ready();
    for (let i = 0; i < 10; i++) advanceManualArm(state, { ...input, tool: 'drill' }, 0.016);
    for (let i = 0; i < 100; i++) advanceManualArm(state, input, 0.016);
    expect(state.tool).toBe('bucket');
    expect(state.stage).toBe('ready');
  });
  it('freezes mechanisms during a power interruption and resumes the same handoff', () => {
    const state = ready();
    advanceManualArm(state, { ...input, tool: 'drill' }, 0.08);
    const before = {
      contact: { ...state.contact },
      pitch: state.pitch,
      deployment: state.deployment,
      tool: state.tool,
    };
    for (let i = 0; i < 100; i++)
      advanceManualArm(state, { ...input, tool: 'drill', active: false }, 0.08);
    expect({
      contact: state.contact,
      pitch: state.pitch,
      deployment: state.deployment,
      tool: state.tool,
    }).toEqual(before);
    for (let i = 0; i < 120; i++) advanceManualArm(state, { ...input, tool: 'drill' }, 0.016);
    expect(state.tool).toBe('drill');
    expect(state.stage).toBe('ready');
  });
  it('lifts a completed or rejected stroke before returning outward above the cut', () => {
    const state = ready();
    for (let i = 0; i < 320; i++) advanceManualArm(state, { ...input, cutting: true }, 0.016);
    const end = { ...state.contact };
    expect(end.y).toBeCloseTo(input.floor, 12);
    for (let i = 0; i < 18; i++) {
      advanceManualArm(state, input, 0.016);
      expect(state.contact.z).toBeCloseTo(end.z);
    }
    expect(state.contact.y).toBeGreaterThan(input.floor + 1);
    for (let i = 0; i < 100; i++) advanceManualArm(state, input, 0.016);
    expect(state.contact.z).toBeCloseTo(input.reach + 0.55);
    expect(state.contact.y).toBeCloseTo(input.floor + 1.1);
  });
});

it('evaluates the actual manual bucket teeth, floor and a flipped-mesh negative control', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode('placed_C_root', scene);
  const material = new StandardMaterial('test-metal', scene);
  const rig = buildBackhoe(root, 'placed_C', material, material);
  rig.root.metadata = { ...rig.root.metadata, toolStage: 'travel' };
  const drive = new TransformNode('placed_C_auger_drive', scene);
  drive.parent = root;
  const originalTerrain = Object.getOwnPropertyDescriptor(window, 'terrainManager');
  Object.defineProperty(window, 'terrainManager', {
    configurable: true,
    value: { sampleHeightAtEngine: () => ({ y: 0 }) },
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(16);
  const pose: ArmPose = {
    target: { x: 0, y: -0.4, z: 5 },
    radius: 1.25,
    bucket: true,
    cutting: false,
    overhead: false,
    active: true,
    rate: 0.2,
  };
  let stop: (() => void) | undefined;
  const tick = (count: number) => {
    for (let i = 0; i < count; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  try {
    stop = mountWorkArm(
      scene,
      'C',
      { x: 0, y: 0, z: 0 },
      () => pose,
      () => {
        throw Error('unexpected lost rig');
      }
    );
    tick(200);
    expect(workArmVisible.C).toBe(false);
    expect(workArmReady.C).toBe(false);
    pose.rate = 1;
    tick(240);
    expect(workArmVisible.C).toBe(true);
    expect(workArmReady.C).toBe(true);
    const pivot = scene.getTransformNodeByName('terr-c-boom')!;
    const bucket = rig.bucket;
    expect(scene.getTransformNodeByName('upper link')).toBeNull();
    expect(scene.getTransformNodeByName('placed_C_backhoe')).toBe(rig.root);
    const mesh = bucket.getChildMeshes()[0];
    const vertices = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    const lipLocal: Vector3[] = [],
      heelLocal: Vector3[] = [];
    for (let i = 0; i < vertices.length; i += 3) {
      const p = Vector3.FromArray(vertices, i);
      if (p.z < -0.7) lipLocal.push(p);
      if (p.z > 0.3) heelLocal.push(p);
    }
    expect(lipLocal.length).toBeGreaterThan(0);
    expect(heelLocal.length).toBeGreaterThan(0);
    const average = (points: Vector3[]) =>
      points.reduce((sum, p) => sum.add(p), Vector3.Zero()).scale(1 / points.length);
    pose.cutting = true;
    tick(90);
    const contact = () =>
      Vector3.TransformCoordinates(
        new Vector3(0, pivot.metadata.contact.y, pivot.metadata.contact.z),
        pivot.computeWorldMatrix(true)
      );
    let from = contact();
    const projection = () => {
      tick(1);
      const to = contact(),
        delta = to.subtract(from);
      const world = mesh.computeWorldMatrix(true);
      const lip = Vector3.TransformCoordinates(average(lipLocal), world);
      const back = Vector3.TransformCoordinates(average(heelLocal), world);
      from = to;
      return Vector3.Dot(lip.subtract(back), delta);
    };
    for (let i = 0; i < 40; i++) expect(projection()).toBeGreaterThan(0);
    let floor = Infinity;
    for (const mesh of bucket.getChildMeshes()) {
      const vertices = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const world = mesh.computeWorldMatrix(true);
      for (let i = 0; i < vertices.length; i += 3)
        floor = Math.min(
          floor,
          Vector3.TransformCoordinates(Vector3.FromArray(vertices, i), world).y
        );
    }
    expect(floor).toBeCloseTo(pose.target.y, 4);
    mesh.rotation.y = Math.PI;
    expect(projection()).toBeLessThan(0);
    mesh.rotation.y = 0;
    pose.cutting = false;
    pose.receipt = { id: 'accepted-cut-1', volume: 0.7 };
    tick(1);
    expect(workArmReady.C).toBe(false);
    tick(40);
    expect(rig.root.metadata.bucketLoad).toBeGreaterThan(0);
    pose.bucket = false;
    tick(110);
    expect(rig.root.metadata.bucketStage).toBe('unload');
    expect(workArmReady.C).toBe(false);
    tick(240);
    expect(workArmReady.C).toBe(true);
  } finally {
    stop?.();
    hidden.mockRestore();
    if (originalTerrain) Object.defineProperty(window, 'terrainManager', originalTerrain);
    else delete (window as unknown as { terrainManager?: unknown }).terrainManager;
    root.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it.each(['bucket', 'drill'] as const)(
  'secures deployed %s at1FPS, detaches on power loss and acknowledges real compactness',
  (tool) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const root = new TransformNode('placed_C_root', scene),
      material = new StandardMaterial('metal', scene);
    const rig = buildBackhoe(root, 'placed_C', material, material);
    rig.root.metadata.toolStage = 'travel';
    const drive = new TransformNode('placed_C_auger_drive', scene);
    drive.parent = root;
    const originalTerrain = Object.getOwnPropertyDescriptor(window, 'terrainManager');
    Object.defineProperty(window, 'terrainManager', {
      configurable: true,
      value: { sampleHeightAtEngine: () => ({ y: 0 }) },
    });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000);
    const data: ArmPose = {
      target: { x: 0, y: -0.4, z: 5 },
      radius: 1.25,
      bucket: true,
      cutting: false,
      overhead: false,
      active: true,
      rate: 1,
      clock: 0,
    };
    const tick = (seconds = 1, clock = true) => {
      if (clock) data.clock! += seconds;
      scene.onBeforeRenderObservable.notifyObservers(scene);
    };
    const handle = mountWorkArm(
      scene,
      'C',
      { x: 0, y: 0, z: 0 },
      () => data,
      vi.fn()
    );
    try {
      for (let i = 0; i < 6; i++) tick();
      expect(workArmReady.C).toBe(true);
      expect(rig.root.metadata.toolStage).toBe('manual');
      const before = rig.bucket.getAbsolutePosition().clone();
      tick(1, false);
      expect(
        Vector3.Distance(before, rig.bucket.computeWorldMatrix(true).getTranslation())
      ).toBeLessThan(1e-6);
      if (tool === 'drill') {
        data.bucket = false;
        for (let i = 0; i < 3; i++) tick();
      }
      expect(workArmReady.C).toBe(true);
      data.cutting = true;
      tick();
      const head = scene.getTransformNodeByName('cutting head')!;
      const extended = head.position.clone();
      handle.requestPark();
      expect(handle.isParked()).toBe(false);
      if (tool === 'drill') expect(head.isEnabled()).toBe(true);
      data.active = false;
      tick();
      if (tool === 'drill') expect(head.isEnabled()).toBe(true);
      expect(head.position.equalsWithEpsilon(extended)).toBe(true);
      detachedState.clock = data.clock!;
      detachedState.rate = 0;
      detachedState.enabled = false;
      handle.detach();
      expect(scene.activeCamera?.name).not.toBe('terr-c-tool-camera');
      expect(() =>
        mountWorkArm(
          scene,
          'C',
          { x: 0, y: 0, z: 0 },
          () => data,
          vi.fn()
        )
      ).toThrow(/securing/);
      detachedState.clock += 10;
      scene.onBeforeRenderObservable.notifyObservers(scene);
      expect(handle.isParked()).toBe(false);
      expect(head.position.equalsWithEpsilon(extended)).toBe(true);
      detachedState.enabled = true;
      detachedState.rate = 1;
      for (let i = 0; i < 4; i++) {
        detachedState.clock++;
        scene.onBeforeRenderObservable.notifyObservers(scene);
      }
      expect(handle.isParked()).toBe(true);
      expect(rig.root.metadata.toolStage).toBe('travel');
      expect(rig.root.metadata.manualHandoff).toBe(true);
      expect(scene.getTransformNodeByName('cutting head')).toBeNull();
      expect(workArmVisible.C).toBeUndefined();
    } finally {
      scene.dispose();
      engine.dispose();
      hidden.mockRestore();
      if (originalTerrain) Object.defineProperty(window, 'terrainManager', originalTerrain);
      else delete (window as unknown as { terrainManager?: unknown }).terrainManager;
    }
  }
);

it('consumes one-second frames equivalently to small substeps without losing simulation time', () => {
  const a = manualArmState('bucket'),
    b = manualArmState('bucket');
  for (let i = 0; i < 3; i++) advanceManualArm(a, input, 1);
  for (let i = 0; i < 150; i++) advanceManualArm(b, input, 0.02);
  expect(a.deployment).toBeCloseTo(b.deployment);
  expect(a.contact.y).toBeCloseTo(b.contact.y);
  expect(a.contact.z).toBeCloseTo(b.contact.z);
  expect(a.stage).toBe('ready');
  advanceManualArm(a, { ...input, tool: 'drill' }, 2);
  for (let i = 0; i < 100; i++) advanceManualArm(b, { ...input, tool: 'drill' }, 0.02);
  expect(a.tool).toBe('drill');
  expect(a.stage).toBe('ready');
  expect(a.contact.z).toBeCloseTo(b.contact.z);
});

it('never displays held soil or pouring for empty, rejected or malformed accepted volume', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode('no-credit', scene);
  const mat = new StandardMaterial('steel', scene);
  const rig = buildBackhoe(root, 'empty', mat, mat);
  const view = new BackhoeSoilView(rig);
  try {
    const load = scene.getMeshByName('empty_backhoe_soil_load')!;
    const positions = load.getVerticesData(VertexBuffer.PositionKind)!;
    const normals = load.getVerticesData(VertexBuffer.NormalKind)!;
    for (let i = 0; i < positions.length; i += 3)
      if (positions[i + 1] > 0.6) expect(normals[i + 1]).toBeGreaterThan(0);
    for (const volume of [0, -1, NaN, Infinity]) {
      view.update(
        { contact: { x: 0, y: 3, z: -1 }, curl: 0.5, load: 0.5, unload: 0.5, stage: 'unload' },
        volume
      );
      expect(scene.getMeshByName('empty_backhoe_soil_load')!.isEnabled()).toBe(false);
      expect(scene.getMeshByName('empty_backhoe_soil_grains')!.isEnabled()).toBe(false);
    }
    view.update(
      { contact: { x: 0, y: 3, z: -1 }, curl: 0.5, load: 0.5, unload: 0.5, stage: 'unload' },
      0.7
    );
    expect(scene.getMeshByName('empty_backhoe_soil_load')!.isEnabled()).toBe(true);
    expect(scene.getMeshByName('empty_backhoe_soil_grains')!.isEnabled()).toBe(true);
    view.pause();
    expect(scene.getMeshByName('empty_backhoe_soil_load')!.isEnabled()).toBe(true);
    expect(scene.getMeshByName('empty_backhoe_soil_grains')!.isEnabled()).toBe(false);
    view.dispose();
    expect(scene.getMeshByName('empty_backhoe_soil_load')).toBeNull();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
