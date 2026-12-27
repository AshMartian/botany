import { intersectsExcavationSupport } from '../terrain/ExcavationSupport';
import { activeOreFrame, engineToOre } from '../terrain/OreCoordinates';
import { BuildRegistry } from '../building/BuildRegistry';
import { foundationRadius, rotationYaw } from '../building/FoundationFootprint';
import { planRadius } from '../building/FloorPlan';
import { intersectsRun, linePoints } from '../building/SitePlan';
import type { PlacedBuildingData as Site } from '@/stores/buildingStore';
import type { ProductionState } from '../machines/Production';
import { budAngles } from './DomeProfile';
import { DOME, budSeconds, lineage } from './Biosphere';
import { domeOverlapIssue, naturalDomeElevation } from './DomeSpacing';

export const budSpacing = 13.4;
export const spentBuds = (mask = 0) => (mask & 1) + ((mask >> 1) & 1);

// The first pair fans out to clear the founder's entrance. Further along
// either branch, aim the free lobe along a chord around nearby housing.
// Only change the new shell's orientation. Its centre must still grow out
// of the parent's visible bud, and its next site needs a fresh survey.
function daughterYaw(
  position: Site['position'],
  parent: Site,
  sites: readonly Site[],
  direction: number,
  bearing: number
) {
  const straight = direction + Math.sign(bearing) * (Math.PI - Math.abs(bearing));
  if (!parent.parentDomeId) return straight;
  let radius = 36;
  let yaw = straight;
  for (const home of sites) {
    if (!['habitat_dome_01', 'residential_tower_01'].includes(home.blueprintId)) continue;
    const x = home.position.x - position.x,
      z = home.position.z - position.z;
    const distance = Math.hypot(x, z);
    if (distance >= radius || distance < budSpacing) continue;
    const inward = Math.atan2(x, z) - direction;
    const side = Math.sign(Math.sin(inward));
    const turn = Math.acos(Math.cos(inward)) - Math.acos(budSpacing / (2 * distance));
    // Preserve clearance for the inward lobe, its airlock and the
    // grandparent's foundation even where two housing catchments meet.
    if (!side || turn < 0.2 || turn > 1.12) continue;
    radius = distance;
    yaw = direction + side * (turn - Math.abs(bearing));
  }
  return yaw;
}

// A new garden gets its own surveyed position and a door pointing away
// from the seam. Its inward lobe coincides with its link back to the parent.
export function nextDaughter(
  parent: Site,
  sites: readonly Site[],
  state: ProductionState,
  heightAt: (x: number, z: number) => number | undefined
) {
  const bed = state.biology?.beds[parent.id];
  const mask = parent.expandedBuds ?? 0;
  if (
    parent.blueprintId !== DOME ||
    !bed ||
    bed.contained ||
    bed.growth !== 1 ||
    (bed.health ?? 1) < 0.75 ||
    state.recovery?.['building:' + parent.id]?.phase === 'reserved' ||
    (bed.budding ?? 0) < (spentBuds(mask) + 1) * budSeconds
  )
    return;

  for (const [index, bearing] of budAngles.entries()) {
    const bit = 1 << index;
    if (mask & bit) continue;
    const direction = rotationYaw(parent.rotation) + bearing;
    const dx = budSpacing * Math.sin(direction),
      dz = budSpacing * Math.cos(direction);
    const offset = (point: Site['position']) => ({ x: point.x + dx, y: point.y, z: point.z + dz });
    const position = offset(parent.position);
    const elevation = naturalDomeElevation(position, heightAt);
    if (elevation === undefined) continue;
    const rise = elevation - position.y;
    position.y = elevation;
    if (state.excavation) {
      const { x, y, z } = engineToOre(position);
      if (
        intersectsExcavationSupport(
          state.excavation,
          [{ x, z, radius: 12.7, top: y, bottom: y - 40 }],
          activeOreFrame()
        )
      )
        continue;
    }
    const yaw = daughterYaw(position, parent, sites, direction, bearing);
    const rotation = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    const id = parent.id + '_bud' + index;
    const child: Site = {
      id,
      parentDomeId: parent.id,
      blueprintId: DOME,
      anchorVersion: 2,
      placedByPlayerId: parent.placedByPlayerId,
      position,
      rotation,
      lineage: lineage(id, bed.genes),
      paidMaterials: {},
    };
    if (parent.globalPosition) {
      child.globalPosition = offset(parent.globalPosition);
      child.globalPosition.y += rise;
    }
    if (domeOverlapIssue(parent, child, sites)) continue;
    // Never level terrain, displace an existing structure or grow across
    // a transport line. The pair of siblings have outward-facing free lobes.
    if (
      sites.some((s) => {
        if (s.id === parent.id) return false;
        const d = Math.hypot(position.x - s.position.x, position.z - s.position.z);
        if (s.parentDomeId === parent.id || s.id === parent.parentDomeId) return d < 22.4;
        const radius = s.floorPlan
          ? planRadius(s.floorPlan)
          : s.foundationFootprint
            ? foundationRadius(s.foundationFootprint)
            : (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2);
        return d < 12 + radius + 1;
      })
    )
      continue;
    if (
      state.lines?.some((line) => {
        const from = sites.find((s) => s.id === line.from),
          to = sites.find((s) => s.id === line.to);
        return (
          from &&
          to &&
          intersectsRun(linePoints(line, from.position, to.position), line.kind, position, 12)
        );
      })
    )
      continue;
    return { child, bit };
  }
}
