import { Matrix, Quaternion, Vector3 } from '@babylonjs/core';
import type { FlightVector, RocketFlightState } from './FlightDynamics';

type Attitude = Pick<RocketFlightState, 'pitch' | 'yaw' | 'roll'>;
/** Body +Y is the nose and +Z is the dorsal / heat-shield axis. This exact
 * composition matches FlightDynamics' yaw-defined side and banked lift vector. */
export function flightAttitudeQuaternion(s: Attitude): Quaternion {
  return Quaternion.RotationAxis(Vector3.Up(), s.yaw)
    .multiply(Quaternion.RotationAxis(Vector3.Right(), s.pitch))
    .multiply(Quaternion.RotationAxis(Vector3.Up(), s.roll));
}
export function inverseFlightAttitudeMatrix(s: Attitude): Matrix {
  const matrix = Matrix.Identity();
  flightAttitudeQuaternion(s).conjugate().toRotationMatrix(matrix);
  return matrix;
}
/** Physical angular velocity corresponding to the solver's Euler angle rates. */
export function flightAngularVelocity(
  s: Attitude & Pick<RocketFlightState, 'angularVelocity'>
): Vector3 {
  const rates = s.angularVelocity ?? { x: 0, y: 0, z: 0 };
  const nose = Vector3.Up().applyRotationQuaternion(flightAttitudeQuaternion(s));
  return new Vector3(Math.cos(s.yaw), 0, -Math.sin(s.yaw))
    .scale(rates.x)
    .add(Vector3.Up().scale(rates.y))
    .add(nose.scale(rates.z));
}
/** Passive basis change: preserve the complete rigid body orientation and
 * physical spin, not only its nose. The solver still owns its existing Euler
 * torque/damping/rate limits after this instantaneous change of coordinates. */
export function reframeFlightAttitude(
  s: Attitude & Pick<RocketFlightState, 'angularVelocity'>,
  rotate: (v: FlightVector) => FlightVector
): Attitude & Pick<RocketFlightState, 'angularVelocity'> {
  const q = flightAttitudeQuaternion(s),
    v = (p: FlightVector) => new Vector3(p.x, p.y, p.z);
  const nose = v(rotate(Vector3.Up().applyRotationQuaternion(q))).normalize();
  const dorsal = v(rotate(Vector3.Forward().applyRotationQuaternion(q))).normalize();
  const spin = v(rotate(flightAngularVelocity(s)));
  const pitch = Math.acos(Math.max(-1, Math.min(1, nose.y))),
    sine = Math.sin(pitch);
  // At a vertical nose yaw and bank are redundant. Choose the yaw that carries
  // horizontal spin, then recover bank from the actual dorsal axis. This keeps
  // finite rates and the same angular velocity even at the Euler singularity.
  const yaw =
    sine > 1e-7
      ? Math.atan2(nose.x, nose.z)
      : Math.hypot(spin.x, spin.z) > 1e-9
        ? Math.atan2(-spin.z, spin.x)
        : Math.atan2(dorsal.x * Math.cos(pitch), dorsal.z * Math.cos(pitch));
  const side = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const unbankedDorsal = Vector3.Cross(side, nose).normalize();
  const roll = Math.atan2(Vector3.Dot(dorsal, side), Vector3.Dot(dorsal, unbankedDorsal));
  const x = Vector3.Dot(spin, side);
  const y = sine > 1e-7 ? -Vector3.Dot(spin, unbankedDorsal) / sine : 0;
  const z = sine > 1e-7 ? Vector3.Dot(spin, nose) - y * Math.cos(pitch) : spin.y / Math.cos(pitch);
  return { pitch, yaw, roll, angularVelocity: { x, y, z } };
}
