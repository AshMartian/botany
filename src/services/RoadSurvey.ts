import { APRON_LENGTH } from '@/models/building/RoadApron';
import { addRoad, edgeEnds, removeRoad, type RoadDraft } from '@/models/building/RoadLayout';
import {
  MAX_ROAD_GRADE,
  ROAD_HALF,
  roadJunctions,
  roadDegree,
  roadPoint,
  roadLength,
  roadPose,
  roadProjection,
  validRoads,
  type RoadEdge,
  type RoadNetwork,
  type RoadNode,
} from '@/models/building/RoadNetwork';
import type { BuildResourceCost } from '@/models/building/BuildObject';
import type { Obstacle } from './DistrictObstacles';
import { overlaps, volume } from './DistrictRoutes';
import { surveyPiers } from './DistrictSupports';

export type GroundSurvey = (x: number, z: number) => number | undefined;
type Soil = (x: number, z: number) => number;
export type RoadQuote = {
  network: RoadNetwork;
  added: RoadEdge[];
  length: number;
  peakGrade: number;
  cost: BuildResourceCost;
  junctions: number;
  issue?: string;
};
const reserve = (net: RoadNetwork, n: RoadNode) => roadJunctions(net).get(n.id)?.radius ?? 0;

function surveyEdge(net: RoadNetwork, edge: RoadEdge, sample: Soil) {
  const [a, b] = edgeEnds(net, edge),
    length = roadLength(a, b, edge);
  const n = edge.path ? edge.path.length - 1 : 2 * Math.ceil(length / 1.5),
    step = length / n;
  // A level apron meets the roundabout flush, even when ramps rise on both sides.
  const start = Math.ceil(reserve(net, a) / step),
    end = n - Math.ceil(reserve(net, b) / step);
  const run = (end - start) * step;
  const rise = b.y - a.y;
  const available = (MAX_ROAD_GRADE * run - Math.abs(rise)) / 2;
  if (available < -1e-5)
    throw Error('Approach steeper than 22%. Move the junction or lengthen the road.');
  if (edge.lift > available + 1e-5)
    throw Error(
      'Reduce bridge rise to ' +
        (Math.floor(available * 10) / 10).toFixed(1) +
        ' m or extend the approaches.'
    );
  const heights: number[] = [];
  for (let i = 0; i <= n; i++) {
    const { x, z, dx, dz } = roadPose(a, b, edge, i / n);
    let high = -Infinity;
    for (let j = -5; j <= 5; j++) {
      const side = (ROAD_HALF * j) / 5;
      high = Math.max(high, sample(x + side * dz, z - side * dx));
    }
    if (i <= start || i >= end) {
      const apron = i <= start ? a.y : b.y;
      if (high > apron - 0.035)
        throw Error('A bank reaches the shoulder. Move the junction to flatter ground.');
      heights.push(apron);
      continue;
    }
    const t = (i - start) / (end - start);
    // Bridge the hollow. Round the crest of a raised approach without cutting
    // through the rock on the high shoulder.
    const incline = run * MAX_ROAD_GRADE - Math.abs(rise);
    const ramp = Math.min(t, 1 - t) * incline;
    const rounded = Math.min(edge.lift * 0.22, 0.45, Math.max(0, available - edge.lift));
    const diff = ramp - edge.lift;
    const lift =
      Math.abs(diff) >= rounded
        ? Math.min(edge.lift, ramp)
        : edge.lift - (rounded - diff) ** 2 / (4 * rounded);
    heights.push(Math.max(high + 0.105, a.y + rise * t + lift));
  }
  // Each point sets a minimum rise over the surveyed alignment. Interpolate
  // between control stations without making a hump at every sample.
  const stops = [{ at: start, y: a.y }];
  for (const point of edge.waypoints ?? []) {
    const at = Math.round(roadProjection(a, b, edge, point).d / step);
    const prev = stops[stops.length - 1];
    if (at <= prev.at || at >= end) throw Error('Move the waypoint away from the junction.');
    const y = heights[at] + point.rise;
    if (
      point.rise > 0 &&
      (Math.abs(y - a.y) > (at - start) * step * MAX_ROAD_GRADE + 1e-5 ||
        Math.abs(y - b.y) > (end - at) * step * MAX_ROAD_GRADE + 1e-5)
    )
      throw Error('Waypoint too high for a 22% ramp. Lower it or extend the road.');
    stops.push({ at, y });
  }
  stops.push({ at: end, y: b.y });
  if (stops.length > 2)
    for (let k = 1; k < stops.length; k++) {
      const prev = stops[k - 1],
        next = stops[k];
      if (Math.abs(next.y - prev.y) > (next.at - prev.at) * step * MAX_ROAD_GRADE + 1e-5)
        throw Error('Adjust adjacent waypoint heights to keep the grade below 22%.');
      // Ramp the grade in and out at control points. Shorten the
      // transition on steep spans to preserve both height and grade cap.
      const span = (next.at - prev.at) * step;
      const change = next.y - prev.y;
      const blend = Math.max(
        0,
        Math.min(4.5, span * 0.45, span - Math.abs(change) / MAX_ROAD_GRADE)
      );
      for (let i = prev.at; i < next.at; i++) {
        const d = (i - prev.at) * step;
        const station =
          d < blend
            ? (d * d) / (2 * blend)
            : d > span - blend
              ? span - blend - (span - d) ** 2 / (2 * blend)
              : d - blend / 2;
        heights[i] = Math.max(heights[i], prev.y + (change * station) / (span - blend));
      }
    }
  for (let i = start + 1; i < end; i++)
    heights[i] = Math.max(heights[i], heights[i - 1] - step * MAX_ROAD_GRADE);
  for (let i = end - 1; i > start; i--)
    heights[i] = Math.max(heights[i], heights[i + 1] - step * MAX_ROAD_GRADE);
  for (let i = 1; i <= n; i++)
    if (Math.abs(heights[i] - heights[i - 1]) > step * MAX_ROAD_GRADE + 1e-6)
      throw Error('A bank leaves too little approach. Move the road uphill or lengthen it.');
  edge.heights = heights;
}

