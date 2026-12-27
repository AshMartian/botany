import { describe, it, expect } from 'vitest';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core';
import {
  MAX_ANKLE_SLOPE_RAD,
  computeFootIKAdjustments,
  computeFootSlopeAngles,
  computeHingeBendSign,
  solveTwoBoneLegAngles,
  worldAxisToLocalAxis,
} from '@/models/common/character/PlayerIKController';

describe('computeFootIKAdjustments', () => {
  it('returns zero pelvis offset when no ground is detected', () => {
    const res = computeFootIKAdjustments({
      leftFootY: 10,
      rightFootY: 10,
      leftGroundY: null,
      rightGroundY: null,
    });
    expect(res.hasGroundContact).toBe(false);
    expect(res.isFlatGround).toBe(false);
    expect(res.pelvisOffsetY).toBe(0);
    expect(res.leftTargetY).toBe(10);
    expect(res.rightTargetY).toBe(10);
  });

  it('returns zero pelvis offset and leaves targets untouched inside the flat-ground deadband', () => {
    const flat = computeFootIKAdjustments({
      leftFootY: 10.2,
      rightFootY: 10.2,
      leftGroundY: 10.0,
      rightGroundY: 10.0,
      footHeightOffset: 0.13,
    });
    expect(flat.hasGroundContact).toBe(true);
    expect(flat.isFlatGround).toBe(true);
    expect(flat.pelvisOffsetY).toBe(0);
    expect(flat.leftTargetY).toBe(10.2);
    expect(flat.rightTargetY).toBe(10.2);

    // Nearly-flat ground (< 0.04m height difference) also stays in deadband
    const nearlyFlat = computeFootIKAdjustments({
      leftFootY: 10.05,
      rightFootY: 10.05,
      leftGroundY: 10.0,
      rightGroundY: 10.03,
    });
    expect(nearlyFlat.isFlatGround).toBe(true);
    expect(nearlyFlat.pelvisOffsetY).toBe(0);
    expect(nearlyFlat.leftTargetY).toBe(10.05);
    expect(nearlyFlat.rightTargetY).toBe(10.05);
  });

  it('lowers pelvis to the downhill foot on a slope and raises target for the uphill leg', () => {
    const res = computeFootIKAdjustments({
      leftFootY: 10.08,
      rightFootY: 10.08,
      leftGroundY: 10.0,
      rightGroundY: 9.7, // 0.30 lower on slope
      footHeightOffset: 0.08,
    });
    expect(res.hasGroundContact).toBe(true);
    expect(res.isFlatGround).toBe(false);
    expect(res.pelvisOffsetY).toBeCloseTo(-0.3, 4);
    expect(res.leftTargetY).toBeCloseTo(10.08, 4);
    expect(res.rightTargetY).toBeCloseTo(9.78, 4);

    // After pelvis lowers by -0.30, uphill (left) hip-to-foot distance shortens, bending the uphill leg
    const uphillAngles = solveTwoBoneLegAngles(0.45, 0.45, 0.88, 0.88 + res.pelvisOffsetY);
    expect(uphillAngles.hipPitchDelta).toBeGreaterThan(0);
    expect(uphillAngles.kneePitchDelta).toBeGreaterThan(0);
  });

  it('ignores a swinging boot above a downhill step when choosing pelvis height', () => {
    const res = computeFootIKAdjustments({
      stanceFootY: 1.145,
      footHeightOffset: 0.145,
      leftFootY: 1.27,
      rightFootY: 1.145,
      leftGroundY: 0.82,
      rightGroundY: 1,
    });
    expect(res.leftSupport).toBe(0);
    expect(res.rightSupport).toBe(1);
    expect(res.pelvisOffsetY).toBeCloseTo(0);
    expect(res.leftTargetY).toBeCloseTo(1.27);
    expect(res.rightTargetY).toBeCloseTo(1.145);
  });

  it('clamps pelvis offset to [-0.35, 0.05] on steep drops and lifts', () => {
    const cliff = computeFootIKAdjustments({
      leftFootY: 10,
      rightFootY: 10,
      leftGroundY: 5, // huge cliff drop
      rightGroundY: 10,
      footHeightOffset: 0,
    });
    expect(cliff.pelvisOffsetY).toBeCloseTo(-0.35, 4);
    expect(cliff.leftTargetY).toBeCloseTo(9.65, 4);

    const uphillBoth = computeFootIKAdjustments({
      leftFootY: 10,
      rightFootY: 10,
      leftGroundY: 10.35,
      rightGroundY: 10.2,
      footHeightOffset: 0,
    });
    expect(uphillBoth.pelvisOffsetY).toBeCloseTo(0.05, 4);
    // Preserve the lower leg's extension even when the collider is below both feet.
    expect(uphillBoth.rightTargetY - uphillBoth.pelvisOffsetY).toBeCloseTo(10, 4);
    expect(uphillBoth.leftTargetY - uphillBoth.rightTargetY).toBeCloseTo(0.15, 4);
  });
});

