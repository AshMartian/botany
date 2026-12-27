import { expect, test } from 'vitest';
import {
  mapRoads,
  roadDegree,
  roadHeight,
  roadPoint,
  validRoads,
  type RoadNetwork,
} from '@/models/building/RoadNetwork';
import { closestRoad, snapRoad } from '@/models/building/RoadLayout';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import { quoteRoad, roadBarriers } from '@/services/RoadSurvey';
import { checkRoadTraffic, relocatedPiers } from '@/services/RoadWorks';

const blank: RoadNetwork = { nodes: [], edges: [] };
const flat = () => 100;
const segment = (id: string, x: number, z: number, x2: number, z2: number, lift = 0) => ({
  a: { x, z },
  b: { x: x2, z: z2 },
  lift,
  id,
});
const westEast = segment('main', -24, 14, 24, 14);
const cross = segment('cross', 0, -36, 0, 32);
const fly = segment('fly', -24, -14, 24, -14, 4.4);
const built = (net: RoadNetwork, d: ReturnType<typeof segment>) => {
  const q = quoteRoad(net, d, flat);
  expect(q.issue).toBeUndefined();
  expect(validRoads(q.network)).toBe(true);
  return q.network;
};

test('crossing the bridge and surface street in one stroke only splits the surface street', () => {
  for (const order of [
    [fly, westEast, cross],
    [cross, westEast, fly],
    [westEast, fly, cross],
  ]) {
    const net = order.reduce(built, blank);
    expect(net.edges.length).toBe(5);
    const circles = net.nodes.filter((n) => roadDegree(net, n.id) >= 3);
    expect(circles).toMatchObject([{ x: 0, z: 14 }]);
    const bridge = net.edges.find((e) => e.lift);
    if (!bridge) throw Error('Bridge missing');
    expect(roadHeight(bridge, 0.5)).toBeCloseTo(104.505);
    for (const p of bridge.piers)
      expect(Math.abs(roadPoint(net, bridge, p.d / 48, p.side).x)).toBeGreaterThanOrEqual(5.5);
    const box = roadBarriers(net).filter((b) => b.id.startsWith('pier:'));
    expect(box.length).toBeGreaterThanOrEqual(4);
  }
});
test('snaps a T to a street, charges the circle once and supports editing after restore', () => {
  const line = built(blank, westEast);
  expect(snapRoad(line, { x: 1, z: 16 })).toEqual({ x: 1, z: 14 });
  const branch = quoteRoad(line, segment('t', 0, -16, 0, 14), flat);
  expect(branch.issue).toBeUndefined();
  expect(branch.junctions).toBe(1);
  expect(branch.cost).toEqual({ Concrete: 8, Iron: 3 });
  const saved = restoreProduction(
    JSON.parse(JSON.stringify({ ...newProduction(), roads: branch.network }))
  );
  const arm = quoteRoad(saved.roads ?? blank, segment('add', 0, 14, 0, 42), flat);
  expect(arm.issue).toBeUndefined();
  expect(arm.junctions).toBe(0);
  expect(arm.network.edges.length).toBe(4);
  const trimmed = quoteRoad(arm.network, arm.added[0].id, flat);
  expect(trimmed.issue).toBeUndefined();
  expect(trimmed.network.edges.length).toBe(3);
  expect(trimmed.cost).toEqual({});
  expect(line.edges).toHaveLength(1);
});
test('reserves clear headroom, detects duplicate and acute overlaps, and limits bridge grades', () => {
  const line = built(blank, cross);
  expect(quoteRoad(line, { ...fly, lift: 2 }, flat).issue).toMatch(/overpass/);
  expect(quoteRoad(line, cross, flat).issue).toMatch(/already/);
  expect(quoteRoad(line, segment('bad', 0, 32, 8, 6), flat).issue).toMatch(/turn/);
  expect(quoteRoad(blank, { ...fly, lift: 8 }, flat).issue).toMatch(/rise/);
  expect(quoteRoad(blank, fly, () => undefined).issue).toMatch(/load/);
  expect(quoteRoad(blank, fly, (_x, z) => (z < -16 ? 100 : undefined)).issue).toMatch(/load/);
});
test('a crater is bridged with footings on the floor and both abutments on the rim', () => {
  const q = quoteRoad(blank, westEast, (x) => (Math.abs(x) < 10 ? 88 : 100));
  expect(q.issue).toBeUndefined();
  const e = q.network.edges[0];
  expect(roadHeight(e, 0.5)).toBeCloseTo(100.105);
  expect(e.piers.some((p) => p.ground === 88)).toBe(true);
  expect(q.peakGrade).toBe(0);
  const shift = mapRoads(q.network, (p) => ({ x: p.x + 500, z: p.z - 100 }));
  expect(roadPoint(shift, e, 0.5)).toMatchObject({ x: 500, z: -86, y: 100.105 });
});
test('a depot under a bridge moves the supports, a tall obstruction blocks the deck', () => {
  const depot = {
    id: 'depot',
    x: 0,
    z: -14,
    halfX: 1.8,
    halfZ: 1.15,
    bottom: 100,
    top: 102,
    yaw: 0,
  };
  const q = quoteRoad(blank, fly, flat, [depot]);
  expect(q.issue).toBeUndefined();
  const e = q.network.edges[0];
  const original = built(blank, fly);
  expect(relocatedPiers(original, q.network).get(e.id)).toEqual(e.piers);
  const jitter = structuredClone(original);
  jitter.edges[0].piers[0].ground += 0.0001;
  expect(relocatedPiers(original, jitter).size).toBe(0);
  for (const p of e.piers) expect(Math.abs(p.d - 24) >= 2.8 || Math.abs(p.side) > 2.15).toBe(true);
  expect(quoteRoad(blank, fly, flat, [{ ...depot, top: 125 }]).issue).toMatch(/building/);
});
test('an occupied deck cannot be removed and an invalid road save cannot be driven', () => {
  const net = built(blank, fly);
  expect(() => checkRoadTraffic(net, blank, [{ x: 0, z: -16.1, y: 104.5 }])).toThrow(/hauler/);
  expect(() => checkRoadTraffic(net, blank, [{ x: 0, z: -16.1, y: 100 }])).not.toThrow();
  const malformed = structuredClone(net);
  malformed.edges[0].heights[5] = 250;
  expect(() => restoreProduction({ ...newProduction(), roads: malformed })).toThrow(/road network/);
  expect(validRoads({ ...net, edges: [...net.edges, ...net.edges] })).toBe(false);
});

