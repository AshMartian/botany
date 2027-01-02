import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Matrix, Vector3 } from '@babylonjs/core';
import { handWorkCamera } from '@/models/playerSelf/WorkCamera';
import {
  animationCameraDirector,
  animationCameraSnapshot,
} from '@/models/playerSelf/AnimationCamera';
import { usePlayerStore } from '@/stores/playerStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { strike } from '@/models/common/character/ToolMotion';
import { collectionRig } from '../helpers/CollectionRig';

beforeEach(() => setActivePinia(createPinia()));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const context = { anchor: new Vector3(0, 1, 0), eye: new Vector3(0.011, 0.901, 0.856), yaw: 0 };

it('keeps the actual eye for ordinary reach and points back at the captured target', () => {
  const target = new Vector3(0, 0.14, 0.65);
  const shot = handWorkCamera(context, target, 1, false);
  expect(shot.position.equalsWithEpsilon(context.eye)).toBe(true);
  const matrix = Matrix.Identity();
  shot.rotation.toRotationMatrix(matrix);
  const forward = Vector3.TransformNormal(Vector3.Forward(), matrix).normalize();
  expect(Vector3.Dot(forward, target.subtract(context.eye).normalize())).toBeCloseTo(1, 8);
  expect(forward.z).toBeLessThan(0);
  expect(shot.focus.equalsWithEpsilon(context.eye)).toBe(true);
  expect(Vector3.Distance(shot.position, shot.focus)).toBe(0);
  expect(handWorkCamera(context, target, 0, false).weight).toBe(0);
  expect(handWorkCamera(context, target, 0.5, false).weight).toBeCloseTo(0.5);
});

it('moves a close shot outboard/front, remains finite at vertical targets, and follows rebases', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const c = { ...context, yaw };
    const target = new Vector3(0, 0.1, 0.26);
    const shot = handWorkCamera(c, target, 1, true);
    expect(shot.focus.equalsWithEpsilon(c.eye)).toBe(true);
    // A ground target controls orientation, not the obstruction-ray origin.
    // Every point of this eye-to-shoulder segment stays above that surface.
    for (const t of [0, 0.25, 0.5, 0.75, 1])
      expect(Vector3.Lerp(shot.focus, shot.position, t).y).toBeGreaterThan(target.y + 0.18);
    const delta = shot.position.subtract(c.eye);
    expect(Vector3.Dot(delta, new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)))).toBeCloseTo(0.5);
    expect(Vector3.Dot(delta, new Vector3(Math.sin(yaw), 0, Math.cos(yaw)))).toBeCloseTo(0.55);
    expect(delta.y).toBeCloseTo(0.2);
    const shift = new Vector3(500, -3, 900);
    const shifted = handWorkCamera(
      { ...c, anchor: c.anchor.add(shift), eye: c.eye.add(shift) },
      target.add(shift),
      1,
      true
    );
    expect(Vector3.Distance(shot.position.add(shift), shifted.position)).toBeLessThan(1e-7);
    expect(Vector3.Distance(shot.focus.add(shift), shifted.focus)).toBeLessThan(1e-7);
    expect(
      Math.abs(
        shot.rotation.x * shifted.rotation.x +
          shot.rotation.y * shifted.rotation.y +
          shot.rotation.z * shifted.rotation.z +
          shot.rotation.w * shifted.rotation.w
      )
    ).toBeCloseTo(1, 8);
  }
  for (const target of [context.eye.clone(), context.eye.add(new Vector3(0, -1, 0))])
    expect(
      handWorkCamera(context, target, 1, false).rotation.asArray().every(Number.isFinite)
    ).toBe(true);
});

