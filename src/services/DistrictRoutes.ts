import {
  BASEMENT_FLOOR,
  BAY,
  cell,
  floorY,
  portDistance,
  sideFor,
} from '@/models/building/FloorPlan';
import { connects } from '@/models/building/TransitPlan';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { type Ray, Scene, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { SiteLine } from '@/models/building/SitePlan';
import { obstacles, type Obstacle } from './DistrictObstacles';
import { fitSupports } from './DistrictSupports';
import type { Resident } from './Residents';

import { TOWER, FACTORY, ROAD_SIDE, ROAD_RADIUS, point, type Link } from './DistrictProfile';
import type { RoutePlan } from '@/models/building/TransitPlan';
export {
  TOWER,
  FACTORY,
  ROAD_SIDE,
  ROAD_RADIUS,
  point,
  roadPoint,
  type Link,
  type Pier,
} from './DistrictProfile';
export type { RoutePlan } from '@/models/building/TransitPlan';
const DOME = 'mycelium_dome_01';
const LIVING = 'living_dome_01';
export const district = (b: PlacedBuildingData) =>
  [TOWER, FACTORY, DOME, LIVING].includes(b.blueprintId);
type Site = PlacedBuildingData;
type Ground = (x: number, z: number) => number | undefined;

export const lanes = new WeakMap<Scene, Link[]>();

// Intersect the actual rotated wall rather than the placement clearance circle.
function wall(b: Site, heading: number) {
  if (b.blueprintId === LIVING) return 8.05;
  if (b.blueprintId === DOME) return 9.1;
  const angle = heading - rotationYaw(b.rotation);
  const tower = b.blueprintId === TOWER;
  return (
    Math.min(
      (tower ? 4.05 : 6.4) / Math.abs(Math.sin(angle)),
      (tower ? 4.05 : 5.4) / Math.abs(Math.cos(angle))
    ) - 0.12
  );
}
// Snap modular endpoints to the centre of a real panel. Legacy shells keep
// their radial intersections and receive a short transfer lock at the end.
function connection(site: Site, heading: number, level: number) {
  const yaw = rotationYaw(site.rotation);
  const side = site.floorPlan ? sideFor(heading - yaw) : undefined;
  const angle = side === undefined ? heading : yaw + (side * Math.PI) / 2;
  const r =
    site.floorPlan && side !== undefined
      ? portDistance(level === -1 ? BASEMENT_FLOOR : site.floorPlan.floors[level], side)
      : wall(site, heading);
  return {
    side,
    angle,
    x: site.position.x + Math.sin(angle) * r,
    z: site.position.z + Math.cos(angle) * r,
  };
}

export const BORE_RADIUS = 2.05;
const WALK_GRADE = 0.24;
const ROAD_GRADE = 0.16;
const DOOR_GAP = 5;
const REACH = 48;
const NO_HEIGHT = 'Wait for the terrain along this route to load.';

type Preview = { link?: Link; error?: string };

function inRange(lift: number, limit: number) {
  return Number.isFinite(lift) && lift >= 0 && lift <= limit;
}

function canDock(site: Site, level: number) {
  return Number.isInteger(level) && level >= 0 && level < (site.floorPlan?.floors.length ?? 2);
}

function span(a: Site, b: Site, plan: RoutePlan): Preview {
  const { levelA, levelB, kind, rise, roadLift } = plan;
  if (kind !== 'tube' && kind !== 'bridge') return { error: 'Choose a tube or a skybridge.' };
  if (!inRange(rise, 6) || !inRange(roadLift, 10))
    return { error: 'Set span rise to 0–6 m and road lift to 0–10 m.' };
  if (levelA === -1 || levelB === -1) {
    const tower = (site: Site) => site.blueprintId === TOWER && site.floorPlan;
    if (!(tower(a) && tower(b) && levelA === -1 && levelB === -1 && kind === 'tube'))
      return { error: 'Connect B1 to B1 with a tube between two modular towers.' };
    if (rise || roadLift)
      return { error: 'B1 needs a straight bore. Set rise and road lift to zero.' };
  } else if (!canDock(a, levelA) || !canDock(b, levelB)) {
    return { error: 'Select an existing storey at each end.' };
  }

  const dx = b.position.x - a.position.x,
    dz = b.position.z - a.position.z;
  if (Math.hypot(dx, dz) > REACH) return { error: 'Choose stations within 48 m of each other.' };
  const heading = Math.atan2(dx, dz);
  const from = connection(a, heading, levelA),
    to = connection(b, heading + Math.PI, levelB);
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  const yaw = Math.atan2(to.x - from.x, to.z - from.z);
  if (length < DOOR_GAP) return { error: 'Leave at least 5 m between station doors.' };
  if (
    Math.cos(yaw - from.angle) < (a.floorPlan ? 0.7 : 0.45) ||
    Math.cos(yaw - to.angle) > (b.floorPlan ? -0.7 : -0.45)
  )
    return { error: 'Choose doors facing one another more directly.' };
  const start = new Vector3(from.x, a.position.y + floorY(levelA), from.z);
  const slope = (b.position.y + floorY(levelB) - start.y) / length;
  if (!Number.isFinite(slope) || Math.abs(slope) > WALK_GRADE)
    return {
      error:
        levelA === -1
          ? 'B1 grade exceeds 24%. Choose towers at similar heights.'
          : 'Grade exceeds 24%. Raise the downhill door or lower the uphill door.',
    };
  return {
    link: {
      a,
      b,
      start,
      length,
      yaw,
      kind,
      levelA,
      levelB,
      sideA: from.side,
      sideB: to.side,
      slope,
      road: [],
      powered: false,
    },
  };
}

// The minimum profile above every required height, bounded in both directions.
// A road can climb onto piers. A walkway has two fixed landing elevations.
function grade(values: number[], step: number) {
  for (let i = 1; i < values.length; i++) values[i] = Math.max(values[i], values[i - 1] - step);
  for (let i = values.length - 2; i >= 0; i--)
    values[i] = Math.max(values[i], values[i + 1] - step);
}

// Sample the full swath, including the two edges and the crown. Short stations
// keep a bank on the far side of the tube visible to the planner.
function survey(link: Link, ground: Ground, road: boolean) {
  const { start, length, offset: side, radius: shell } = strip(link, road);
  // At a shared lift two adjacent bores overlap in the chamber. Only the
  // narrower pressure sleeves must be disjoint, but check the entire cut.
  const radius = link.levelA === -1 ? BORE_RADIUS : shell;
  const count = 2 * Math.ceil(length / 1.5);
  const low: number[] = [],
    high: number[] = [];
  const sin = Math.sin(link.yaw),
    cos = Math.cos(link.yaw);
  for (let i = 0; i <= count; i++) {
    const d = start + (i * length) / count;
    let min = Infinity,
      max = -Infinity;
    for (let j = -2; j <= 2; j++) {
      const offset = side + (radius * j) / 2;
      const y = ground(
        link.start.x + sin * d + cos * offset,
        link.start.z + cos * d - sin * offset
      );
      if (y === undefined || !Number.isFinite(y)) return;
      min = Math.min(min, y);
      max = Math.max(max, y);
    }
    low.push(min);
    high.push(max);
  }
  return { low, high };
}

// Many storeys have identical ports. Resample only when the horizontal
// footprint changes. This cache lives for one automatic pair in one rebuild.
type Surveys = Map<string, ReturnType<typeof survey>>;
function walkway(link: Link, ground: Ground, rise: number, cache?: Surveys) {
  const key = cache ? [link.start.x, link.start.z, link.yaw, link.length].join(',') : '';
  const terrain = cache?.has(key) ? cache.get(key) : survey(link, ground, false);
  cache?.set(key, terrain);
  if (!terrain) return NO_HEIGHT;
  const { high, low } = terrain;
  const last = high.length - 1;
  const step = link.length / last;
  const direct = high.map((_, i) => link.start.y + link.slope * step * i);
  if (link.levelA === -1) {
    // The bore is a 2.05 m radius cylinder 1.3 m above the deck.
    // Require 35 cm rock cover and protect the excavation depth limit.
    const radius = BORE_RADIUS * Math.hypot(1, link.slope);
    if (direct.some((y, i) => low[i] - y < radius + 1.3 + 0.35))
      return 'Too little rock cover for B1. Choose another tower or a surface route.';
    if (direct.some((y, i) => high[i] - y + radius - 1.3 > 24))
      return 'B1 exceeds the 24 m excavation limit. Choose another tower or a surface route.';
    link.deck = direct;
    return;
  }

  // Two steady ramps with a rounded crest. Keep the requested rise exact at
  // mid-span, even when the doors are on different floors.
  const target = direct.map((y, i) => {
    const t = Math.abs((2 * i) / last - 1);
    const arch = t >= 0.25 ? (1 - t) / 0.875 : 1 - (t * t) / 0.4375;
    return y + rise * arch;
  });
  if (target.some((y, i) => i && Math.abs(y - target[i - 1]) > WALK_GRADE * step + 1e-7))
    return 'Rise exceeds the 24% grade. Reduce the rise or align the doors.';
  // At street portals the deck meets its sill 8 cm above the foundation.
  // The side rails can be bedded into the ground, the walking surface cannot.
  const clearance = link.levelA === 0 || link.levelB === 0 ? 0.06 : 0.56;
  const deck = target.map((y, i) => Math.max(y, high[i] + clearance));
  grade(deck, WALK_GRADE * step);
  if (deck[0] > direct[0] + 1e-7 || deck[last] > direct[last] + 1e-7)
    return 'Terrain reaches the passage. Select a higher storey or a longer crossing.';
  link.deck = deck;
}

function driveway(link: Link, ground: Ground, lift: number) {
  const surveyRoad = survey(link, ground, true);
  if (!surveyRoad) return NO_HEIGHT;
  const { high } = surveyRoad;
  const end = high.length - 1;
  // Bridge hollows instead of dropping a vehicle down the face of a crater.
  // Keep the higher bank as the approach when the direct grade is too steep.
  const road = high.map(
    (y, i) => Math.max(y, high[0] + (high[end] - high[0]) * (i / end)) + 0.145 + lift
  );
  grade(road, (ROAD_GRADE * strip(link, true).length) / end);
  // A positive moving average preserves the grade bound. Lift by the largest
  // lost crest height so a rounded summit cannot expose rock through the lane.
  const smooth = road.map((y, i) =>
    i === 0 || i === end ? y : (road[i - 1] + 2 * y + road[i + 1]) / 4
  );
  const correction = Math.max(...smooth.map((y, i) => road[i] - y));
  link.road = smooth.map((y) => y + correction);
}

const passageWidth = (line: Link) => (line.kind === 'tube' ? 1.85 : 1.4);

// Sweep a kerb-to-kerb cross section up to the endpoint. The last contact
// with any ground bay is the earliest safe bumper position. A rotated facade
// can project several metres into a road parallel to its offset doorway.
function trimRoad(line: Link, site: Site) {
  const first = site === line.a;
  const x = site.position.x - line.start.x,
    z = site.position.z - line.start.z;
  const along = x * Math.sin(line.yaw) + z * Math.cos(line.yaw);
  const side = x * Math.cos(line.yaw) - z * Math.sin(line.yaw) - ROAD_SIDE;
  const yaw = line.yaw - rotationYaw(site.rotation);
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  let stop = first ? 0 : line.length;
  function contact(d: number, r: number) {
    stop = first ? Math.max(stop, d + r) : Math.min(stop, d - r);
  }
  function box(x: number, z: number, hx: number, hz: number) {
    const d = along + x * sin + z * cos,
      t = side + x * cos - z * sin;
    const reach = hx * Math.abs(sin) + hz * Math.abs(cos);
    let lo = d - reach,
      hi = d + reach;
    // Intersect the interval with the two wall normals of the rotated bay.
    for (const [dot, lateral, extent] of [
      [sin, cos, hx],
      [cos, -sin, hz],
    ]) {
      const half = extent + Math.abs(lateral) * ROAD_RADIUS;
      if (Math.abs(dot) < 1e-8) {
        if (Math.abs(lateral * t) > half) return;
        continue;
      }
      const center = d + (t * lateral) / dot;
      const radius = half / Math.abs(dot);
      lo = Math.max(lo, center - radius);
      hi = Math.min(hi, center + radius);
      if (lo > hi) return;
    }
    contact((lo + hi) / 2, (hi - lo) / 2);
  }
  if (site.floorPlan) {
    [...site.floorPlan.floors[0]].forEach((room, i) => {
      if (room === '.') return;
      const { x, z } = cell(i);
      box(x, z, BAY / 2, BAY / 2);
    });
  } else if (site.blueprintId === DOME || site.blueprintId === LIVING) {
    const r = wall(site, line.yaw);
    const gap = Math.max(0, Math.abs(side) - ROAD_RADIUS);
    if (gap < r) contact(along, Math.sqrt(r * r - gap * gap));
  } else {
    const tower = site.blueprintId === TOWER;
    box(0, 0, tower ? 3.93 : 6.28, tower ? 3.93 : 5.28);
  }
  return stop;
}

function strip(line: Link, road: boolean) {
  const start = road ? (line.roadStart ?? 0) : 0;
  const end = road ? (line.roadEnd ?? line.length) : line.length;
  return {
    start,
    end,
    length: end - start,
    radius: road ? ROAD_RADIUS : passageWidth(line),
    offset: road ? ROAD_SIDE : 0,
  };
}

// Check the actual bays in front of the landing. A smaller upper storey
// cannot project its sill through the occupied roof of a lower wing.
function clipsWing(line: Link, site: Site, side: number | undefined, level: number) {
  if (!site.floorPlan || side === undefined || level < 0) return false;
  const floors = site.floorPlan.floors;
  const layer = floors[Math.max(0, level - 1)];
  const wall = portDistance(floors[level], side);
  const yaw = line.yaw - rotationYaw(site.rotation);
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  const half = (BAY / 2) * (Math.abs(sin) + Math.abs(cos));
  const axis = wall * Math.sin((side * Math.PI) / 2 - yaw);
  return [...layer].some((room, i) => {
    if (room === '.') return false;
    const { x, z } = cell(i);
    if ([z, x, -z, -x][side] < wall) return false;
    const transverse = x * cos - z * sin - axis;
    return Math.abs(transverse) < half + passageWidth(line);
  });
}

// A straight segment sweeps a parallelepiped. The third half-edge follows
// the longitudinal grade, so heights are compared only where the strips
// actually overlap. A ramp can enter below a roof and still clear it at the
// crossing. Using the whole route's min/max heights would reject this.
export function volume(box: Obstacle, rise = 0) {
  const c = Math.cos(box.yaw),
    s = Math.sin(box.yaw);
  const { halfX: x, halfZ: z, top, bottom } = box;
  const h = (top - bottom) / 2;
  return {
    center: new Vector3(box.x, (top + bottom) / 2, box.z),
    bounds: new Vector3(
      Math.abs(x * c) + Math.abs(z * s),
      h + Math.abs(rise),
      Math.abs(x * s) + Math.abs(z * c)
    ),
    edges: [new Vector3(x * c, 0, -x * s), new Vector3(0, h, 0), new Vector3(z * s, rise, z * c)],
  };
}
type Volume = ReturnType<typeof volume>;

export function overlaps(a: Volume, b: Volume, footprintOnly = false) {
  const dx = a.center.x - b.center.x,
    dy = a.center.y - b.center.y,
    dz = a.center.z - b.center.z;
  if (
    Math.abs(dx) >= a.bounds.x + b.bounds.x ||
    Math.abs(dz) >= a.bounds.z + b.bounds.z ||
    (!footprintOnly && Math.abs(dy) >= a.bounds.y + b.bounds.y)
  )
    return false;
  // Separating axes for two solids include face normals and cross-products
  // between edges. When checking excavation beneath a footing, only the
  // horizontal axes count: its supports must not be undermined.
  const edges = [...a.edges, ...b.edges];
  const axis = new Vector3();
  for (let i = 0; i < edges.length; i++)
    for (let j = 0; j < i; j++) {
      Vector3.CrossToRef(edges[i], edges[j], axis);
      if ((footprintOnly && axis.y !== 0) || axis.lengthSquared() < 1e-14) continue;
      const distance = Math.abs(dx * axis.x + dy * axis.y + dz * axis.z);
      let reach = 0;
      for (const edge of edges) reach += Math.abs(Vector3.Dot(edge, axis));
      if (distance >= reach - 1e-8) return false;
    }
  return true;
}

function segments(line: Link, road = false) {
  const values = road ? line.road : line.deck;
  const pieces: Volume[] = [];
  if (!values?.length) return pieces;
  const lane = strip(line, road);
  const step = lane.length / (values.length - 1);
  // Reserve the train's swept headroom, including suspension and pitch,
  // and the full outer hoops or upper rail on the walking corridor.
  const above = road ? 2.42 : line.kind === 'tube' ? 3.2 : 2.75;
  const below = road ? 0.72 : 0.56;
  let begin = 0;
  for (let i = 1; i < values.length; i++) {
    if (i + 1 < values.length && Math.abs(values[i + 1] - 2 * values[i] + values[i - 1]) < 1e-8)
      continue;
    const p = point(line, lane.start + (step * (i + begin)) / 2, lane.offset);
    const y = (values[begin] + values[i]) / 2;
    pieces.push(
      volume(
        {
          id: '',
          x: p.x,
          z: p.z,
          yaw: line.yaw,
          halfX: lane.radius,
          halfZ: (step * (i - begin)) / 2,
          bottom: y - below,
          top: y + above,
        },
        (values[i] - values[begin]) / 2
      )
    );
    begin = i;
  }
  return pieces;
}

type Network = {
  sites: Site[];
  ground: Ground;
  barriers: Obstacle[];
  structures: { id: string; box: Volume }[];
  paths: { buried: boolean; box: Volume }[];
  assigned: Link[];
};

function conflict(network: Network, line: Link, pieces: Volume[]) {
  const buried = line.levelA === -1;
  for (const piece of pieces) {
    for (const { id, box } of network.structures) {
      if (id === line.a.id || id === line.b.id) continue;
      if (buried && id.startsWith('road:')) continue;
      if (id.startsWith('road:') && overlaps(piece, box))
        return 'Leave clearance above the freight road or choose a different height.';
      if (overlaps(piece, box, buried && !id.startsWith('utility:')))
        return buried
          ? 'B1 would undermine a building. Choose another tower.'
          : 'A building or utility blocks the passage. Choose a higher storey.';
    }
    for (const path of network.paths) {
      if (path.buried === buried && overlaps(piece, path.box, buried))
        return 'Another route crosses at this height. Choose a different storey.';
    }
  }
}

function occupied(link: Link, id: string, side?: number, level?: number) {
  if (side === undefined) return false;
  return (
    (link.a.id === id && link.sideA === side && (level === undefined || link.levelA === level)) ||
    (link.b.id === id && link.sideB === side && (level === undefined || link.levelB === level))
  );
}

function evaluate(network: Network, a: Site, b: Site, plan: RoutePlan, surveys?: Surveys): Preview {
  const result = span(a, b, plan);
  const line = result.link;
  if (!line) return result;
  const { assigned, barriers, ground } = network;
  // Auto-routing reserves the whole bearing. Explicit decks may stack at
  // distinct doors when their complete envelopes clear each other.
  if (
    assigned.some(
      (existing) =>
        occupied(existing, a.id, line.sideA, surveys ? undefined : line.levelA) ||
        occupied(existing, b.id, line.sideB, surveys ? undefined : line.levelB)
    )
  )
    return { error: 'That doorway is occupied. Choose a different storey.' };
  const lastExit = (site: Site, level: number) =>
    level === 0 &&
    site.floorPlan &&
    assigned.filter(
      (link) =>
        (link.a.id === site.id && link.levelA === 0) || (link.b.id === site.id && link.levelB === 0)
    ).length >= 3;
  if (lastExit(a, plan.levelA) || lastExit(b, plan.levelB))
    return { error: 'Keep one street entrance free. Choose another storey.' };
  if (clipsWing(line, a, line.sideA, plan.levelA) || clipsWing(line, b, line.sideB, plan.levelB))
    return { error: 'A lower wing blocks this passage. Choose a clear wall.' };
  const error = walkway(line, ground, plan.rise, surveys);
  if (error) return { error };
  const deck = segments(line);
  const issue = conflict(network, line, deck);
  if (issue) return { error: issue };
  const buried = plan.levelA === -1;
  let road: Volume[] = [];
  if (!buried) {
    line.roadStart = trimRoad(line, a);
    line.roadEnd = trimRoad(line, b);
    const failure =
      line.roadEnd - line.roadStart < DOOR_GAP
        ? 'Leave 5 m of roadway between the walls.'
        : driveway(line, ground, plan.roadLift);
    if (failure && plan.roadLift) return { error: failure };
    road = segments(line, true);
    if (conflict(network, line, road)) {
      if (plan.roadLift)
        return {
          error:
            'The road or its shuttle is obstructed. Change the lift or use zero for an optional road.',
        };
      line.road = [];
      road = [];
    }
    if (!fitSupports(line, assigned, ground, barriers)) {
      const error = 'No safe footing between obstacles. Choose a clearer crossing.';
      if (plan.roadLift || !line.road.length) return { error };
      line.road = [];
      road = [];
      if (!fitSupports(line, assigned, ground, barriers)) return { error };
    }
  }
  for (const box of [...deck, ...road]) network.paths.push({ box, buried });
  assigned.push(line);
  return result;
}

function manual(network: Network, plan: RoutePlan): Preview {
  const a = network.sites.find((s) => s.id === plan?.from && district(s));
  const b = network.sites.find((s) => s.id === plan?.to && district(s));
  if (!a || !b || a === b) return { error: 'Select two different district stations.' };
  return evaluate(network, a, b, plan);
}

function reserved(
  sites: Site[],
  ground: Ground,
  plans: RoutePlan[],
  utilities: SiteLine[],
  roads: Obstacle[],
  expanded?: (id: string) => boolean | number
) {
  const barriers = obstacles(sites, utilities, ground, expanded);
  barriers.push(...roads);
  const network: Network = {
    sites,
    ground,
    barriers,
    structures: barriers.map((b) => ({ id: b.id, box: volume(b) })),
    paths: [],
    assigned: [],
  };
  for (const plan of plans) {
    if (!plan || network.assigned.some((l) => connects(plan, l.a.id, l.b.id))) continue;
    manual(network, plan);
  }
  return network;
}

/** Preview a manual route. A new plan replaces either orientation of the same pair. */
export function planRoute(
  sites: Site[],
  ground: Ground,
  plan: RoutePlan,
  plans: RoutePlan[] = [],
  utilities: SiteLine[] = [],
  roads: Obstacle[] = [],
  expanded?: (id: string) => boolean | number
): Preview {
  const rest = plans.filter((p) => p && !connects(p, plan.from, plan.to));
  return manual(reserved(sites, ground, rest, utilities, roads, expanded), plan);
}

function levels(s: Site) {
  return s.floorPlan ? s.floorPlan.floors.map((_, i) => i) : [1];
}

function automatic(a: Site, b: Site) {
  // Balance height before adding storeys. Prefer the established transit
  // floor on level sites and avoid a street portal unless the hill needs it.
  const penalty = (i: number) => Math.abs(i - 1) * 1.2 + (i === 0 ? 2 : 0);
  const kind: RoutePlan['kind'] =
    a.floorPlan?.link === 'tube' || b.floorPlan?.link === 'tube' ? 'tube' : 'bridge';
  const plans = levels(a).flatMap((levelA) =>
    levels(b).map((levelB) => ({
      from: a.id,
      to: b.id,
      levelA,
      levelB,
      kind,
      rise: 0,
      roadLift: 0,
      cost:
        Math.abs(a.position.y + floorY(levelA) - b.position.y - floorY(levelB)) +
        penalty(levelA) +
        penalty(levelB),
    }))
  );
  return plans.sort((p, q) => p.cost - q.cost);
}

// Keep every commissioned link, even when it closes a loop. Then add a
// shortest-first forest, with a stable tie-break across save restoration.
export function districtRoutes(
  sites: Site[],
  ground: Ground,
  plans: RoutePlan[] = [],
  utilities: SiteLine[] = [],
  roads: Obstacle[] = [],
  expanded?: (id: string) => boolean | number
) {
  const nodes = sites.filter(district).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const network = reserved(sites, ground, plans, utilities, roads, expanded);
  const result = network.assigned;
  const component = new Map(nodes.map((n) => [n.id, n.id]));
  function merge(a: Site, b: Site) {
    const left = component.get(a.id),
      right = component.get(b.id);
    if (left === undefined || left === right) return;
    for (const [id, c] of component) if (c === right) component.set(id, left);
  }
  result.forEach((link) => merge(link.a, link.b));
  const candidates: { a: Site; b: Site; length: number }[] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i],
        b = nodes[j];
      const dx = b.position.x - a.position.x,
        dz = b.position.z - a.position.z;
      if (Math.hypot(dx, dz) > REACH || plans.some((p) => p && connects(p, a.id, b.id))) continue;
      const heading = Math.atan2(dx, dz);
      const from = connection(a, heading, 1),
        to = connection(b, heading + Math.PI, 1);
      candidates.push({ a, b, length: Math.hypot(to.x - from.x, to.z - from.z) });
    }
  }
  for (const { a, b } of candidates.sort((p, q) => p.length - q.length)) {
    if (component.get(a.id) === component.get(b.id)) continue;
    const surveys: Surveys = new Map();
    for (const plan of automatic(a, b)) {
      const { link } = evaluate(network, a, b, plan, surveys);
      if (!link) continue;
      merge(a, b);
      break;
    }
  }
  return result;
}

