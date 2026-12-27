import { expect, it } from 'vitest';
import { APRON_LENGTH } from '@/models/building/RoadApron';
import { snapRoad } from '@/models/building/RoadLayout';
import { quoteRoad } from '@/services/RoadSurvey';
import { checkRoadTraffic } from '@/services/RoadWorks';
import {
  roadJunctions,
  roadHeight,
  validRoads,
  ROAD_HALF,
  LANE_OFFSET,
  type RoadNetwork,
} from '@/models/building/RoadNetwork';
import { roadObstacles, roadSurface } from '@/models/machines/RoadDriving';
import { planDockRoute, ROVER_DRIVE } from '@/models/machines/GroundNavigation';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';

const flat = () => 0;
const empty: RoadNetwork = { nodes: [], edges: [] };
const origin = { x: 0, z: 0 };
const polar = (bearing: number, reach: number, offset = 0) => {
  const t = (bearing * Math.PI) / 180;
  return {
    x: reach * Math.cos(t) - offset * Math.sin(t),
    z: reach * Math.sin(t) + offset * Math.cos(t),
  };
};
const arm = (angle: number, length = 32) => ({
  id: 'arm' + angle,
  a: origin,
  b: polar(angle, length),
  lift: 0,
});
function build(angles: number[], reach = 32) {
  return angles.reduce((net, angle, index) => {
    const result = quoteRoad(net, arm(angle, reach), flat);
    expect(result.issue).toBeUndefined();
    expect(result.junctions).toBe(index === 2 ? 1 : 0);
    return result.network;
  }, empty);
}
function centre(net: RoadNetwork) {
  const circle = [...roadJunctions(net).values()].find((j) => j.island);
  if (!circle) throw Error('No roundabout');
  return circle;
}

const cases = [
  [11, 87, 229],
  [12, 68, 139, 251],
  [1, 56, 131, 207, 289],
  [13, 62, 127, 194, 252, 302],
  [90, 150, 210, 270, 330, 30],
  [0, 40, 111, 176, 236, 297],
];
it.each(cases.map((angles) => ({ angles })))(
  'takes every exit without backtracking or an extra lap on $angles',
  ({ angles }) => {
    const net: RoadNetwork = JSON.parse(JSON.stringify(build(angles)));
    expect(validRoads(net)).toBe(true);
    const j = centre(net);
    expect(j.angles).toHaveLength(angles.length);
    expect(j.gap - 2 * Math.asin(ROAD_HALF / j.radius)).toBeGreaterThan(0.069);
    expect(roadObstacles(net)).toContainEqual(expect.objectContaining({ radius: j.radius }));
    expect(roadSurface(net, { x: j.island - 0.01, z: 0 }, j.site.y)).toBeUndefined();
    for (const from of angles)
      for (const to of angles) {
        if (from === to) continue;
        const trip = planDockRoute(
          { ...polar(from, 31, LANE_OFFSET), y: j.site.y },
          { ...polar(to, 40), radius: 2 },
          { roads: net, sample: flat, obstacles: [] }
        );
        const road = trip.points.filter((p) => p.lane);
        const label = from + '° to ' + to + '°';
        const dist = road.map((p) => Math.hypot(p.x, p.z));
        expect(Math.min(...dist), label).toBeCloseTo(j.lane, 1);
        expect(
          road.every((p) => roadSurface(net, p, p.y, flat) !== undefined),
          label
        ).toBe(true);
        const arc = road.slice(1).reduce((sum, p, i) => {
          const a = road[i];
          return sum + Math.atan2(a.x * p.z - a.z * p.x, a.x * p.x + a.z * p.z);
        }, 0);
        // Each endpoint is on the right of the centre line.
        const angle = (((to - from + 360) % 360) * Math.PI) / 180;
        const offsets = Math.atan2(LANE_OFFSET, 31) + Math.atan2(LANE_OFFSET, 32 + APRON_LENGTH);
        expect(arc, label).toBeCloseTo(angle - offsets, 4);
      }
  }
);

