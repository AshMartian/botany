import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { createFlightRoute, flightRouteGuidance } from '@/models/starship/FlightRoutes';
import { stepRocketFlight, type RocketFlightState } from '@/models/starship/FlightDynamics';
import {
  COMPRESSED_MARS,
  PIONEER_VEHICLE,
  gravitationalParameter,
} from '@/models/starship/PlanetFlightConfig';
import {
  cross,
  dot,
  unit,
  length,
  localPositionToPlanet,
  planetPositionToLocal,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
const e: FlightEnvironment = {
  planet: COMPRESSED_MARS,
  vehicle: PIONEER_VEHICLE,
  anchor: { x: 0, y: 200, z: 0 },
  frameRadius: COMPRESSED_MARS.radius + 200,
};
const radius = COMPRESSED_MARS.radius + 200;
const start: RocketFlightState = {
  position: { x: 0, y: 200, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  pitch: 0,
  yaw: 0,
  roll: 0,
  fuel: 0.3,
  throttle: 0,
};
const target = (metres: number) => ({
  x: 0,
  y: Math.cos(metres / radius) * radius,
  z: Math.sin(metres / radius) * radius,
});
const request = (metres: number) => ({
  requestedWaypoint: { x: 42, z: 84 },
  landingTarget: target(metres),
});

// pioneer-ui-11 pin-command. The final released-left sample plus 50.1 ms
// of unpowered flight reproduces the rejected 19.75 s rollout at handover.
const hopEnvironment: FlightEnvironment = {
  planet: COMPRESSED_MARS,
  vehicle: PIONEER_VEHICLE,
  metresPerSceneUnit: 10.226538585904274,
  anchor: { x: 143.17154020265983, y: 2792.1443911710107, z: 0 },
  frameRadius: 32792.14439117101,
};
const airborne: RocketFlightState = {
  position: { x: 143.1716188432978, y: 2922.944104156617, z: 0.0002629432104963699 },
  velocity: { x: 0.00005532683586935121, y: 30.26255959651517, z: 0.0002108676513215583 },
  yaw: 0.011909567266048552,
  pitch: 0.08577989882297747,
  roll: -0.001887854682608665,
  fuel: 0.5162201839228124,
  throttle: 0,
  angularVelocity: { x: -0.004248306741650858, y: -0.006069189019746921, z: -0.012300400733075922 },
};
const pin = {
  requestedWaypoint: { x: 3791, z: 3746 },
  // Pad (3789, 3744), projected into the launch basis at (3758, 3744).
  landingTarget: { x: 331.7302845804461, y: 32803.26233335035, z: -0.5088061823826138 },
};

describe('airborne hop handover', () => {
  it.each([4, 15, 30, 60])('keeps the safe powered descent in live guidance at %i Hz', (hz) => {
    const route = createFlightRoute(airborne, hopEnvironment, pin);
    expect(route).toMatchObject({
      ...pin,
      orbital: false,
      feasible: true,
      abortReason: null,
      options: { maximumDescentSpeed: 8, descentProgradeFraction: 1 },
    });
    expect(route.prediction[0].velocity).toEqual(airborne.velocity);
    expect(route.prediction.at(-1)?.phase).toBe('approach');
    expect(route.fuelRequired).toBeCloseTo(0.09059, 4);
    const protectedFuel = route.landingReserve + route.options.fuelUncertainty;
    expect(route.fuelAfter).toBeGreaterThanOrEqual(protectedFuel);

    // The service copies the selected plan. Exercise the normal 120 Hz
    // integration substeps, independently of the planner's 0.25 s steps.
    const active = structuredClone(route);
    let live = airborne;
    let lowest = Infinity;
    let guidance = flightRouteGuidance(live, hopEnvironment, active, 0);
    for (let i = 1; i <= 30 * hz && guidance.phase !== 'approach' && !guidance.abortReason; i++) {
      live = stepRocketFlight(live, guidance.command, 1 / hz, hopEnvironment);
      guidance = flightRouteGuidance(live, hopEnvironment, active, i / hz);
      lowest = Math.min(lowest, guidance.heightAboveTarget);
    }
    expect(guidance.abortReason).toBeNull();
    expect(guidance.phase).toBe('approach');
    expect(guidance.groundDistance).toBeLessThanOrEqual(route.options.approachDistance);
    expect(lowest).toBeGreaterThan(40);
    expect(live.fuel).toBeGreaterThanOrEqual(protectedFuel);
  });

  it('rejects unavoidable ground contact and insufficient fuel without commanding thrust', () => {
    const falling = {
      ...airborne,
      position: { ...airborne.position, y: 2810 },
      velocity: { x: 0, y: -45, z: 0 },
    };
    for (const [source, reason] of [
      [falling, 'surface-intersection'],
      [{ ...airborne, fuel: 0.11 }, 'insufficient-fuel'],
    ] as const) {
      const route = createFlightRoute(source, hopEnvironment, pin);
      expect(route).toMatchObject({ feasible: false, abortReason: reason });
      expect(flightRouteGuidance(source, hopEnvironment, route)).toMatchObject({
        phase: 'aborted',
        command: { throttle: 0 },
      });
    }
  });

  it('keeps the rejection when the alternate would use protected fuel', () => {
    const route = createFlightRoute(airborne, hopEnvironment, {
      ...pin,
      options: { fuelUncertainty: 0.34 },
    });
    expect(route).toMatchObject({
      feasible: false,
      abortReason: 'surface-intersection',
      travelSeconds: 19.75,
    });
    expect(route.fuelRequired).toBeCloseTo(0.06168107, 7);
  });
});

describe('continuous destination flight', () => {
  it('retains the atlas coordinates of a Vector3 Autoland diversion after serialization', () => {
    const wanted = new Vector3(42, 200, 84);
    const route = createFlightRoute(start, e, { ...request(350), requestedWaypoint: wanted });
    expect(wanted.asArray()).toEqual([42, 200, 84]);
    wanted.set(0, 0, 0);
    expect(route.requestedWaypoint).toStrictEqual({ x: 42, z: 84 });
    expect(JSON.parse(JSON.stringify(route)).requestedWaypoint).toEqual(
      request(350).requestedWaypoint
    );
  });

  it('rolls out a finite-thrust near hop without mutating or prepaying the live state', () => {
    const before = JSON.stringify(start),
      p = createFlightRoute(start, e, request(350));
    expect(JSON.stringify(start)).toBe(before);
    expect(
      p.feasible,
      JSON.stringify({
        reason: p.abortReason,
        time: p.travelSeconds,
        fuel: p.fuelAfter,
        last: p.prediction.at(-1),
      })
    ).toBe(true);
    expect(p.requestedWaypoint).toEqual({ x: 42, z: 84 });
    expect(p.landingTarget).toEqual(target(350));
    expect(p.travelSeconds).toBeGreaterThan(10);
    expect(p.fuelRequired).toBeGreaterThan(0);
    expect(p.fuelAfter).toBeGreaterThanOrEqual(p.landingReserve + p.options.fuelUncertainty);
    expect(p.prediction.at(-1)?.phase).toBe('approach');
    let live = start;
    for (let time = 0; time < p.travelSeconds; time += 0.25) {
      const g = flightRouteGuidance(live, e, p);
      expect(g.abortReason).toBeNull();
      const next = stepRocketFlight(live, g.command, 0.25, { ...e, integrationStep: 0.25 });
      expect(
        length({
          x: next.position.x - live.position.x,
          y: next.position.y - live.position.y,
          z: next.position.z - live.position.z,
        })
      ).toBeLessThan(35);
      expect(next.fuel).toBeLessThanOrEqual(live.fuel);
      live = next;
    }
    expect(flightRouteGuidance(live, e, p).phase).toBe('approach');
  });
  it('rejects an unaffordable route with an abort command while preserving physical state', () => {
    const s = { ...start, fuel: 0.11 },
      before = JSON.stringify(s);
    const p = createFlightRoute(s, e, request(12000));
    expect(p.feasible).toBe(false);
    expect(p.abortReason).toBe('insufficient-fuel');
    expect(flightRouteGuidance(s, e, p)).toMatchObject({
      phase: 'aborted',
      command: { throttle: 0 },
    });
    expect(JSON.stringify(s)).toBe(before);
  });
  it('replans from the actual airborne velocity and refuses an unsupported orbital plane change', () => {
    const r = radius + 7200;
    const s = {
      ...start,
      position: planetPositionToLocal({ x: 0, y: r, z: 0 }, e),
      velocity: { x: 0, y: 0, z: Math.sqrt(gravitationalParameter(e.planet) / r) },
      fuel: 0.4,
    };
    const p = createFlightRoute(s, e, {
      ...request(20000),
      landingTarget: { x: radius, y: 0, z: 0 },
    });
    expect(p.abortReason).toBe('plane-change');
    expect(p.prediction).toEqual([]);
    const acceptedPlane = createFlightRoute(s, e, {
      ...request(20000),
      options: { predictionSeconds: 10 },
    });
    expect(acceptedPlane.prediction[0].velocity).toEqual(s.velocity);
    expect(localPositionToPlanet(acceptedPlane.prediction[0].position, e)).toEqual({
      x: 0,
      y: r,
      z: 0,
    });
    expect(acceptedPlane.prediction.length).toBeLessThanOrEqual(7);
    expect(acceptedPlane.abortReason).not.toBe('plane-change');
  });
  it('flies a launch, orbital coast and target-aware entry on100% with protected final approach', () => {
    const p = createFlightRoute({ ...start, fuel: 1 }, e, request(60000));
    const summary = {
      feasible: p.feasible,
      reason: p.abortReason,
      time: p.travelSeconds,
      cost: p.fuelRequired,
      remaining: p.fuelAfter,
      reserve: p.landingReserve,
      orbit: p.orbitSeconds,
      deorbit: p.deorbitSeconds,
      capture: p.captureSeconds,
      options: p.options,
    };
    console.info('physical launch60km/100%', JSON.stringify(summary));
    expect(p.feasible, JSON.stringify(summary)).toBe(true);
    expect(p.orbitSeconds).not.toBeNull();
    expect(p.deorbitSeconds).toBeGreaterThan(p.orbitSeconds!);
    expect(p.captureSeconds).toBeGreaterThan(p.deorbitSeconds!);
    expect(
      p.prediction.some(
        (point) =>
          length(localPositionToPlanet(point.position, e)) - e.planet.radius >
          e.planet.atmosphere.top
      )
    ).toBe(true);
    expect(p.fuelAfter).toBeGreaterThanOrEqual(p.landingReserve + p.options.fuelUncertainty);
    expect(p.prediction.at(-1)?.phase).toBe('approach');
  });
  it('coasts to the entry window and returns from actual orbit on39% without an impulse', () => {
    const r = COMPRESSED_MARS.radius + 7200;
    const initial = {
      ...start,
      position: planetPositionToLocal({ x: 0, y: r, z: 0 }, e),
      velocity: { x: 0, y: 0, z: Math.sqrt(gravitationalParameter(e.planet) / r) },
      fuel: 0.39,
    };
    const before = JSON.stringify(initial),
      p = createFlightRoute(initial, e, request(30000));
    const summary = {
      feasible: p.feasible,
      reason: p.abortReason,
      time: p.travelSeconds,
      cost: p.fuelRequired,
      remaining: p.fuelAfter,
      reserve: p.landingReserve,
      deorbit: p.deorbitSeconds,
      capture: p.captureSeconds,
      options: p.options,
    };
    console.info('physical orbital30km/39%', JSON.stringify(summary));
    expect(JSON.stringify(initial)).toBe(before);
    expect(p.feasible, JSON.stringify(summary)).toBe(true);
    expect(p.deorbitSeconds).toBeGreaterThan(10);
    let live: RocketFlightState = initial;
    for (let time = 0; time < p.travelSeconds; time += 0.25) {
      const g = flightRouteGuidance(live, e, p, time);
      expect(g.abortReason, JSON.stringify({ time, g, live })).toBeNull();
      const next = stepRocketFlight(live, g.command, 0.25, { ...e, integrationStep: 0.25 });
      expect(
        length({
          x: next.position.x - live.position.x,
          y: next.position.y - live.position.y,
          z: next.position.z - live.position.z,
        })
      ).toBeLessThan(100);
      if (time < p.deorbitSeconds!) expect(next.fuel).toBeCloseTo(initial.fuel, 10);
      live = next;
    }
    expect(flightRouteGuidance(live, e, p, p.travelSeconds).phase).toBe('approach');
    const up = unit(localPositionToPlanet(live.position, e)),
      site = unit(p.landingTarget);
    expect(
      Math.atan2(length(cross(up, site)), dot(up, site)) * length(p.landingTarget)
    ).toBeLessThanOrEqual(p.options.approachDistance);
    expect(live.fuel).toBeGreaterThanOrEqual(p.landingReserve + p.options.fuelUncertainty);
  });
  it('has bounded failure for invalid targets and exhausted rollout time', () => {
    const invalid = createFlightRoute(start, e, {
      ...request(100),
      landingTarget: { x: NaN, y: 0, z: 0 },
    });
    expect(invalid.abortReason).toBe('invalid-target');
    expect(flightRouteGuidance(start, e, invalid)).toMatchObject({
      phase: 'aborted',
      targetVelocity: { x: 0, y: 0, z: 0 },
      command: { throttle: 0 },
    });
    const p = createFlightRoute(start, e, { ...request(1000), options: { predictionSeconds: 1 } });
    expect(p.feasible).toBe(false);
    expect(p.abortReason).toBe('prediction-timeout');
    expect(p.travelSeconds).toBe(1);
  });
});
