import { test, expect } from 'vitest';
import {
  districtRoutes,
  planRoute,
  point,
  roadPoint,
  ROAD_RADIUS,
  ROAD_SIDE,
  TOWER,
  type RoutePlan,
} from '@/services/DistrictRoutes';
import { floorY, presetPlan } from '@/models/building/FloorPlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';

function site(id: string, x: number, z = 0, y = 0): PlacedBuildingData {
  return {
    id,
    position: { x, y, z },
    blueprintId: TOWER,
    placedByPlayerId: 'builder',
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    floorPlan: presetPlan('Spire'),
  };
}
const plan: RoutePlan = {
  from: 'a',
  to: 'b',
  levelA: 1,
  levelB: 1,
  kind: 'tube',
  rise: 0,
  roadLift: 0,
};
const flat = () => 0;
const pair = [site('a', 0), site('b', 36)];

function checkGrade(values: number[], length: number, limit: number) {
  expect(values.length).toBeGreaterThan(2);
  const dx = length / (values.length - 1);
  for (let i = 1; i < values.length; i++)
    expect(Math.abs(values[i] - values[i - 1]) / dx).toBeLessThanOrEqual(limit + 1e-7);
}

test('an uphill colony matches storeys, limits the shuttle grade, and retains commissioned orientation after a restore', () => {
  const sites = [site('a', 0), site('b', 36, 0, 7.2)];
  const hill = (x: number) => x * 0.2;
  const [auto] = districtRoutes(sites, hill);
  expect(auto).toMatchObject({ levelA: 3, levelB: 1 });
  expect(auto.slope).toBeCloseTo(0);
  checkGrade(auto.road, auto.length, 0.16);
  expect(planRoute(sites, hill, plan).error).toMatch(/grade/i);
  const chosen = { ...plan, from: 'b', to: 'a', levelA: 1, levelB: 3, rise: 1.8, roadLift: 2 };
  const preview = planRoute(sites, hill, chosen);
  const [line] = districtRoutes(
    sites.slice().reverse(),
    hill,
    JSON.parse(JSON.stringify([chosen]))
  );
  expect(line).toEqual(preview.link);
  expect(line.a.id).toBe('b');
  expect(point(line, -1.2).y).toBeCloseTo(7.2 + floorY(1));
  expect(point(line, line.length / 2).y).toBeCloseTo(7.2 + floorY(1) + chosen.rise);
  expect(point(line, line.length + 1.2).y).toBeCloseTo(floorY(3));
  expect(line.road[0]).toBeCloseTo(auto.road[auto.road.length - 1] + 2);
  checkGrade(line.deck ?? [], line.length, 0.24);
  expect(planRoute(sites, hill, { ...chosen, rise: 4 }).error).toMatch(/rise/i);
});

test('a bank grazing the outer sleeve lifts the deck while an impossible portal is rejected', () => {
  const bank = (x: number, z: number) => (Math.abs(x - 18) < 1 && z > 1.65 ? 6.1 : 0);
  const { link } = planRoute(pair, bank, plan);
  if (!link?.deck) throw new Error('Expected a terrain-aware passage');
  expect(point(link, link.length / 2).y).toBeGreaterThan(6.6);
  checkGrade(link.deck, link.length, 0.24);
  expect(planRoute(pair, (x, z) => (x < 7 && z < -1.32 ? 5.1 : 0), plan).error).toMatch(/terrain/i);
  const [auto] = districtRoutes(pair, (x, z) => (x < 7 && z < -1.32 ? 5.1 : 0));
  expect(auto.levelA).toBeGreaterThan(1);
});

test('road bridges a crater, clears the high kerb, and can be omitted independently of a street-level tube', () => {
  const street = { ...plan, levelA: 0, levelB: 0 };
  const crater = (x: number) => (Math.abs(x - 18) < 6 ? -9 : 0);
  const { link } = planRoute(pair, crater, street);
  if (!link?.deck) throw new Error('Expected a street tube');
  expect(link.road.every((y) => Math.abs(y - 0.145) < 1e-8)).toBe(true);
  expect(link.deck.every((y) => y === floorY(0))).toBe(true);
  const bank = (x: number, z: number) => (z < -5 && Math.abs(x - 18) < 1 ? 1.8 : crater(x));
  const raised = planRoute(pair, bank, { ...street, roadLift: 2.5 }).link;
  if (!raised) throw new Error('Expected a road over the crater');
  checkGrade(raised.road, raised.length, 0.16);
  expect(raised.road[(raised.road.length - 1) / 2]).toBeGreaterThan(1.8 + 2.5);
  const incomplete = (_x: number, z: number) => (z < -5 ? undefined : 0);
  expect(planRoute(pair, incomplete, street).link?.road).toEqual([]);
  expect(planRoute(pair, incomplete, { ...street, roadLift: 1 }).error).toMatch(/load/i);
});