it('splits three through-roads once and blocks conflicting apron expansions', () => {
  let net = empty;
  for (const angle of [0, 55, 113]) {
    const result = quoteRoad(net, { ...arm(angle), a: polar(angle, -32) }, flat);
    expect(result.issue).toBeUndefined();
    net = result.network;
  }
  expect(net.edges).toHaveLength(6);
  expect(centre(net).angles).toHaveLength(6);
  const star = build([0, 120, 240]);
  expect(quoteRoad(star, arm(39.9), flat).issue).toMatch(/40°/);
  expect(quoteRoad(star, arm(40, 14), flat).issue).toMatch(/between junctions/);
  expect(
    quoteRoad(star, arm(40), flat, [
      { id: 'shed', x: 0, z: 13, yaw: 0, halfX: 1, halfZ: 1, bottom: 0, top: 2 },
    ]).issue
  ).toMatch(/building/);
  const wider = quoteRoad(star, arm(40), flat);
  expect(wider.issue).toBeUndefined();
  expect(centre(star).radius).toBe(9);
  expect(centre(wider.network).radius).toBe(15);
  expect(snapRoad(wider.network, { x: 0, z: 14 })).toEqual(origin);
  expect(quoteRoad(build([0, 45, 90, 135, 180, 225]), arm(270), flat).issue).toMatch(/six roads/);
  expect(() => checkRoadTraffic(star, wider.network, [{ x: 14, z: 2.1, y: 0.105 }])).toThrow(
    /hauler/
  );
  expect(centre(quoteRoad(wider.network, wider.added[0].id, flat).network).radius).toBe(9);
});

it('resurveys a neighboring ramp when a curved edit changes the apron without adding an arm', () => {
  const base = build([160, 260]);
  const bridge = quoteRoad(base, { ...arm(0, 40), lift: 1.4 }, flat);
  expect(bridge.issue).toBeUndefined();
  const road = arm(80, 68);
  const first = quoteRoad(bridge.network, road, flat);
  expect(first.issue).toBeUndefined();
  const original = first.network;
  const edited = quoteRoad(
    original,
    {
      ...road,
      id: 'edit',
      editId: first.added[0].id,
      waypoints: [{ ...polar(44, 34), rise: 0, curved: true }],
    },
    flat
  );
  expect(edited.issue).toBeUndefined();
  expect(edited.junctions).toBe(0);
  expect(centre(edited.network).radius).toBe(13.5);
  expect(centre(original).radius).toBe(9);
  expect(roadHeight(original.edges[2], 0.3)).toBeGreaterThan(0.4);
  expect(roadHeight(edited.network.edges[2], 0.3)).toBeCloseTo(0.105);
});

it('keeps both lanes on the swept bend before the third approach is placed', () => {
  const roads = build([0, 40]);
  expect(roadSurface(roads, origin, 0.105)).toBeUndefined();
  for (const [from, to] of [
    [0, 40],
    [40, 0],
  ]) {
    const trip = planDockRoute(
      { ...polar(from, 31, LANE_OFFSET), y: 0.105 },
      { ...polar(to, 40), radius: 2 },
      { roads, sample: flat, obstacles: [] }
    );
    const lane = trip.points.filter((p) => p.lane);
    expect(lane.length).toBeGreaterThan(20);
    expect(lane.every((p) => roadSurface(roads, p, p.y, flat) !== undefined)).toBe(true);
  }
});

it('uses both short driveways on an adjacent roundabout delivery in either direction', () => {
  const roads = build([0, 40, 111, 176, 236, 297], 28);
  const j = centre(roads);
  for (const [from, to] of [
    [0, 40],
    [40, 0],
  ]) {
    const trip = planDockRoute(
      { ...polar(from, 34, LANE_OFFSET), y: 0 },
      { ...polar(to, 39), radius: 2 },
      { roads, sample: flat, obstacles: [] }
    );
    const road = trip.points.filter((p) => p.lane);
    expect(
      road.some((p) => Math.hypot(p.x, p.z) < j.lane + 0.1),
      from + ' to ' + to
    ).toBe(true);
  }
});

const rushHour = cases
  .filter((angles) => angles.length === 6)
  .flatMap((angles) => [{ angles }, { angles: [...angles].reverse() }]);
