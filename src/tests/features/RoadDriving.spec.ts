import { expect, it } from 'vitest';
import { quoteRoad } from '@/services/RoadSurvey';
import {
  advanceRoverVisual,
  createRoverVisual,
  type RoverVisualMotion,
} from '@/services/RoverVisualMotion';
import {
  LANE_OFFSET,
  roadLength,
  roadProjection,
  roadHeight,
  type RoadNetwork,
} from '@/models/building/RoadNetwork';
import {
  planDockRoute,
  segmentClear,
  ROVER_DRIVE,
  type GroundEnvironment,
} from '@/models/machines/GroundNavigation';
import { roadSurface } from '@/models/machines/RoadDriving';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import { validGroundMotionDynamics, headingDelta } from '@/models/machines/HaulJob';

const node = (id: string, x: number, z: number) => ({ id, x, y: 0.1, z });
const edge = (from: string, to: string, heights = [0.1, 0.1]) => ({
  id: from + to,
  from,
  to,
  lift: 0,
  heights,
  piers: [],
});
const bridge: RoadNetwork = {
  nodes: [node('w', -24, 0), node('e', 24, 0)],
  edges: [{ ...edge('w', 'e', [0.1, 2.3, 4.5, 2.3, 0.1]), lift: 4.4 }],
};
const ring: RoadNetwork = {
  nodes: [...bridge.nodes, node('c', 0, 0), node('n', 0, 24)],
  edges: [edge('w', 'c'), edge('c', 'e'), edge('c', 'n')],
};
const flat = () => 0;
const ravine = ({ x }: { x: number }) => (Math.abs(x) < 12 ? -7 : 0);
const facility = (id: string, x: number, z: number, hauler = false): ProductionSite => ({
  id,
  blueprintId: hauler ? 'hauler_01' : 'storage_depot_01',
  position: { x, y: 0, z },
});
const sites = [
  facility('west', -35, 0),
  facility('east', 35, 0),
  facility('A', -30, -2.1, true),
  facility('B', 30, 2.1, true),
];
function logistics(roads: RoadNetwork) {
  const state = newProduction();
  state.roads = roads;
  const base = { batches: 0, progress: 0 };
  state.units.west = { ...base, stock: { iron: 4 } };
  state.units.east = { ...base, stock: { regolith: 4 } };
  state.units.A = { ...base, stock: {}, sourceId: 'west', destinationId: 'east', itemId: 'iron' };
  state.units.B = {
    ...base,
    stock: {},
    sourceId: 'east',
    destinationId: 'west',
    itemId: 'regolith',
  };
  return state;
}
function run(roads: RoadNetwork, sample: GroundEnvironment['sample'], fleet = sites) {
  let state = logistics(roads);
  const logs = [];
  const previews = new Map<string, RoverVisualMotion>();
  let peakVelocity = 0,
    maxFrameSpeed = 0,
    maxFrameTurn = 0,
    peakYaw = 0,
    peakError = 0,
    peakAccel = 0,
    peakBrake = 0;
  for (let tick = 0; tick < 160; tick++) {
    advanceProduction(
      state,
      fleet,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample, obstacles: [] } }
    );
    const pair = ['A', 'B'].map((id) => {
      const unit = state.units[id],
        motion = unit.motion;
      if (!motion) throw Error('Rover motion missing');
      expect(validGroundMotionDynamics(motion)).toBe(true);
      const preview = previews.get(id) ?? createRoverVisual(motion);
      previews.set(id, preview);
      for (let frame = 0; frame < 60; frame++) {
        const { x, z } = preview.world;
        const yaw = preview.heading;
        advanceRoverVisual(preview, motion, 1 / 60);
        maxFrameSpeed = Math.max(
          maxFrameSpeed,
          60 * Math.hypot(preview.world.x - x, preview.world.z - z)
        );
        maxFrameTurn = Math.max(maxFrameTurn, 60 * Math.abs(headingDelta(yaw, preview.heading)));
      }
      expect(preview.resyncCount).toBe(0);
      expect(preview.world.x).toBeCloseTo(motion.position.x, 5);
      expect(preview.world.z).toBeCloseTo(motion.position.z, 5);
      for (const [i, pt] of (motion.stepTrace?.points ?? []).entries()) {
        if (!i) continue;
        const prev = motion.stepTrace?.points[i - 1];
        if (!prev) continue;
        const dt = pt.time - prev.time;
        peakAccel = Math.max(peakAccel, (pt.speed - prev.speed) / dt);
        peakBrake = Math.max(peakBrake, (prev.speed - pt.speed) / dt);
        peakVelocity = Math.max(peakVelocity, pt.speed);
        peakYaw = Math.max(peakYaw, Math.abs(pt.angularVelocity - prev.angularVelocity) / dt);
        if (pt.speed > 0.15) {
          const desired = Math.atan2(
            prev.position.x - pt.position.x,
            prev.position.z - pt.position.z
          );
          const err = Math.abs(headingDelta(pt.heading, desired));
          peakError = Math.max(peakError, err);
        }
      }
      return {
        ...motion.position,
        status: unit.status,
        cargo: unit.cargo?.itemId,
        odo: motion.odometer,
        speed: motion.speed,
      };
    });
    logs.push(pair);
    if (tick === 20 || tick === 30) state = restoreProduction(JSON.parse(JSON.stringify(state)));

    if (state.hauled === 8 && tick > 100) break;
  }
  expect(peakVelocity).toBeLessThanOrEqual(ROVER_DRIVE.speed);
  expect(maxFrameSpeed).toBeLessThanOrEqual(ROVER_DRIVE.speed + 1e-5);
  expect(maxFrameTurn).toBeLessThanOrEqual(ROVER_DRIVE.maxAngularSpeed + 1e-5);
  expect(peakYaw).toBeLessThanOrEqual(ROVER_DRIVE.angularAcceleration + 1e-6);
  expect(peakAccel).toBeLessThanOrEqual(ROVER_DRIVE.acceleration + 1e-6);
  expect(peakBrake).toBeLessThanOrEqual(ROVER_DRIVE.braking + 1e-6);
  expect(peakError).toBeLessThan(0.125);
  return { logs, state };
}
it('delivers both loads across a ravine on separate lanes', () => {
  const { logs, state } = run(bridge, ravine);
  expect(state.hauled).toBe(8);
  expect(state.units.west.stock.regolith).toBe(4);
  expect(state.units.east.stock.iron).toBe(4);
  expect(logs.some(([a, b]) => a.cargo && b.cargo && Math.abs(a.x) < 5 && Math.abs(b.x) < 5)).toBe(
    true
  );
  for (const [a, b] of logs) {
    for (const p of [a, b])
      if (Math.abs(p.x) < 18) {
        expect(Math.abs(p.z)).toBeCloseTo(LANE_OFFSET);
        expect(p.y).toBeCloseTo(0.1 + 4.4 * (1 - Math.abs(p.x) / 24));
      }
    expect(Math.hypot(a.z - b.z, a.x - b.x)).toBeGreaterThan(ROVER_DRIVE.radius * 2);
  }
});
it('blends both terminal aprons to a 6% cross slope without skipping the low lane', () => {
  const ground = (p: { z: number }) => 0.06 * p.z;
  const q = quoteRoad(
    { nodes: [], edges: [] },
    { id: 'cross', a: { x: -24, z: 0 }, b: { x: 24, z: 0 }, lift: 3 },
    (_, z) => ground({ z })
  );
  expect(q.issue).toBeUndefined();
  const { logs, state } = run(q.network, ground);
  expect(state.hauled).toBe(8);
  for (const sign of [-1, 1]) {
    const p = { x: 25 * sign, z: LANE_OFFSET * sign };
    expect(roadSurface(q.network, p, ground(p), ground)).toBeCloseTo(
      (q.network.nodes[0].y + ground(p) + 0.025) / 2
    );
    expect(logs.flat().some((p) => p.cargo && Math.abs(p.x) < 5 && p.y > 3 && p.z * sign > 2)).toBe(
      true
    );
  }
});
it('tracks both sides of a tight ninety-degree junction with no pivot in the bend', () => {
  const first = quoteRoad(
    { nodes: [], edges: [] },
    { id: 'in', a: { x: -24, z: 0 }, b: { x: 0, z: 0 }, lift: 0 },
    flat
  );
  const second = quoteRoad(
    first.network,
    { id: 'out', a: { x: 0, z: 0 }, b: { x: 0, z: 24 }, lift: 0 },
    flat
  );
  expect(second.issue).toBeUndefined();
  const { logs, state } = run(second.network, flat, [
    sites[0],
    facility('east', 0, 35),
    sites[2],
    facility('B', -2.1, 30, true),
  ]);
  expect(state.hauled).toBe(8);
  for (const [i, r] of [
    [0, 7.1],
    [1, 2.9],
  ]) {
    const corner = logs.map((pair) => pair[i]).filter((p) => p.cargo && p.x > -5 && p.z < 5);
    expect(corner.length).toBeGreaterThan(1);
    for (const p of corner) {
      expect(Math.hypot(p.x + 5, p.z - 5)).toBeCloseTo(r, 1);
      expect(p.speed).toBeGreaterThan(1);
    }
  }
});
it('yields before a roundabout and reaches both docks', () => {
  const { logs, state } = run(ring, flat);
  expect(state.hauled).toBe(8);
  expect(logs.flat().some((p) => p.status?.includes('Yielding'))).toBe(true);
  for (const [a, b] of logs) {
    for (const p of [a, b]) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(6.2);
    expect(Math.hypot(a.z - b.z, a.x - b.x)).toBeGreaterThan(ROVER_DRIVE.radius * 2);
  }
});
it('retains the lane and cargo when the world streams out mid-circle', () => {
  let state = logistics(ring);
  const tick = (eastLimit = Infinity) =>
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      {
        engineOrigin: { x: 0, z: 0 },
        ground: {
          loaded: (p) => p.x < eastLimit,
          sample: (p) => (p.x < eastLimit ? 0 : null),
          obstacles: [],
        },
      }
    );
  for (let i = 0; i < 65; i++) {
    tick();
    const p = state.units.A.motion?.position;
    if (p && Math.hypot(p.x, p.z) < 6.6) break;
  }
  const a = state.units.A.motion;
  if (!a) throw Error('Missing rover');
  expect(Math.hypot(a.position.x, a.position.z)).toBeLessThan(6.6);
  const before = { ...a.position };
  tick(-Infinity);
  expect(state.units.A.status).toContain('unloaded');
  expect(state.units.A.cargo?.quantity).toBe(4);
  expect(a.position).toEqual(before);
  expect(a.path[a.waypoint]?.lane).toBe(true);
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  // The east terminal is still outside the loaded area. Finish the turn,
  // then stop on the last available slab and retain the same lane.
  for (let i = 0; i < 36; i++) tick(22);
  expect(state.units.A.status).toContain('unloaded');
  expect(state.units.A.motion?.position.x).toBeGreaterThan(19);
  expect(state.units.A.motion?.position.x).toBeLessThan(22);
  expect(state.units.A.motion?.speed).toBe(0);
  for (let i = 0; i < 100; i++) tick();
  expect(state.hauled).toBe(8);
});
it('stops under mechanical braking on the bridge deck and resumes from a save', () => {
  let state = logistics(bridge);
  const tick = (powered: boolean) =>
    advanceProduction(
      state,
      sites,
      () => (powered ? 1 : 0),
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: ravine, obstacles: [] } }
    );
  for (let i = 0; i < 45; i++) {
    tick(true);
    if (Math.abs(state.units.A.motion?.position.x ?? Infinity) < 8) break;
  }
  const a = state.units.A.motion;
  if (!a) throw Error('Missing rover');
  expect(a.speed).toBe(ROVER_DRIVE.speed);
  const distance = a.odometer;
  for (let i = 0; i < 5; i++) tick(false);
  expect(a.speed).toBe(0);
  expect(a.odometer - distance).toBeCloseTo(ROVER_DRIVE.speed ** 2 / (2 * ROVER_DRIVE.braking));
  expect(a.position.y).toBeCloseTo(0.1 + 4.4 * (1 - Math.abs(a.position.x) / 24));
  expect(a.path[a.waypoint]?.lane).toBe(true);
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  for (let i = 0; i < 95; i++) tick(true);
  expect(state.hauled).toBe(8);
});

