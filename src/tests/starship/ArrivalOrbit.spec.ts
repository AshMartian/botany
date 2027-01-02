import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_ORBIT as orbit,
  type ArrivalLocalPose,
  ascentAt,
  earthOrbitAt,
  marsOrbitAt,
  transferAt,
  transferPosition,
} from '@/models/starship/ArrivalOrbit';

const degrees = (angle: number) => (angle * 180) / Math.PI;

function energy({ body, altitudeM, speedMps }: ArrivalLocalPose) {
  const [mu, radius] =
    body === 'earth' ? [orbit.earthMu, orbit.earthRadiusM] : [orbit.marsMu, orbit.marsRadiusM];
  return speedMps ** 2 / 2 - mu / (radius + altitudeM);
}

describe('Ideal Earth–Mars Hohmann transfer', () => {
  it('leaves tangentially and meets Mars at its future position', () => {
    const start = transferAt(0);
    const end = transferAt(1);
    expect(transferPosition(-1)).toEqual(start.earth);
    expect(transferPosition(2)).toEqual(end.mars);
    expect(start.ship).toEqual({ x: 1, y: 0, z: 0 });
    expect(start.mars).not.toEqual(start.intercept);
    expect(end.ship).toEqual(start.intercept);
    expect(end.ship.x).toBeCloseTo(-1.52371, 5);
    expect(degrees(start.headingRad)).toBeCloseTo(90);
    expect(degrees(end.headingRad)).toBeCloseTo(-90);
    expect(start.speedMps).toBeCloseTo(32729.51, 1);
    expect(end.speedMps).toBeCloseTo(21480.14, 1);
    expect(end.days).toBeCloseTo(258.871, 3);
    expect(end.months).toBeCloseTo(8.505, 3);
  });

  it.each([
    // Elapsed fraction, Earth and Mars longitudes, Pioneer longitude and radius in AU.
    [0, 0, 44.346, 0, 1],
    [0.25, 63.786, 78.259, 65.119, 1.11056],
    [0.5, 127.572, 112.173, 113.135, 1.31471],
    [0.75, 191.359, 146.086, 149.059, 1.46897],
    [1, 255.145, 180, 180, 1.52371],
  ])('matches the solar reference at fraction %d', (p, earth, mars, longitude, distance) => {
    const state = transferAt(p);
    expect(degrees(state.earthAngleRad)).toBeCloseTo(earth);
    expect(degrees(state.marsAngleRad)).toBeCloseTo(mars);
    expect(degrees(Math.atan2(state.ship.y, state.ship.x))).toBeCloseTo(longitude);
    expect(Math.hypot(state.ship.x, state.ship.y)).toBeCloseTo(distance, 4);
    expect(Math.hypot(state.earth.x, state.earth.y)).toBeCloseTo(1, 9);
    expect(Math.hypot(state.mars.x, state.mars.y)).toBeCloseTo(1.52371034, 9);
  });

  it('distinguishes alignment from encounter and conserves angular momentum', () => {
    const { ship, mars } = transferAt(0.5);
    expect(Math.hypot(ship.x - mars.x, ship.y - mars.y)).toBeGreaterThan(0.2);
    let previous = transferAt(0);
    for (let i = 1; i <= 100; i++) {
      const state = transferAt(i / 100);
      expect(state.ship.x).toBeLessThan(previous.ship.x);
      expect(state.speedMps).toBeLessThan(previous.speedMps);
      const cross =
        state.ship.x * Math.sin(state.headingRad) - state.ship.y * Math.cos(state.headingRad);
      expect(cross * state.speedMps).toBeCloseTo(32729.514, 2);
      previous = state;
    }
  });
});

describe('Planet-centred departure and encounter', () => {
  it('joins ascent to parking and opens the circle into an escape trajectory', () => {
    const insertion = 666;
    const injection = insertion + 3 * orbit.parkingPeriodS + 141;
    const rise = ascentAt(insertion, insertion, injection);
    const parked = earthOrbitAt(insertion, injection);
    expect(rise.ship.x).toBeCloseTo(parked.ship.x, 9);
    expect(rise.ship.y).toBeCloseTo(parked.ship.y, 9);
    expect(rise.speedMps).toBeCloseTo(parked.speedMps, 6);
    const before = earthOrbitAt(injection - 0.00001, injection);
    const after = earthOrbitAt(injection, injection);
    expect(energy(before)).toBeLessThan(0);
    expect(energy(after)).toBeGreaterThan(0);
    expect(after.speedMps - before.speedMps).toBeCloseTo(3616.22, 1);
    expect(after.altitudeM).toBeCloseTo(before.altitudeM);
    expect(after.headingRad).toBeCloseTo(before.headingRad);
  });

  it('captures at Mars and lowers periapsis only at the far end of the ellipse', () => {
    const inbound = marsOrbitAt(-0.00001);
    const captured = marsOrbitAt(0);
    const apoapsis = orbit.capturePeriodS / 2;
    const waiting = marsOrbitAt(apoapsis - 0.00001);
    const deorbit = marsOrbitAt(apoapsis);
    expect(energy(inbound)).toBeGreaterThan(0);
    expect(energy(captured)).toBeLessThan(0);
    expect(inbound.speedMps - captured.speedMps).toBeCloseTo(1232.24, 1);
    expect(inbound.headingRad).toBeCloseTo(captured.headingRad);
    expect(captured.altitudeM).toBeCloseTo(300_000);
    expect(waiting.altitudeM).toBeCloseTo(10_000_000);
    expect(waiting.speedMps - deorbit.speedMps).toBeCloseTo(52.32, 1);
    expect(energy(waiting)).toBeCloseTo(energy(captured), 4);
    expect(energy(deorbit)).toBeLessThan(energy(waiting));
    expect(apoapsis).toBeCloseTo(11979.34, 1);
    const entry = marsOrbitAt(apoapsis + orbit.toEntryTimeS);
    expect(orbit.toEntryTimeS).toBeCloseTo(11121.32, 1);
    expect(entry.altitudeM).toBeCloseTo(120_000);
    expect(entry.speedMps).toBeCloseTo(4389.93, 1);
    expect(degrees(orbit.entryAngleRad)).toBeCloseTo(-12.525, 2);
    expect(marsOrbitAt(1e6)).toEqual(entry);
  });
});
