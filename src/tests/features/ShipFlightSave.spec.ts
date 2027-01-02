import { expect, it } from 'vitest';
import { legacyShip, newShip, validateShip, type DurableShip } from '@/models/starship/ShipState';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
function savedFlight(): DurableShip {
  return {
    ...newShip(),
    anchor: { x: 3744, y: 20, z: 3744 },
    airborne: true,
    flightSnapshot: {
      state: {
        position: { x: 0, y: 8020, z: 0 },
        velocity: { x: 295, y: 0, z: 0 },
        pitch: Math.PI / 2,
        yaw: Math.PI / 2,
        roll: 0,
        fuel: 0.3,
        throttle: 0,
      },
      environment: {
        planet: structuredClone(COMPRESSED_MARS),
        vehicle: structuredClone(PIONEER_VEHICLE),
        anchor: { x: 0, y: 20, z: 0 },
      },
      geographicAnchor: { x: 3744, z: 3744 },
    },
  };
}
it('keeps old version-two records readable while validating a complete inertial snapshot', () => {
  const old = newShip();
  delete old.flightSnapshot;
  expect(validateShip(old)).toBe(old);
  const saved = savedFlight();
  expect(validateShip(saved).flightSnapshot!.state.velocity.x).toBe(295);
  expect(validateShip(saved).fuel).toBe(0.3);
});
it.each(['state', 'fuel', 'frame', 'credit', 'mass', 'gravity', 'reserve'] as const)(
  'rejects corrupt %s without manufacturing a recoverable orbit',
  (kind) => {
    const record = savedFlight(),
      s = record.flightSnapshot!;
    if (kind === 'state') s.state.velocity.x = Infinity;
    if (kind === 'fuel') s.state.fuel = 0.4;
    if (kind === 'frame') s.geographicAnchor.z = -1;
    if (kind === 'credit') s.environment.burnLimit = 0.3;
    if (kind === 'mass') s.environment.vehicle.dryMass = 0;
    if (kind === 'gravity') s.environment.planet.surfaceGravity = NaN;
    if (kind === 'reserve') s.environment.vehicle.reserveFraction = 1.5;
    expect(() => validateShip(record)).toThrow('Invalid saved flight');
  }
);
it('refuses an airborne snapshot attached to a parked/refuelling save', () => {
  const record = savedFlight();
  record.airborne = false;
  expect(() => validateShip(record)).toThrow('Invalid saved flight');
});

it('preserves v2 crew, pose, crash receipts and exact balances through legacy import', () => {
  const old = savedFlight();
  delete old.crewAboard;
  expect(legacyShip(old).crewAboard).toBeUndefined();
  expect(legacyShip({ ...old, crewAboard: false }).crewAboard).toBe(false);
  const parked = {
    ...newShip(),
    anchor: old.anchor,
    landingPose: { pitch: 0, yaw: 1.4, roll: 0, outcome: 'controlled', padId: 'pad-1' },
    craterAchievement: true,
    fuel: 0,
  };
  expect(legacyShip(parked)).toMatchObject({ ...parked, revision: 'legacy' });
  const crash = {
    ...parked,
    pendingCrash: 'pioneer-crash-1',
    replacementPending: true,
    landingPose: null,
  };
  expect(legacyShip(crash)).toMatchObject({ ...crash, revision: 'legacy' });
  expect(() => validateShip({ ...crash, airborne: true })).toThrow('Invalid pending crash');
  expect(() => validateShip({ ...crash, replacementPending: false })).toThrow('Invalid pending crash');
});

it('round-trips the landing chart and rejects unknown charts without changing old poses', () => {
  const pose = { pitch: 0, yaw: 0.4, roll: 0.02, outcome: 'controlled' };
  const saved = { ...newShip(), anchor: { x: 4608, y: 20, z: 1278 }, landingPose: pose };
  expect(validateShip(saved).landingPose).toEqual(pose);
  for (const chart of ['raster', 'north', 'south']) {
    const record = { ...saved, landingPose: { ...pose, chart } };
    expect(legacyShip(record).landingPose).toEqual(record.landingPose);
  }
  for (const chart of ['north-east', null, 1]) {
    expect(() => validateShip({ ...saved, landingPose: { ...pose, chart } })).toThrow(
      'Invalid landed attitude'
    );
  }
});
