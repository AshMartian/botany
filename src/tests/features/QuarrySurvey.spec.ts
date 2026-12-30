import { expect, it, vi } from 'vitest';
import { newBiosphere } from '@/models/biology/Biosphere';
import {
  groundDeposit,
  newProduction,
  unitFor,
  type ProductionNavigation,
  type ProductionSite,
} from '@/models/machines/Production';
import {
  discoverQuarryOre,
  quarryReserve,
  QUARRY_SURVEY_RANGE,
  surveyQuarry,
  validateQuarry,
} from '@/models/machines/QuarrySurvey';
import { distance } from '@/models/building/SitePlan';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  validOreState,
} from '@/models/terrain/UndergroundOre';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error('Expected a matching survey result.');
  return value;
}

function setup() {
  const position = { x: 126, y: 5, z: 126 };
  const source: ProductionSite = {
    id: 'spent',
    blueprintId: 'excavator_01',
    position: { x: 6, y: 5, z: 6 },
    globalPosition: position,
  };
  const navigation: ProductionNavigation = {
    engineOrigin: { x: 120, z: 120 },
    ground: { obstacles: [], sample: () => 5 },
  };
  const state = newProduction();
  const deposit = groundDeposit(source, {});
  state.groundSpent[deposit.key] = 120;
  const sites = [source];
  const scan = () => surveyQuarry(source, sites, state, navigation);
  return { source, sites, state, navigation, position, scan };
}

it('uses the production budget, preserves old saves and searches in world coordinates', () => {
  const { source, sites, state, navigation, position, scan } = setup();
  expect(quarryReserve(source, state)).toEqual({
    key: 'regolith-v1:10:10',
    itemId: 'regolith',
    left: 0,
    capacity: 120,
  });
  const before = structuredClone(state);
  const site = required(scan());
  expect(site).toMatchObject({ itemId: 'regolith', capacity: 360, left: 360 });
  expect(site.distance).toBe(distance(site.position, position));
  expect(site.distance).toBeLessThanOrEqual(QUARRY_SURVEY_RANGE);
  expect(site.key).toBe(groundDeposit({ ...source, globalPosition: site.position }, {}).key);
  expect(validateQuarry(site, source, sites, state, navigation)).toBeNull();
  navigation.engineOrigin = { x: 200, z: 240 };
  expect(scan()).toEqual(site);
  expect(state).toEqual(before);
  expect(discoverQuarryOre(source, state, navigation)).toBe(0);
  expect(state.ore).toBeUndefined();
  unitFor(state, source.id).excavationPlan = { mode: 'tunnel', yaw: 0, pitch: 0 };
  expect(scan()).toBeUndefined();
  expect(quarryReserve(source, state)).toBeUndefined();
  expect(quarryReserve({ ...source, blueprintId: 'storage_depot_01' }, state)).toBeUndefined();
});

it('rejects depleted, claimed and worked cells even when a different rim is free', () => {
  const { source, sites, state, navigation, scan } = setup();
  const a = required(scan());
  const options = { excludedKeys: [a.key] };
  expect(required(surveyQuarry(source, sites, state, navigation, options)).key).not.toBe(a.key);
  expect(validateQuarry(a, source, sites, state, navigation, options)).toBeTruthy();
  state.groundCapacity = { [a.key]: 180 };
  state.groundSpent[a.key] = 180;
  expect(validateQuarry(a, source, sites, state, navigation)).toBeTruthy();
  const b = required(scan());
  expect(b.key).not.toBe(a.key);
  const occupant = { ...source, id: 'claimed', globalPosition: b.position };
  sites.push(occupant);
  const c = required(scan());
  expect([a.key, b.key]).not.toContain(c.key);
  state.excavation = newExcavation();
  state.excavation.autoOrdinal[c.key.slice('regolith-v1:'.length)] = 360;
  const d = required(scan());
  expect([a.key, b.key, c.key]).not.toContain(d.key);
  state.groundSpent[d.key] = 70;
  expect(scan()?.key).not.toBe(d.key);
});

it('requires loaded, level ground, a usable approach and a bounded number of freight probes', () => {
  const { source, sites, state, navigation, scan } = setup();
  const rejected = new Set<string>();
  let cursor = 0;
  const canPlace = vi.fn((point: { x: number; z: number }) => {
    const location = JSON.stringify(point);
    if (rejected.size === 8) return !rejected.has(location);
    rejected.add(location);
    return false;
  });
  expect(
    surveyQuarry(source, sites, state, navigation, {
      canPlace,
      onCursor: (n) => {
        cursor = n;
      },
    })
  ).toBeUndefined();
  expect(canPlace).toHaveBeenCalledTimes(8);
  expect(surveyQuarry(source, sites, state, navigation, { canPlace, cursor })).toBeDefined();
  const first = required(scan());
  const second = required(
    surveyQuarry(source, sites, state, navigation, {
      canPlace: (point) => distance(point, first.position) > 5,
    })
  );
  expect(distance(second.position, first.position)).toBeGreaterThan(5);
  const face = {
    x: Math.floor(first.position.x / 12) * 12 + 1,
    z: Math.floor(first.position.z / 12) * 12 + 1,
  };
  navigation.ground.loaded = (p) => distance(p, face) > 0.01;
  expect(validateQuarry(first, source, sites, state, navigation)).toBeTruthy();
  navigation.ground.loaded = () => false;
  expect(scan()).toBeUndefined();
  navigation.ground.loaded = () => true;
  navigation.ground.sample = () => null;
  expect(scan()).toBeUndefined();
  navigation.ground.sample = () => Number.NaN;
  expect(scan()).toBeUndefined();
  navigation.ground.sample = (p) => p.x * 0.3;
  expect(scan()).toBeUndefined();
  navigation.ground.sample = (p) =>
    p.x === first.position.x && p.z === first.position.z ? 5.3 : 5;
  expect(validateQuarry(first, source, sites, state, navigation)).toBeTruthy();
  navigation.ground.sample = () => 5.00001;
  expect(validateQuarry(first, source, sites, state, navigation)).toBeNull();
  navigation.ground.sample = () => 5;
  expect(
    validateQuarry(first, source, sites, state, navigation, { anchor: { x: 130, y: 5, z: 134 } })
  ).toBeNull();
  navigation.ground.obstacles = [{ id: 'boulder', x: 130, z: 134, radius: 1 }];
  expect(
    validateQuarry(first, source, sites, state, navigation, { anchor: { x: 130, y: 5, z: 134 } })
  ).toBeTruthy();
});

