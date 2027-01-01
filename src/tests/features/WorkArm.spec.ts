import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  NullEngine,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { buildBackhoe } from '@/models/building/BackhoeRig';
import {
  mountWorkArm,
  workArmOwnsRig,
  workArmParking,
  workArmReady,
  workArmVisible,
  type ArmPose,
} from '@/services/WorkArm';

const driver = vi.hoisted(() => ({
  clock: 0,
  rate: 1,
  enabled: true,
  powered: true,
  unit: { condition: 100, stock: { Regolith: 1 } },
}));
vi.mock('@/stores/machineStore', () => ({
  useMachineStore: () => ({
    isMachineEnabled: () => driver.enabled,
    isMachinePowered: () => driver.powered,
    powerDispatch: { siteEfficiency: new Map([['C', driver.rate]]) },
    powerGridStats: { efficiency: driver.rate },
  }),
}));
vi.mock('@/stores/productionStore', () => ({
  useProductionStore: () => ({ data: { units: { C: driver.unit } } }),
}));
vi.mock('@/stores/colonyStore', () => ({
  useColonyStore: () => ({ data: { clock: driver.clock } }),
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
    projectDetailUVs: (p: number[]) => p.flatMap((v, i) => (i % 3 === 0 ? [v, p[i + 2]] : [])),
  };
});
vi.mock('@/models/scene/ObjectShadows', () => ({ registerObjectShadow: vi.fn() }));

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
});
function fixture(centralStage = 'travel') {
  driver.clock = 0;
  driver.rate = 1;
  driver.enabled = driver.powered = true;
  driver.unit.stock.Regolith = 1;
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode('placed_C_root', scene);
  const crawler = new TransformNode('placed_C_crawler', scene);
  crawler.parent = root;
  crawler.position.set(0.25, 0.085, 0);
  const material = new StandardMaterial('test-metal', scene);
  const rig = buildBackhoe(crawler, 'placed_C', material, material);
  rig.root.metadata.toolStage = centralStage;
  const drive = new TransformNode('placed_C_auger_drive', scene);
  drive.parent = crawler;
  const terrain = Object.getOwnPropertyDescriptor(window, 'terrainManager');
  Object.defineProperty(window, 'terrainManager', {
    configurable: true,
    value: { sampleHeightAtEngine: () => ({ y: 0 }) },
  });
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let seconds = 1,
    supplied = true;
  vi.spyOn(engine, 'getDeltaTime').mockImplementation(() => seconds * 1000);
  const data: ArmPose = {
    target: { x: 0, y: -0.4, z: 5 },
    radius: 1.25,
    bucket: true,
    cutting: false,
    overhead: false,
  };
  const read = () =>
    supplied
      ? {
          ...data,
          clock: driver.clock,
          rate: driver.rate,
          active: driver.enabled && driver.powered && driver.rate > 0,
        }
      : undefined;
  const lost = vi.fn();
  const mount = () => mountWorkArm(scene, 'C', { x: 0, y: 0, z: 0 }, read, lost);
  const handle = mount();
  const render = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    // A real Scene.render evaluates the camera after before-render observers.
    // getTarget() is a cached output of that evaluation, not setTarget's input.
    const camera = scene.activeCamera;
    if (camera && !camera.isDisposed()) camera.getViewMatrix(true);
  };
  const tick = (elapsed = 1, advanceClock = true) => {
    seconds = elapsed;
    if (advanceClock) driver.clock += elapsed;
    render();
  };
  const advance = (elapsed: number, step = 1) => {
    for (let left = elapsed; left > 1e-8; left -= Math.min(left, step)) tick(Math.min(left, step));
  };
  const acquire = () => {
    render();
    advance(5);
    expect(workArmReady.C).toBe(true);
  };
  const wrist = () => rig.bucket.computeWorldMatrix(true).getTranslation().clone();
  cleanups.push(() => {
    scene.dispose();
    engine.dispose();
    if (terrain) Object.defineProperty(window, 'terrainManager', terrain);
    else delete (window as unknown as { terrainManager?: unknown }).terrainManager;
  });
  return {
    data,
    handle,
    scene,
    rig,
    mount,
    render,
    tick,
    advance,
    acquire,
    lost,
    wrist,
    omitTarget: () => {
      supplied = false;
    },
  };
}

