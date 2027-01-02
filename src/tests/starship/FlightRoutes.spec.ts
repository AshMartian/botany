import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import {
  canBrakeForRouteReserve,
  createFlightRoute,
  flightRouteGuidance,
  routeStartsInApproach,
} from '@/models/starship/FlightRoutes';
import { landingBrakeCommand, landingBraked } from '@/models/starship/LandingGuidance';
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

describe('terminal flight handoff', () => {
  // Recorded states expressed in the current tangent basis, SI metres. The
  // planet-centred target includes the contact height, not the heightmap datum.
  const env: FlightEnvironment = {
    planet: COMPRESSED_MARS,
    vehicle: PIONEER_VEHICLE,
    metresPerSceneUnit: 10.226538585904274,
  };
  const pole = {
    requestedWaypoint: { x: 3791, z: 152 },
    landingTarget: { x: 548.78102267, y: 32467.08053775, z: -713.80452342 },
  };
  // Journey 03, 385.8978 s. The wrong chart distance repeatedly rearmed a 0 s route.
  const approach: RocketFlightState = {
    position: { x: 538.58143667, y: 2503.23044854, z: -700.66284395 },
    velocity: { x: 1.63376868, y: -0.89151066, z: -2.10109021 },
    angularVelocity: { x: -0.00904548, y: -0.00102085, z: -0.00000096 },
    pitch: 0.09502953,
    yaw: -0.66348453,
    roll: 0.00000504,
    fuel: 0.118550425,
    throttle: 0,
  };
  // Journey 03, 389.3809 s. Now moving too fast to hand off normally.
  const lowFuel: RocketFlightState = {
    position: { x: 543.48094184, y: 2489.60564334, z: -706.96291558 },
    velocity: { x: 1.07711278, y: -4.8663606, z: -1.38565779 },
    angularVelocity: { x: -0.00337087, y: -0.00002051, z: -0.00000041 },
    pitch: 0.07859256,
    yaw: -0.66441785,
    roll: 0.00000317,
    fuel: 0.114954646,
    throttle: 0,
  };

  it('finishes an admitted approach without requiring another transit margin', () => {
    const route = createFlightRoute(approach, env, pole);
    expect(route).toMatchObject({ feasible: true, travelSeconds: 0, fuelRequired: 0 });
    expect(routeStartsInApproach(route)).toBe(true);
    const current = { ...approach, fuel: lowFuel.fuel };
    const handoff = flightRouteGuidance(current, env, route);
    expect(handoff.groundDistance).toBeCloseTo(17.6117, 3);
    expect(handoff.heightAboveTarget).toBeCloseTo(35.6796, 3);
    expect(handoff).toMatchObject({
      phase: 'approach',
      remainingFuel: 0,
      reservedLandingFuel: 0.1,
      abortReason: null,
    });
    // A new command must still pass the full preflight budget, even here.
    const rejected = createFlightRoute(current, env, pole);
    expect(rejected).toMatchObject({ feasible: false, abortReason: 'insufficient-fuel' });
    expect(flightRouteGuidance(current, env, rejected).phase).toBe('aborted');
    expect(routeStartsInApproach(rejected)).toBe(true);
    const empty = { ...approach, fuel: 0.099 };
    expect(routeStartsInApproach(createFlightRoute(empty, env, pole))).toBe(false);
    expect(flightRouteGuidance(empty, env, route).phase).toBe('aborted');
  });

  it('offers local braking only for an affordable, stoppable transit reserve rejection', () => {
    const route = createFlightRoute(approach, env, pole);
    const rejected = flightRouteGuidance(lowFuel, env, route);
    expect(rejected).toMatchObject({
      phase: 'aborted',
      abortReason: 'insufficient-fuel',
      command: { throttle: 0 },
    });
    const ground = env.planet.radius + 237.36830835 * env.metresPerSceneUnit!;
    expect(canBrakeForRouteReserve(lowFuel, env, rejected, ground)).toBe(true);
    expect(landingBrakeCommand(lowFuel, env).throttle).toBeGreaterThan(0);
    const radius = length(localPositionToPlanet(lowFuel.position, env));
    expect(canBrakeForRouteReserve(lowFuel, env, rejected, radius - 5)).toBe(false);
    expect(canBrakeForRouteReserve(lowFuel, env, rejected, NaN)).toBe(false);
    expect(canBrakeForRouteReserve({ ...lowFuel, fuel: 0.09 }, env, rejected, ground)).toBe(false);
    expect(
      canBrakeForRouteReserve(
        lowFuel,
        env,
        { ...rejected, abortReason: 'surface-intersection' },
        ground
      )
    ).toBe(false);
  });

  it.each([4, 15, 30, 60])('brakes the Journey 03 reserve abort above terrain at %i Hz', (hz) => {
    const ground = env.planet.radius + 237.36830835 * env.metresPerSceneUnit!;
    let live = lowFuel;
    let minimum = Infinity;
    for (let i = 0; i < 8 * hz && !landingBraked(live, env); i++) {
      live = stepRocketFlight(live, landingBrakeCommand(live, env), 1 / hz, env);
      minimum = Math.min(minimum, length(localPositionToPlanet(live.position, env)) - ground);
    }
    expect(landingBraked(live, env)).toBe(true);
    expect(minimum).toBeGreaterThan(0);
    expect(live.fuel).toBeLessThan(lowFuel.fuel);
    expect(live.fuel).toBeGreaterThan(0);
  });

  it.each([4, 15, 30, 60])('recovers the measured Summon overshoot at %i Hz', (hz) => {
    const pad = {
      requestedWaypoint: { x: 3744, z: 3744 },
      landingTarget: { x: 834.93262058, y: 32807.6510368, z: -3.22235321 },
    };
    const route = createFlightRoute(
      {
        ...start,
        position: { x: 149.75746229, y: 2791.80242779, z: -0.10373346 },
        fuel: 0.56,
      },
      env,
      pad
    );
    expect(route.feasible).toBe(true);
    expect(routeStartsInApproach(route)).toBe(false);
    // Uncrewed 01, 25.3326 s. The original collision used tangent Y. Keep
    // the measured velocity and evaluate clearance above the radial target.
    let live: RocketFlightState = {
      position: { x: 869.21960652, y: 2822.93040583, z: -2.18157949 },
      velocity: { x: -3.02263343, y: -2.76405014, z: -0.18179327 },
      angularVelocity: { x: -0.18285067, y: 0.02608369, z: 0 },
      pitch: 0.25041251,
      yaw: -1.55070914,
      roll: 0,
      fuel: 0.42627746,
      throttle: 0.22869074,
    };
    let g = flightRouteGuidance(live, env, route, 25.3326);
    expect(g.phase).toBe('ascent');
    expect(g.heightAboveTarget).toBeCloseTo(16.1641, 3);
    expect(g.groundDistance).toBeCloseTo(33.8865, 3);
    let clearance = g.heightAboveTarget;
    for (let i = 1; i <= 20 * hz && g.phase !== 'approach' && !g.abortReason; i++) {
      live = stepRocketFlight(live, g.command, 1 / hz, env);
      g = flightRouteGuidance(live, env, route, 25.3326 + i / hz);
      clearance = Math.min(clearance, g.heightAboveTarget);
    }
    expect(clearance).toBeGreaterThan(0);
    expect(g.abortReason).toBeNull();
    expect(g.phase).toBe('approach');
    expect(g.groundDistance).toBeLessThanOrEqual(route.options.approachDistance);
    expect(length(live.velocity)).toBeLessThanOrEqual(route.options.approachSpeed);
    expect(live.fuel).toBeLessThan(0.42627746);
    expect(live.fuel).toBeGreaterThanOrEqual(g.reservedLandingFuel);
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