// A bidirectional car accelerates from rest, coasts and brakes, then dwells.
// Short runs use a triangular velocity profile and never reach cruise speed.
export function shuttleOffset(time: number, length: number, a?: Site, b?: Site) {
  // Half the car is 1.67 m. Leave room for the bumper and the bowed ribs
  // at the foot of a dome. Even the shortest link retains a positive run.
  const clearance = (station?: Site) =>
    Math.min(
      station?.blueprintId === DOME || station?.blueprintId === LIVING ? 2.85 : 2.28,
      length * 0.47
    );
  const start = clearance(a),
    distance = length - start - clearance(b);
  const acceleration = 3.2;
  const ramp = Math.min(4.1 / acceleration, Math.sqrt(distance / acceleration));
  const speed = acceleration * ramp;
  const travel = distance / speed + ramp;
  const half = travel + 1.2;
  const phase = time % (2 * half);
  const t = Math.min(phase % half, travel);
  const d =
    t < ramp
      ? 0.5 * acceleration * t * t
      : t > travel - ramp
        ? distance - 0.5 * acceleration * (travel - t) ** 2
        : speed * (t - 0.5 * ramp);
  return start + (phase < half ? d : distance - d);
}

// The carriages are thin instances without individual picking meshes. Test
// the shoulder boom against each nearby cabin in the track's coordinate frame.
export function shuttleObstruction(scene: Scene, ray: Ray) {
  const lines = lanes.get(toRaw(scene));
  let reach = Infinity;
  if (!lines) return reach;
  for (const line of lines) {
    const car = line.shuttle;
    if (!line.powered || !car || Vector3.DistanceSquared(ray.origin, car) > (ray.length + 3) ** 2)
      continue;
    const x = ray.origin.x - car.x,
      z = ray.origin.z - car.z;
    const c = Math.cos(line.yaw),
      s = Math.sin(line.yaw),
      d = ray.direction;
    let entry = 0,
      exit = ray.length;
    const slab = (distance: number, velocity: number, extent: number) => {
      if (Math.abs(velocity) < 1e-6) return Math.abs(distance) <= extent;
      const a = (-extent - distance) / velocity,
        b = (extent - distance) / velocity;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      return exit >= entry;
    };
    if (
      slab(c * x - s * z, c * d.x - s * d.z, 1.12) &&
      slab(s * x + c * z, s * d.x + c * d.z, 1.96) &&
      slab(ray.origin.y - car.y - 1.1, d.y, 1.26)
    )
      reach = Math.min(entry, reach);
  }
  return reach;
}

