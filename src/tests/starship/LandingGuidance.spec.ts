import { expect, it } from 'vitest';
import { landingAssessment } from '@/models/starship/LandingGuidance';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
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
