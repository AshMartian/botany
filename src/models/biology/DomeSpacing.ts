import { rotationYaw } from '../building/FoundationFootprint';
import type { ProductionSite } from '../machines/Production';
import { DOME } from './Biosphere';
import { domeProfile } from './DomeProfile';

export const minDomeSpacing = 12;
export const maxDomeSpacing = 2 * domeProfile.radius;
const maxRise = 0.18;
type Anchor = Pick<ProductionSite, 'position' | 'rotation'> & { id?: string };

// Test both ends of a future seam, including the second seam a chain can
// already have. Absolute angles wrap around ±π, so compare their cosines.
export function domeOverlapIssue(a: Anchor, b: Anchor, sites: readonly ProductionSite[] = []) {
  const dx = b.position.x - a.position.x;
  const dz = b.position.z - a.position.z;
  const d = Math.hypot(dx, dz);
  if (!Number.isFinite(d) || d < minDomeSpacing || d > maxDomeSpacing)
    return 'For a shared wall, plant 12–16.6 m from the other dome';
  const rise = Math.abs(a.position.y - b.position.y);
  if (!Number.isFinite(rise) || rise > maxRise + 1e-8)
    return 'Choose level ground within 18 cm of the neighbouring dome';
  const heading = Math.atan2(dx, dz);
  for (const parent of [a, b]) {
    const angle = parent === a ? heading : heading + Math.PI;
    if (Math.cos(angle - rotationYaw(parent.rotation)) > Math.cos(1))
      return 'Keep both airlocks clear · rotate or plant beside the dome';
    for (const other of sites) {
      if (other.blueprintId !== DOME || other.id === a.id || other.id === b.id) continue;
      const x = other.position.x - parent.position.x;
      const z = other.position.z - parent.position.z;
      if (Math.hypot(x, z) <= maxDomeSpacing && Math.cos(angle - Math.atan2(x, z)) > Math.cos(1.8))
        return 'Give neighbouring seams more room · try the opposite side';
    }
  }
  return '';
}

// Natural growth has no paid cut or fill. Intersect the permitted heights
// of the shared threshold and each support point. The floor can cover
// bumps up to 10 cm, and the roots can reach down another 30 cm.
export function naturalDomeElevation(
  point: ProductionSite['position'],
  heightAt: (x: number, z: number) => number | null | undefined
) {
  const ground = heightAt(point.x, point.z);
  if (ground == null || !Number.isFinite(ground)) return;
  let low = Math.max(point.y - maxRise, ground - 0.1);
  let high = Math.min(point.y + maxRise, ground + 0.3);
  if (low > high) return;
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    const sin = Math.sin(a),
      cos = Math.cos(a);
    for (const r of [2, 4, 6, 8, 10, 11]) {
      const y = heightAt(point.x + sin * r, point.z + cos * r);
      if (y == null || !Number.isFinite(y)) return;
      low = Math.max(low, y - 0.1);
      high = Math.min(high, y + 0.3);
      if (low > high) return;
    }
  }
  return Math.min(high, Math.max(low, ground));
}
