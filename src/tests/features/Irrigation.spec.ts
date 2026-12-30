import { describe, it, expect } from 'vitest';
import {
  EXTRACTOR,
  SEEDER,
  TANK,
  FARM,
  CELL,
  routeWater,
  irrigate,
  survey,
  surveyIntake,
} from '@/models/machines/Irrigation';

const site = (id: string, x: number, blueprintId = SEEDER) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
});
const pump = site('p', 0, EXTRACTOR);
it('draws from touching cells, prefers the richest lens, and conserves each deposit', () => {
  const spent: Record<string, number> = {};
  for (let z = -1; z <= 1; z++)
    for (let x = -1; x <= 1; x++) {
      const cell = survey({ x: x * CELL, z: z * CELL });
      spent[cell.key] = cell.capacity;
    }
  const neighbour = survey({ x: CELL, z: 0 });
  spent[neighbour.key] = neighbour.capacity - 0.1;
  expect(surveyIntake(pump, spent).key).toBe(neighbour.key);
  const c = routeWater([pump, site('tank', 5, TANK)], {}, 1, spent);
  expect(c.get('p')!.depositKey).toBe(neighbour.key);
  expect(c.get('p')!.drawn).toBeCloseTo(0.1);
  spent[neighbour.key] += c.get('p')!.drawn;
  expect(surveyIntake(pump, spent).left).toBe(0);
});
describe('Moss irrigation', () => {
  it('limits flow by both pump capacity and grid efficiency', () => {
    const beds = [1, 2, 3, 4].map((x) => site(String(x), x));
    const network = routeWater([pump, ...beds], {}, 0.5);
    expect(network.get('p')?.litresPerMinute).toBe(3);
    expect(network.get('1')?.litresPerMinute).toBe(0.75);
    expect(routeWater([pump, ...beds], {}, 0).get('2')?.litresPerMinute).toBe(0);
  });
  it('uses stable ties, reroutes around standby and respects range', () => {
    const sites = [pump, site('a', 36, EXTRACTOR), site('b', 18), site('far', 55)];
    expect(routeWater(sites, {}, 1).get('b')?.source?.id).toBe('a');
    expect(routeWater(sites, { a: true }, 1).get('b')?.source?.id).toBe('p');
    expect(routeWater(sites, {}, 1).get('far')?.source).toBeUndefined();
  });
  it('finishes in 60 ticks and releases capacity', () => {
    let irrigatedLitres = 0;
    for (let i = 0; i < 60; i++) irrigatedLitres = irrigate(irrigatedLitres, 2, 1);
    expect(irrigatedLitres).toBe(2);
    expect(routeWater([pump, { ...site('b', 3), irrigatedLitres }], {}, 1).get('p')?.clients).toBe(
      0
    );
  });
});

describe('Hydroponic demand', () => {
  it('shares pantry space when a pump draws from a wet neighbouring lens', () => {
    const center = survey({ x: 0, z: 0 });
    const spent = { [center.key]: center.capacity };
    expect(surveyIntake(pump, spent).key).not.toBe(center.key);
    const routes = routeWater(
      [pump, site('a', 2, FARM), site('tank', 60, TANK), site('b', 61, FARM)],
      {}, 1, spent, { tank: 1 }, 1, 0.008
    );
    expect(routes.get('p')?.drawn).toBeCloseTo(0.002, 9);
    expect(routes.get('tank')?.storedDelta).toBeCloseTo(-0.002, 9);
    expect(routes.get('a')?.litresPerMinute).toBeCloseTo(0.12, 9);
    expect(routes.get('b')?.litresPerMinute).toBeCloseTo(0.12, 9);
  });
  it('shares a nearly full pantry across networks, ignoring offline and dry beds', () => {
    const sites = [
      pump,
      site('a', 2, FARM),
      site('tank', 60, TANK),
      site('b', 61, FARM),
      site('empty', 120, TANK),
      site('dry', 129, FARM),
      site('orphan', 190, FARM),
      site('off', 1, FARM),
    ];
    const route = (open: number) => routeWater(sites, { off: true }, 1, {}, { tank: 1 }, 1, open);
    const partial = route(0.008);
    expect(partial.get('p')?.drawn).toBeCloseTo(0.002, 9);
    expect(partial.get('tank')?.storedDelta).toBeCloseTo(-0.002, 9);
    for (const id of ['a', 'b']) expect(partial.get(id)?.litresPerMinute).toBeCloseTo(0.12, 9);
    for (const id of ['dry', 'orphan', 'off']) expect(partial.get(id)?.litresPerMinute).toBe(0);
    expect(route(1).get('a')?.litresPerMinute).toBe(1);
    for (const open of [0, -1]) {
      expect(route(open).get('p')?.drawn).toBe(0);
      expect(route(open).get('a')?.status).toBe('Pantry full');
      expect(route(open).get('tank')?.storedDelta).toBe(0);
    }
  });
  it('keeps moss at full flow when crops throttle down', () => {
    const routes = routeWater(
      [pump, site('farm', 2, FARM), site('moss', 3)],
      {},
      1,
      {},
      {},
      1,
      0.01
    );
    expect(routes.get('moss')?.litresPerMinute).toBe(2);
    expect(routes.get('farm')?.litresPerMinute).toBeCloseTo(0.3);
  });
});