describe('manual arm actor lifecycle with the actual world rig', () => {
  it('releases a disposed model without trapping exit or resurrecting a parking lease', () => {
    const f = fixture();
    f.acquire();
    const camera = f.scene.activeCamera!;
    f.scene.getTransformNodeByName('placed_C_root')!.dispose();
    expect(camera.isDisposed()).toBe(true);
    f.tick();
    expect(f.lost).toHaveBeenCalledTimes(1);
    expect(f.handle.isParked()).toBe(true);
    expect(workArmOwnsRig.C).toBeUndefined();
    f.handle.requestPark();
    f.handle.detach();
    expect(workArmParking.C).toBeUndefined();
  });
  it('can detach before the first observer and retire the pending actor without blocking remount', () => {
    const f = fixture();
    f.handle.detach();
    f.advance(5);
    expect(f.handle.isParked()).toBe(true);
    expect(workArmOwnsRig.C).toBeUndefined();
    const next = f.mount();
    expect(next).not.toBe(f.handle);
    next.detach();
    f.advance(5);
    expect(next.isParked()).toBe(true);
  });
  it('retains a new accepted receipt across immediate detach, pours it and leaves authoritative stock unchanged', () => {
    const f = fixture();
    f.acquire();
    f.data.cutting = true;
    f.advance(5, 0.1);
    const stock = JSON.stringify(driver.unit.stock);
    f.data.cutting = false;
    f.data.receipt = { id: 'saved-cut-1', volume: 0.7 };
    f.handle.detach(); // No render between the receipt and the Vue lifetime ending.
    f.advance(0.7, 0.1);
    expect(f.handle.isParked()).toBe(false);
    expect(f.rig.root.metadata.bucketLoad).toBeGreaterThan(0);
    f.advance(4, 0.1);
    expect(f.handle.isParked()).toBe(true);
    expect(f.rig.root.metadata.manualHandoff).toBe(true);
    expect(JSON.stringify(driver.unit.stock)).toBe(stock);
  });
  it('finishes parking from fresh power and clock when the UI target becomes undefined', () => {
    const f = fixture();
    f.acquire();
    f.handle.requestPark();
    f.omitTarget();
    f.advance(5);
    expect(f.handle.isParked()).toBe(true);
    expect(f.rig.root.metadata.toolStage).toBe('travel');
  });
  it('waits for the central stow acknowledgement and latches ownership after acquisition', () => {
    const f = fixture('stowing');
    f.render();
    const before = f.wrist();
    f.advance(5);
    expect(workArmVisible.C).toBe(false);
    expect(workArmOwnsRig.C).toBe(false);
    expect(Vector3.Distance(before, f.wrist())).toBeLessThan(1e-6);
    f.rig.root.metadata.toolStage = 'travel';
    f.advance(2);
    expect(workArmOwnsRig.C).toBe(true);
    f.rig.root.metadata.toolStage = 'stowing';
    f.tick(0.1);
    expect(workArmOwnsRig.C).toBe(true);
    expect(f.rig.root.metadata.toolStage).toBe('manual');
    const held = f.wrist();
    f.tick(1, false);
    expect(Vector3.Distance(held, f.wrist())).toBeLessThan(1e-6);
  });
  it('keeps detached hardware frozen without catch-up debt until fresh store power returns', () => {
    const f = fixture();
    f.acquire();
    f.data.bucket = false;
    f.advance(3);
    f.data.cutting = true;
    f.advance(1);
    const head = f.scene.getTransformNodeByName('cutting head')!;
    const wristWorld = f.wrist(),
      headWorld = head.computeWorldMatrix(true).getTranslation(),
      cutterAxis = Vector3.TransformNormal(Vector3.Down(), head.getWorldMatrix()).normalize();
    expect(Vector3.Dot(cutterAxis, headWorld.subtract(wristWorld).normalize())).toBeGreaterThan(
      0.999
    );
    driver.powered = false;
    driver.rate = 0;
    f.handle.detach();
    const before = f.wrist(),
      tip = head.position.clone();
    f.advance(10, 1);
    expect(f.handle.isParked()).toBe(false);
    expect(workArmOwnsRig.C).toBe(true);
    expect(head.isEnabled()).toBe(true);
    expect(Vector3.Distance(before, f.wrist())).toBeLessThan(1e-6);
    expect(head.position.equalsWithEpsilon(tip)).toBe(true);
    driver.powered = true;
    driver.rate = 1;
    f.tick(0.1);
    expect(f.handle.isParked()).toBe(false);
    f.advance(4);
    expect(f.handle.isParked()).toBe(true);
    expect(f.scene.getTransformNodeByName('cutting head')).toBeNull();
    expect(workArmOwnsRig.C).toBeUndefined();
  });
  it('requires retirement of the compact haul actor before remounting Dig on return', () => {
    const f = fixture();
    f.acquire();
    const original = JSON.stringify(f.data.target);
    f.data.overhead = true;
    const workCamera = f.scene.activeCamera!;
    f.data.travelling = true;
    f.advance(4);
    expect(f.handle.isParked()).toBe(true);
    expect(() => f.mount()).toThrow(/securing/);
    f.handle.detach();
    f.data.travelling = false;
    f.rig.root.metadata.manualHandoff = false; // Central consumed the acknowledgement once.
    const next = f.mount();
    f.render();
    f.advance(5);
    expect(workArmReady.C).toBe(true);
    expect(f.rig.root.metadata.toolStage).toBe('manual');
    expect(workCamera.isDisposed()).toBe(true);
    const returnedCamera = f.scene.activeCamera as FreeCamera;
    expect(returnedCamera).not.toBe(workCamera);
    expect(returnedCamera.getTarget().z).toBeGreaterThan(2);
    expect(returnedCamera.position.y).toBeGreaterThan(15);
    expect(JSON.stringify(f.data.target)).toBe(original);
    expect(f.data.overhead).toBe(true);
    next.detach();
    f.advance(4);
    expect(next.isParked()).toBe(true);
  });
  it('keeps an attached parked Dig camera on the actual crawler and receiver throughout a paused haul', () => {
    const f = fixture();
    f.acquire();
    const originalTarget = JSON.stringify(f.data.target);
    const crawler = f.scene.getTransformNodeByName('placed_C_crawler')!;
    const root = f.scene.getTransformNodeByName('placed_C_root')!;
    const receiver = Vector3.TransformCoordinates(
      new Vector3(0.15, 0.2, -1.65),
      crawler.computeWorldMatrix(true)
    );
    root.metadata = { ...root.metadata, terrCHopper: { receiverWorld: receiver.asArray() } };
    f.data.travelling = true;
    f.advance(4);
    expect(f.handle.isParked()).toBe(true);
    const camera = f.scene.activeCamera as FreeCamera;
    const before = camera.position.clone(),
      target = camera.getTarget().clone();
    crawler.position.x += 18;
    crawler.position.z -= 12;
    receiver.x += 18;
    receiver.z -= 12;
    root.metadata.terrCHopper.receiverWorld = receiver.asArray();
    driver.powered = false;
    driver.rate = 0;
    f.tick();
    expect(f.scene.activeCamera).toBe(camera);
    expect(camera.position.x - before.x).toBeCloseTo(18, 5);
    expect(camera.position.z - before.z).toBeCloseTo(-12, 5);
    expect(camera.getTarget().x - target.x).toBeCloseTo(18, 5);
    expect(camera.getTarget().z - target.z).toBeCloseTo(-12, 5);
    expect(workArmOwnsRig.C).toBe(false);
    // Frustum evidence covers evaluated geometry, not only a camera offset.
    const projection = camera.getViewMatrix(true).multiply(camera.getProjectionMatrix(true));
    for (const mesh of f.rig.root.getChildMeshes()) {
      mesh.computeWorldMatrix(true);
      for (const point of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
        const screen = Vector3.TransformCoordinates(point, projection);
        expect(Math.abs(screen.x)).toBeLessThan(1);
        expect(Math.abs(screen.y)).toBeLessThan(1);
        expect(screen.z).toBeGreaterThan(0);
      }
    }
    const port = Vector3.TransformCoordinates(receiver, projection);
    expect(Math.abs(port.x)).toBeLessThan(1);
    expect(Math.abs(port.y)).toBeLessThan(1);
    const low = camera.position.y;
    f.data.overhead = true;
    f.tick();
    expect(camera.position.y).toBeGreaterThan(low + 5);
    expect(JSON.stringify(f.data.target)).toBe(originalTarget);
    expect(f.data.bucket).toBe(true);
  });
  it('never moves or reacquires the camera after detaching from a compact travelling actor', () => {
    const f = fixture();
    f.acquire();
    f.data.travelling = true;
    f.advance(4);
    const oldCamera = f.scene.activeCamera!;
    f.handle.detach();
    expect(oldCamera.isDisposed()).toBe(true);
    const player = new FreeCamera('returned-player', new Vector3(10, 11, 12), f.scene);
    f.scene.activeCamera = player;
    f.scene.getTransformNodeByName('placed_C_crawler')!.position.x += 50;
    f.advance(3);
    expect(f.scene.activeCamera).toBe(player);
    expect(player.position.asArray()).toEqual([10, 11, 12]);
    expect(workArmVisible.C).toBeUndefined();
  });
  it('eases receiver inclusion across the four- and eight-metre framing boundaries without a camera pop', () => {
    const f = fixture();
    f.acquire();
    f.data.travelling = true;
    f.advance(4);
    const camera = f.scene.activeCamera as FreeCamera;
    const crawler = f.scene.getTransformNodeByName('placed_C_crawler')!;
    const body = crawler.computeWorldMatrix(true).getTranslation();
    const root = f.scene.getTransformNodeByName('placed_C_root')!;
    const receiverAt = (distance: number) => {
      root.metadata = {
        ...root.metadata,
        terrCHopper: { receiverWorld: [body.x + distance, body.y, body.z] },
      };
      f.render();
      return { eye: camera.position.clone(), target: camera.getTarget().clone() };
    };
    for (const boundary of [4, 8]) {
      const before = receiverAt(boundary - 0.001);
      const after = receiverAt(boundary + 0.001);
      expect(Vector3.Distance(before.eye, after.eye)).toBeLessThan(0.02);
      expect(Vector3.Distance(before.target, after.target)).toBeLessThan(0.01);
    }
    expect(workArmOwnsRig.C).toBe(false);
  });
});
