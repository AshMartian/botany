import type { RocketFlightState } from './FlightDynamics';
import type { FlightEnvironment } from './PlanetFlight';

// Shared with the save worker. Keep the scene, Pinia and Babylon out of this graph.
export const STARSHIP_STORAGE_KEY = 'terraform-personal-starship-v1';
/** Match the transaction's full-tank tolerance in every player action. */
export const isPropellantFull = (fuel: number) => fuel >= 1 - 1e-8;
export interface StarshipAnchor {
  x: number;
  y: number;
  z: number;
}
export interface RefuelPending {
  id: string;
  target: number;
  applied: boolean;
}
export interface FlightSnapshot {
  state: RocketFlightState;
  environment: FlightEnvironment;
  geographicAnchor: { x: number; z: number };
}
export interface DurableShip {
  version: 2;
  revision: string;
  anchor: StarshipAnchor | null;
  arrivalSeen: boolean;
  /** A replacement is in transit following a durably recorded crash. */
  replacementPending?: boolean;
  /** Crash awaiting its durable terrain receipt. */
  pendingCrash?: string | null;
  craterAchievement?: boolean;
  fuel: number;
  airborne: boolean;
  flightSnapshot?: FlightSnapshot | null;
  refuelPending: RefuelPending | null;
}
export function newShip(): DurableShip {
  return {
    version: 2,
    revision: 'initial',
    anchor: null,
    arrivalSeen: false,
    replacementPending: false,
    pendingCrash: null,
    craterAchievement: false,
    fuel: 0.3,
    airborne: false,
    flightSnapshot: null,
    refuelPending: null,
  };
}
const validFuel = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
export function validateShip(value: unknown): DurableShip {
  const ship = value as DurableShip;
  if (
    ship?.version !== 2 ||
    Object.keys(ship).some((key) => !Object.hasOwn(newShip(), key)) ||
    !ship.revision ||
    typeof ship.revision !== 'string' ||
    typeof ship.arrivalSeen !== 'boolean' ||
    (ship.replacementPending !== undefined && typeof ship.replacementPending !== 'boolean') ||
    (ship.craterAchievement !== undefined && typeof ship.craterAchievement !== 'boolean') ||
    (ship.pendingCrash != null &&
      (typeof ship.pendingCrash !== 'string' ||
        !/^pioneer-crash-[\w-]+$/.test(ship.pendingCrash))) ||
    typeof ship.airborne !== 'boolean' ||
    !validFuel(ship.fuel)
  )
    throw Error('Invalid saved ship.');
  const p = ship.anchor;
  if (
    p !== null &&
    (!p ||
      Object.keys(p).length !== 3 ||
      ![p.x, p.y, p.z].every(Number.isFinite) ||
      p.x < 0 ||
      p.x >= 18432 ||
      p.z < 0 ||
      p.z >= 9216)
  )
    throw Error('Invalid ship anchor.');
  if (ship.airborne && !p) throw Error('Missing recovery anchor.');
  if (ship.pendingCrash && (!ship.replacementPending || ship.arrivalSeen || ship.airborne || !p))
    throw Error('Invalid pending crash state.');
  const pending = ship.refuelPending;
  if (
    pending !== null &&
    (!pending ||
      Object.keys(pending).length !== 3 ||
      typeof pending.id !== 'string' ||
      !/^starship-refuel-[\w-]+$/.test(pending.id) ||
      typeof pending.applied !== 'boolean' ||
      !validFuel(pending.target) ||
      ship.airborne ||
      Math.abs(pending.target - (pending.applied ? ship.fuel : Math.min(1, ship.fuel + 0.1))) >
        1e-10)
  )
    throw Error('Invalid refuel receipt.');
  if (ship.flightSnapshot != null) {
    const snapshot = ship.flightSnapshot,
      f = snapshot.state,
      e = snapshot.environment;
    const finiteVector = (v: { x: number; y: number; z: number }) =>
      v && Object.keys(v).length === 3 && [v.x, v.y, v.z].every(Number.isFinite);
    const positive = (n: number) => Number.isFinite(n) && n > 0;
    const a = snapshot.geographicAnchor;
    if (
      !ship.airborne ||
      !f ||
      !e?.planet ||
      !e.vehicle ||
      typeof e.planet.id !== 'string' ||
      !e.planet.id ||
      Object.keys(snapshot).length !== 3 ||
      Object.keys(e).some((key) => !['planet', 'vehicle', 'anchor'].includes(key)) ||
      !finiteVector(f.position) ||
      !finiteVector(f.velocity) ||
      ![f.pitch, f.yaw, f.roll, f.throttle].every(Number.isFinite) ||
      !validFuel(f.fuel) ||
      Math.abs(f.fuel - ship.fuel) > 1e-10 ||
      !validFuel(f.throttle) ||
      (f.angularVelocity && !finiteVector(f.angularVelocity)) ||
      !e.anchor ||
      !finiteVector(e.anchor) ||
      ![
        e.planet.radius,
        e.planet.surfaceGravity,
        e.planet.addressWidth,
        e.planet.addressHeight,
        e.planet.atmosphere?.scaleHeight,
        e.planet.atmosphere?.top,
        e.vehicle.dryMass,
        e.vehicle.fuelMass,
        e.vehicle.thrustN,
        e.vehicle.ispSeconds,
        e.vehicle.referenceArea,
        e.vehicle.reserveVelocityFactor,
        e.vehicle.reserveTerminalDeltaV,
        e.vehicle.orbitAltitudeFactor,
      ].every(positive) ||
      ![
        e.planet.atmosphere.surfaceDensity,
        e.vehicle.dragCoefficient,
        e.vehicle.liftCoefficient,
      ].every((n) => Number.isFinite(n) && n >= 0) ||
      !validFuel(e.vehicle.reserveFraction) ||
      !a ||
      ![a.x, a.z].every(Number.isFinite) ||
      a.x < 0 ||
      a.x >= 18432 ||
      a.z < 0 ||
      a.z >= 9216
    )
      throw Error('Invalid saved flight.');
  }
  return ship;
}
export function legacyShip(value: unknown) {
  const v = value as Partial<Omit<DurableShip, 'version'>> & { version: number };
  if (v?.version !== 1 && v?.version !== 2) throw Error('Unsupported saved ship.');
  return validateShip({
    version: 2,
    revision: 'legacy',
    anchor: v.anchor,
    arrivalSeen: v.arrivalSeen,
    replacementPending: v.replacementPending ?? false,
    pendingCrash: v.pendingCrash ?? null,
    craterAchievement: v.craterAchievement ?? false,
    fuel: v.version === 1 ? 0.3 : v.fuel,
    airborne: v.version === 1 ? false : v.airborne,
    refuelPending: v.version === 1 ? null : v.refuelPending,
    flightSnapshot: v.version === 1 ? null : (v.flightSnapshot ?? null),
  });
}
