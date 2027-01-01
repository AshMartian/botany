import { Vector3 } from '@babylonjs/core';
import { describe, expect, it } from 'vitest';
import { localPosition } from '@/models/machines/Spatial';
import { chartAt } from '@/models/terrain/PlanetTopology';
import { flightAngularVelocity, flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import type { FlightVector, RocketFlightState } from '@/models/starship/FlightDynamics';
import {
  applyNativeFlightContact,
  flightNativeWeight,
  flightScenePose,
  geographicPlanetPoint,
  nativeFlightFrame,
  nativeScenePosition,
  nativeToFlightPosition,
  reframeFlight,
} from '@/models/starship/FlightNativeFrame';
import {
  createFlightRoute,
  flightRouteGuidance,
  reframeFlightRoute,
} from '@/models/starship/FlightRoutes';
import { journey05Departure } from './journey05';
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

  it('preserves Journey 05 entry guidance and the globe trajectory at the first rebase', () => {
    const { geo, anchor, frameRadius, waypoint, target, flight } = journey05Departure();
    const e = { ...profile, anchor, frameRadius };
    const route = createFlightRoute(flight, e, {
      requestedWaypoint: waypoint,
      landingTarget: geographicPlanetPoint(target, e, geo),
    });
    expect(route.feasible).toBe(true);
    expect(route.entry).not.toBeNull();
    // Last sample before the terrain commit. The new origin was requested
    // earlier in flight and is already behind the moving vessel.
    const ship = {
      ...flight,
      position: { x: 33675.73696419462, y: -36477.90058710284, z: 0.0021724634581577486 },
      velocity: { x: -85.83827897807434, y: -297.9995920914025, z: -5.5645708367072544e-6 },
      pitch: 0.17856888616421368,
      yaw: 1.5707962619686675,
      angularVelocity: { x: 0.009181340673562782, y: 4.444857180731433e-15, z: 0 },
      fuel: 0.4443513051919508,
    };
    const to = { x: 5882.837213176052, z: 4310.8424693438965 };
    const frame = reframeFlight(ship, e, geo, to, { x: 0, y: 2685.5673067488406 / k, z: 0 });
    const moved = reframeFlightRoute(route, frame);
    const next = frame.environment;
    const globe = (v: FlightVector, at = geo) => planetVectorToGlobe(v, at, e.planet);
    close(globe(moved.landingTarget, to), globe(route.landingTarget));
    close(globe(moved.planeNormal, to), globe(route.planeNormal));
    close(globe(moved.entry!.apoDirection, to), globe(route.entry!.apoDirection));
    expect(moved.prediction).toHaveLength(route.prediction.length);
    moved.prediction.forEach((point, i) => {
      const original = route.prediction[i];
      close(
        globe(localPositionToPlanet(point.position, next), to),
        globe(localPositionToPlanet(original.position, e))
      );
      close(globe(point.velocity, to), globe(original.velocity));
      expect([point.phase, point.time, point.fuel]).toEqual([
        original.phase,
        original.time,
        original.fuel,
      ]);
    });
    const elapsed = 194.35139999997085;
    const before = flightRouteGuidance(ship, e, route, elapsed);
    const after = flightRouteGuidance(frame.state, next, moved, elapsed);
    expect(before.abortReason).toBeNull();
    expect(after.abortReason).toBeNull();
    expect(after.stage).toBe('orbital-entry');
    expect(after.phase).toBe(before.phase);
    expect(after.groundDistance).toBeCloseTo(before.groundDistance, 7);
    expect(after.remainingFuel).toBeCloseTo(before.remainingFuel, 10);
    expect(after.reservedLandingFuel).toBe(before.reservedLandingFuel);
    expect(after.command.throttle).toBeCloseTo(before.command.throttle!, 8);
    close(globe(after.targetVelocity, to), globe(before.targetVelocity));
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

it.each([0, Math.PI / 2])(
  'keeps Chase on one side through horizontal pitch at %f radians of bank',
  (roll) => {
    const origin = { x: 4608, z: 4608, chart: 'raster' as const };
    const position = { x: 0, y: 4000, z: 0 };
    const frame = nativeFlightFrame(position, profile, origin, origin);
    let last: number | undefined;
    for (let step = -15; step <= 15; step++) {
      const state = {
        position,
        velocity: { x: 0, y: 0, z: 0 },
        pitch: Math.PI / 2 + step / 100,
        yaw: 0,
        roll,
        fuel: 0.3,
        throttle: 0,
      };
      const heading: number = flightScenePose(state, profile, frame, 0, last).heading;
      expect(Number.isFinite(heading)).toBe(true);
      if (last !== undefined) expect(Math.cos(heading - last)).toBeGreaterThan(0.999);
      last = heading;
    }
  }
);

it('tracks the recorded Journey 03 bank through the polar terrain blend without a Chase reversal', () => {
  const geo = { x: 1720.6017301528555, z: 454.2750968800364, chart: 'north' as const };
  // Body-axis yaw, subpoint and clearance from the two samples straddling
  // horizontal flight at 338.184 and 338.366 seconds.
  const samples = [
    {
      x: 1889.1832188373992,
      z: 380.21788516772335,
      y: 3550.8529347985605 / k,
      ground: 222.8851120281603,
      pitch: 1.677319659757383,
      yaw: 1.7162938726983135,
      roll: -0.003185008002165542,
      expected: 2.08684,
    },
    {
      x: 1893.3046930438882,
      z: 378.71867625033576,
      y: 3545.626773302014 / k,
      ground: 222.88700546364018,
      pitch: 1.5132496597466532,
      yaw: 1.7990676069830216,
      roll: -0.002984341381617243,
      expected: 2.17163,
    },
  ];
  const headings = samples.map((sample) => {
    const position = nativeToFlightPosition(localPosition(sample, geo), profile, geo, geo);
    const frame = nativeFlightFrame(position, profile, geo, geo);
    const weight = flightNativeWeight(frame, sample.ground);
    expect(weight).toBeGreaterThan(0.63);
    expect(weight).toBeLessThan(0.64);
    const state = {
      ...sample,
      position,
      velocity: { x: 0, y: 0, z: 0 },
      throttle: 0,
      fuel: 0.24418059081107824,
    };
    const pose = flightScenePose(state, profile, frame, weight);
    expect(pose.heading).toBeCloseTo(sample.expected, 4);
    return pose.heading;
  });
  expect(Math.abs(headings[1] - headings[0])).toBeLessThan(0.09);
});