it('smoothly adds hand clearance when an ordinary animated eye lowers near contact', () => {
  const target = new Vector3(0, 0.14, 0.65);
  const far = { ...context, eye: new Vector3(0, 1.2, 0.65) };
  expect(handWorkCamera(far, target, 1, false).position.equalsWithEpsilon(far.eye)).toBe(true);
  const contact = { ...context, eye: new Vector3(-0.003, 0.511, 0.623) };
  const shot = handWorkCamera(contact, target, 1, false);
  expect(shot.position.x - contact.eye.x).toBeGreaterThan(0.45);
  expect(shot.position.z - contact.eye.z).toBeGreaterThan(0.49);
  expect(shot.focus.equalsWithEpsilon(contact.eye)).toBe(true);
  expect(Vector3.Distance(shot.position, target)).toBeGreaterThan(0.8);
  const matrix = Matrix.Identity();
  shot.rotation.toRotationMatrix(matrix);
  const forward = Vector3.TransformNormal(Vector3.Forward(), matrix).normalize();
  expect(Vector3.Dot(forward, target.subtract(shot.position).normalize())).toBeCloseTo(1, 8);
  const outside = { ...context, eye: target.add(new Vector3(0, 0.6501, 0)) };
  const inside = { ...context, eye: target.add(new Vector3(0, 0.6499, 0)) };
  const a = handWorkCamera(outside, target, 1, false).position.subtract(outside.eye);
  const b = handWorkCamera(inside, target, 1, false).position.subtract(inside.eye);
  expect(a.length()).toBe(0);
  expect(Vector3.Distance(a, b)).toBeLessThan(1e-6);
  let previous = 0;
  for (const distance of [0.65, 0.6, 0.5, 0.4, 0.35, 0.3]) {
    const eye = target.add(new Vector3(0, distance, 0));
    const offset = handWorkCamera({ ...context, eye }, target, 1, false)
      .position.subtract(eye)
      .length();
    expect(offset).toBeGreaterThanOrEqual(previous - 1e-8);
    previous = offset;
  }
});

async function actor() {
  const rig = await collectionRig();
  rig.root.name = 'characterRoot_work-camera';
  usePlayerStore().setPlayerId('work-camera');
  usePlayerCameraStore().mode = 'first-person';
  return rig;
}

it.each(['cancel', 'timeout', 'dispose'] as const)(
  'releases only its work lease on %s',
  async (ending) => {
    const rig = await actor();
    vi.useFakeTimers();
    try {
      const result = strike(rig.hit, 'Scoop');
      const director = animationCameraDirector(rig.scene, 'work-camera');
      expect(director.snapshot().pending).toBe(1);
      const other = director.play({
        owner: 'other',
        priority: 50,
        maxDurationMs: 3000,
        sample: () => handWorkCamera(context, new Vector3(0, 0, 1), 1, false),
      });
      if (ending === 'cancel') rig.motion(undefined, true);
      if (ending === 'timeout') vi.advanceTimersByTime(1501);
      if (ending === 'dispose') rig.root.dispose();
      expect(await result).toBe(false);
      expect(director.snapshot().pending).toBe(1);
      expect(director.resolve(context)).toBeDefined();
      expect(director.snapshot().owner).toBe('other');
      other.release();
    } finally {
      rig.dispose();
    }
  }
);

it('keeps collection alive through rendered contact and releases the work shot after recovery', async () => {
  const rig = await actor();
  let clock = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  try {
    const result = strike(rig.hit, 'Collect');
    const director = animationCameraDirector(rig.scene, 'work-camera');
    let framed = false;
    for (let ms = 0; ms <= 850; ms += 10) {
      clock = 1 + ms;
      rig.reset();
      rig.motion();
      framed ||= !!director.resolve(context)?.weight;
      rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
    }
    expect(await result).toBe(true);
    expect(framed).toBe(true);
    expect(animationCameraSnapshot(rig.scene, 'work-camera').pending).toBe(0);
    expect(usePlayerCameraStore().mode).toBe('first-person');
  } finally {
    rig.dispose();
  }
});

it('does not create hand-work shots for third-person collection or tool strikes', async () => {
  const rig = await actor();
  try {
    usePlayerCameraStore().mode = 'third-person';
    const collect = strike(rig.hit, 'Collect');
    expect(animationCameraSnapshot(rig.scene, 'work-camera').pending).toBe(0);
    rig.motion(undefined, true);
    await collect;
    usePlayerCameraStore().mode = 'first-person';
    const dig = strike(rig.hit, 'Dig');
    expect(animationCameraSnapshot(rig.scene, 'work-camera').pending).toBe(0);
    rig.motion(undefined, true);
    await dig;
  } finally {
    rig.dispose();
  }
});
