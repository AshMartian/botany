import { expect, it } from 'vitest';
import { newShip, validateShip, type DurableShip } from '@/models/starship/ShipState';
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
