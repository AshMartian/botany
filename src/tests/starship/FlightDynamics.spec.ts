import { describe, expect, it } from 'vitest';
import {
  MARS_FLIGHT_GRAVITY,
  ROCKET_THRUST_ACCELERATION,
  rocketAutopilot,
  rocketThrustDirection,
  stepRocketFlight,
  type RocketFlightState,
} from '@/models/starship/FlightDynamics';

const initial = (changes: Partial<RocketFlightState> = {}): RocketFlightState => ({
  position: { x: 0, y: 100, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  pitch: 0,
  yaw: 0,
  roll: 0,
  fuel: 0.3,
  throttle: 0,
  ...changes,
});
function fly(state: RocketFlightState, seconds: number, dt = 1 / 60) {
  for (let time = 0; time < seconds - dt / 2; time += dt)
    state = stepRocketFlight(state, { sas: true }, dt);
  return state;
}
describe('Pioneer manual surface flight', () => {
  it('falls under Mars gravity while retaining horizontal inertia without thrust', () => {
    const state = initial({ velocity: { x: 12, y: 0, z: -3 } });
    const result = fly(state, 2);
    expect(result.position.y).toBeCloseTo(100 - 0.5 * MARS_FLIGHT_GRAVITY * 4, 6);
    expect(result.velocity.y).toBeCloseTo(-MARS_FLIGHT_GRAVITY * 2, 6);
    expect(result.position.x).toBeCloseTo(24, 6);
    expect(result.position.z).toBeCloseTo(-6, 6);
    expect(state.position.y).toBe(100);
  });
  it('balances gravity at hover throttle and accelerates with full thrust', () => {
    const hover = fly(initial({ throttle: MARS_FLIGHT_GRAVITY / ROCKET_THRUST_ACCELERATION }), 5);
    expect(hover.position.y).toBeCloseTo(100, 6);
    const full = fly(initial({ throttle: 1 }), 2);
    expect(full.velocity.y).toBeCloseTo((18 - 3.71) * 2, 6);
    expect(full.fuel).toBeCloseTo(0.294, 6);
  });
  it('directs acceleration through heading and tilt without erasing momentum', () => {
    const result = fly(initial({ pitch: Math.PI / 3, yaw: Math.PI / 2, throttle: 1 }), 1);
    expect(result.velocity.x).toBeGreaterThan(15);
    expect(result.velocity.z).toBeCloseTo(0, 6);
    expect(result.velocity.y).toBeCloseTo(9 - 3.71, 6);
    const coasting = fly({ ...result, throttle: 0 }, 1);
    expect(coasting.velocity.x).toBeCloseTo(result.velocity.x, 6);
    expect(rocketThrustDirection({ pitch: 0, yaw: 2 })).toEqual({ x: 0, y: 1, z: -0 });
  });
  it('runs out of propellant without supplying a final free burn', () => {
    const result = fly(initial({ throttle: 1, fuel: 0.0015 }), 1);
    expect(result.fuel).toBe(0);
    expect(result.velocity.y).toBeCloseTo(18 * 0.5 - 3.71, 6);
    const next = fly(result, 1);
    expect(next.velocity.y).toBeCloseTo(result.velocity.y - 3.71, 6);
  });
  it('applies finite torque and SAS damps rotation without cancelling translational motion', () => {
    let state = initial({ velocity: { x: 8, y: 0, z: 0 } });
    for (let i = 0; i < 120; i++) state = stepRocketFlight(state, { pitch: 1, sas: false }, 1 / 60);
    expect(state.angularVelocity?.x).toBeLessThanOrEqual(0.9);
    expect(state.pitch).toBeGreaterThan(0.8);
    const stabilized = fly(state, 2);
    expect(Math.abs(stabilized.angularVelocity?.x ?? Infinity)).toBeLessThan(0.001);
    expect(stabilized.velocity.x).toBe(8);
  });
  it('keeps equivalent trajectories across render rates', () => {
    const state = initial({ throttle: 0.5, pitch: 0.3, yaw: 0.8 });
    const slow = fly(state, 4, 1 / 20),
      fast = fly(state, 4, 1 / 120);
    expect(slow.position.x).toBeCloseTo(fast.position.x, 5);
    expect(slow.position.y).toBeCloseTo(fast.position.y, 5);
    expect(slow.fuel).toBeCloseTo(fast.fuel, 8);
  });
  it('autopilot converges to a local hover using the same fuelled physics', () => {
    let state = initial({ position: { x: 0, y: 60, z: 0 } });
    const target = { x: 35, y: 100, z: 25 };
    for (let i = 0; i < 60 * 90; i++)
      state = stepRocketFlight(state, rocketAutopilot(state, target), 1 / 60);
    expect(Math.hypot(state.position.x - target.x, state.position.z - target.z)).toBeLessThan(3);
    expect(Math.abs(state.position.y - target.y)).toBeLessThan(1);
    expect(Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z)).toBeLessThan(0.5);
    expect(state.fuel).toBeGreaterThan(0);
    expect(state.fuel).toBeLessThan(0.3);
  });
});

it('brakes with the nearest signed-pitch attitude rather than repeatedly yawing around', () => {
  const state = {
    position: { x: 0, y: 30, z: 0 },
    velocity: { x: 0, y: 0, z: 5 },
    yaw: 0,
    pitch: 0.2,
    roll: 0,
    fuel: 0.3,
    throttle: 0.3,
    angularVelocity: { x: 0, y: 0, z: 0 },
  };
  const input = rocketAutopilot(state, { x: 0, y: 30, z: 0 });
  expect(input.yaw).toBeCloseTo(0);
  expect(input.pitch).toBeLessThan(0);
});
