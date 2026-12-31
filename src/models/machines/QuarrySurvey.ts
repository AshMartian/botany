import { DOME } from '../biology/Biosphere';
import { rootRadius } from '../biology/RootNetwork';
import { BuildRegistry } from '../building/BuildRegistry';
import { planRadius } from '../building/FloorPlan';
import { foundationRadius, type FoundationFootprint } from '../building/FoundationFootprint';
import { nearestOnRoad, ROAD_HALF, roadJunctions } from '../building/RoadNetwork';
import { distance, intersectsRun, linePoints } from '../building/SitePlan';
import { isExcavatedSector } from '../terrain/ExcavationSupport';
import { activeOreFrame, ORE_SURVEY_RANGE } from '../terrain/OreCoordinates';
import { oreWorkStrokes, ORE_WORK_MAX_RANGE } from '../terrain/OreWorkPlan';
import {
  candidatesNear,
  discoverOre,
  MAX_ORE_DEPOSITS,
  type OreDeposit,
  type OreItemId,
} from '../terrain/UndergroundOre';
import WorldManager from '../terrain/WorldManager';
import {
  planDockRoute,
  ROVER_DRIVE,
  segmentClear,
  type GroundEnvironment,
} from './GroundNavigation';
import {
  groundDeposit,
  type ProductionNavigation,
  type ProductionSite,
  type ProductionState,
} from './Production';
import { worldPosition, type Point2, type WorldPoint } from './Spatial';

export const QUARRY_SURVEY_RANGE = ORE_SURVEY_RANGE;
const CELL = 12;
const RIG = 'excavator_01';
const RADIUS = BuildRegistry.getById(RIG)?.footprintRadius ?? 2;
const SPACING = WorldManager.chunkSize / 127;
const MAX_ROUTE_CHECKS = 8;
const TRACK_HEIGHT_TOLERANCE = 0.18;

export interface QuarryReserve {
  key: string;
  itemId: 'regolith' | OreItemId;
  left: number;
  capacity: number;
  oreDepositId?: string;
}
export interface QuarryCandidate extends QuarryReserve {
  /** Geographic, never relative to a movable engine origin. */
  position: WorldPoint;
  distance: number;
}
export interface QuarrySurveyOptions {
  /** Other dispatches and deposits the player has declined. */
  excludedKeys?: readonly string[];
  /** Continue beyond unreachable leads on the next bounded survey. */
  cursor?: number;
  onCursor?: (next: number) => void;
  /** Optional origin of a delivery vehicle in world space. */
  anchor?: WorldPoint;
  /** Extra live checks, including the actual Terr-D pickup and delivery routes. */
  canPlace?: (position: WorldPoint) => boolean;
}

function veinReserve(vein: OreDeposit): QuarryReserve {
  return {
    key: vein.id,
    oreDepositId: vein.id,
    itemId: vein.itemId,
    left: Math.max(0, vein.capacity - vein.spent),
    capacity: vein.capacity,
  };
}

/** Match the active production order. A tunnel is a directed construction job. */
export function quarryReserve(
  site: ProductionSite,
  state: ProductionState
): QuarryReserve | undefined {
  if (site.blueprintId !== RIG) return;
  const unit = state.units[site.id];
  if (unit?.oreDepositId) {
    const vein = state.ore?.deposits[unit.oreDepositId];
    return vein && veinReserve(vein);
  }
  if (unit?.excavationPlan?.mode === 'tunnel') return;
  const working = unit?.terrC ? { ...site, globalPosition: unit.terrC.work } : site;
  return { itemId: 'regolith', ...groundDeposit(working, state.groundSpent, state.groundCapacity) };
}

function height(ground: GroundEnvironment, p: Point2): number | null {
  if (
    !(p.x >= 0 && p.x < WorldManager.WORLD_WIDTH && p.z >= 0 && p.z < WorldManager.WORLD_HEIGHT) ||
    (ground.bounds && distance(p, ground.bounds.center) > ground.bounds.radius) ||
    ground.loaded?.(p) === false
  )
    return null;
  const y = ground.sample(p);
  return Number.isFinite(y) ? y : null;
}