test('a B1 tube uses core doors and rejects shallow, over-deep, arched, or mixed bores', () => {
  const tube = { ...plan, levelA: -1, levelB: -1 };
  const [bore] = districtRoutes(pair, flat, [tube]);
  expect(bore).toMatchObject({ levelA: -1, levelB: -1, sideA: 1, sideB: 3, road: [] });
  expect(point(bore, 0).x).toBeCloseTo(2);
  expect(point(bore, bore.length).x).toBeCloseTo(34);
  expect(bore.deck?.every((y) => y === -6)).toBe(true);
  const exposed = (x: number, z: number) => (Math.abs(x - 18) < 1 && z > 1.65 ? -2.5 : 0);
  expect(planRoute(pair, exposed, tube).error).toMatch(/rock cover/i);
  expect(districtRoutes(pair, exposed, [tube])).toEqual([]);
  expect(planRoute(pair, () => 18, tube).error).toMatch(/24 m/);
  expect(planRoute(pair, flat, { ...tube, levelB: 0 }).error).toMatch(/B1/);
  expect(planRoute(pair, flat, { ...tube, roadLift: 1 }).error).toMatch(/straight/i);
  expect(planRoute(pair, flat, { ...tube, rise: 1 }).error).toMatch(/straight/i);
  expect(planRoute(pair, flat, { ...tube, kind: 'bridge' }).error).toMatch(/tube/);
  expect(planRoute([pair[0], { ...pair[1], floorPlan: undefined }], flat, tube).error).toMatch(
    /modular/
  );
});

test('manual circuits survive auto-routing and validation rejects occupied doors, wings and crossings', () => {
  const sites = [...pair, site('c', 36, 36), site('d', 0, 36)];
  const circuit = ['ab', 'bc', 'cd', 'da'].map(([from, to]) => ({ ...plan, from, to }));
  const routes = districtRoutes(sites, flat, circuit);
  expect(routes.map((l) => l.a.id + l.b.id)).toEqual(['ab', 'bc', 'cd', 'da']);
  expect(districtRoutes(sites.slice().reverse(), flat, circuit)).toEqual(routes);
  const extra = [...pair, site('c', 35, 12)];
  expect(planRoute(extra, flat, { ...plan, to: 'c' }, [plan]).error).toMatch(/occupied/);
  const reduced = [pair[0], site('b', 0, -36)];
  expect(planRoute(reduced, flat, { ...plan, levelA: 4, levelB: 4 }).error).toMatch(/wing/);
  const cross = [...pair, site('c', 18, -18), site('d', 18, 18)];
  expect(planRoute(cross, flat, { ...plan, from: 'c', to: 'd' }, [plan]).error).toMatch(/crosses/);
});

test('the entire kerb clears a rotated building and samples the trimmed length in passage coordinates', () => {
  const a = site('a', 0);
  a.floorPlan = presetPlan('Court');
  a.rotation = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  for (const dz of [-10, 10]) {
    const b = site('b', 36, dz);
    b.floorPlan = presetPlan('Court');
    const { link } = planRoute([a, b], (x) => x / 20, plan);
    if (!link?.road.length) throw new Error('Expected a trimmed shuttle road');
    const start = link.roadStart ?? 0,
      end = link.roadEnd ?? link.length;
    expect(link.length - (end - start)).toBeCloseTo(((ROAD_SIDE + ROAD_RADIUS) * 10) / 24);
    for (const side of [-1.76, 0, 1.76]) {
      expect(roadPoint(link, start, side).x).toBeGreaterThanOrEqual(6 - 1e-7);
      expect(roadPoint(link, end, side).x).toBeLessThanOrEqual(30 + 1e-7);
    }
    expect(roadPoint(link, start).y).toBe(link.road[0]);
    expect(roadPoint(link, end).y).toBeCloseTo(link.road.at(-1) ?? -10);
    expect(roadPoint(link, (start + end) / 2).y).toBeCloseTo(link.road[(link.road.length - 1) / 2]);
  }
});

test('adjacent underground tubes can share a lift chamber at right angles', () => {
  const sites = [...pair, site('c', 36, 36), site('d', 0, 36)];
  const plans = ['ab', 'bc', 'cd', 'da'].map(([from, to]) => ({
    ...plan,
    from,
    to,
    levelA: -1,
    levelB: -1,
  }));
  const routes = districtRoutes(sites, flat, plans);
  expect(routes.map((l) => l.a.id + l.b.id)).toEqual(['ab', 'bc', 'cd', 'da']);
  expect(routes.every((line) => line.road.length === 0 && line.levelA === -1)).toBe(true);
});

test('a missing terrain sample is shared across identical ports, then rechecked on a rebuild', () => {
  let loaded = false,
    samples = 0;
  const surface = () => {
    samples++;
    return loaded ? 0 : undefined;
  };
  expect(districtRoutes(pair, surface)).toEqual([]);
  expect(samples).toBe(1);
  loaded = true;
  expect(districtRoutes(pair, surface)).toHaveLength(1);
});

