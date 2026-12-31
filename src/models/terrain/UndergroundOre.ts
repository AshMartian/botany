import { validGeologyRegistration, type GeologyRegistration } from './GeologyRegistration';
import type { VolumePoint } from './VolumeTypes';

export type OreItemId = 'iron_ore' | 'silica_ore';
export type OreFrame = 'raster' | 'north' | 'south';
export interface OreDeposit {
  registration?: GeologyRegistration;
  id: string;
  itemId: OreItemId;
  center: VolumePoint;
  radius: number;
  capacity: number;
  spent: number;
  surfaceY: number;
  frame?: OreFrame;
  geographicCenter?: VolumePoint;
}
export interface OreState {
  version: 1;
  deposits: Record<string, OreDeposit>;
  /** Physically excavated cubic metres awaiting conversion into raw ore units. */
  loose: Record<string, number>;
  /** Real Terr-D unload receipts; claiming raw ore never increments these. */
  delivered: Record<OreItemId, number>;
}
export const ORE_CELL_SIZE = 24;
export const ORE_RASTER_COLUMNS = 768;
export const ORE_RASTER_WIDTH = ORE_RASTER_COLUMNS * ORE_CELL_SIZE;
export const ORE_VOLUME_PER_UNIT = 2;
export const ORE_CAPACITY = 48;
export const MAX_ORE_DEPOSITS = 4096;
export const ORE_MIN_DEPTH = 6;
export const ORE_MAX_DEPTH = 10;
export const ORE_MAX_RADIUS = 4;
const MAX_COORDINATE = 1e9;
const ITEMS: OreItemId[] = ['iron_ore', 'silica_ore'];
const FRAMES: OreFrame[] = ['raster', 'north', 'south'];

export function newOreState(): OreState {
  return { version: 1, deposits: {}, loose: {}, delivered: { iron_ore: 0, silica_ore: 0 } };
}
function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function finite(value: unknown, low = -MAX_COORDINATE, high = MAX_COORDINATE): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
}
function count(value: unknown, maximum: number): value is number {
  return finite(value, 0, maximum) && Number.isSafeInteger(value);
}
function point(value: unknown): value is VolumePoint {
  return record(value) && finite(value.x) && finite(value.y) && finite(value.z);
}
function depositCell(id: string): { frame: OreFrame; x: number; z: number } | null {
  const match = /^ore-v1:(raster|north|south):(-?\d+):(-?\d+)$/.exec(id);
  if (!match || id.length > 80) return null;
  const x = Number(match[2]),
    z = Number(match[3]);
  if (match[1] === 'raster' && (x < 0 || x >= ORE_RASTER_COLUMNS)) return null;
  return Number.isSafeInteger(x) &&
    Number.isSafeInteger(z) &&
    Math.abs(x) <= MAX_COORDINATE / ORE_CELL_SIZE &&
    Math.abs(z) <= MAX_COORDINATE / ORE_CELL_SIZE &&
    id === `ore-v1:${match[1]}:${x}:${z}`
    ? { frame: match[1] as OreFrame, x, z }
    : null;
}
function validDeposit(value: unknown): value is OreDeposit {
  if (
    (value as OreDeposit)?.registration !== undefined &&
    !validGeologyRegistration((value as OreDeposit).registration)
  )
    return false;
  if (
    !record(value) ||
    typeof value.id !== 'string' ||
    !ITEMS.includes(value.itemId as OreItemId) ||
    !point(value.center) ||
    !finite(value.radius, 3.5, ORE_MAX_RADIUS) ||
    value.capacity !== ORE_CAPACITY ||
    !count(value.spent, ORE_CAPACITY) ||
    !finite(value.surfaceY) ||
    (value.frame !== undefined && !FRAMES.includes(value.frame as OreFrame)) ||
    (value.geographicCenter !== undefined && !point(value.geographicCenter))
  )
    return false;
  const cell = depositCell(value.id);
  if (!cell || cell.frame !== (value.frame ?? 'raster')) return false;
  const dx = value.center.x - cell.x * ORE_CELL_SIZE,
    dz = value.center.z - cell.z * ORE_CELL_SIZE;
  const depth = value.surfaceY - value.center.y;
  return (
    dx >= 6 &&
    dx <= 18 &&
    dz >= 6 &&
    dz <= 18 &&
    depth >= ORE_MIN_DEPTH - 1e-7 &&
    depth <= ORE_MAX_DEPTH + 1e-7
  );
}

/** Reject malformed or future saves without replacing discovered geometry or stock. */
export function validOreState(value: unknown): value is OreState {
  if (
    !record(value) ||
    value.version !== 1 ||
    !record(value.deposits) ||
    !record(value.loose) ||
    !record(value.delivered)
  )
    return false;
  const deposits = Object.entries(value.deposits),
    loose = Object.entries(value.loose);
  if (
    deposits.length > MAX_ORE_DEPOSITS ||
    loose.length > MAX_ORE_DEPOSITS ||
    Object.keys(value.delivered).length !== ITEMS.length ||
    !ITEMS.every((id) =>
      count((value.delivered as Record<string, unknown>)[id], Number.MAX_SAFE_INTEGER)
    )
  )
    return false;
  for (const [id, deposit] of deposits) {
    if (!validDeposit(deposit) || deposit.id !== id) return false;
    const rubble = Object.hasOwn(value.loose, id) ? value.loose[id] : 0;
    if (
      !finite(rubble, 0, 4096) ||
      rubble + deposit.spent * ORE_VOLUME_PER_UNIT > (4 / 3) * Math.PI * deposit.radius ** 3 + 1e-5
    )
      return false;
  }
  const known = value.deposits;
  return loose.every(([id, amount]) => Object.hasOwn(known, id) && finite(amount, 0, 4096));
}

