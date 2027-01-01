import { expect, test } from 'vitest';
import { flightHeading } from '@/models/starship/FlightHeading';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
const e = { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE };
const base = {
  position: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  pitch: Math.PI / 2,
  yaw: 0,
  roll: 0,
  throttle: 0,
  fuel: 1,
};
test.each([
  { yaw: 0, heading: 180 },
  { yaw: Math.PI, heading: 0 },
  { yaw: Math.PI / 2, heading: 90 },
])('reads geographic heading at launch for $heading degrees', ({ yaw, heading }) => {
  expect(flightHeading({ ...base, yaw }, e, { x: 3000, z: 4000 })).toBeCloseTo(heading);
});
test('uses the current local horizon after a quarter equatorial orbit', () => {
  const R = e.planet.radius;
  expect(
    flightHeading({ ...base, position: { x: R, y: -R, z: 0 }, pitch: Math.PI }, e, {
      x: 0,
      z: e.planet.addressHeight / 2,
    })
  ).toBeCloseTo(90);
});
