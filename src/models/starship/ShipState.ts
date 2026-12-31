// Shared with the save worker. Keep the scene, Pinia and Babylon out of this graph.
export const STARSHIP_STORAGE_KEY = 'terraform-personal-starship-v1';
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
export interface DurableShip {
  version: 2;
  revision: string;
  anchor: StarshipAnchor | null;
  arrivalSeen: boolean;
  fuel: number;
  airborne: boolean;
  refuelPending: RefuelPending | null;
}
export function newShip(): DurableShip {
  return {
    version: 2,
    revision: 'initial',
    anchor: null,
    arrivalSeen: false,
    fuel: 0.3,
    airborne: false,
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
    fuel: v.version === 1 ? 0.3 : v.fuel,
    airborne: v.version === 1 ? false : v.airborne,
    refuelPending: v.version === 1 ? null : v.refuelPending,
  });
}
