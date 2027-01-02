import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  Bone,
  Color3,
  Matrix,
  MeshBuilder,
  NullEngine,
  Quaternion,
  Scene,
  Skeleton,
  TransformNode,
  UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import {
  AnimationCameraDirector,
  animationCameraDirector,
  animationCameraSnapshot,
  landingRollCamera,
  blendAnimationCameraPosition,
} from '@/models/playerSelf/AnimationCamera';
import Camera from '@/models/playerSelf/Camera';
import { mountPlayerHeadPose, getPlayerHeadPose } from '@/models/common/character/HeadPose';
import { usePlayerStore } from '@/stores/playerStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { useAppStore } from '@/stores/appStore';
import { useMachineStore } from '@/stores/machineStore';

const context = { anchor: new Vector3(0, 1, 0), eye: new Vector3(0, 1.6, 0.26), yaw: 0 };
const shot = (x = 3) => ({
  position: new Vector3(x, 2, -3),
  rotation: Quaternion.Identity(),
  focus: new Vector3(0, 1, 0),
  weight: 1,
});
let time = 0,
  director: AnimationCameraDirector;
let scene: Scene | undefined, camera: Camera | undefined;
beforeEach(() => {
  time = 0;
  director = new AnimationCameraDirector(() => time);
  setActivePinia(createPinia());
});
afterEach(() => {
  camera?.cleanup();
  camera = undefined;
  const engine = scene?.getEngine();
  scene?.dispose();
  engine?.dispose();
  scene = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('blends in and returns smoothly when the owning animation releases', () => {
  const lease = director.play({ owner: 'clip', sample: () => shot(), maxDurationMs: 1000 });
  expect(director.resolve(context)?.weight).toBe(0);
  time = 50;
  expect(director.resolve(context)?.weight).toBeCloseTo(0.5);
  time = 100;
  expect(director.resolve(context)?.weight).toBe(1);
  lease.release();
  expect(director.snapshot()).toMatchObject({ releasing: true, pending: 0 });
  time = 180;
  expect(director.resolve(context)?.weight).toBeCloseTo(0.5);
  time = 257.5;
  const tail = director.resolve(context)!;
  expect(tail.weight).toBeGreaterThan(0);
  expect(tail.weight).toBeLessThan(0.001);
  expect(director.snapshot()).toMatchObject({ active: true, blocksActions: true });
  time = 260;
  expect(director.resolve(context)).toBeUndefined();
  expect(director.snapshot()).toMatchObject({ active: false, owner: null });
});

it('preempts by priority and blends back without stale leases cancelling another owner', () => {
  const low = director.play({
    owner: 'low',
    sample: () => shot(1),
    blendInMs: 0,
    maxDurationMs: 2000,
  });
  expect(director.resolve(context)?.position.x).toBe(1);
  const high = director.play({
    owner: 'high',
    priority: 5,
    sample: () => shot(4),
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  expect(director.resolve(context)?.position.x).toBe(1);
  time = 100;
  expect(director.resolve(context)?.position.x).toBe(4);
  high.release();
  expect(director.resolve(context)?.position.x).toBe(4);
  time = 200;
  expect(director.resolve(context)?.position.x).toBe(1);
  high.release();
  expect(director.snapshot().owner).toBe('low');
  low.release();
});

it('expires orphaned tracks and cancels handoffs without reviving old leases', () => {
  const lease = director.play({
    owner: 'orphan',
    sample: () => shot(),
    blendInMs: 0,
    maxDurationMs: 100,
  });
  director.resolve(context);
  time = 100;
  expect(director.resolve(context)?.weight).toBe(1);
  time = 260;
  expect(director.resolve(context)).toBeUndefined();
  director.play({ owner: 'new', sample: () => shot(), blendInMs: 0, maxDurationMs: 1000 });
  director.resolve(context);
  director.cancel();
  lease.release();
  expect(director.resolve(context)).toBeUndefined();
  expect(director.snapshot()).toMatchObject({ pending: 0, active: false });
});

it('rejects invalid lifetimes and recovers from invalid or throwing samplers', () => {
  expect(() =>
    director.play({ owner: 'bad', sample: () => shot(), maxDurationMs: Infinity })
  ).toThrow();
  director.play({
    owner: 'nan',
    sample: () => ({ ...shot(), position: new Vector3(NaN, 0, 0) }),
    maxDurationMs: 100,
  });
  director.play({
    owner: 'throws',
    sample: () => {
      throw Error('broken authoring');
    },
    maxDurationMs: 100,
  });
  director.play({
    owner: 'missing',
    sample: () => ({ ...shot(), rotation: null as unknown as Quaternion }),
    maxDurationMs: 100,
  });
  director.play({
    owner: 'invalid arc',
    sample: () => ({ ...shot(), blendArc: new Vector3(NaN, 0, 0) }),
    maxDurationMs: 100,
  });
  expect(director.resolve(context)).toBeUndefined();
  expect(director.snapshot().pending).toBe(0);
});

it('keeps work actions usable while blocking an external-shot preemption and handoff', () => {
  const work = director.play({
    owner: 'work',
    sample: () => shot(1),
    blocksActions: false,
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  expect(director.snapshot().blocksActions).toBe(false);
  director.resolve(context);
  expect(director.snapshot()).toMatchObject({ active: true, blocksActions: false });
  const observation = director.snapshot(true);
  expect(observation.pose?.position).toEqual([1, 2, -3]);
  observation.pose!.position[0] = 99;
  expect(director.snapshot(true).pose?.position[0]).toBe(1);
  const roll = director.play({
    owner: 'roll',
    sample: () => shot(4),
    priority: 50,
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  expect(director.snapshot().blocksActions).toBe(true);
  director.resolve(context);
  time = 100;
  director.resolve(context);
  roll.release();
  director.resolve(context);
  expect(director.snapshot().blocksActions).toBe(true);
  time = 200;
  director.resolve(context);
  expect(director.snapshot()).toMatchObject({ owner: 'work', blocksActions: false });
  work.release();
  director.resolve(context);
  expect(director.snapshot().blocksActions).toBe(false);
  director.cancel();
  expect(director.snapshot()).toMatchObject({ active: false, blocksActions: false, pending: 0 });
});

it('authors a finite external roll arc with zero-weight ends', () => {
  for (const phase of [0, 0.05, 0.16, 0.5, 0.76, 0.9, 1]) {
    const pose = landingRollCamera(context, phase);
    expect([...pose.position.asArray(), ...pose.rotation.asArray()].every(Number.isFinite)).toBe(
      true
    );
    expect(pose.rotation.length()).toBeCloseTo(1);
    if (phase === 0 || phase === 1) expect(pose.weight).toBe(0);
    if (phase === 0.5) {
      expect(pose.weight).toBe(1);
      expect(Vector3.Distance(pose.position, pose.focus)).toBeCloseTo(2.8);
    }
  }
  expect(landingRollCamera(context, 0.2).position.x).not.toBe(
    landingRollCamera(context, 0.8).position.x
  );
});

it('exits first person around the shoulder while retaining the rear shot heading', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const anchor = new Vector3(1, 1.17, -2);
    const entry = {
      anchor,
      eye: anchor
        .add(forward.scale(0.5671945))
        .add(right.scale(0.0986757))
        .add(new Vector3(0, 0.2900319, 0)),
      yaw,
    };
    const head = anchor
      .add(right.scale(0.1219261))
      .add(forward.scale(0.2452738))
      .add(new Vector3(0, 0.2396546, 0));
    const torso = anchor.add(new Vector3(0, -0.27, 0)).add(forward.scale(0.12));
    for (const phase of [0, 0.01, 0.03, 0.05, 0.08, 0.12, 0.16, 0.5, 0.9, 1]) {
      const pose = landingRollCamera(entry, phase, true);
      expect(pose.position.equalsWithEpsilon(landingRollCamera(entry, phase).position)).toBe(true);
      for (let step = 0; step <= 100; step++) {
        const point = blendAnimationCameraPosition(entry.eye, { ...pose, weight: step / 100 });
        const h = point.subtract(head),
          body = point.subtract(torso);
        const headClearance =
          (Vector3.Dot(h, right) / 0.18) ** 2 +
          (h.y / 0.18) ** 2 +
          (Vector3.Dot(h, forward) / 0.15) ** 2;
        const bodyClearance =
          (Vector3.Dot(body, right) / 0.3) ** 2 +
          (body.y / 0.45) ** 2 +
          (Vector3.Dot(body, forward) / 0.24) ** 2;
        expect(headClearance).toBeGreaterThan(1);
        expect(bodyClearance).toBeGreaterThan(1);
      }
      expect(blendAnimationCameraPosition(entry.eye, { ...pose, weight: 0 }).asArray()).toEqual(
        entry.eye.asArray()
      );
      expect(blendAnimationCameraPosition(entry.eye, { ...pose, weight: 1 }).asArray()).toEqual(
        pose.position.asArray()
      );
      const matrix = Matrix.Identity();
      pose.rotation.toRotationMatrix(matrix);
      const aim = Vector3.TransformNormal(Vector3.Forward(), matrix).normalize();
      expect(Vector3.Dot(aim, pose.focus.subtract(pose.position).normalize())).toBeCloseTo(1, 8);
      const heading = Math.atan2(aim.x, aim.z) - yaw;
      expect(Math.abs(Math.atan2(Math.sin(heading), Math.cos(heading)))).toBeLessThan(0.3);
    }
    expect(
      Vector3.Dot(landingRollCamera(entry, 0.5).position.subtract(anchor), forward)
    ).toBeLessThan(-2.7);
    expect(
      Vector3.Dot(
        blendAnimationCameraPosition(entry.eye, landingRollCamera(entry, 0.5, true)).subtract(
          anchor
        ),
        forward
      )
    ).toBeLessThan(-2.7);
  }
});

it('copies authored arcs through handoff, return and read-only snapshots', () => {
  const arc = new Vector3(1.6, 0.4, 0);
  const original = director.play({
    owner: 'arc',
    sample: () => ({ ...shot(), blendArc: arc }),
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  const first = director.resolve(context)!;
  arc.x = 99;
  expect(first.blendArc?.x).toBe(1.6);
  const snapshot = director.snapshot(true);
  snapshot.pose!.blendArc![0] = 88;
  expect(director.snapshot(true).pose?.blendArc?.[0]).toBe(1.6);
  const lease = director.play({
    owner: 'second',
    priority: 1,
    sample: () => ({ ...shot(), blendArc: new Vector3(0, 0.8, 0.4) }),
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  director.resolve(context);
  time = 50;
  expect(director.resolve(context)!.blendArc!.equalsWithEpsilon(new Vector3(0.8, 0.6, 0.2))).toBe(
    true
  );
  time = 100;
  director.resolve(context);
  original.release();
  lease.release();
  time = 150;
  expect(director.resolve(context)!.blendArc!.equalsWithEpsilon(new Vector3(0, 0.8, 0.4))).toBe(
    true
  );
  const plain = shot();
  plain.weight = 0.3;
  expect(
    blendAnimationCameraPosition(context.eye, plain).equalsWithEpsilon(
      Vector3.Lerp(context.eye, plain.position, 0.3)
    )
  ).toBe(true);
});

function setup() {
  scene = new Scene(new NullEngine());
  vi.stubGlobal('scene', scene);
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  useAppStore().isWorldLoading = false;
  usePlayerStore().setPlayerId('animated');
  usePlayerStore().addPlayer('animated', Color3.White());
  const aim = MeshBuilder.CreateBox('playerHead_animated', {}, scene);
  aim.position.y = 2.14;
  const root = MeshBuilder.CreateBox('characterRoot_animated', {}, scene);
  const torso = MeshBuilder.CreateBox('torso', {}, scene);
  torso.parent = root;
  const skeleton = new Skeleton('head rig', 'head rig', scene);
  const head = new TransformNode('head node', scene);
  head.parent = root;
  head.position.y = 1.5;
  head.rotationQuaternion = Quaternion.Identity();
  const bone = new Bone('Head', skeleton, null, Matrix.Translation(0, 1.5, 0));
  bone.linkTransformNode(head);
  const binding = mountPlayerHeadPose(scene, 'animated', skeleton, root, aim, torso)!;
  camera = new Camera();
  usePlayerCameraStore().mode = 'first-person';
  // A late procedural layer may be registered after the camera's constructor.
  scene.onBeforeRenderObservable.add(() => binding.publish());
  const frame = () => {
    scene!.onBeforeRenderObservable.notifyObservers(scene!);
    // Mirror Babylon: it caches GPU scene matrices before camera observers.
    scene!.updateTransformMatrix(true);
    scene!.onBeforeCameraRenderObservable.notifyObservers(camera!.babylonCamera);
    camera!.babylonCamera.getViewMatrix(true);
  };
  return { head, root, aim, binding, frame };
}

it('uses this frame’s final head translation and rotation without feeding back into the rig', () => {
  const { head, frame } = setup();
  frame();
  const before = camera!.babylonCamera.position.clone();
  head.position.addInPlace(new Vector3(0.12, -0.4, 0.2));
  head.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.15, 0.2, 0.08);
  const authored = head.rotationQuaternion.clone();
  frame();
  const pose = getPlayerHeadPose(scene!, 'animated')!;
  expect(camera!.babylonCamera.position.equalsWithEpsilon(pose.position, 1e-7)).toBe(true);
  expect(camera!.babylonCamera.position.equalsWithEpsilon(before, 0.01)).toBe(false);
  expect(
    Math.abs(Quaternion.Dot(camera!.babylonCamera.rotationQuaternion!, pose.cameraRotation))
  ).toBeCloseTo(1);
  expect(Math.abs(Quaternion.Dot(head.rotationQuaternion, authored))).toBeCloseTo(1);
  const rendered = scene!.getTransformMatrix().asArray();
  const expected = camera!.babylonCamera
    .getViewMatrix(true)
    .multiply(camera!.babylonCamera.getProjectionMatrix(true))
    .asArray();
  expect(rendered.every((value, i) => Math.abs(value - expected[i]) < 1e-6)).toBe(true);
});

it('orbits, reveals the helmet, then restores the animated eye without a preference write', () => {
  const { root, frame } = setup();
  const helmet = MeshBuilder.CreateBox('helmet', {}, scene!);
  helmet.parent = root;
  helmet.metadata = { playerCameraHead: true };
  frame();
  const prefs = usePlayerCameraStore(),
    write = vi.spyOn(prefs, 'setMode');
  const lease = animationCameraDirector(scene!, 'animated').play({
    owner: 'test orbit',
    sample: () => shot(0),
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  frame();
  expect(camera!.isAnimationCameraActive).toBe(true);
  expect(camera!.babylonCamera.position.equalsWithEpsilon(shot(0).position)).toBe(true);
  expect(helmet.getMaterialForRenderPass(camera!.babylonCamera.renderPassId)).toBeUndefined();
  lease.release();
  time = 160;
  frame();
  expect(
    camera!.babylonCamera.position.equalsWithEpsilon(
      getPlayerHeadPose(scene!, 'animated')!.position
    )
  ).toBe(true);
  expect(camera!.isAnimationCameraActive).toBe(false);
  expect(prefs.mode).toBe('first-person');
  expect(write).not.toHaveBeenCalled();
  expect(
    helmet.getMaterialForRenderPass(camera!.babylonCamera.renderPassId)?.disableColorWrite
  ).toBe(true);
});

it('cancels an external-camera/workshop handoff without resurrecting it on return', () => {
  const { frame } = setup(),
    director = animationCameraDirector(scene!, 'animated');
  director.play({ owner: 'handoff', sample: () => shot(), blendInMs: 0, maxDurationMs: 1000 });
  frame();
  const other = new UniversalCamera('ship', Vector3.Zero(), scene!);
  scene!.activeCamera = other;
  scene!.onBeforeRenderObservable.notifyObservers(scene!);
  expect(director.snapshot().pending).toBe(0);
  scene!.activeCamera = camera!.babylonCamera;
  frame();
  expect(camera!.isAnimationCameraActive).toBe(false);
  director.play({ owner: 'workshop', sample: () => shot(), blendInMs: 0, maxDurationMs: 1000 });
  useMachineStore().workshop = { yaw: 0, pitch: 0, zoom: 1 } as any;
  frame();
  expect(director.snapshot().pending).toBe(0);
});

it('isolates actors and clears leases on scene disposal', () => {
  setup();
  animationCameraDirector(scene!, 'animated').play({
    owner: 'one',
    sample: () => shot(),
    maxDurationMs: 100,
  });
  expect(animationCameraSnapshot(scene!, 'another').pending).toBe(0);
  scene!.dispose();
  expect(animationCameraSnapshot(scene!, 'animated').pending).toBe(0);
});

it('honors a view choice made during an animation instead of restoring an old preference', () => {
  const { frame } = setup();
  const lease = animationCameraDirector(scene!, 'animated').play({
    owner: 'choice',
    sample: () => shot(),
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  frame();
  usePlayerCameraStore().mode = 'third-person';
  lease.release();
  time = 160;
  frame();
  expect(usePlayerCameraStore().mode).toBe('third-person');
  expect(camera!.actualDistance).toBeLessThan(-1);
  expect(camera!.isAnimationCameraActive).toBe(false);
});

it('finishes a bounded shot behind an open menu without changing the preference', () => {
  const { frame } = setup();
  animationCameraDirector(scene!, 'animated').play({
    owner: 'menu',
    sample: () => shot(),
    blendInMs: 0,
    maxDurationMs: 100,
  });
  frame();
  useAppStore().menuOpen = true;
  frame();
  expect(animationCameraSnapshot(scene!, 'animated').pending).toBe(1);
  time = 100;
  frame();
  time = 260;
  frame();
  expect(camera!.isAnimationCameraActive).toBe(false);
  expect(usePlayerCameraStore().mode).toBe('first-person');
  expect(
    camera!.babylonCamera.position.equalsWithEpsilon(
      getPlayerHeadPose(scene!, 'animated')!.position
    )
  ).toBe(true);
});

it('shortens an animation orbit at a world wall while retaining its authored orientation', () => {
  const { frame } = setup();
  const wall = MeshBuilder.CreateBox('world wall', { width: 8, height: 6, depth: 0.1 }, scene!);
  wall.position.set(0, 1, -1);
  wall.checkCollisions = true;
  wall.computeWorldMatrix(true);
  const target = shot(0);
  animationCameraDirector(scene!, 'animated').play({
    owner: 'wall',
    sample: () => target,
    blendInMs: 0,
    maxDurationMs: 1000,
  });
  frame();
  expect(camera!.babylonCamera.position.z).toBeGreaterThan(-0.95);
  expect(camera!.babylonCamera.position.z).toBeLessThan(0);
  expect(
    Math.abs(Quaternion.Dot(camera!.babylonCamera.rotationQuaternion!, target.rotation))
  ).toBeCloseTo(1);
});