test('a modular tower retains one exterior entrance after three street docks', () => {
  const sites = [...pair, site('c', -36), site('d', 0, 36), site('e', 0, -36)];
  const plans = ['b', 'c', 'd', 'e'].map((to) => ({ ...plan, to, levelA: 0, levelB: 0 }));
  const built = plans.slice(0, 3);
  expect(planRoute(sites, flat, plans[3], built).error).toMatch(/entrance/);
  expect(planRoute(sites, flat, { ...plans[3], levelA: 1, levelB: 1 }, built).link).toBeDefined();
});

test('an overpass must clear both the lower sleeve and shuttle roof at the crossing', () => {
  const sites = [pair[0], site('b', 42), site('c', 21, -21), site('d', 21, 21)];
  const upper = { ...plan, from: 'c', to: 'd', levelA: 3, levelB: 3, roadLift: 10 };
  const approved = planRoute(sites, flat, upper, [plan]);
  expect(approved.error).toBeUndefined();
  expect(approved.link?.road.length).toBeGreaterThan(2);
  expect(planRoute(sites, flat, { ...upper, levelA: 2, levelB: 2 }, [plan]).error).toMatch(
    /crosses/
  );
  expect(planRoute(sites, flat, { ...upper, roadLift: 2.7 }, [plan]).error).toMatch(/shuttle/i);
  expect(planRoute(sites, flat, { ...upper, roadLift: 9 }, [plan]).error).toMatch(/shuttle/i);
  expect(planRoute(sites, flat, { ...upper, roadLift: 0 }, [plan]).link?.road).toEqual([]);
  const built = districtRoutes(sites, flat, [plan, upper]);
  expect(built.slice(0, 2).map((l) => l.a.id + l.b.id)).toEqual(['ab', 'cd']);
});

test('a rising tube clears a crossing on the low side and collides further uphill', () => {
  function crossing(x: number) {
    const sites = [pair[0], site('b', 42, 0, 5), site('c', x, -21, 2), site('d', x, 21, 2)];
    return planRoute(sites, flat, { ...plan, from: 'c', to: 'd', levelA: 2, levelB: 2 }, [plan]);
  }
  expect(crossing(12).error).toBeUndefined();
  expect(crossing(23).error).toMatch(/crosses/);
});

test('adding a depot under a passage moves a pier, while its roof blocks a street tube and B1 protects the foundations', () => {
  const before = planRoute(pair, flat, plan).link;
  const foot = before?.piers?.[0];
  if (!before || !foot) throw new Error('Expected an elevated passage with piers');
  const center = point(before, foot.d, foot.side);
  const depot = {
    ...site('depot', center.x, center.z),
    blueprintId: 'storage_depot_01',
    floorPlan: undefined,
  };
  const sites = [...pair, depot];
  const revised = planRoute(sites, flat, plan);
  expect(revised.error).toBeUndefined();
  expect(revised.link?.piers).not.toContainEqual(foot);
  expect(planRoute(sites, flat, { ...plan, levelA: 0, levelB: 0 }).error).toMatch(/building/);
  expect(planRoute(sites, flat, { ...plan, levelA: -1, levelB: -1 }).error).toMatch(/undermine/);
  const roadDepot = { ...depot, position: { x: 18, y: 0, z: -ROAD_SIDE } };
  const roadSites = [...pair, roadDepot];
  expect(planRoute(roadSites, flat, plan).link?.road).toEqual([]);
  expect(planRoute(roadSites, flat, { ...plan, roadLift: 1.5 }).error).toMatch(/road/i);
  expect(planRoute(roadSites, flat, { ...plan, roadLift: 3.5 }).link?.road.length).toBeGreaterThan(
    2
  );
});

test('transverse pipe runs block street docks and at-grade roads, leaving clear elevated corridors', () => {
  const pipe = (id: string, z: number) => ({
    ...site(id, 18, z),
    blueprintId: 'pipe_joint_01',
    floorPlan: undefined,
  });
  const sites = [...pair, pipe('up', -10), pipe('down', 10)];
  const utilities = [
    {
      id: 'hose',
      kind: 'pipe' as const,
      from: 'up',
      to: 'down',
      bends: [],
      item: '',
      reserve: 0,
      fast: false,
      sections: 3,
      progress: 0,
      paused: false,
    },
  ];
  const street = { ...plan, levelA: 0, levelB: 0 };
  expect(planRoute(sites, flat, street).link).toBeDefined();
  expect(planRoute(sites, flat, street, [], utilities).error).toMatch(/utility/);
  expect(districtRoutes(sites, flat, [plan], utilities)[0].road).toEqual([]);
  expect(
    planRoute(sites, flat, { ...plan, roadLift: 2 }, [], utilities).link?.road.length
  ).toBeGreaterThan(2);
});