it.each(rushHour)(
  'safely delivers two loads per truck from six simultaneous approaches $angles',
  ({ angles }) => {
    let state = newProduction();
    state.roads = build(angles, 28);
    const circle = centre(state.roads);
    const sites: ProductionSite[] = [];
    for (const [i, theta] of angles.entries()) {
      const dock = 'depot' + i,
        rover = 'truck' + i;
      sites.push(
        { id: dock, blueprintId: 'storage_depot_01', position: { ...polar(theta, 39), y: 0 } },
        {
          id: rover,
          blueprintId: 'hauler_01',
          position: { ...polar(theta, 34, LANE_OFFSET), y: 0 },
        }
      );
      const itemId = i % 2 ? 'iron' : 'regolith';
      state.units[dock] = { stock: { [itemId]: 8 }, batches: 0, progress: 0 };
      state.units[rover] = {
        stock: {},
        batches: 0,
        progress: 0,
        sourceId: dock,
        destinationId: 'depot' + ((i + 3) % 6),
        itemId,
      };
    }
    const wait = angles.map(() => 0);
    let simultaneous = 0,
      longestWait = 0;
    const crossed = new Set<string>();
    let min = Infinity,
      yields = 0;
    for (let tick = 0; tick < 360 && state.hauled < 48; tick++) {
      advanceProduction(
        state,
        sites,
        () => 1,
        {},
        { engineOrigin: origin, ground: { sample: flat, obstacles: [] } }
      );
      if (tick === 35) state = restoreProduction(JSON.parse(JSON.stringify(state)));
      const fleet = angles.map((_, i) => {
        const unit = state.units['truck' + i];
        if (!unit.motion) throw Error('No truck');
        if (unit.status?.includes('Yielding')) {
          yields++;
          wait[i]++;
          longestWait = Math.max(wait[i], longestWait);
        } else wait[i] = 0;
        if (Math.hypot(unit.motion.position.x, unit.motion.position.z) < circle.lane + 0.1)
          crossed.add('truck' + i);
        return unit.motion;
      });
      // Tick endpoints can hide a close pass as the entire queue starts.
      for (let frame = 0; frame <= 1 / ROVER_DRIVE.integrationStep; frame++) {
        const positions = fleet.map((m) => m.stepTrace?.points[frame]?.position ?? m.position);
        let inside = 0;
        for (const [i, a] of positions.entries()) {
          const d = Math.hypot(a.x, a.z);
          if (d < circle.radius) inside++;
          min = Math.min(min, d - circle.island - ROVER_DRIVE.radius);
          for (const b of positions.slice(i + 1))
            min = Math.min(min, Math.hypot(a.x - b.x, a.z - b.z) - 2 * ROVER_DRIVE.radius);
        }
        simultaneous = Math.max(simultaneous, inside);
      }
    }
    expect(simultaneous).toBe(2);
    expect(longestWait).toBeLessThan(75);
    expect(crossed.size).toBe(6);
    expect(yields).toBeGreaterThan(0);
    expect(min).toBeGreaterThanOrEqual(ROVER_DRIVE.clearance - 1e-5);
    expect(state.hauled).toBe(48);
    for (let i = 0; i < angles.length; i++)
      expect(state.units['depot' + i].stock[i % 2 ? 'regolith' : 'iron']).toBe(8);
  }
);

it('carries a two-unit autopilot order through a six-way circle, reloads on the ring and idles', () => {
  const angles = cases[3];
  let state = newProduction();
  state.roads = build(angles, 28);
  const circle = centre(state.roads);
  const sites = [
    { id: 'pit', blueprintId: 'excavator_01', position: { ...polar(angles[0], 39), y: 0 } },
    { id: 'mill', blueprintId: 'replicator_01', position: { ...polar(angles[3], 39), y: 0 } },
    {
      id: 'rig',
      blueprintId: 'hauler_01',
      position: { ...polar(angles[0], 34, LANE_OFFSET), y: 0 },
    },
  ];
  state.units.pit = { stock: { iron_ore: 6 }, progress: 0, batches: 0 };
  state.units.mill = { stock: {}, progress: 0, batches: 1, recipeId: 'refine_iron_ore' };
  state.units.rig = { stock: {}, progress: 0, batches: 0, autopilot: true };
  let resumed = false;
  for (let i = 0; i < 135; i++) {
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      { engineOrigin: origin, ground: { sample: flat, obstacles: [] } }
    );
    const truck = state.units.rig,
      p = truck.motion?.position;
    if (!resumed && p && Math.hypot(p.x, p.z) < circle.radius) {
      expect(truck.cargo).toMatchObject({ itemId: 'iron_ore', quantity: 2 });
      expect(truck.motion?.path[truck.motion.waypoint]?.lane).toBe(true);
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
      resumed = true;
    }
  }
  expect(resumed).toBe(true);
  expect(state.hauled).toBe(2);
  expect(state.completed.refine_iron_ore).toBe(1);
  expect(state.units.rig.cargo).toBeUndefined();
  expect(state.units.rig.sourceId).toBeUndefined();
});