test('saved controls can be reshaped and regraded without moving either dock', () => {
  const point = { x: 0, z: 21, curved: true, rise: 3.2 };
  const road = quoteRoad(blank, { ...westEast, waypoints: [point] }, flat);
  expect(road.issue).toBeUndefined();
  const saved = restoreProduction(
    JSON.parse(JSON.stringify({ ...newProduction(), roads: road.network }))
  ).roads;
  if (!saved) throw Error('Missing saved roads');
  expect(saved.edges[0].waypoints).toEqual([point]);
  const e = saved.edges[0];
  const crest = roadPoint(saved, e, 0.5);
  expect(crest.z).toBeCloseTo(21);
  expect(crest.y).toBeCloseTo(103.305);
  expect(crest.y - e.heights[(e.heights.length >> 1) - 1]).toBeLessThan(0.02);
  const straight = quoteRoad(
    saved,
    { ...westEast, id: 'edit', editId: e.id, waypoints: [{ ...point, rise: 3.7, curved: false }] },
    flat
  );
  expect(straight.issue).toBeUndefined();
  expect(straight.network.nodes).toEqual(saved.nodes);
  expect(straight.network.edges).toHaveLength(1);
  expect(straight.cost.Concrete).toBeUndefined();
  expect(roadPoint(straight.network, straight.added[0], 0.25).z).toBeLessThan(
    roadPoint(saved, e, 0.25).z - 0.5
  );
  expect(roadHeight(straight.added[0], 0.5)).toBeCloseTo(103.805);
  expect(straight.peakGrade).toBeLessThanOrEqual(0.220001);
  expect(e.waypoints).toEqual([point]);
  expect(
    quoteRoad(saved, { ...westEast, editId: e.id, waypoints: [{ ...point, rise: 8 }] }, flat).issue
  ).toMatch(/too high/);
  const shifted = mapRoads(saved, ({ x, z }) => ({ x: x + 128, z: z - 256 }));
  expect(shifted.edges[0].waypoints).toEqual([{ ...point, x: 128, z: -235 }]);
  expect(validRoads(shifted)).toBe(true);
});

