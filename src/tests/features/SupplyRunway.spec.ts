import { expect, it } from 'vitest';
import {
  supplySources,
  occupiedGround,
  storedRunway,
  replacementSite,
  chooseReplacement,
  type ReplacementSuggestion,
  type SupplyWorld,
} from '@/models/machines/SupplyRunway';
import { newProduction } from '@/models/machines/Production';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
const world = (): SupplyWorld => ({
  sites: [
    {
      id: 'c',
      blueprintId: 'excavator_01',
      position: { x: 6, y: 0, z: 6 },
      globalPosition: { x: 106, y: 0, z: 206 },
    },
  ],
  production: newProduction(),
  context: {
    engineOrigin: { x: 100, z: 200 },
    resourceFrame: { version: 1, origin: { x: 100, z: 200 } },
  },
  spent: {},
  stored: {},
  food: 2,
  residents: 2,
  disabled: {},
  polarSpent: {},
});
it('reports finite extraction time and suggests another non-renewed cell before exhaustion', () => {
  const w = world(),
    key = 'regolith-v1:8:17';
  w.production.groundSpent[key] = 110;
  const source = supplySources(w)[0];
  expect(source.capacity).toBe(120);
  expect(source.seconds).toBe(50);
  expect(source.critical).toBe(true);
  w.disabled.c = true;
  expect(supplySources(w)[0]).toMatchObject({ active: false, critical: true });
  const point = replacementSite(source, w)!;
  expect(point).toBeDefined();
  expect(Math.hypot(point.x - 106, point.z - 206)).toBeGreaterThanOrEqual(12);
  expect(w.production.groundSpent[key]).toBe(110);
});
it('reports stored runway separately from pumping and stays stable across engine origins', () => {
  const w = world();
  w.sites = [
    ...w.sites,
    { id: 'tank', blueprintId: 'water_tank_01', position: { x: 0, y: 0, z: 0 } },
  ];
  w.stored.tank = 1;
  expect(storedRunway(w)).toMatchObject({ waterSeconds: 150, foodSeconds: 300 });
  const before = supplySources(w)[0];
  w.context.engineOrigin = { x: 900, z: 900 };
  w.sites[0].position = { x: -794, y: 0, z: -694 };
  expect(supplySources(w)[0].key).toBe(before.key);
});

it('prefers a useful reserve over the nearest barely viable lens without mutating candidates', () => {
  const near: ReplacementSuggestion = {
    x: 12,
    y: 0,
    z: 0,
    left: 19,
    capacity: 19,
    seconds: 190,
    distance: 12,
    preferred: false,
  };
  const strong: ReplacementSuggestion = {
    x: 24,
    y: 0,
    z: 0,
    left: 40,
    capacity: 40,
    seconds: 400,
    distance: 24,
    preferred: true,
  };
  const candidates = [near, strong];
  expect(chooseReplacement(candidates)).toBe(strong);
  expect(candidates).toEqual([near, strong]);
  expect(chooseReplacement([near])).toBe(near);
  expect(chooseReplacement([])).toBeUndefined();
});
it('preserves the six metre exclusion at cell boundaries and in mixed coordinate frames', () => {
  const w = world();
  w.sites = [
    ...w.sites,
    { id: 'tank', blueprintId: 'water_tank_01', position: { x: 19, y: 0, z: -10 } },
  ];
  const occupied = occupiedGround(w);
  for (let x = 96; x < 130; x += 0.5)
    for (let z = 180; z < 216; z += 0.5) {
      const expected = Math.hypot(x - 106, z - 206) < 6 || Math.hypot(x - 119, z - 190) < 6;
      expect(occupied({ x, y: 0, z })).toBe(expected);
    }
});

it('reports a full ore reserve as healthy even when the regolith cell underneath is exhausted', () => {
  const w = world();
  const deposit = candidatesNear({ x: 106, y: 0, z: 206 }, 48, () => 0).find(
    (candidate) => candidate.itemId === 'iron_ore'
  )!;
  w.production.ore = discoverOre(newOreState(), [deposit]);
  w.production.units.c = { stock: {}, batches: 0, progress: 0, oreDepositId: deposit.id };
  w.production.groundCapacity!['regolith-v1:8:17'] = 360;
  w.production.groundSpent['regolith-v1:8:17'] = 360;
  const source = supplySources(w)[0];
  expect(source).toMatchObject({
    kind: 'Iron Ore',
    key: deposit.id,
    oreDepositId: deposit.id,
    left: 48,
    capacity: 48,
    seconds: 240,
    critical: false,
  });
  expect(replacementSite(source, w)).toBeUndefined();
});

it('reports ore depletion and its own reserve without inventing ordinary quarry replacement points', () => {
  const w = world();
  const deposit = candidatesNear({ x: 106, y: 0, z: 206 }, 48, () => 0).find(
    (candidate) => candidate.itemId === 'silica_ore'
  )!;
  w.production.ore = discoverOre(newOreState(), [deposit]);
  w.production.ore.deposits[deposit.id].spent = 48;
  w.production.units.c = { stock: {}, batches: 0, progress: 0, oreDepositId: deposit.id };
  const source = supplySources(w)[0];
  expect(source).toMatchObject({
    kind: 'Silica Ore',
    key: deposit.id,
    oreDepositId: deposit.id,
    left: 0,
    capacity: 48,
    seconds: 0,
    critical: true,
  });
  expect(replacementSite(source, w)).toBeUndefined();
  expect(w.production.groundSpent).toEqual({});
});

it('returns to regolith forecasts when ore assignment is cleared and never substitutes regolith for a missing assigned vein', () => {
  const w = world();
  const ordinary = supplySources(w)[0];
  w.production.units.c = {
    stock: {},
    batches: 0,
    progress: 0,
    oreDepositId: 'ore-v1:raster:unknown',
  };
  expect(supplySources(w)).toEqual([]);
  // Also decline an outdated ordinary source card when its machine changed work modes.
  expect(replacementSite(ordinary, w)).toBeUndefined();
  delete w.production.units.c.oreDepositId;
  const restored = supplySources(w)[0];
  expect(restored.kind).toBe('Regolith');
  expect(restored.key).toBe(ordinary.key);
  expect(restored.oreDepositId).toBeUndefined();
  expect(replacementSite(restored, w)).toBeDefined();
  Reflect.set(w.production.units.c, 'oreDepositId', null);
  expect(supplySources(w)[0].kind).toBe('Regolith');
});
