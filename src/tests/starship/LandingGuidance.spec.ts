import { expect, it } from 'vitest';
import {
  landingAssessment,
  landingBrakeCommand,
  landingDescentCommand,
  PIONEER_LANDING,
} from '@/models/starship/LandingGuidance';
import { flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import { stepRocketFlight } from '@/models/starship/FlightDynamics';
import {
  dorsalHeading,
  nativeFlightFrame,
  nativeToFlightPosition,
} from '@/models/starship/FlightNativeFrame';
import { flightTelemetry } from '@/models/starship/FlightPlanning';
import { COMPRESSED_MARS, PIONEER_VEHICLE, vehicleMass } from '@/models/starship/PlanetFlightConfig';
const e = {
  planet: COMPRESSED_MARS,
  vehicle: PIONEER_VEHICLE,
  anchor: { x: 0, y: 273.02927258491513, z: 0 },
};
const state = {
  position: { x: 0, y: -43499.70660596919, z: 31084.495798063155 },
  velocity: { x: 0, y: -273.7192954809521, z: -148.80830274188756 },
  yaw: 0,
  pitch: 0.14532766419706095,
  roll: 0,
  fuel: 0.3881886870233177,
  throttle: 0,
  angularVelocity: { x: 0, y: 0, z: 0 },
};
it('admits the retained 4km return using its protected landing propellant once, without an extra reserve floor', () => {
  const a = landingAssessment(state, e);
  expect(a.feasible, JSON.stringify(a)).toBe(true);
  expect(a.requiredFuel).toBeLessThan(state.fuel);
  expect(a.requiredFuel + 0.1).toBeGreaterThan(state.fuel);
  expect(a.requiredHeight).toBeLessThan(1000);
});
it('rejects the recorded late inverted 297m/290m/s attempt before promising an impossible landing', () => {
  const a = landingAssessment(
    {
      ...state,
      position: { x: 0, y: -59915.947487364, z: -2552.457850176816 },
      velocity: { x: 0, y: 66.77837538402243, z: -282.79416240406107 },
    },
    e
  );
  expect(a.feasible).toBe(false);
  expect(a.reason).toContain('Too low');
});
it('rejects unfunded entry while permitting a stationary upright final approach', () => {
  expect(landingAssessment({ ...state, fuel: 0.01 }, e).feasible).toBe(false);
  expect(
    landingAssessment(
      {
        ...state,
        position: { x: 0, y: e.anchor.y + 2, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        pitch: 0,
        fuel: 0.1,
      },
      e
    ).feasible
  ).toBe(true);
});

// QA18 pre-impact zero-thrust samples. The recorder stored position in the
// native raster and SI velocity in the subpoint basis, not the target basis.
it.each([
  {
    hz: 60,
    x: 60,
    y: 20.16,
    k: 1,
    frameRadius: 30000.13,
    p: { x: 59.93455021025102, y: 23.11103881141753, z: 0.027091735011708806 },
    v: { x: 0.7425226621041195, y: -3.1989258965876908, z: 0.1504422697792318 },
    pitch: -0.20374711708538346,
    yaw: 0.04154562622142973,
    roll: -1.2154537637591148e-7,
    fuel: 0.18559958720199635,
  },
  {
    hz: 20,
    x: 45,
    y: 20.46,
    k: 10.226538585904274,
    frameRadius: 30209.2349794676,
    p: { x: 44.93105890115203, y: 20.77818307245188, z: 0.009245495717095764 },
    v: { x: 0.8170486477799769, y: -3.6598759161941277, z: 0.12768108220374796 },
    pitch: -0.1928731534047746,
    yaw: 0.07427880261604142,
    roll: -6.65841859869734e-6,
    fuel: 0.7926022608610073,
  },
])('retains vertical braking during the recorded $hz Hz yaw mismatch', (sample) => {
  const { x, y, k, frameRadius, p, v, pitch, yaw, roll, fuel } = sample;
  const origin = { x: 3744, z: 3744, chart: 'raster' as const };
  const geo = { x: origin.x + x, z: origin.z };
  const anchor = { x: x * k, y: y * k, z: 0 };
  const env = { ...e, anchor, frameRadius, metresPerSceneUnit: k };
  const position = nativeToFlightPosition(p, env, geo, origin);
  const velocity = nativeFlightFrame(position, env, geo, origin).toFlight(v);
  const s = { position, velocity, pitch, yaw, roll, fuel, throttle: 0 };
  const command = landingDescentCommand(s, env, anchor, 0);
  const down = (position.y - anchor.y) * PIONEER_LANDING.terminalHeightGain;
  const demand =
    flightTelemetry(s, env).gravity - (down + velocity.y) * PIONEER_LANDING.velocityGain;
  const maxA = env.vehicle.thrustN / vehicleMass(fuel, env.vehicle);
  expect(command.throttle! * maxA * Math.cos(pitch)).toBeCloseTo(demand, 8);
  const next = stepRocketFlight(s, command, 1 / sample.hz, env);
  expect(next.velocity.y).toBeGreaterThan(velocity.y);
  expect(next.fuel).toBeLessThan(fuel);
});

it('counter-rolls at finite rates to keep the dorsal heading while steering across the pad', () => {
  const s = {
    ...state,
    position: { ...e.anchor, y: e.anchor.y + 2 },
    velocity: { x: 0.8, y: -2, z: 0 },
    pitch: 0,
  };
  const command = landingDescentCommand(s, e, e.anchor, 0);
  const next = stepRocketFlight(s, command, 0.05, e);
  expect(Math.abs(next.yaw)).toBeGreaterThan(0);
  expect(Math.abs(next.yaw)).toBeLessThan(0.01);
  expect(dorsalHeading(flightAttitudeQuaternion(next))).toBeCloseTo(0, 8);
});

it('retains misalignment cutoffs outside upright final descent and during retrograde braking', () => {
  const s = {
    ...state,
    position: { ...e.anchor, y: e.anchor.y + 2 },
    velocity: { x: 0, y: -2, z: 0 },
    pitch: PIONEER_LANDING.controlledContactTilt + 0.01,
  };
  expect(landingDescentCommand(s, e, e.anchor).throttle).toBe(0);
  const high = {
    ...s,
    position: { ...e.anchor, y: e.anchor.y + 36 },
    velocity: { x: 3, y: -21, z: 0 },
    pitch: 0,
  };
  expect(landingDescentCommand(high, e, e.anchor).throttle).toBe(0);
  const braking = { ...s, velocity: { x: 8, y: 0, z: 0 }, pitch: 0 };
  expect(landingBrakeCommand(braking, e).throttle).toBe(0);
});