it('can serve a factory along a roadside and takes the correct exit on a three-arm circle', () => {
  const starts = [
    { x: -30, y: 0, z: 1 },
    { x: 30, y: 0, z: -1 },
    { x: 0, y: 0, z: 29 },
  ];
  for (const [i, p] of starts.entries())
    for (const [j, q] of starts.entries()) {
      if (i === j) continue;
      const trip = planDockRoute(
        p,
        { ...q, radius: 2 },
        { roads: ring, obstacles: [], sample: flat }
      );
      expect(trip.points.some((p) => p.lane && Math.hypot(p.x, p.z) < 6.6)).toBe(true);
    }
  const sideways = planDockRoute(
    { x: -14, y: 0, z: -8 },
    { x: 15, z: 9, radius: 2 },
    { roads: { ...bridge, edges: [edge('w', 'e')] }, obstacles: [], sample: flat }
  );
  expect(sideways.points.filter((p) => p.lane).length).toBeGreaterThan(10);
});
function driveFleet(state: ReturnType<typeof logistics>, fleet: ProductionSite[]) {
  let min = Infinity,
    flyover = Infinity;
  for (let i = 0; i < 285; i++) {
    advanceProduction(
      state,
      fleet,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: flat, obstacles: [] } }
    );
    const vehicles = ['A', 'B', 'C', 'D'].map((id) => state.units[id].motion?.position);
    for (const a of vehicles)
      for (const b of vehicles)
        if (a && b && a !== b) {
          const gap = Math.hypot(a.x - b.x, a.z - b.z);
          if (Math.abs(a.y - b.y) > 3) flyover = Math.min(flyover, gap);
          else min = Math.min(min, gap);
        }
  }
  expect(min).toBeGreaterThanOrEqual(ROVER_DRIVE.radius * 2 + ROVER_DRIVE.clearance - 1e-6);
  return flyover;
}
it('queues multiple shipments per dock without pinning returning traffic', () => {
  const state = logistics(ring);
  const more = [facility('C', -34, -6, true), facility('D', 34, 6, true)];
  state.units.C = { ...state.units.A, stock: {} };
  state.units.D = { ...state.units.B, stock: {} };
  state.units.east.stock.regolith = 12;
  state.units.west.stock.iron = 12;
  driveFleet(state, [...sites, ...more]);
  expect(state.hauled).toBe(24);
});
it.each(['roundabout', 'overpass'])('resolves simultaneous demand on both axes at a %s', (kind) => {
  const roads =
    kind === 'roundabout'
      ? {
          nodes: [...ring.nodes, node('s', 0, -24)],
          edges: [...ring.edges, edge('c', 's')],
        }
      : {
          nodes: [...bridge.nodes, node('s', 0, -24), node('n', 0, 24)],
          edges: [...bridge.edges, edge('s', 'n')],
        };
  const state = logistics(roads);
  const fleet = [
    ...sites,
    facility('north', 0, 35),
    facility('south', 0, -35),
    facility('C', 2.1, 30, true),
    facility('D', -2.1, -30, true),
  ];
  const base = { batches: 0, progress: 0 };
  state.units.north = { ...base, stock: { iron: 4 } };
  state.units.south = { ...base, stock: { regolith: 4 } };
  state.units.C = { ...base, stock: {}, sourceId: 'north', destinationId: 'south', itemId: 'iron' };
  state.units.D = {
    ...base,
    stock: {},
    sourceId: 'south',
    destinationId: 'north',
    itemId: 'regolith',
  };
  const flyover = driveFleet(state, fleet);
  expect(state.hauled).toBe(16);
  if (kind === 'overpass') expect(flyover).toBeLessThan(3);
});

