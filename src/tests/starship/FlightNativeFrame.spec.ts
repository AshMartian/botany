import { Vector3 } from '@babylonjs/core';
import { describe, expect, it } from 'vitest';
import { localPosition } from '@/models/machines/Spatial';
import { chartAt } from '@/models/terrain/PlanetTopology';
import { flightAngularVelocity, flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import type { FlightVector, RocketFlightState } from '@/models/starship/FlightDynamics';
import {
  applyNativeFlightContact,
  flightNativeWeight,
  nativeFlightFrame,
  nativeScenePosition,
  nativeToFlightPosition,
  reframeFlight,
} from '@/models/starship/FlightNativeFrame';
import {
  flightMetresPerSceneUnit,
  flightPositionToScene,
} from '@/models/starship/FlightSceneFrame';
import { assessLandingContacts } from '@/models/starship/LandingContacts';
import {
  type FlightEnvironment,
  flightTerrainRadius,
  length,
  localPositionToPlanet,
  planetVectorToGlobe,
  scale,
  unit,
} from '@/models/starship/PlanetFlight';
import { DEFAULT_FLIGHT_PROFILE } from '@/models/starship/PlanetFlightConfig';

const k = flightMetresPerSceneUnit(DEFAULT_FLIGHT_PROFILE.planet);
const profile = {
  ...DEFAULT_FLIGHT_PROFILE,
  metresPerSceneUnit: k,
  anchor: { x: 0, y: 0, z: 0 },
  frameRadius: 30000,
};
const close = (a: FlightVector, b: FlightVector) =>
  expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-7);