/** Call only on a production draft. Discovery can add locations but never stock or unspent units
 * to an existing body. Avoid inferring native heights from the floor of an excavated sector. */
export function discoverQuarryOre(
  source: ProductionSite,
  state: ProductionState,
  navigation: ProductionNavigation
): number {
  const reserve = quarryReserve(source, state);
  const ore = state.ore;
  if (
    !reserve?.oreDepositId ||
    !ore ||
    activeOreFrame() !== 'raster' ||
    (ore.deposits[reserve.key].frame ?? 'raster') !== 'raster'
  )
    return 0;
  const center = worldPosition(source, navigation.engineOrigin);
  const room = MAX_ORE_DEPOSITS - Object.keys(ore.deposits).length;
  if (room <= 0 || !Number.isFinite(center.y) || height(navigation.ground, center) === null)
    return 0;
  const found = candidatesNear(center, QUARRY_SURVEY_RANGE, (x, z) =>
    isExcavatedSector(state.excavation, x, z) ? null : height(navigation.ground, { x, z })
  )
    .filter((d) => d.itemId === reserve.itemId && !Object.hasOwn(ore.deposits, d.id))
    .slice(0, room)
    .map((d) => ({ ...d, geographicCenter: { ...d.center } }));
  if (found.length) state.ore = discoverOre(ore, found);
  return found.length;
}

type Site = ProductionSite & { foundationFootprint?: FoundationFootprint };

export function quarryTerrainChecks(
  sites: readonly Site[],
  state: ProductionState,
  navigation: ProductionNavigation
) {
  const { engineOrigin, ground } = navigation;
  const obstacles = [...ground.obstacles];
  const positions = new Map<string, WorldPoint>();
  for (const site of sites) {
    const mobile = site.blueprintId === 'hauler_01';
    const position =
      (mobile && state.units[site.id]?.motion?.position) || worldPosition(site, engineOrigin);
    positions.set(site.id, position);
    const radius = mobile
      ? ROVER_DRIVE.radius
      : site.floorPlan
        ? planRadius(site.floorPlan)
        : site.foundationFootprint
          ? foundationRadius(site.foundationFootprint)
          : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2);
    obstacles.push({ id: site.id, ...position, radius, mobile });
  }
  const roads = state.roads ?? ground.roads;
  const runs = (state.lines ?? []).flatMap((line) => {
    const a = positions.get(line.from),
      b = positions.get(line.to);
    return a && b ? [{ kind: line.kind, points: linePoints(line, a, b) }] : [];
  });
  const protectedAreas = [
    ...Object.values(state.biology?.patches ?? {}),
    ...sites
      .filter((s) => s.blueprintId === DOME)
      .map((s) => ({ ...worldPosition(s, engineOrigin), radius: rootRadius })),
  ];
  const lanes: [Point2, Point2][] = [];
  if (roads) {
    const junctions = roadJunctions(roads);
    for (const { site, radius } of junctions.values())
      protectedAreas.push({ ...site, radius: Math.max(ROAD_HALF, radius) });
    for (const edge of roads.edges) {
      const a = junctions.get(edge.from)?.site,
        b = junctions.get(edge.to)?.site;
      if (!a || !b) continue;
      const path = edge.path ?? [a, b];
      for (let i = 1; i < path.length; i++) lanes.push([path[i - 1], path[i]]);
    }
  }
  const clearInfrastructure = (p: Point2, radius: number) =>
    !protectedAreas.some((o) => distance(p, o) < radius + o.radius) &&
    !lanes.some(([a, b]) => nearestOnRoad(p, a, b).distance < radius + ROAD_HALF) &&
    !runs.some((run) => intersectsRun(run.points, run.kind, p, radius));
  const clear = (p: Point2, radius: number) =>
    !obstacles.some((o) => distance(p, o) < radius + o.radius + SPACING) &&
    clearInfrastructure(p, radius);
  return {
    clear,
    clearInfrastructure,
    drive: { ...ground, roads, obstacles, sample: (p: Point2) => height(ground, p) },
  };
}