test('new junctions reserve straight approaches on existing curves, including after removal', () => {
  const initial = quoteRoad(
    blank,
    { ...segment('curve', -24, 20, 24, 20), waypoints: [{ x: 0, z: 28, curved: true, rise: 3.2 }] },
    flat
  );
  expect(initial.issue).toBeUndefined();
  const bend = built(initial.network, segment('east', 24, 20, 42, 5));
  const circle = built(bend, segment('ne', 24, 20, 51, 39));
  const path = circle.edges[0].path;
  const tip = path?.at(-1);
  if (!path || !tip) throw Error('Missing curved approach');
  const approach = path.filter((p) => Math.hypot(p.x - tip.x, p.z - tip.z) < 8.9);
  expect(approach.length).toBeGreaterThan(10);
  for (const p of approach) expect(p.z - tip.z).toBeCloseTo((tip.x - p.x) / 3, 4);
  const trim = quoteRoad(circle, circle.edges[2].id, flat);
  expect(trim.issue).toBeUndefined();
  expect(trim.network.edges[0].path).toEqual(bend.edges[0].path);
  expect(() => checkRoadTraffic(circle, bend, [{ x: 24, z: 26, y: 100.105 }])).toThrow(/hauler/);
});

test('roads accept independent S bend heights, reject tight turns and protect both runoffs', () => {
  const draft = {
    ...segment('s', -40, 0, 40, 0),
    waypoints: [
      { x: -18, z: 4, curved: true, rise: 2 },
      { x: 0, z: 0, curved: true, rise: 3 },
      { x: 18, z: -4, curved: true, rise: 1 },
    ],
  };
  const q = quoteRoad(blank, draft, flat);
  expect(q.issue).toBeUndefined();
  expect(roadHeight(q.added[0], 0.5)).toBeCloseTo(103.105);
  expect(
    quoteRoad(blank, { ...draft, waypoints: [draft.waypoints[0], draft.waypoints[0]] }, flat).issue
  ).toMatch(/apart/);
  const block = {
    id: 'dock',
    x: 41,
    z: 0,
    yaw: 0,
    halfX: 0.15,
    halfZ: 0.15,
    bottom: 100,
    top: 103,
  };
  expect(quoteRoad(blank, draft, flat, [block]).issue).toMatch(/building/);
});

test('picking the deck distinguishes an overpass from the road underneath', () => {
  const net = [fly, cross].reduce(built, blank);
  expect(closestRoad(net, { x: 0, z: -14, y: 104.5 })?.edge.lift).toBe(4.4);
  expect(closestRoad(net, { x: 0, z: -14, y: 100.1 })?.edge.lift).toBe(0);
});

test('adding a circle retains controls near the far terminal on either side', () => {
  for (const direction of [-1, 1]) {
    const point = { x: -27, z: 3, curved: true, rise: 0 };
    const curve = quoteRoad(
      blank,
      { ...segment('west', -36 * direction, 0, 36 * direction, 0), waypoints: [point] },
      flat
    );
    expect(curve.issue).toBeUndefined();
    const net = built(curve.network, segment('cross', 12, -25, 12, 25));
    expect(net.edges).toHaveLength(4);
    expect(net.edges.flatMap((e) => e.waypoints ?? [])).toEqual([point]);
  }
});

test('a shared origin does not permit a low flyover on the return leg', () => {
  const base = built(blank, segment('first', 0, 0, 56, 0));
  const loop = quoteRoad(
    base,
    {
      ...segment('return', 0, 0, 44, -20),
      waypoints: [
        { x: 0, z: 30, rise: 0, curved: true },
        { x: 23, z: 34, rise: 0.1, curved: true },
        { x: 44, z: 10, rise: 0, curved: true },
      ],
    },
    flat
  );
  expect(loop.issue).toMatch(/overpass/);
});
