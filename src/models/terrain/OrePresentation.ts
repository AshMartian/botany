import type { OreDeposit } from './UndergroundOre';
import type { VolumePoint } from './VolumeTypes';
/** Smooth exposed-face tint, strictly inside a remaining finite vein's sphere. */
export function oreWeightsAtPoint(
  deposits: readonly OreDeposit[],
  point: VolumePoint
): [number, number] {
  let iron = 0,
    silica = 0;
  for (const deposit of deposits) {
    if (deposit.spent >= deposit.capacity || deposit.radius <= 0) continue;
    const distance = Math.hypot(
      point.x - deposit.center.x,
      point.y - deposit.center.y,
      point.z - deposit.center.z
    );
    if (!Number.isFinite(distance) || distance >= deposit.radius) continue;
    const t = Math.min(1, (deposit.radius - distance) / Math.min(0.65, deposit.radius * 0.25));
    const weight = t * t * (3 - 2 * t);
    if (deposit.itemId === 'iron_ore') iron = Math.max(iron, weight);
    else silica = Math.max(silica, weight);
  }
  const total = Math.max(1, iron + silica);
  return [iron / total, silica / total];
}
