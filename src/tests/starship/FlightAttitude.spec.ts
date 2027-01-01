import { expect, it } from 'vitest';
import { Quaternion, Vector3 } from '@babylonjs/core';
import {
  flightAttitudeQuaternion,
  inverseFlightAttitudeMatrix,
  flightAngularVelocity,
  reframeFlightAttitude,
} from '@/models/starship/FlightAttitude';
import { rocketThrustDirection } from '@/models/starship/FlightDynamics';
import { cross, add, scale } from '@/models/starship/PlanetFlight';
const v = (p: { x: number; y: number; z: number }) => new Vector3(p.x, p.y, p.z);
const cases = [
  { yaw: Math.PI / 2, pitch: Math.PI / 2, roll: 0 },
  { yaw: 1.1, pitch: 0.8, roll: 0.6 },
  { yaw: -2, pitch: -1.4, roll: -0.9 },
  { yaw: 2.5, pitch: 2.7, roll: 1.2 },
];
it.each(cases)(
  'matches rendered body nose/dorsal to actual aerodynamic axes at $yaw/$pitch/$roll',
  (s) => {
    const q = flightAttitudeQuaternion(s),
      nose = rocketThrustDirection(s),
      side = { x: Math.cos(s.yaw), y: 0, z: -Math.sin(s.yaw) },
      dorsal = cross(side, nose);
    const actualLift = add(
      scale(dorsal, Math.cos(s.roll)),
      scale(cross(nose, dorsal), Math.sin(s.roll))
    );
    expect(Vector3.Distance(Vector3.Up().applyRotationQuaternion(q), v(nose))).toBeLessThan(1e-6);
    expect(
      Vector3.Distance(Vector3.Forward().applyRotationQuaternion(q), v(actualLift))
    ).toBeLessThan(1e-6);
    expect(
      Vector3.Distance(
        Vector3.TransformNormal(v(actualLift), inverseFlightAttitudeMatrix(s)),
        Vector3.Forward()
      )
    ).toBeLessThan(1e-6);
  }
);
it.each(cases)(
  'preserves the entire body and physical spin during a rotated geographic basis at $yaw/$pitch/$roll',
  (pose) => {
    const s = { ...pose, angularVelocity: { x: 0.12, y: -0.08, z: 0.17 } },
      rotation = Quaternion.RotationYawPitchRoll(0.7, -0.4, 1.1);
    const rotate = (p: { x: number; y: number; z: number }) =>
      v(p).applyRotationQuaternion(rotation);
    const next = reframeFlightAttitude(s, rotate),
      old = flightAttitudeQuaternion(s),
      q = flightAttitudeQuaternion(next);
    for (const axis of [Vector3.Up(), Vector3.Right(), Vector3.Forward()])
      expect(
        Vector3.Distance(axis.applyRotationQuaternion(q), rotate(axis.applyRotationQuaternion(old)))
      ).toBeLessThan(1e-9);
    expect(
      Vector3.Distance(flightAngularVelocity(next), rotate(flightAngularVelocity(s)))
    ).toBeLessThan(1e-9);
  }
);
it.each([Vector3.Up(), Vector3.Down()])(
  'preserves spin and bank at a vertical Euler singularity %s',
  (target) => {
    const s = { yaw: 1.1, pitch: 0.8, roll: 0.6, angularVelocity: { x: 0.12, y: -0.08, z: 0.17 } },
      old = flightAttitudeQuaternion(s),
      rotation = Quaternion.Identity();
    Quaternion.FromUnitVectorsToRef(Vector3.Up().applyRotationQuaternion(old), target, rotation);
    const rotate = (p: { x: number; y: number; z: number }) =>
        v(p).applyRotationQuaternion(rotation),
      next = reframeFlightAttitude(s, rotate),
      q = flightAttitudeQuaternion(next);
    for (const axis of [Vector3.Up(), Vector3.Forward()])
      expect(
        Vector3.Distance(axis.applyRotationQuaternion(q), rotate(axis.applyRotationQuaternion(old)))
      ).toBeLessThan(1e-6);
    expect(
      Vector3.Distance(flightAngularVelocity(next), rotate(flightAngularVelocity(s)))
    ).toBeLessThan(1e-6);
    expect(Object.values(next.angularVelocity!).every(Number.isFinite)).toBe(true);
  }
);