/** Stable integer mixing independent of engine origin and runtime random state. */
function hash(x: number, z: number, salt: number): number {
  let n = Math.imul(x | 0, 0x45d9f3b) ^ Math.imul(z | 0, 0x27d4eb2d) ^ salt;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** New veins require a native loaded-terrain sample; absent terrain reveals nothing. */
export function candidatesNear(
  position: VolumePoint,
  radius: number,
  sampleHeight: (x: number, z: number) => number | null,
  frame: OreFrame = 'raster'
): OreDeposit[] {
  if (!point(position) || !finite(radius, 0, 128) || !FRAMES.includes(frame))
    throw new Error('Invalid ore survey bounds.');
  const deposits: OreDeposit[] = [],
    reach = radius + ORE_MAX_RADIUS;
  for (
    let z = Math.floor((position.z - reach) / ORE_CELL_SIZE);
    z <= Math.floor((position.z + reach) / ORE_CELL_SIZE);
    z++
  ) {
    for (
      let x = Math.floor((position.x - reach) / ORE_CELL_SIZE);
      x <= Math.floor((position.x + reach) / ORE_CELL_SIZE);
      x++
    ) {
      // Streaming can load unwrapped raster copies; a vein has only one persistent longitude.
      const column =
        frame === 'raster'
          ? ((x % ORE_RASTER_COLUMNS) + ORE_RASTER_COLUMNS) % ORE_RASTER_COLUMNS
          : x;
      const offsetX = 6 + 12 * hash(column, z, 0x23a91);
      const px = x * ORE_CELL_SIZE + offsetX,
        pz = z * ORE_CELL_SIZE + 6 + 12 * hash(column, z, 0xa1793);
      const bodyRadius = 3.5 + 0.5 * hash(column, z, 0xb81e9);
      if (Math.hypot(px - position.x, pz - position.z) > radius + bodyRadius) continue;
      const surfaceY = sampleHeight(px, pz);
      if (surfaceY === null || !finite(surfaceY)) continue;
      const center = {
        x: column * ORE_CELL_SIZE + offsetX,
        y: surfaceY - (ORE_MIN_DEPTH + (ORE_MAX_DEPTH - ORE_MIN_DEPTH) * hash(column, z, 0x54ac7)),
        z: pz,
      };
      if (
        Math.hypot(px - position.x, center.y - position.y, center.z - position.z) >
        radius + bodyRadius
      )
        continue;
      // A hash-selected checkerboard phase guarantees alternating neighboring kinds.
      const itemId: OreItemId =
        ((column + z + (hash(0, 0, 0x71ba3) >= 0.5 ? 1 : 0)) & 1) === 0 ? 'iron_ore' : 'silica_ore';
      deposits.push({
        id: `ore-v1:${frame}:${column}:${z}`,
        itemId,
        center,
        radius: bodyRadius,
        capacity: ORE_CAPACITY,
        spent: 0,
        surfaceY,
        frame,
      });
    }
  }
  return deposits;
}

/** Discovery grants nothing and never rewrites a previously surveyed vein. */
export function discoverOre(state: OreState, candidates: readonly OreDeposit[]): OreState {
  if (
    !validOreState(state) ||
    !Array.isArray(candidates) ||
    candidates.length > 512 ||
    !candidates.every(validDeposit)
  )
    throw new Error('Invalid ore discovery.');
  const additions = candidates.filter((deposit) => !Object.hasOwn(state.deposits, deposit.id));
  if (additions.length === 0) return state;
  const deposits = { ...state.deposits };
  for (const deposit of additions)
    deposits[deposit.id] = {
      ...deposit,
      center: { ...deposit.center },
      geographicCenter: deposit.geographicCenter ? { ...deposit.geographicCenter } : undefined,
      spent: 0,
    };
  if (Object.keys(deposits).length > MAX_ORE_DEPOSITS)
    throw new Error('Ore discovery save reached its capacity.');
  return { ...state, deposits };
}
export function oreLeft(state: OreState, id: string): number {
  const deposit = Object.hasOwn(state.deposits, id) ? state.deposits[id] : undefined;
  return deposit ? Math.max(0, deposit.capacity - deposit.spent) : 0;
}

/** Mutates a transaction draft only; excavated rubble is not an inventory grant. */
export function bankOre(state: OreState, id: string, removedVolume: number): number {
  if (
    !validOreState(state) ||
    !Object.hasOwn(state.deposits, id) ||
    !finite(removedVolume, 0, 4096)
  )
    throw new Error('Invalid ore rubble balance.');
  const deposit = state.deposits[id],
    next = (state.loose[id] ?? 0) + removedVolume;
  if (next + deposit.spent * ORE_VOLUME_PER_UNIT > (4 / 3) * Math.PI * deposit.radius ** 3 + 1e-5)
    throw new Error('Ore rubble exceeds the deposit body volume.');
  state.loose[id] = next;
  return removedVolume;
}

/** Mutates a transaction draft after destination capacity is known. Delivery is a separate haul event. */
export function claimOre(state: OreState, id: string, maxUnits: number): number {
  if (
    !validOreState(state) ||
    !Object.hasOwn(state.deposits, id) ||
    !count(maxUnits, MAX_ORE_DEPOSITS * ORE_CAPACITY)
  )
    throw new Error('Invalid ore claim.');
  const deposit = state.deposits[id];
  const accepted = Math.min(
    maxUnits,
    oreLeft(state, id),
    Math.floor((state.loose[id] ?? 0) / ORE_VOLUME_PER_UNIT)
  );
  if (accepted === 0) return 0;
  state.loose[id] -= accepted * ORE_VOLUME_PER_UNIT;
  deposit.spent += accepted;
  return accepted;
}