it('rechecks the exact site and its workface for construction, traffic, crop, line and terrain conflicts', () => {
  const { source, sites, state, navigation, scan } = setup();
  const first = required(scan());
  const check = () => validateQuarry(first, source, sites, state, navigation);
  const { x, y, z } = first.position;
  expect(
    validateQuarry({ ...first, position: { x, y: y - 1, z } }, source, sites, state, navigation)
  ).toBeTruthy();
  sites.push({
    ...source,
    id: 'store',
    blueprintId: 'storage_depot_01',
    globalPosition: first.position,
  });
  expect(check()).toBeTruthy();
  sites.pop();
  navigation.ground.obstacles = [{ id: 'foot', x, z, radius: 0.5 }];
  expect(check()).toBeTruthy();
  navigation.ground.obstacles = [];
  state.biology = newBiosphere();
  state.biology.patches.a = { x, z, radius: 4, carry: 0, quality: 0.5 };
  expect(check()).toBeTruthy();
  delete state.biology;
  state.roads = {
    nodes: [
      { id: 'a', x, y, z: z - 20 },
      { id: 'b', x, y, z: z + 20 },
    ],
    edges: [{ id: 'edge', from: 'a', to: 'b', piers: [], heights: [5, 5], lift: 0 }],
  };
  expect(check()).toBeTruthy();
  delete state.roads;
  for (const [id, dz] of [
    ['a', -20],
    ['b', 20],
  ] as const)
    sites.push({
      ...source,
      id,
      blueprintId: 'power_pylon_01',
      globalPosition: { x, y, z: z + dz },
    });
  expect(check()).toBeNull();
  state.lines = [
    {
      id: 'line',
      from: 'a',
      to: 'b',
      kind: 'wire',
      bends: [],
      reserve: 0,
      item: 'regolith',
      sections: 5,
      progress: 0,
      paused: false,
      fast: false,
    },
  ];
  expect(check()).toBeTruthy();
  delete state.lines;
  state.excavation = newExcavation();
  state.excavation.patches.a = {
    key: 'a',
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 128,
    origin: { x: x - 0.5, y: -27, z: z - 0.5 },
    nx: 2,
    nz: 2,
    width: 1,
    depth: 1,
    heights: [5, 5, 5, 5],
    cuts: [],
  };
  expect(check()).toBeTruthy();
  expect(scan()?.key).not.toBe(first.key);
});

it.each(['iron_ore', 'silica_ore'] as const)(
  'discovers only fresh %s, preserving spent ore and cargo across retries',
  (item) => {
    const { source, sites, state, navigation, position, scan } = setup();
    const deposits = candidatesNear(position, QUARRY_SURVEY_RANGE, () => 5);
    const old = required(deposits.find((d) => d.itemId === item));
    const wrong = required(deposits.find((d) => d.itemId !== item));
    state.ore = discoverOre(newOreState(), [old, wrong]);
    state.ore.deposits[old.id].spent = old.capacity;
    unitFor(state, source.id).oreDepositId = old.id;
    expect(quarryReserve(source, state)).toMatchObject({ key: old.id, left: 0, itemId: item });
    expect(scan()).toBeUndefined();
    navigation.ground.loaded = () => false;
    expect(discoverQuarryOre(source, state, navigation)).toBe(0);
    navigation.ground.loaded = () => true;
    const expected = deposits.filter((d) => d.itemId === item && d.id !== old.id);
    expect(discoverQuarryOre(source, state, navigation)).toBe(expected.length);
    expect(validOreState(state.ore)).toBe(true);
    const fresh = required(scan());
    expect(fresh.itemId).toBe(item);
    expect(expected.map((d) => d.id)).toContain(fresh.oreDepositId);
    const target = state.ore.deposits[fresh.key];
    expect(distance(fresh.position, target.center)).toBeGreaterThanOrEqual(6);
    expect(distance(fresh.position, target.center)).toBeLessThanOrEqual(24);
    expect(validateQuarry(fresh, source, sites, state, navigation)).toBeNull();
    const other = { ...source, id: 'other', globalPosition: { x: 188, y: 5, z: 188 } };
    sites.push(other);
    unitFor(state, other.id).oreDepositId = fresh.oreDepositId;
    expect(validateQuarry(fresh, source, sites, state, navigation)).toBeTruthy();
    sites.pop();
    target.spent = target.capacity;
    const snapshot = structuredClone(state);
    expect(discoverQuarryOre(source, state, navigation)).toBe(0);
    expect(scan()?.key).not.toBe(fresh.key);
    expect(state).toEqual(snapshot);
    expect(state.ore.deposits[old.id].spent).toBe(old.capacity);
    expect(state.ore.loose).toEqual({});
    expect(state.units[source.id].stock).toEqual({});
    expect(state.ore.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
    state.units[source.id].oreDepositId = 'missing';
    expect(scan()).toBeUndefined();
    expect(discoverQuarryOre(source, state, navigation)).toBe(0);
  }
);
