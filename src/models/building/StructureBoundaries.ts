import { factoryFootprint } from './FactoryLayout';
import { DOME } from '../biology/Biosphere';
import { domeOverlapIssue } from '../biology/DomeSpacing';
import { ROVER_DRIVE } from '../machines/GroundNavigation';
import type { ProductionSite, ProductionState } from '../machines/Production';
import { localPosition, type Point2, type WorldPoint } from '../machines/Spatial';
import type { IBuildObject } from './BuildObject';
import { BuildRegistry } from './BuildRegistry';
import { planRadius } from './FloorPlan';
import {
  foundationRadius,
  footprintPolygon,
  footprintsOverlap,
  rotationYaw,
  type FoundationFootprint,
} from './FoundationFootprint';
import { touchesOutline } from './PadPolygon';
import { structureUpgrade } from './StructureUpgrades';

export const DEFAULT_FOOTPRINT_RADIUS = 2;
type Site = ProductionSite & { foundationFootprint?: FoundationFootprint };
type Boundary = {
  blueprintId: string;
  position: WorldPoint;
  radius: number;
  yaw: number;
  shape?: FoundationFootprint;
  foundationId?: string;
};

export function previewBoundary(
  blueprint: Pick<IBuildObject, 'id' | 'footprintRadius' | 'foundationFootprint'>,
  position: WorldPoint,
  yaw: number,
  foundationId?: string
): Boundary {
  return {
    blueprintId: blueprint.id,
    position,
    radius: blueprint.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS,
    shape: blueprint.foundationFootprint,
    yaw,
    foundationId,
  };
}

export function siteBoundary(site: Site, state: ProductionState, origin: Point2) {
  const motion = site.blueprintId === 'hauler_01' && state.units[site.id]?.motion;
  const factoryShape =
    site.factoryLayout === 1 ? factoryFootprint(state.units[site.id]?.expanded) : undefined;
  const radius = factoryShape
    ? Math.hypot(factoryShape.width, factoryShape.depth) / 2
    : motion
      ? ROVER_DRIVE.radius
      : site.floorPlan
        ? planRadius(site.floorPlan)
        : site.foundationFootprint
          ? foundationRadius(site.foundationFootprint)
          : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS) *
            (structureUpgrade(site)?.width ?? 1);
  return {
    id: site.id,
    blueprintId: site.blueprintId,
    position: motion ? localPosition(motion.position, origin) : site.position,
    radius,
    mobile: !!motion,
    shape: factoryShape ?? site.foundationFootprint,
    yaw: rotationYaw(site.rotation),
    foundationId: site.foundationId,
  };
}

function outline({ shape, radius, position, yaw }: Boundary, margin = 0) {
  return footprintPolygon(
    shape ?? { shape: 'round', width: radius * 2, depth: radius * 2 },
    position.x,
    position.z,
    yaw,
    margin
  );
}

// Validation consumes the first conflict. The drone draws every conflicting site,
// even if another check (such as suit clearance) also prevents placement.
export function* structureConflicts(
  candidate: Boundary,
  sites: readonly Site[],
  state: ProductionState,
  origin: Point2,
  terrainSpacing: number,
  completing = false
) {
  const { position, yaw, foundationId } = candidate;
  for (const site of sites) {
    if (site.id === foundationId) continue;
    const other = siteBoundary(site, state, origin);
    // Ground-level modules must leave one terrain vertex between earthworks.
    // Compact pipe junctions sit directly on the ground without earthworks.
    const clearance =
      candidate.blueprintId === 'pipe_joint_01' || foundationId || (completing && other.mobile)
        ? 0.25
        : terrainSpacing;
    const minDistance = candidate.radius + other.radius + clearance;
    const dx = position.x - other.position.x;
    const dz = position.z - other.position.z;
    const distanceSquared = dx ** 2 + dz ** 2;
    if (distanceSquared >= (minDistance + 0.02) ** 2) continue;

    let gap = 0;
    if (candidate.shape?.shape === 'polygon' || other.shape?.shape === 'polygon') {
      if (!touchesOutline(outline(candidate), outline(other), clearance)) continue;
    } else if (candidate.shape || other.shape) {
      if (!footprintsOverlap(outline(candidate, clearance / 2), outline(other, clearance / 2)))
        continue;
    } else {
      if (distanceSquared >= minDistance ** 2) continue;
      // Only living shells can share ground.
      if (candidate.blueprintId === DOME && site.blueprintId === DOME) {
        const spore = {
          position,
          rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
        };
        const issue =
          state.biology?.beds[site.id]?.health === 0 ||
          state.recovery?.['building:' + site.id]?.phase === 'reserved'
            ? 'Choose a living neighbour or dismantle the old shell'
            : domeOverlapIssue(spore, site, sites);
        if (issue) yield { boundary: other, issue };
        continue;
      }
      gap = minDistance - Math.hypot(dx, dz);
    }
    const name = BuildRegistry.getById(site.blueprintId)?.name ?? 'another structure';
    const obstacle = state.worksites?.[site.id] ? name + ' blueprint' : name;
    const issue =
      'Too close to ' + obstacle + (gap ? ' · move ' + Math.ceil(gap * 10) / 10 + ' m away' : '');
    yield { boundary: other, issue };
  }
}

// Sample long edges too. Four corner heights alone would bridge ridges on a pad.
// Deck-mounted equipment stays on the supporting plane above the terrain.
export function projectBoundary(
  boundary: Boundary,
  project: (point: Point2, height?: number) => { x: number; y: number } | undefined
) {
  const corners = outline(boundary);
  const ring = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i],
      b = corners[(i + 1) % corners.length];
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z));
    for (let step = 0; step < steps; step++) {
      const p = { x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps };
      const projected = project(p, boundary.foundationId ? boundary.position.y : undefined);
      if (!projected) return;
      ring.push(projected);
    }
  }
  if (!ring.length) return;
  return {
    path: ring.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' '),
    top: Math.min(...ring.map((p) => p.y)),
    bottom: Math.max(...ring.map((p) => p.y)),
  };
}