it.each([
  { name: 'arch', waypoints: [{ x: 0, z: 7, curved: true, rise: 3.2 }], peak: 3.05, span: 4.5 },
  {
    name: 'S bend',
    waypoints: [
      { x: -12, z: 3.25, curved: true, rise: 2 },
      { x: 0, z: 0, curved: true, rise: 3.65 },
      { x: 12, z: -3.25, curved: true, rise: 2 },
    ],
    peak: 3.5,
    span: 6.2,
  },
])(
  'tracks both lanes of a surveyed elevated $name after restoring mid-turn',
  ({ waypoints, peak, span }) => {
    const { network: roads, issue } = quoteRoad(
      { nodes: [], edges: [] },
      { id: 'curve', a: { x: -24, z: 0 }, b: { x: 24, z: 0 }, lift: 0, waypoints },
      flat
    );
    expect(issue).toBeUndefined();
    const { logs, state } = run(roads, flat);
    expect(state.hauled).toBe(8);
    const a = roads.nodes[0],
      b = roads.nodes[1],
      e = roads.edges[0],
      length = roadLength(a, b, e);
    for (const [index, sign] of [
      [0, 1],
      [1, -1],
    ]) {
      const onDeck = logs.map((pair) => pair[index]).filter((p) => p.cargo && Math.abs(p.x) < 19);
      expect(onDeck.length).toBeGreaterThan(14);
      for (const p of onDeck) {
        const { d, side } = roadProjection(a, b, e, p);
        expect(Math.abs(side - sign * LANE_OFFSET)).toBeLessThan(0.025);
        expect(p.y).toBeCloseTo(roadHeight(e, d / length), 6);
      }
      expect(Math.max(...onDeck.map((p) => p.y))).toBeGreaterThan(peak);
      expect(
        Math.max(...onDeck.map((p) => p.z)) - Math.min(...onDeck.map((p) => p.z))
      ).toBeGreaterThan(span);
    }
  }
);