function pad(net: RoadNetwork, node: RoadNode, sample: Soil) {
  const radius = reserve(net, node);
  let high = sample(node.x, node.z);
  if (radius) {
    // Include the shoulders at the join between straight kerbs and curved pavement.
    const reach = Math.hypot(radius + 0.75, ROAD_HALF);
    for (let i = -Math.ceil(reach); i <= reach; i++)
      for (let j = -Math.ceil(reach); j <= reach; j++) {
        if (Math.hypot(i, j) <= reach + 0.5) high = Math.max(high, sample(node.x + i, node.z + j));
      }
    if (high - sample(node.x, node.z) > 1.3)
      throw Error('Choose flatter ground for this junction.');
  } else {
    const edge = net.edges.find((e) => e.from === node.id || e.to === node.id);
    if (!edge) throw Error('Missing approach.');
    const [a, b] = edgeEnds(net, edge);
    const { dx, dz } = roadPose(a, b, edge, a.id === node.id ? 0 : 1);
    for (let j = -5; j <= 5; j++) {
      const side = (ROAD_HALF * j) / 5;
      high = Math.max(high, sample(node.x + dz * side, node.z - dx * side));
    }
  }
  node.y = high + 0.105;
}

// Separate the road surface and vehicle clearance from the supports. An
// overpass can keep its alignment while the bearings move around a lower lane.
export function roadBarriers(net: RoadNetwork, includePiers = true): Obstacle[] {
  const boxes: Obstacle[] = [];
  for (const edge of net.edges) {
    const [a, b] = edgeEnds(net, edge),
      length = roadLength(a, b, edge),
      yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const ys = edge.heights,
      step = length / (ys.length - 1);
    let lo = ys[0],
      hi = lo,
      first = 0;
    for (let i = 1; i < ys.length; i++) {
      lo = Math.min(lo, ys[i]);
      hi = Math.max(hi, ys[i]);
      if (!edge.path && i < ys.length - 1 && hi - lo < 0.13) continue;
      const p = roadPose(a, b, edge, (i + first) / 2 / (ys.length - 1));
      boxes.push({
        id: 'road:' + edge.id,
        x: p.x,
        z: p.z,
        yaw: Math.atan2(p.dx, p.dz),
        halfX: ROAD_HALF,
        halfZ: (step * (i - first)) / 2,
        bottom: lo - 0.8,
        top: hi + 3.1,
      });
      first = i;
      lo = hi = ys[i];
    }
    for (const node of [a, b]) {
      if (roadDegree(net, node.id) !== 1) continue;
      const start = node.id === a.id;
      const direction = start ? -1 : 1;
      const { dx, dz } = roadPose(a, b, edge, start ? 0 : 1);
      boxes.push({
        id: 'road:' + edge.id,
        x: node.x + (direction * dx * APRON_LENGTH) / 2,
        z: node.z + (direction * dz * APRON_LENGTH) / 2,
        yaw: Math.atan2(dx, dz),
        halfX: ROAD_HALF,
        halfZ: APRON_LENGTH / 2,
        bottom: node.y - 0.8,
        top: node.y + 3.1,
      });
    }
    if (includePiers)
      for (const pier of edge.piers) {
        const p = roadPoint(net, edge, pier.d / length, pier.side);
        boxes.push({
          id: 'pier:' + edge.id,
          x: p.x,
          z: p.z,
          yaw,
          halfX: 1,
          halfZ: 1,
          bottom: pier.ground - 0.3,
          top: p.y,
        });
      }
  }
  for (const n of net.nodes) {
    const r = reserve(net, n);
    if (!r) continue;
    boxes.push({
      id: 'road:' + n.id,
      x: n.x,
      z: n.z,
      yaw: 0,
      halfX: r,
      halfZ: r,
      bottom: n.y - 0.8,
      top: n.y + 3.1,
    });
  }
  return boxes;
}

