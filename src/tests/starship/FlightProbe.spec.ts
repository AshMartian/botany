import { it, expect } from 'vitest';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import {
  flightAltitude,
  localPositionToPlanet,
  length,
  dot,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import { stepRocketFlight, type RocketFlightState } from '@/models/starship/FlightDynamics';
import {
  maneuverPlan,
  maneuverGuidance,
  maneuverComplete,
  landingReserve,
  flightTelemetry,
} from '@/models/starship/FlightPlanning';
const env = (): FlightEnvironment => ({
  planet: { ...COMPRESSED_MARS, atmosphere: { ...COMPRESSED_MARS.atmosphere } },
  vehicle: { ...PIONEER_VEHICLE },
});
const initial = (fuel: number): RocketFlightState => ({
  position: { x: 0, y: 1, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  pitch: 0,
  yaw: 0,
  roll: 0,
  fuel,
  throttle: 0,
});
function round(x: number): number;
function round(x: null): null;
function round(x: number | null): number | null;
function round(x: number | null) {
  return x === null ? null : Math.round(x * 100) / 100;
}
function probe(start: RocketFlightState, e: FlightEnvironment, launch = false) {
  let s = start,
    time = 0,
    range = 0,
    maxAltitude = flightAltitude(s, e),
    burning = launch,
    previous = localPositionToPlanet(s.position, e),
    end = '600s horizon';
  const p = maneuverPlan(s, e, 'orbit');
  if (launch && !p.feasible)
    return {
      fuel: start.fuel,
      accepted: false,
      elapsed: 0,
      range: 0,
      maxAltitude: 1,
      remainingFuel: start.fuel,
      Ap: null,
      Pe: null,
      end: 'rejected: ideal burn plus reserve',
    };
  for (let i = 0; i < 3000; i++) {
    if (burning && (maneuverComplete(s, e, p) || s.fuel <= landingReserve(s, e).fuelFraction))
      burning = false;
    s = stepRocketFlight(
      s,
      burning ? maneuverGuidance(s, e, p) : { sas: true, throttle: 0 },
      0.2,
      e
    );
    time += 0.2;
    const q = localPositionToPlanet(s.position, e),
      cos = Math.max(-1, Math.min(1, dot(previous, q) / (length(previous) * length(q))));
    range += Math.acos(cos) * e.planet.radius;
    previous = q;
    maxAltitude = Math.max(maxAltitude, flightAltitude(s, e));
    if (flightAltitude(s, e) <= 0) {
      end = 'reference-sphere impact; no landing controller';
      break;
    }
  }
  const t = flightTelemetry(s, e);
  return {
    fuel: start.fuel,
    accepted: true,
    elapsed: round(time),
    range: round(range),
    maxAltitude: round(maxAltitude),
    remainingFuel: round(s.fuel),
    Ap: round(t.vacuum.apoapsisAltitude),
    Pe: round(t.vacuum.periapsisAltitude),
    end,
  };
}
it('prints a repeatable deterministic physics comparison (not funded gameplay)', () => {
  const table = [0.1, 0.3, 0.6, 1].map((f) => probe(initial(f), env(), true));
  console.log(
    'DETERMINISTIC LAUNCH TABLE, SI; same orbit command, dynamic reserve cutoff, then coast; range is ground track within600s, not maximum range.',
    JSON.stringify(table)
  );
  const glide = [];
  for (const air of [false, true])
    for (const roll of [0, Math.PI]) {
      const e = env();
      if (!air) e.planet.atmosphere.surfaceDensity = 0;
      const s = {
        ...initial(0.3),
        position: { x: 0, y: 4000, z: 0 },
        velocity: { x: 250, y: -20, z: 0 },
        yaw: Math.PI / 2,
        pitch: Math.PI / 3,
        roll,
      };
      glide.push({ air, roll, ...probe(s, e) });
    }
  console.log(
    'DETERMINISTIC UNPOWERED GLIDE, same initial4000m altitude/250m/s east/-20m/s radial; same fixed incidence, roll changes dorsal lift.',
    JSON.stringify(glide)
  );
  expect(table.slice(0, 2).every((result) => !result.accepted)).toBe(true);
  const orbit = table[3];
  expect(orbit.accepted).toBe(true);
  expect(orbit.Pe).toBeGreaterThan(COMPRESSED_MARS.atmosphere.top);
  expect(orbit.remainingFuel).toBeGreaterThan(PIONEER_VEHICLE.reserveFraction);
  // In vacuum a roll change cannot change translation. Air and dorsal lift can.
  expect(glide[0].range).toBe(glide[1].range);
  expect(glide[0].elapsed).toBe(glide[1].elapsed);
  expect(glide[2].range).toBeLessThan(glide[0].range);
  expect(glide[3].range).toBeLessThan(glide[1].range);
  expect(Math.abs(glide[2].range - glide[3].range)).toBeGreaterThan(100);
  expect(glide.every((result) => result.remainingFuel === 0.3)).toBe(true);
});