describe('computeFootSlopeAngles', () => {
  const forward = { x: 0, y: 0, z: 1 };
  const right = { x: 1, y: 0, z: 0 };

  it('returns zero pitch and roll on flat ground or null normal', () => {
    expect(computeFootSlopeAngles(null, forward, right)).toEqual({ pitch: 0, roll: 0 });
    const flat = computeFootSlopeAngles({ x: 0, y: 1, z: 0 }, forward, right);
    expect(flat.pitch).toBeCloseTo(0, 5);
    expect(flat.roll).toBe(0);
  });

  it('pitches toes up on an uphill slope, clamps extreme slopes to ±18° (0.314 rad), and keeps roll at 0', () => {
    const uphill12 = computeFootSlopeAngles(
      { x: 0, y: Math.cos(0.21), z: -Math.sin(0.21) },
      forward,
      right
    );
    expect(uphill12.pitch).toBeCloseTo(0.21, 3);
    expect(uphill12.roll).toBe(0);

    // Steep 60° uphill + sideways tilt: pitch clamps to +18° (~0.314 rad), roll stays strictly 0
    const steepTilted = computeFootSlopeAngles(
      { x: 0.5, y: Math.cos(1.05), z: -Math.sin(1.05) },
      forward,
      right
    );
    const maxRad = (18 * Math.PI) / 180;
    expect(MAX_ANKLE_SLOPE_RAD).toBeCloseTo(0.31416, 4);
    expect(steepTilted.pitch).toBeCloseTo(maxRad, 4);
    expect(steepTilted.roll).toBe(0);

    // Steep downhill clamps to -18° with zero roll
    const steepDownhill = computeFootSlopeAngles(
      { x: -0.6, y: Math.cos(1.05), z: Math.sin(1.05) },
      forward,
      right
    );
    expect(steepDownhill.pitch).toBeCloseTo(-maxRad, 4);
    expect(steepDownhill.roll).toBe(0);
  });
});

describe('worldAxisToLocalAxis and computeHingeBendSign', () => {
  it('rotates strictly in the sagittal plane regardless of arbitrary Mixamo bone rest orientation and glTF negative Z scale', () => {
    const yaw = 0.7;
    const mChar = Matrix.RotationY(yaw);
    const charForward = Vector3.TransformNormal(new Vector3(0, 0, 1), mChar).normalize();
    const charRight = new Vector3(charForward.z, 0, -charForward.x);
    // glTF __root__ uses scaling (1, 1, -1) in Babylon left-handed space
    const mRoot = Matrix.Scaling(1, 1, -1).multiply(mChar);

    const qFoot0 = Quaternion.RotationYawPitchRoll(0.4, 1.1, -0.6);
    const mFootLocal0 = Matrix.Identity();
    qFoot0.toRotationMatrix(mFootLocal0);
    const mFootWorld0 = mFootLocal0.multiply(mRoot);

    // Toe vector currently pointing along charForward in world space
    const toeLocal = Vector3.TransformNormal(charForward, mFootWorld0.clone().invert());

    const pitch = (15 * Math.PI) / 180;
    const localAxis = worldAxisToLocalAxis(charRight, mFootWorld0);
    const qFootNew = qFoot0.multiply(Quaternion.RotationAxis(localAxis, -pitch));
    const mFootLocalNew = Matrix.Identity();
    qFootNew.toRotationMatrix(mFootLocalNew);
    const mFootWorldNew = mFootLocalNew.multiply(mRoot);

    const toeWorldNew = Vector3.TransformNormal(toeLocal, mFootWorldNew);
    // Zero sideways drift
    expect(Vector3.Dot(toeWorldNew, charRight)).toBeCloseTo(0, 5);
    // Toes pitched upward by sin(15°)
    expect(toeWorldNew.y).toBeCloseTo(Math.sin(pitch), 4);
    expect(Vector3.Dot(toeWorldNew, charForward)).toBeCloseTo(Math.cos(pitch), 4);
  });

  it('derives geometrically guaranteed hip forward flexion and knee backward bend signs', () => {
    const charForward = new Vector3(0, 0, 1);
    const charRight = new Vector3(1, 0, 0);
    const thighDir = new Vector3(0, -1, 0);
    const shinDir = new Vector3(0, -1, 0);

    const hipSign = computeHingeBendSign(charRight, thighDir, charForward, -1);
    const kneeSign = computeHingeBendSign(charRight, shinDir, charForward.scale(-1), 1);

    const angle = 0.4;
    const rotatedThigh = Vector3.TransformNormal(
      thighDir,
      Matrix.RotationAxis(charRight, hipSign * angle)
    );
    const rotatedShin = Vector3.TransformNormal(
      shinDir,
      Matrix.RotationAxis(charRight, kneeSign * angle)
    );

    // Thigh moves forward (+Z), shin moves backward (-Z)
    expect(Vector3.Dot(rotatedThigh, charForward)).toBeGreaterThan(0.3);
    expect(Vector3.Dot(rotatedShin, charForward)).toBeLessThan(-0.3);
  });
});

describe('solveTwoBoneLegAngles', () => {
  it('returns zero deltas when foot is already at target distance', () => {
    const res = solveTwoBoneLegAngles(0.45, 0.45, 0.85, 0.85);
    expect(res.hipPitchDelta).toBe(0);
    expect(res.kneePitchDelta).toBe(0);
  });

  it('bends hip and knee positively when stepping up (shorter hip-to-foot distance)', () => {
    const res = solveTwoBoneLegAngles(0.45, 0.45, 0.88, 0.7);
    expect(res.hipPitchDelta).toBeGreaterThan(0);
    expect(res.kneePitchDelta).toBeGreaterThan(0);
  });
});