describe('native terrain and physical flight frames', () => {
  it.each([
    { x: 18430, z: 3600 },
    { x: 2816, z: 208 },
    { x: 18396, z: 8928 },
  ])('round-trips local points, axes and legacy datums at $x,$z', (geo) => {
    const origin = { ...geo, chart: chartAt(geo) };
    for (const e of [profile, { ...DEFAULT_FLIGHT_PROFILE, anchor: { x: 14, y: 42, z: -22 } }]) {
      const native = new Vector3(38.7, 255.8, -12);
      const position = nativeToFlightPosition(native, e, geo, origin);
      const frame = nativeFlightFrame(position, e, geo, origin);
      close(frame.point, native);
      expect(length(frame.radial)).toBeCloseTo(flightTerrainRadius(e, native.y), 8);
      const v = new Vector3(14, -5.4, 6.8);
      close(frame.toFlight(frame.toNative(v)), v);
      close(frame.toNative(unit(frame.radial)), Vector3.Up());
      expect(length(frame.toNative(v))).toBeCloseTo(length(v), 10);
    }
  });

  it('preserves Journey 03 position, velocity, axes and spin on final approach', () => {
    const geo = { x: 2816.1268249047644, z: 208.18249333858944 };
    const origin = { ...geo, chart: chartAt(geo) };
    const e = {
      ...profile,
      anchor: { x: 0, y: 2405.8629025835567, z: 0 },
      frameRadius: 32405.862902583554,
    };
    const f = {
      position: { x: 538.581436669, y: 2503.230448538, z: -700.662843949 },
      velocity: { x: 1.633768685, y: -0.89151066, z: -2.101090213 },
      yaw: -0.66348452988046,
      pitch: 0.09502952953803694,
      roll: 0.000005037758225504101,
      angularVelocity: {
        x: -0.009045477415013067,
        y: -0.0010208465995987393,
        z: -9.57913885149813e-7,
      },
      contactAngularVelocity: { x: 0.02, y: -0.01, z: 0.03 },
      fuel: 0.1185504249668261,
      throttle: 0,
    };
    const point = nativeScenePosition(f.position, e, geo, origin);
    close(point, { x: -23.923969645, y: 245.952467045, z: -76.094078162 });
    const target = { x: 3791, y: 242.4635398275944, z: 152 };
    const pad = localPosition(target, origin);
    expect(Math.hypot(pad.x - point.x, pad.z - point.z)).toBeCloseTo(1.591185, 5);
    close(flightPositionToScene(nativeToFlightPosition(pad, e, geo, origin), e), {
      x: 53.662440919,
      y: 241.242969655,
      z: -69.799230446,
    });
    const next = reframeFlight(f, e, geo, target, pad);
    const globe = (s: RocketFlightState, env: FlightEnvironment, address: typeof geo) =>
      [
        localPositionToPlanet(s.position, env),
        s.velocity,
        s.contactAngularVelocity!,
        flightAngularVelocity(s),
        ...[Vector3.Up(), Vector3.Forward()].map((v) =>
          v.applyRotationQuaternion(flightAttitudeQuaternion(s))
        ),
      ].map((v) => planetVectorToGlobe(v, address, env.planet));
    const before = globe(f, e, geo);
    globe(next.state, next.environment, target).forEach((v, i) => close(v, before[i]));
    close(nativeScenePosition(next.state.position, next.environment, target, origin), point);
    expect(next.state.fuel).toBe(f.fuel);
  });

  it('keeps the Uncrewed 01 ship clear until its radial supports actually touch', () => {
    const origin = { x: 3744, z: 3744, chart: 'raster' as const };
    const f = {
      position: { x: 869.219606524, y: 2822.930405835, z: -2.181579489 },
      velocity: { x: -3.022633435, y: -2.764050143, z: -0.181793272 },
      fuel: 0.42627745815499274,
      yaw: -1.5507091351388,
      pitch: 0.25041250541806503,
      roll: 0,
      throttle: 0.22869073590695388,
    };
    const frame = nativeFlightFrame(f.position, profile, origin, origin);
    close(frame.point, { x: 81.162948803, y: 277.16492836, z: 0.116964317 });
    const pad = { x: 78, y: 275.5843228912354, z: 0 };
    close(flightPositionToScene(nativeToFlightPosition(pad, profile, origin, origin), profile), {
      x: 81.643716842,
      y: 274.545586781,
      z: -0.315097154,
    });
    expect((frame.point.y - 275.6276188565559) * k).toBeCloseTo(15.721354957, 6);
    // Isolate the foot-height error with a prepared, level patch whose
    // three feet touch in the old tangent frame while radial clearance remains.
    const contacts = assessLandingContacts({
      x: frame.point.x,
      z: frame.point.z,
      height: () => 275.91,
    });
    expect(f.position.y / k).toBeLessThan(contacts.position.y);
    const options = { dt: 0.05, spin: Vector3.Zero() };
    const result = applyNativeFlightContact(f, profile, frame, contacts, options);
    expect(result.complete).toBe(true);
    expect(result.touching).toBe(false);
    expect(result.state).toEqual(f);
    const landing = {
      ...f,
      position: nativeToFlightPosition({ ...frame.point, y: 276.01 }, profile, origin, origin),
      velocity: scale(unit(frame.radial), -0.3),
      pitch: 0,
      yaw: 0,
    };
    const local = nativeFlightFrame(landing.position, profile, origin, origin);
    const touch = applyNativeFlightContact(landing, profile, local, contacts, options);
    expect(touch.touching).toBe(true);
    expect(touch.impact).toBe(false);
    close(nativeScenePosition(touch.state.position, profile, origin, origin), contacts.position);
    expect(touch.state.fuel).toBe(f.fuel);
  });

  it('excludes a low antipodal ship even at zero tangent X/Z', () => {
    const origin = { x: 3744, z: 4608, chart: 'raster' as const };
    const frame = nativeFlightFrame({ x: 0, y: -60020, z: 0 }, profile, origin, origin);
    expect(frame.patchDistance).toBeGreaterThan(9000);
    expect(flightNativeWeight(frame, 0)).toBe(0);
  });
});
