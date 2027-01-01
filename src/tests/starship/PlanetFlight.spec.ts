import { describe, it, expect } from 'vitest';
import { stepRocketFlight, type RocketFlightState } from '@/models/starship/FlightDynamics';
import {
  COMPRESSED_MARS,
  REAL_MARS,
  PIONEER_VEHICLE,
  fullThrottleMassFlow,
  gravitationalParameter,
} from '@/models/starship/PlanetFlightConfig';
import {
  flightAltitude,
  localPositionToPlanet,
  planetVectorToAddress,
  planetVectorToGlobe,
  flightAcceleration,
  dot,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import {
  osculatingOrbit,
  predictFlight,
  flightTelemetry,
  planBurn,
  landingReserve,
  maneuverPlan,
  maneuverGuidance,
  maneuverComplete,
} from '@/models/starship/FlightPlanning';
const environment = (): FlightEnvironment => ({
  planet: { ...COMPRESSED_MARS, atmosphere: { ...COMPRESSED_MARS.atmosphere } },
  vehicle: { ...PIONEER_VEHICLE },
  anchor: { x: 40, y: 220, z: -50 },
});
const state = (e: FlightEnvironment, altitude = 0): RocketFlightState => ({
  position: { x: 40, y: 220 + altitude, z: -50 },
  velocity: { x: 0, y: 0, z: 0 },
  pitch: 0,
  yaw: 0,
  roll: 0,
  fuel: 1,
  throttle: 0,
});
describe('configured compressed planet flight', () => {
  it('preserves metre-sized local construction offsets while mapping profiles to unchanged save addresses', () => {
    const e = environment(),
      s = state(e, 123);
    expect(flightAltitude(s, e)).toBeCloseTo(123);
    const anchor = { x: 9216, z: 4608 };
    for (const planet of [COMPRESSED_MARS, REAL_MARS]) {
      const p = { x: 0, y: planet.radius + 123, z: 0 };
      const a = planetVectorToAddress(p, anchor, planet);
      expect(a.x).toBeCloseTo(anchor.x);
      expect(a.z).toBeCloseTo(anchor.z);
      expect(a.altitude).toBeCloseTo(123);
      expect(Math.hypot(...Object.values(planetVectorToGlobe(p, anchor, planet)))).toBeCloseTo(
        planet.radius + 123
      );
    }
  });
  it('decreases gravity with radius and points toward the centre away from launch', () => {
    const e = environment();
    e.planet.atmosphere.surfaceDensity = 0;
    const s = state(e, e.planet.radius);
    const a = flightAcceleration(
      s.position,
      s.velocity,
      1,
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
      0,
      e
    );
    expect(a.y).toBeCloseTo(-e.planet.surfaceGravity / 4, 10);
    s.position.x += 1000;
    expect(
      flightAcceleration(
        s.position,
        s.velocity,
        1,
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
        0,
        e
      ).x
    ).toBeLessThan(0);
  });
  it('charges only authorized fuel while using the full remaining tank for inertia', () => {
    const e = environment(),
      s = { ...state(e), throttle: 1 };
    e.burnLimit = 0.001;
    const n = stepRocketFlight(s, { sas: true }, 1, e);
    expect(s.fuel - n.fuel).toBeCloseTo(0.001, 10);
    const partial = stepRocketFlight({ ...s, fuel: 0.2 }, { sas: true }, 1, e);
    expect(partial.velocity.y).toBeGreaterThan(n.velocity.y);
    const denied = stepRocketFlight(s, { sas: true }, 1, { ...e, burnLimit: 0 });
    expect(denied.fuel).toBe(1);
    expect(denied.velocity.y).toBeLessThan(0);
  });
  it('derives fuel flow from thrust and Isp, with zero thrust after exhaustion', () => {
    const e = environment(),
      s = { ...state(e, 1000), throttle: 1 };
    const n = stepRocketFlight(s, { sas: true }, 0.1, e);
    expect(s.fuel - n.fuel).toBeCloseTo(
      (fullThrottleMassFlow(e.vehicle) / e.vehicle.fuelMass) * 0.1,
      9
    );
    const empty = stepRocketFlight({ ...s, fuel: 0 }, { sas: true }, 0.1, e);
    expect(empty.velocity.y).toBeLessThan(0);
  });
  it('vacuum apsides and period come from position/velocity and flag escape', () => {
    const e = environment(),
      s = state(e, 7000),
      r = e.planet.radius + 7000;
    s.velocity.x = Math.sqrt(gravitationalParameter(e.planet) / r);
    const o = osculatingOrbit(s, e);
    expect(o.eccentricity).toBeCloseTo(0, 6);
    expect(o.periapsisAltitude).toBeCloseTo(7000, 2);
    expect(o.apoapsisAltitude).toBeCloseTo(7000, 2);
    expect(o.periodSeconds).toBeGreaterThan(600);
    s.velocity.x *= 1.5;
    expect(osculatingOrbit(s, e).apoapsisAltitude).toBeNull();
  });
  it('bounded coarse prediction agrees with fine integration for a vacuum orbit', () => {
    const e = environment();
    e.planet.atmosphere.surfaceDensity = 0;
    let s = state(e, 7000);
    s.velocity.x = Math.sqrt(gravitationalParameter(e.planet) / (e.planet.radius + 7000));
    const original = s,
      p = predictFlight(s, e, { seconds: 60, step: 0.5 });
    for (let i = 0; i < 120; i++) s = stepRocketFlight(s, { sas: true }, 0.5, e);
    const last = p.points.at(-1);
    expect(last).toBeDefined();
    expect(
      Math.hypot(
        (last?.position.x ?? 0) - s.position.x,
        (last?.position.y ?? 0) - s.position.y,
        (last?.position.z ?? 0) - s.position.z
      )
    ).toBeLessThan(0.1);
    expect(p.points.length).toBeLessThanOrEqual(513);
    expect(p.impact).toBeNull();
    expect(original.position.y).toBe(7220);
  });
  it('predicts an atmospheric impact and aerodynamics dissipates energy', () => {
    const e = environment(),
      s = state(e, 100);
    s.velocity = { x: 100, y: -10, z: 0 };
    const air = flightAcceleration(
      s.position,
      s.velocity,
      s.fuel,
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
      0,
      e
    );
    const vacuum = flightAcceleration(
      s.position,
      s.velocity,
      s.fuel,
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
      0,
      { ...e, planet: { ...e.planet, atmosphere: { ...e.planet.atmosphere, surfaceDensity: 0 } } }
    );
    expect(
      dot({ x: air.x - vacuum.x, y: air.y - vacuum.y, z: air.z - vacuum.z }, s.velocity)
    ).toBeLessThan(0);
    const p = predictFlight(s, e, { seconds: 60 });
    expect(p.impact).not.toBeNull();
    expect(p.model).toBe('atmospheric-coast');
    expect(p.elapsed).toBeLessThan(60);
  });
  it('budgets burn mass, finite duration and increasing landing reserves from actual speed/height', () => {
    const e = environment(),
      s = state(e);
    const b = planBurn(s, 200, e);
    expect(b.fuelRequired).toBeGreaterThan(0);
    expect(b.burnSeconds).toBeGreaterThan(0);
    expect(b.fuelAfter + b.fuelRequired).toBeCloseTo(1);
    const high = state(e, 7000);
    high.velocity.x = 300;
    expect(landingReserve(high, e).fuelFraction).toBeGreaterThan(landingReserve(s, e).fuelFraction);
    expect(flightTelemetry(high, e).mass).toBe(10000);
    expect(planBurn({ ...high, fuel: 0.01 }, 200, e).feasible).toBe(false);
  });
  it('produces finite selectable maneuver commands without granting delta-v or fuel', () => {
    const e = environment(),
      s = state(e, 7000);
    s.velocity.x = 100;
    for (const kind of ['orbit', 'circularize', 'deorbit'] as const) {
      const p = maneuverPlan(s, e, kind),
        g = maneuverGuidance(s, e, p);
      expect(Number.isFinite(p.deltaV)).toBe(true);
      expect(g.throttle).toBeGreaterThanOrEqual(0);
      expect(g.throttle).toBeLessThanOrEqual(1);
    }
    expect(s.fuel).toBe(1);
    expect(localPositionToPlanet(s.position, e).y).toBe(37000);
  });
});
it('finite circularization reduces eccentricity without changing velocity instantaneously', () => {
  const e = environment();
  e.planet.atmosphere.surfaceDensity = 0;
  let s = state(e, 7000);
  s.velocity.x = 0.9 * Math.sqrt(gravitationalParameter(e.planet) / (e.planet.radius + 7000));
  s.pitch = Math.PI / 2;
  s.yaw = Math.PI / 2;
  const before = osculatingOrbit(s, e).eccentricity,
    plan = maneuverPlan(s, e, 'circularize');
  for (let i = 0; i < 600; i++) s = stepRocketFlight(s, maneuverGuidance(s, e, plan), 0.1, e);
  expect(osculatingOrbit(s, e).eccentricity).toBeLessThan(before * 0.2);
  expect(s.fuel).toBeLessThan(1);
  expect(s.fuel).toBeGreaterThan(0.5);
});
it('ascent guidance reaches a bound orbit outside the configured atmosphere', () => {
  const e = environment();
  let s = state(e, 1);
  const p = maneuverPlan(s, e, 'orbit');
  for (let i = 0; i < 1800; i++) s = stepRocketFlight(s, maneuverGuidance(s, e, p), 0.1, e);
  const o = osculatingOrbit(s, e);
  expect(flightAltitude(s, e)).toBeGreaterThan(e.planet.atmosphere.top);
  expect(o.bound).toBe(true);
  expect(o.periapsisAltitude).toBeGreaterThan(e.planet.atmosphere.top);
  expect(s.fuel).toBeGreaterThan(0);
});

const journey04 = {
  ...environment(),
  metresPerSceneUnit: 10.226538585904274,
  anchor: { x: 163.6246173744684, y: 2930.937437604402, z: 0 },
  frameRadius: 32930.9374376044,
};

it('keeps burning at the Journey 04 cutoff while damping the recorded yaw rate', () => {
  const s = {
    position: { x: 163.6246173744684, y: 2931.6565611944966, z: 9.584515387156717e-17 },
    velocity: { x: -1.4744643063914663e-12, y: 3.1062777913981146, z: 1.6408868440900196e-16 },
    yaw: 1.57605850635281,
    pitch: -4.725917987127125e-11,
    roll: 0,
    fuel: 0.9937022326688107,
    throttle: 0,
    angularVelocity: { x: -2.7386704483153275e-10, y: 0.09477161511972779, z: 0 },
  };
  const plan = maneuverPlan(s, journey04, 'orbit');
  const command = maneuverGuidance(s, journey04, plan);
  expect(command.throttle).toBe(1);
  expect(command.yaw).toBeCloseTo(-2.4 * s.angularVelocity.y, 10);
  const next = stepRocketFlight(s, command, 1 / 60, journey04);
  expect(next.velocity.y).toBeGreaterThan(s.velocity.y);
  expect(next.fuel).toBeLessThan(s.fuel);
  for (const pitch of [-0.151, 0.151, Math.PI]) {
    expect(maneuverGuidance({ ...s, pitch }, journey04, plan).throttle).toBe(0);
  }
});

it.each([0, 90, 180, -90])(
  'sustains the high-site launch through orbital insertion at heading %i with signed noise',
  (heading) => {
    for (const sign of [-1, 1]) {
      let s: RocketFlightState = {
        ...state(journey04),
        position: { ...journey04.anchor, z: sign * 4.682436229973102e-17 },
        velocity: { x: sign * 1.344216404887044e-16, y: 0, z: 1.032455371223484e-17 },
        yaw: (heading * Math.PI) / 180,
      };
      const p = maneuverPlan(s, journey04, 'orbit');
      expect(p.feasible).toBe(true);
      for (let i = 0; i < 1800 && !maneuverComplete(s, journey04, p); i++) {
        if (s.fuel <= landingReserve(s, journey04).fuelFraction) break;
        const command = maneuverGuidance(s, journey04, p);
        if (i < 30) {
          expect(command.throttle).toBe(1);
          expect(command.yaw).toBeCloseTo(0, 8);
        }
        s = stepRocketFlight(s, command, 0.1, journey04);
      }
      const t = flightTelemetry(s, journey04);
      expect(maneuverComplete(s, journey04, p), JSON.stringify({ sign, t })).toBe(true);
      expect(t.vacuum.bound).toBe(true);
      expect(t.vacuum.periapsisAltitude).toBeGreaterThan(journey04.planet.atmosphere.top);
      expect(s.fuel).toBeLessThan(1);
      expect(s.fuel).toBeGreaterThan(t.landingReserve.fuelFraction);
    }
  }
);

it('blocks orbital burns inside atmosphere and completion with a buried periapsis', () => {
  const e = environment(),
    ground = state(e);
  for (const kind of ['circularize', 'deorbit'] as const) {
    const p = maneuverPlan(ground, e, kind);
    expect(p.feasible).toBe(false);
    expect(p.warning).toMatch(/above the atmosphere/);
  }
  const high = state(e, 7200),
    r = e.planet.radius + 7200;
  high.velocity.x = Math.sqrt(gravitationalParameter(e.planet) / r) * Math.sqrt(1 - 0.024);
  const p = maneuverPlan(high, e, 'circularize');
  expect(osculatingOrbit(high, e).eccentricity).toBeLessThan(0.025);
  expect(osculatingOrbit(high, e).periapsisAltitude).toBeLessThan(e.planet.atmosphere.top);
  expect(maneuverComplete(high, e, p)).toBe(false);
});
