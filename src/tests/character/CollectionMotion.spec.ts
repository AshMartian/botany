import { afterEach, expect, it, vi } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { collectionRig } from '../helpers/CollectionRig';
import { actionMotions, sampleActionMotion } from '@/models/common/character/ActionMotion';
import { collectionReach } from '@/models/common/character/ToolMotion';

afterEach(() => vi.restoreAllMocks());

it.each(
  [0.1, 0.3, 0.65, 0.72, 0.78, 0.88]
    .flatMap((distance) => [-0.2, 0, 0.2].map((grade) => ({ distance, grade, height: 0.12 })))
    .concat([-0.2, 0.7, 0.78, 1.3, 1.55].map((height) => ({ distance: 0.65, grade: 0, height })))
)(
  'every offered boundary target reaches: $distance m / grade $grade / height $height',
  async ({ distance, grade, height }) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig({ width: 130, hips: 130 }, grade, 0, distance, height);
    try {
      const offered = !collectionReach(rig.hit),
        result = rig.request();
      for (let ms = 0; ms < 700; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        rig.motion();
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      expect(await result).toBe(offered);
    } finally {
      rig.dispose();
    }
  }
);

it('samples continuous bounded anticipation, contact and recovery without granting from elapsed time', () => {
  for (const action of Object.keys(actionMotions) as (keyof typeof actionMotions)[]) {
    expect(sampleActionMotion(action, 0).load).toBe(0);
    expect(sampleActionMotion(action, actionMotions[action].contact).load).toBe(1);
    expect(sampleActionMotion(action, 10000).phase).toBe('reach');
    expect(sampleActionMotion(action, 10000, 10000).phase).toBe('complete');
    for (let ms = 0; ms <= 1000; ms += 10)
      for (const value of Object.values(sampleActionMotion(action, ms, ms)))
        if (typeof value === 'number') expect(value).toBeGreaterThanOrEqual(0);
  }
});

const contacts = [80, 100, 130].flatMap((width) =>
  [-0.2, 0, 0.2].flatMap((grade) =>
    [false, true].flatMap((scoop) =>
      (width === 130 ? [-0.85, 0, 0.85] : [0]).map((yaw) => ({ width, grade, scoop, yaw }))
    )
  )
);
it.each(contacts)(
  'contacts with planted feet: width $width / grade $grade / scoop $scoop / yaw $yaw',
  async ({ width, grade, scoop, yaw }) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig(
      { width, hips: 210 - width, arms: width, gauntlet: 'Gauntlet' },
      grade,
      yaw
    );
    try {
      const feet = ['LeftFoot', 'RightFoot'].map(rig.point);
      const result = rig.request(scoop);
      let touched = false;
      let contactPose: unknown;
      for (let ms = 0; ms < 675; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        rig.motion();
        if (ms === (scoop ? 360 : 340))
          contactPose = {
            palm: rig.palm('Right').asArray(),
            target: rig.target.position.asArray(),
            shoulder: rig.point('RightArm').asArray(),
          };
        if (rig.snapshot()?.phase === 'recover') touched = true;
        for (const [index, name] of ['LeftFoot', 'RightFoot'].entries())
          expect(Vector3.Distance(rig.point(name), feet[index])).toBeLessThan(0.006);
        const clearance = rig.handClearanceDetails();
        expect(clearance.distance, JSON.stringify({ ms, ...clearance })).toBeGreaterThan(0.005);
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      expect(await result, JSON.stringify(contactPose)).toBe(true);
      expect(touched).toBe(true);
      expect(rig.snapshot()).toBeNull();
    } finally {
      rig.dispose();
    }
  }
);

