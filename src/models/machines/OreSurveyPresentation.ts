import type { OreDeposit, OreItemId, OreState } from '@/models/terrain/UndergroundOre';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
import { ORE_MIN_DRILL_DISTANCE, ORE_DRILL_RANGE } from '@/models/terrain/OreCoordinates';
export const oreItemName = (id: OreItemId) => (id === 'iron_ore' ? 'Iron Ore' : 'Silica Ore');
export const ORE_AWAY_LOCATION = 'Another region or older terrain map';
export const ORE_AWAY_GUIDANCE =
  'Saved in another region or on an older terrain map. History is retained; survey or choose a local vein to work here.';
export type OreTargetState =
  | 'locating'
  | 'away'
  | 'exhausted'
  | 'too-close'
  | 'too-far'
  | 'too-deep'
  | 'ready';
/** Reads discovered records only. It never generates candidates, surveys or grants ore. */
export function knownOreRows(
  ore: Pick<OreState, 'deposits'> | undefined,
  origin: VolumePoint | null,
  toEngine: (deposit: OreDeposit) => VolumePoint | null
) {
  return Object.values(ore?.deposits ?? {})
    .map((deposit) => {
      const point = toEngine(deposit);
      const remaining = Math.max(0, deposit.capacity - deposit.spent);
      const distance = point && origin ? Math.hypot(point.x - origin.x, point.z - origin.z) : null;
      const vertical = point && origin ? Math.abs(point.y - origin.y) : null;
      const burialDepth = Math.max(0, deposit.surfaceY - deposit.center.y);
      const state: OreTargetState = !point
        ? 'away'
        : !remaining
          ? 'exhausted'
          : distance === null || vertical === null
            ? 'locating'
            : distance < ORE_MIN_DRILL_DISTANCE
              ? 'too-close'
              : distance > ORE_DRILL_RANGE
                ? 'too-far'
                : vertical > ORE_DRILL_RANGE
                  ? 'too-deep'
                  : 'ready';
      return {
        deposit,
        remaining,
        distance,
        vertical,
        burialDepth,
        state,
        assignable: state === 'ready',
      };
    })
    .sort(
      (a, b) =>
        (a.distance ?? Infinity) - (b.distance ?? Infinity) ||
        a.deposit.id.localeCompare(b.deposit.id)
    );
}
export type KnownOreRow = ReturnType<typeof knownOreRows>[number];
export function oreTargetHint(row: KnownOreRow) {
  switch (row.state) {
    case 'ready':
      return 'Within drilling reach.';
    case 'away':
      return ORE_AWAY_GUIDANCE;
    case 'exhausted':
      return 'Vein exhausted. Haul remaining buffered ore, then choose a fresh vein.';
    case 'too-close':
      return `Too close to the base: place Terr-C at least ${ORE_MIN_DRILL_DISTANCE} m beside the surface marker.`;
    case 'too-far':
      return `Beyond reach: place Terr-C within ${ORE_DRILL_RANGE} m of the surface marker.`;
    case 'too-deep':
      return `More than ${ORE_DRILL_RANGE} m above or below this collector.`;
    default:
      return 'Waiting for a loaded local position.';
  }
}
