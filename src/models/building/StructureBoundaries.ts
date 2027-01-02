import { factoryFootprint } from './FactoryLayout';
import { DOME } from '../biology/Biosphere';
import { domeOverlapIssue } from '../biology/DomeSpacing';
import { ROVER_DRIVE } from '../machines/GroundNavigation';
import type { ProductionSite, ProductionState } from '../machines/Production';
import { localPosition, type Point2, type WorldPoint } from '../machines/Spatial';
import type { IBuildObject } from './BuildObject';
import { BuildRegistry } from './BuildRegistry';
import { planRadius } from './FloorPlan';
import { addStructure, type Obstacle } from './StructureObstacles';
import {
  foundationRadius,
  footprintPolygon,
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
  contours?: Point2[][];
};

export function previewBoundary(
  blueprint: Pick<
    IBuildObject,
    | 'id'
    | 'footprintRadius'
    | 'foundationFootprint'
    | 'floorPlan'
    | 'previewScale'
    | 'placementFootprint'
    | 'proceduralPreset'
    | 'placementFactoryLayout'
    | 'previewFactoryExpansion'
  >,
  position: WorldPoint,
  yaw: number,
  foundationId?: string
): Boundary {
  const contours =
    blueprint.foundationFootprint && blueprint.id !== 'industrial_factory_01'
      ? undefined
      : structureContours(
          {
            id: 'preview',
            blueprintId: blueprint.id,
            position,
            rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
            floorPlan: blueprint.floorPlan,
            factoryLayout:
              blueprint.id === 'industrial_factory_01' && blueprint.placementFactoryLayout !== 0
                ? 1
                : undefined,
          },
          blueprint,
          blueprint.previewFactoryExpansion
        );
  return {
    contours,
    blueprintId: blueprint.id,
    position,
    radius: contourRadius(
      contours,
      position,
      blueprint.foundationFootprint
        ? foundationRadius(blueprint.foundationFootprint)
        : (blueprint.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS)
    ),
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

  const contours = !motion && structureContours(site, undefined, state.units[site.id]?.expanded);

  return {
    contours: contours || undefined,
    id: site.id,
    blueprintId: site.blueprintId,
    position: motion ? localPosition(motion.position, origin) : site.position,
    radius: contourRadius(contours || undefined, site.position, radius),
    mobile: !!motion,
    shape: factoryShape ?? site.foundationFootprint,
    yaw: rotationYaw(site.rotation),
    foundationId: site.foundationId,
  };
}

export function boundaryOutline({ shape, radius, position, yaw }: Boundary, margin = 0) {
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

    // Living shells retain their intentional airlock seams.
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
    const parts = (b: Boundary) => b.contours ?? [boundaryOutline(b)];
    if (!parts(candidate).some((a) => parts(other).some((b) => touchesOutline(a, b, clearance))))
      continue;
    const gap =
      !candidate.contours && !other.contours && !candidate.shape && !other.shape
        ? minDistance - Math.hypot(dx, dz)
        : 0;
    const name = BuildRegistry.getById(site.blueprintId)?.name ?? 'another structure';
    const obstacle = state.worksites?.[site.id] ? name + ' blueprint' : name;
    const issue =
      'Too close to ' +
      obstacle +
      (gap ? ' · move ' + Math.ceil(gap * 10) / 10 + ' m away' : ' · move or rotate the preview');
    yield { boundary: other, issue };
  }
}

// Sample long edges too. Four corner heights alone would bridge ridges on a pad.
// Deck-mounted equipment stays on the supporting plane above the terrain.
export function projectBoundary(
  boundary: Boundary,
  project: (point: Point2, height?: number) => { x: number; y: number } | undefined
) {
  const contours = boundary.contours ?? [boundaryOutline(boundary)];
  const ring: { x: number; y: number }[] = [];
  const paths: string[] = [];
  for (const corners of contours) {
    const start = ring.length;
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
    paths.push(
      'M' +
        ring
          .slice(start)
          .map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1))
          .join(' L') +
        ' Z'
    );
  }
  if (!ring.length) return;
  return {
    d: paths.join(' '),
    path: ring.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' '),
    top: Math.min(...ring.map((p) => p.y)),
    bottom: Math.max(...ring.map((p) => p.y)),
  };
}

// Round tanks and shells retain their authored radial footprint. Other machines
// reuse the same measured volumes used by routing and physical collision.
const round = new Set([
  'mycelium_dome',
  'polar_harvester',
  'water_tank',
  'pipe_joint',
  'landing_pad',
  'hydroponics',
  'commons',
  'habitat_dome',
  'floodlight',
  'water_extractor',
  'biology_lab',
  'mycelium_bed',
  'living_dome',
  'moss_seeder',
  'carbon_vault',
  'solar_mirror',
  'hauler',
]);
function structureContours(
  site: Site,
  blueprint:
    | Pick<IBuildObject, 'placementFootprint' | 'proceduralPreset' | 'previewScale'>
    | undefined = BuildRegistry.getById(site.blueprintId),
  expanded: boolean | number = false
) {
  if (site.foundationFootprint || !blueprint) return;
  const yaw = rotationYaw(site.rotation);
  if (blueprint.placementFootprint)
    return [footprintPolygon(blueprint.placementFootprint, site.position.x, site.position.z, yaw)];
  if (
    !site.floorPlan &&
    round.has(
      blueprint.proceduralPreset ??
        BuildRegistry.getById(site.blueprintId)?.proceduralPreset ??
        'generic'
    )
  )
    return;
  const boxes: Obstacle[] = [];
  addStructure(boxes, site, expanded);
  const scale = blueprint.previewScale?.width ?? 1;
  return boxes.length
    ? boxes.map((box) =>
        footprintPolygon(
          { shape: 'rectangle', width: box.halfX * 2 * scale, depth: box.halfZ * 2 * scale },
          site.position.x + (box.x - site.position.x) * scale,
          site.position.z + (box.z - site.position.z) * scale,
          box.yaw
        )
      )
    : undefined;
}
function contourRadius(contours: Point2[][] | undefined, p: Point2, fallback: number) {
  return contours?.length
    ? Math.max(...contours.flat().map((v) => Math.hypot(v.x - p.x, v.z - p.z)))
    : fallback;
}
export function boundaryTouchesRun(boundary: Boundary, path: Point2[], clearance: number) {
  return (boundary.contours ?? [boundaryOutline(boundary)]).some((outline) =>
    touchesOutline(outline, path, clearance, false)
  );
}
