import { expect, it } from 'vitest';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import {
  flightMetresPerSceneUnit,
  flightPositionFromScene,
  flightPositionToScene,
  flightSceneRadius,
} from '@/models/starship/FlightSceneFrame';

it('derives a configurable uniform scale for new frames while preserving legacy1:1 environments', () => {
  const environment = { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE };
  const k = (2 * Math.PI * COMPRESSED_MARS.radius) / COMPRESSED_MARS.addressWidth;
  expect(flightMetresPerSceneUnit(COMPRESSED_MARS)).toBeCloseTo(k);
  expect(flightMetresPerSceneUnit(environment)).toBe(1);
  expect(flightMetresPerSceneUnit({ ...COMPRESSED_MARS, sceneMetresPerUnit: 20 })).toBe(20);
  const scaled = { ...environment, metresPerSceneUnit: k };
  const native = { x: 400, y: 30, z: -100 };
  const physical = flightPositionFromScene(native, scaled);
  expect(physical.x).toBeCloseTo(400 * k);
  expect(flightPositionToScene(physical, scaled)).toEqual(native);
});

it('maps native height to the same render datum after a physical-frame rebase', () => {
  const k = flightMetresPerSceneUnit(COMPRESSED_MARS),
    R = COMPRESSED_MARS.radius;
  for (const height of [0, 75, 500]) {
    const environment = {
      planet: COMPRESSED_MARS,
      vehicle: PIONEER_VEHICLE,
      metresPerSceneUnit: k,
      anchor: { x: 0, y: k * height, z: 0 },
      frameRadius: R + k * height,
    };
    expect(flightSceneRadius(environment, 75)).toBeCloseTo(R / k + 75);
  }
});