function neighbours(net: RoadNetwork, id: string) {
  const e = net.edges.find((e) => e.id === id);
  if (!e) return new Set([id]);
  return new Set([e.from, e.to]);
}

function clearDecks(net: RoadNetwork, boxes: Obstacle[], barriers: Obstacle[]) {
  const occupied = barriers.map((b) => ({ id: b.id, box: volume(b) }));
  const peers = new Map<string, Set<string>>();
  const sections = boxes.map((b) => {
    const id = b.id.slice(5);
    if (!peers.has(id)) peers.set(id, neighbours(net, id));
    // Only skip overlaps in the immediate approach to a common node.
    // A winding road can meet the same street again far beyond the junction.
    const joins = net.nodes
      .filter(
        (n) =>
          peers.get(id)?.has(n.id) &&
          Math.hypot(b.x - n.x, b.z - n.z) <= b.halfZ + reserve(net, n) + ROAD_HALF + 1
      )
      .map((n) => n.id);
    return { id, box: volume(b), joins };
  });
  for (let i = 0; i < sections.length; i++) {
    const { id, box } = sections[i];
    for (const obstacle of occupied)
      if (overlaps(box, obstacle.box)) {
        if (obstacle.id.startsWith('resource:'))
          throw Error('Collect the exposed resource first or move the road.');
        if (obstacle.id.startsWith('utility:'))
          throw Error('A utility crosses the deck. Raise the road or reroute the line.');
        if (obstacle.id === '') throw Error('A district passage or shuttle needs more clearance.');
        throw Error('A building blocks a lane. Shift the road or bridge over it.');
      }
    for (let j = 0; j < i; j++) {
      const other = sections[j];
      if (other.id === id || !overlaps(box, other.box)) continue;
      if (other.joins.some((n) => sections[i].joins.includes(n))) continue;
      throw Error('Leave room for both lanes. Raise the overpass or set zero rise for a junction.');
    }
  }
}

function fitEdge(
  net: RoadNetwork,
  e: RoadEdge,
  sample: GroundSurvey,
  barriers: Obstacle[],
  lanes: Obstacle[]
) {
  const [a, b] = edgeEnds(net, e),
    length = roadLength(a, b, e);
  const nearby = lanes.filter((o) => o.id !== 'road:' + e.id);
  return surveyPiers(
    reserve(net, a),
    length - reserve(net, b),
    (d, side) => roadPoint(net, e, d / length, side),
    sample,
    [...barriers, ...nearby],
    [0, 1.4, -1.4, 2.9, -2.9],
    0.8,
    1
  );
}