interface Lead extends QuarryReserve {
  point: Point2;
  center: Point2;
  distance: number;
}

/** Visit the rim first so a truck can dock from outside the future open cut. */
function leads(
  source: ProductionSite,
  origin: WorldPoint,
  reserve: QuarryReserve,
  sites: readonly ProductionSite[],
  state: ProductionState,
  excludedKeys: readonly string[] = []
) {
  const result: Lead[] = [];
  const claimed = new Set(sites.map((s) => quarryReserve(s, state)?.key));
  claimed.add(reserve.key);
  for (const key of excludedKeys) claimed.add(key);
  const add = (center: Point2, stock: QuarryReserve, offset: number, count: number) => {
    if (claimed.has(stock.key) || stock.left < Math.max(1, stock.capacity / 2)) return;
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      const point = {
        x: center.x + offset * Math.cos(angle),
        z: center.z + offset * Math.sin(angle),
      };
      const d = distance(point, origin);
      if (d <= QUARRY_SURVEY_RANGE) result.push({ ...stock, point, center, distance: d });
    }
  };
  if (reserve.oreDepositId) {
    for (const vein of Object.values(state.ore?.deposits ?? {})) {
      if (
        vein.itemId !== reserve.itemId ||
        (vein.frame ?? 'raster') !== 'raster' ||
        distance(vein.center, origin) > QUARRY_SURVEY_RANGE + vein.radius
      )
        continue;
      for (const offset of [12, 18]) add(vein.center, veinReserve(vein), offset, 8);
    }
  } else {
    const width = Math.ceil(QUARRY_SURVEY_RANGE / CELL);
    for (let i = -width; i <= width; i++)
      for (let j = -width; j <= width; j++) {
        const x = Math.floor(origin.x / CELL) + i,
          z = Math.floor(origin.z / CELL) + j;
        if ((!i && !j) || state.excavation?.autoOrdinal[x + ':' + z]) continue;
        const center = { x: (x + 0.5) * CELL, z: (z + 0.5) * CELL, y: 0 };
        const stock = groundDeposit(
          { ...source, globalPosition: center },
          state.groundSpent,
          state.groundCapacity
        );
        add(center, { ...stock, itemId: 'regolith' }, 4.5, 4);
      }
  }
  return result.sort(
    (a, b) =>
      a.distance - b.distance ||
      b.left - a.left ||
      a.point.x - b.point.x ||
      a.point.z - b.point.z ||
      a.key.localeCompare(b.key)
  );
}

function inspect(
  lead: Lead,
  state: ProductionState,
  { clear, drive }: ReturnType<typeof quarryTerrainChecks>
): QuarryCandidate | undefined {
  const { point, center, distance: range, ...stock } = lead;
  if (
    !clear(point, RADIUS) ||
    isExcavatedSector(state.excavation, point.x, point.z, RADIUS + 2.5 + SPACING)
  )
    return;
  const y = drive.sample(point);
  if (y === null) return;
  const position = { ...point, y };
  // The paid placement performs no earthworks. Sample the tracks and the pad perimeter.
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * i) / 4;
    const h = drive.sample({
      x: point.x + RADIUS * Math.cos(angle),
      z: point.z + RADIUS * Math.sin(angle),
    });
    if (h === null || Math.abs(h - y) > TRACK_HEIGHT_TOLERANCE) return;
  }
  // The excavation kernel needs every chunk touched by the brush, even across a seam.
  const cornersLoaded = (radius: number) => {
    for (const dx of [-radius, radius])
      for (const dz of [-radius, radius])
        if (drive.sample({ x: center.x + dx, z: center.z + dz }) === null) return false;
    return true;
  };
  if (stock.oreDepositId) {
    const vein = state.ore?.deposits[stock.oreDepositId];
    if (!vein) return;
    const top = drive.sample(center);
    if (
      top === null ||
      top <= vein.center.y + vein.radius ||
      Math.abs(vein.center.y - y) > ORE_WORK_MAX_RANGE ||
      isExcavatedSector(state.excavation, center.x, center.z, vein.radius) ||
      !clear(center, vein.radius + 1.4) ||
      !cornersLoaded(vein.radius + 1.4)
    )
      return;
    for (const stroke of oreWorkStrokes(position, vein)) {
      if (stroke.phase !== 'access') break;
      if (!clear(stroke.center, stroke.radius) || drive.sample(stroke.center) === null) return;
    }
  } else {
    // The 6×6 pattern uses 1.4 m brushes up to five metres from the cell centre on each axis.
    const reach = Math.hypot(5, 5) + 1.4;
    if (!clear(center, reach) || isExcavatedSector(state.excavation, center.x, center.z, reach))
      return;
    if (!cornersLoaded(6.4)) return;
    for (let dx = -5; dx <= 5; dx += 2)
      for (let dz = -5; dz <= 5; dz += 2)
        if (drive.sample({ x: center.x + dx, z: center.z + dz }) === null) return;
  }
  const radius = distance(point, center);
  const approach = (d: number) => ({
    x: point.x + ((point.x - center.x) * d) / radius,
    z: point.z + ((point.z - center.z) * d) / radius,
  });
  const dock = RADIUS + ROVER_DRIVE.radius + 0.4;
  if (!segmentClear(approach(dock), approach(dock + 3), drive)) return;
  return { ...stock, position, distance: range };
}