it('brakes before a newly built roundabout and replans through it without losing either load', () => {
  const state = logistics({ nodes: bridge.nodes, edges: [edge('w', 'e')] });
  let reroutes = 0,
    min = Infinity;
  for (let i = 0; i < 125; i++) {
    if (i === 18) {
      expect(state.units.A.cargo?.quantity).toBe(4);
      expect(state.units.B.cargo?.quantity).toBe(4);
      state.roads = ring;
    }
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: flat, obstacles: [] } }
    );
    for (const id of ['A', 'B']) {
      const { motion, status } = state.units[id];
      if (!motion) throw Error('Missing rover');
      expect(validGroundMotionDynamics(motion)).toBe(true);
      if (status?.includes('replan')) reroutes++;
      min = Math.min(min, Math.hypot(motion.position.x, motion.position.z));
    }
  }
  expect(state.hauled).toBe(8);
  expect(reroutes).toBe(2);
  expect(min).toBeGreaterThan(6.2);
});
it('selects the correct elevation at a flyover and keeps off-road tracks clear of piers', () => {
  const crossing = {
    nodes: [...bridge.nodes, node('s', 0, -24), node('n', 0, 24)],
    edges: [{ ...bridge.edges[0], piers: [{ d: 14, side: 1, ground: 0 }] }, edge('s', 'n')],
  };
  const p = { x: 0, z: 0 };
  expect(roadSurface(crossing, p, 0.1)).toBeCloseTo(0.1);
  expect(roadSurface(crossing, p, 4.5)).toBeCloseTo(4.5);
  expect(roadSurface(crossing, p, 2)).toBeUndefined();
  const env = { roads: crossing, sample: flat, obstacles: [] };
  expect(segmentClear({ x: -10, z: -10 }, { x: -10, z: 10 }, env)).toBe(false);
  expect(segmentClear({ x: 0, z: -10 }, { x: 0, z: 10 }, env)).toBe(true);
  expect(segmentClear({ x: 0, z: -10 }, { x: 0, z: 10 }, { ...env, roads: ring })).toBe(false);
});