// Triangular wave with dwell at each end. The walker never passes through an end wall.
export function trip(time: number, length: number, speed: number, dwell = 0.75) {
  const duration = length / speed;
  const half = duration + dwell;
  const t = time % (2 * half);
  const forward = t < half;
  const progress = Math.min(1, (t % half) / duration);
  return {
    d: length * (forward ? progress : 1 - progress),
    forward,
    speed: progress === 1 ? 0 : speed,
  };
}
export function commute(scene: Scene, person: Resident, time: number) {
  const routes = lanes
    .get(toRaw(scene))
    ?.filter((l) => l.powered && (l.a.id === person.home || l.b.id === person.home));
  if (!routes?.length) return;
  const line = routes[person.bed % routes.length];
  // Stagger eight possible berths on a shared pair of towers.
  // Walk through the fungal portal to the observation lip.
  const start = line.a.floorPlan || line.a.blueprintId === LIVING ? -1.35 : 0.8;
  const end = line.length + (line.b.floorPlan || line.b.blueprintId === LIVING ? 1.35 : -0.8);
  const span = end - start;
  const phase = (person.bed * 2 + Number(person.home === line.b.id)) / 8;
  const period = 2 * (span / 1.22 + 0.75);
  const { d, forward, speed } = trip(time + phase * period, span, 1.22);
  const side = (forward ? 1 : -1) * 0.42 * Math.min(1, d, span - d);
  const p = point(line, start + d, side);
  return { x: p.x, y: p.y, z: p.z, facing: line.yaw + (forward ? 0 : Math.PI), speed };
}
