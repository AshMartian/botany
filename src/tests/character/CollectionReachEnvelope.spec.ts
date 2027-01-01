import { afterEach, expect, it, vi } from 'vitest';
import { MeshBuilder, Quaternion, Vector3 } from '@babylonjs/core';
import { collectionRig } from '../helpers/CollectionRig';
import { collectionReach, strike, toolReach } from '@/models/common/character/ToolMotion';
afterEach(() => vi.restoreAllMocks());
const cases = [-0.2, 0, 0.2]
  .flatMap((grade) =>
    [0.18, 0.26, 1].map((distance) => ({ kind: 'ground', grade, distance, width: 100 }))
  )
  .concat(
    [80, 130].map((width) => ({ kind: 'ground', grade: 0, distance: 1, width })),
    [0.18, 0.26, 0.85, 1].map((distance) => ({ kind: 'loose', grade: 0, distance, width: 100 })),
    [-0.2, 0, 0.2].flatMap((grade) =>
      [0.28, 1.55].map((distance) => ({ kind: 'shovel', grade, distance, width: 100 }))
    )
  );
it.each(cases)(
  'measures $kind: $distance m / grade $grade / width $width',
  async ({ kind, grade, distance, width }) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const rig = await collectionRig(
      { width, hips: 210 - width, arms: width },
      grade,
      0,
      distance,
      kind === 'loose' ? 0.25 : 0
    );
    if (kind === 'ground') rig.hit.pickedMesh = rig.scene.getMeshByName('audit-slope');
    const feet = ['LeftFoot', 'RightFoot'].map(rig.point);
    let maxFootDriftM = 0,
      minClearanceM = Infinity,
      minTorsoClearanceM = Infinity,
      contacted = false;
    try {
      const offered = !(kind === 'shovel'
        ? toolReach(rig.hit)
        : collectionReach(rig.hit, kind === 'ground'));
      if (kind !== 'shovel') expect(offered).toBe(true);
      const result = kind === 'shovel' ? strike(rig.hit, 'Dig') : rig.request(kind === 'ground');
      for (let ms = 0; ms <= 750; ms += 10) {
        clock = 1 + ms;
        rig.reset();
        rig.motion(kind === 'shovel' ? 'shovel' : undefined);
        contacted ||= rig.snapshot()?.phase === 'recover';
        for (const [index, name] of ['LeftFoot', 'RightFoot'].entries())
          maxFootDriftM = Math.max(maxFootDriftM, Vector3.Distance(rig.point(name), feet[index]));
        minClearanceM = Math.min(minClearanceM, rig.handClearance());
        minTorsoClearanceM = Math.min(minTorsoClearanceM, rig.torsoClearanceDetails().distance);
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      const measured = {
        kind,
        grade,
        distance,
        width,
        offered,
        contacted,
        maxFootDriftM,
        minClearanceM,
        minTorsoClearanceM,
      };
      console.log('reach-boundary-measurement', JSON.stringify(measured));
      expect(await result, JSON.stringify(measured)).toBe(offered);
      expect(maxFootDriftM).toBeLessThan(0.006);
      if (offered) {
        expect(contacted).toBe(true);
        expect(minClearanceM).toBeGreaterThan(0.005);
        expect(minTorsoClearanceM).toBeGreaterThan(0.005);
      }
    } finally {
      rig.dispose();
    }
  }
);

it.each(
  [-0.06, 0.06]
    .flatMap((rootY) =>
      [0, 0.5, 1].map((phase) => ({ rootY, phase, captured: false, lowered: false }))
    )
    .concat(
      [39.256, 71.296].map((phase) => ({ rootY: 0.01, phase, captured: true, lowered: false }))
    )
    .concat(
      [0.026, 0.06].flatMap((rootY) =>
        [39.256, 71.296].map((phase) => ({ rootY, phase, captured: true, lowered: true }))
      )
    )
)(
  'contacts near feet with live profile/yaw: root $rootY / idle phase $phase',
  async ({ rootY, phase, captured, lowered }) => {
    let clock = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const yaw = lowered ? 2.973014335 : 2.7287388710946354;
    const rig = await collectionRig({ width: 100, hips: 100, arms: 100 }, 0, yaw, 0.26, 0);
    rig.root.rotation.y = yaw;
    rig.hit.pickedMesh = rig.scene.getMeshByName('audit-slope');
    const idle = rig.groups.find((group) => group.name === 'Idle')!;
    const frame = captured ? phase : idle.from + (idle.to - idle.from) * phase;
    if (captured) {
      const floor = rig.scene.getMeshByName('audit-slope')!;
      floor.position.copyFrom(rig.target.position);
      floor.rotation.setAll(0);
      floor.rotationQuaternion = Quaternion.Identity();
      Quaternion.FromUnitVectorsToRef(
        Vector3.Up(),
        (lowered
          ? new Vector3(-0.222069683, 0.972607882, -0.068694717)
          : new Vector3(-0.220598, 0.971865, -0.082555)
        ).normalize(),
        floor.rotationQuaternion
      );
      floor.computeWorldMatrix(true);
    }
    if (lowered) {
      // Keep collision-foot support independent of the scooped target plane.
      // Captured 10 target: 169 mm below the supporting foot bottom.
      rig.root.name = 'characterRoot_near-offset';
      const foot = MeshBuilder.CreateBox(
        'playerFoot_near-offset',
        { height: 1.78, width: 0.4, depth: 0.4 },
        rig.scene
      );
      foot.position.y = 1.059011231;
      foot.computeWorldMatrix(true);
    }
    const reset = () => {
      rig.reset(frame);
      rig.root.position.y = rootY;
    };
    try {
      reset();
      const result = rig.request(true);
      const feet = ['LeftFoot', 'RightFoot'].map(rig.point);
      let maxFootDriftM = 0;
      let minTorsoClearanceM = Infinity;
      let contactErrorM = Infinity;
      for (let ms = 0; ms <= 750; ms += 10) {
        clock = 1 + ms;
        reset();
        rig.motion();
        const applied = rig.snapshot();
        if (applied?.contactDue && applied.phase === 'reach' && applied.contactPose)
          contactErrorM = Math.min(contactErrorM, applied.contactPose.errorM);
        minTorsoClearanceM = Math.min(minTorsoClearanceM, rig.torsoClearanceDetails().distance);
        for (const [index, name] of ['LeftFoot', 'RightFoot'].entries())
          maxFootDriftM = Math.max(maxFootDriftM, Vector3.Distance(rig.point(name), feet[index]));
        rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
      }
      const measured = {
        rootY,
        phase,
        captured,
        lowered,
        maxFootDriftM,
        minTorsoClearanceM,
        contactErrorM,
      };
      console.log('near-foot-pose-measurement', JSON.stringify(measured));
      expect(await result, JSON.stringify(measured)).toBe(true);
      expect(maxFootDriftM).toBeLessThan(0.006);
      expect(minTorsoClearanceM).toBeGreaterThan(0.005);
      if (captured) expect(contactErrorM).toBeLessThan(0.035);
    } finally {
      rig.dispose();
    }
  }
);