it.each(['jump', 'tool-change', 'target-removal', 'movement'] as const)(
  'cancels before awarding on %s',
  async (reason) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig();
    try {
      const result = rig.request();
      clock += 120;
      rig.reset();
      if (reason === 'target-removal') rig.target.dispose();
      if (reason === 'movement') rig.root.position.z += 0.4;
      rig.motion(reason === 'tool-change' ? 'shovel' : undefined, reason === 'jump');
      expect(await result).toBe(false);
      expect(rig.snapshot()).toBeNull();
    } finally {
      rig.dispose();
    }
  }
);

it.each([-0.2, 0, 0.2])(
  'offered native ground scoops reach the existing supported palm pose on grade %s',
  async (grade) => {
    for (const distance of [0.45, 0.6, 0.7]) {
      let clock = 1;
      vi.spyOn(performance, 'now').mockImplementation(() => clock);
      const rig = await collectionRig({ width: 130, hips: 130 }, grade, 0, distance, 0);
      try {
        rig.hit.pickedMesh = rig.scene.getMeshByName('audit-slope');
        const offered = !collectionReach(rig.hit, true);
        const result = rig.request(true);
        for (let ms = 0; ms < 750; ms += 10) {
          clock = 1 + ms;
          rig.reset();
          rig.motion();
          if (offered) expect(rig.handClearance()).toBeGreaterThan(0.005);
          rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
        }
        expect(await result, `distance ${distance}`).toBe(offered);
      } finally {
        rig.dispose();
      }
    }
  }
);

// A standing collider can clear the surface by a few centimetres. Native
// scooping must reach downhill ground, while loose pickups keep their own bounds.
it.each([-0.2, -0.1, 0])(
  'contacts native ground %s m below the boot anchor without a timer grant',
  async (height) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig({}, 0, 0, 0.6, height);
    try {
      const floor = rig.scene.getMeshByName('audit-slope')!;
      floor.position.y = height;
      floor.computeWorldMatrix(true);
      rig.hit.pickedMesh = floor;
      expect(collectionReach(rig.hit, true)).toBe('');
      const result = rig.request(true);
      let granted = false;
      void result.then((ok) => {
        granted = ok;
      });
      for (let ms = 0; ms < 750; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        rig.motion();
        if (ms < actionMotions.Scoop.contact) expect(granted).toBe(false);
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      expect(await result).toBe(true);
    } finally {
      rig.dispose();
    }
  }
);

it.each([-0.2, 0, 0.2])(
  'keeps accepted recovery continuous while walking on grade %s',
  async (grade) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig({ width: 130, hips: 80, arms: 130 }, grade);
    try {
      const result = rig.request(true);
      let previousOffset: number | undefined;
      let maxStep = 0;
      for (let ms = 0; ms <= 700; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        const travel = Math.max(0, ms - 380) * 0.003;
        rig.root.position.z += travel;
        rig.root.position.y -= grade * travel;
        const baseY = rig.root.position.y;
        rig.motion();
        const offset = rig.root.position.y - baseY;
        if (ms >= 390 && previousOffset !== undefined)
          maxStep = Math.max(maxStep, Math.abs(offset - previousOffset));
        previousOffset = offset;
        if (ms === 510) expect(rig.snapshot()?.phase).toBe('recover');
        expect(rig.handClearance()).toBeGreaterThan(0.005);
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      expect(await result).toBe(true);
      expect(maxStep).toBeLessThan(0.04);
      expect(rig.snapshot()).toBeNull();
    } finally {
      rig.dispose();
    }
  }
);

it.each([80, 100, 130])('reaches downhill native ground with chassis width %s', async (width) => {
  let clock = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const rig = await collectionRig({ width, hips: 210 - width, arms: width }, 0.2, -0.92, 0.63, 0);
  rig.hit.pickedMesh = rig.scene.getMeshByName('audit-slope');
  try {
    const result = rig.request(true);
    for (let ms = 0; ms < 700; ms += 10) {
      clock = 1 + ms;
      rig.reset();
      rig.motion();
      rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
    }
    expect(await result).toBe(true);
  } finally {
    rig.dispose();
  }
});