export function refitRoads(
  net: RoadNetwork,
  sample: GroundSurvey,
  barriers: Obstacle[],
  lanes = roadBarriers(net, false),
  changed?: Set<string>
) {
  const edges: RoadEdge[] = [];
  for (const e of net.edges) {
    if (changed && !changed.has(e.id)) {
      edges.push(e);
      continue;
    }
    const piers = fitEdge(net, e, sample, barriers, lanes);
    if (!piers) throw Error('No clear footing. Move the bridge or shorten its unsupported span.');
    edges.push({ ...e, piers });
  }
  return { nodes: net.nodes, edges };
}

export function quoteRoad(
  old: RoadNetwork,
  draft: RoadDraft | string,
  ground: GroundSurvey,
  barriers: Obstacle[] = []
): RoadQuote {
  const sample: Soil = (x, z) => {
    const y = ground(x, z);
    if (y === undefined || !Number.isFinite(y))
      throw Error('Wait for terrain to load or move closer.');
    return y;
  };
  try {
    const { net, added } =
      typeof draft === 'string' ? { net: removeRoad(old, draft), added: [] } : addRoad(old, draft);
    const changedNodes = new Set<string>();
    let junctions = 0;
    for (const node of net.nodes) {
      const before = roadDegree(old, node.id),
        after = roadDegree(net, node.id);
      if (
        before === after &&
        reserve(old, node) === reserve(net, node) &&
        !(after === 1 && added.some((e) => e.from === node.id || e.to === node.id))
      )
        continue;
      if (before < 3 && after >= 3) junctions++;
      pad(net, node, sample);
      changedNodes.add(node.id);
    }
    const changed = new Set<string>();
    for (const e of net.edges) {
      if (e.heights.length && !changedNodes.has(e.from) && !changedNodes.has(e.to)) continue;
      surveyEdge(net, e, sample);
      changed.add(e.id);
    }
    const lanes = roadBarriers(net, false);
    clearDecks(net, lanes, barriers);
    // New streets beneath an existing flyover move its columns too.
    for (const e of net.edges) {
      if (!e.piers.length || changed.has(e.id)) continue;
      const [a, b] = edgeEnds(net, e);
      const p = roadPoint(net, e, 0.5);
      if (
        ground(p.x, p.z) !== undefined &&
        ground(a.x, a.z) !== undefined &&
        ground(b.x, b.z) !== undefined
      )
        changed.add(e.id);
    }
    const network = refitRoads(net, ground, barriers, lanes, changed);
    if (!validRoads(network)) throw Error('Invalid road geometry.');
    let length = 0,
      peakGrade = 0,
      piers = 0;
    for (const edge of network.edges) {
      if (!added.some((e) => edge.id === e.id)) continue;
      const len = roadLength(...edgeEnds(network, edge), edge);
      length += len;
      piers += edge.piers.length;
      const ys = edge.heights;
      for (let i = 1; i < ys.length; i++)
        peakGrade = Math.max(peakGrade, (Math.abs(ys[i] - ys[i - 1]) * (ys.length - 1)) / len);
    }
    const cost: BuildResourceCost = length
      ? { Concrete: Math.ceil(length / 6) + junctions * 3, Iron: Math.ceil(length / 12) + piers }
      : {};
    const edit =
      typeof draft === 'string' ? undefined : old.edges.find((e) => e.id === draft.editId);
    if (edit) {
      const prior = roadLength(...edgeEnds(old, edit), edit);
      // Reuse the slabs and steel on that stretch only. No material credits.
      cost.Concrete = Math.max(0, cost.Concrete - Math.ceil(prior / 6));
      cost.Iron = Math.max(0, cost.Iron - Math.ceil(prior / 12) - edit.piers.length);
      if (!cost.Concrete) delete cost.Concrete;
      if (!cost.Iron) delete cost.Iron;
    }
    return {
      network,
      added: network.edges.filter((e) => added.some((a) => a.id === e.id)),
      length,
      peakGrade,
      cost,
      junctions,
    };
  } catch (err) {
    return {
      network: old,
      added: [],
      length: 0,
      peakGrade: 0,
      cost: {},
      junctions: 0,
      issue: err instanceof Error ? err.message : 'Road survey failed.',
    };
  }
}