function search(
  source: ProductionSite,
  sites: readonly ProductionSite[],
  state: ProductionState,
  navigation: ProductionNavigation,
  options: QuarrySurveyOptions,
  target?: QuarryCandidate
) {
  const reserve = quarryReserve(source, state);
  if (
    !reserve ||
    activeOreFrame() !== 'raster' ||
    (reserve.oreDepositId && (state.ore?.deposits[reserve.key].frame ?? 'raster') !== 'raster')
  )
    return;
  const origin = worldPosition(source, navigation.engineOrigin);
  if (!Number.isFinite(origin.y) || height(navigation.ground, origin) === null) return;
  const checks = quarryTerrainChecks(sites, state, navigation);
  let budget = MAX_ROUTE_CHECKS;
  const candidates = leads(source, origin, reserve, sites, state, options.excludedKeys);
  const start = target ? 0 : (options.cursor ?? 0);
  for (let i = 0; i < candidates.length; i++) {
    const index = (start + i) % candidates.length;
    const lead = candidates[index];
    if (
      target &&
      (target.key !== lead.key ||
        target.itemId !== lead.itemId ||
        target.oreDepositId !== lead.oreDepositId ||
        target.capacity !== lead.capacity ||
        target.left !== lead.left ||
        target.distance !== lead.distance ||
        distance(lead.point, target.position) !== 0)
    )
      continue;
    const candidate = inspect(lead, state, checks);
    // A floating origin can change interpolated heights by a fraction of a millimetre.
    if (!candidate || (target && !(Math.abs(candidate.position.y - target.position.y) < 0.001)))
      continue;
    if (budget-- <= 0) {
      options.onCursor?.(index);
      break;
    }
    if (options.anchor) {
      const dock = { ...candidate.position, radius: RADIUS };
      const obstacles = [...checks.drive.obstacles, { ...dock, id: 'proposed-quarry' }];
      if (planDockRoute(options.anchor, dock, { ...checks.drive, obstacles }).status !== 'ready')
        continue;
    }
    if (!options.canPlace || options.canPlace(candidate.position)) return candidate;
  }
}

export function surveyQuarry(
  source: ProductionSite,
  sites: readonly ProductionSite[],
  state: ProductionState,
  navigation: ProductionNavigation,
  options: QuarrySurveyOptions = {}
): QuarryCandidate | undefined {
  return search(source, sites, state, navigation, options);
}

/** Recheck the exact paid location against the current save and terrain. Never substitute a site. */
export function validateQuarry(
  candidate: QuarryCandidate,
  source: ProductionSite,
  sites: readonly ProductionSite[],
  state: ProductionState,
  navigation: ProductionNavigation,
  options: QuarrySurveyOptions = {}
): string | null {
  return search(source, sites, state, navigation, options, candidate)
    ? null
    : 'Quarry or access changed · load the area, clear the approach and scout again.';
}
