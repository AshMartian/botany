import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, test } from 'vitest';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { SEEDER, TANK, LANDER, type Site } from '@/models/machines/Irrigation';

beforeEach(() => {
  localStorage.removeItem('terraform-colony-v1');
  setActivePinia(createPinia());
});

test('one earned module applies at a time and stacks with purchased upgrades', () => {
  const c = useColonyStore();
  const d = c.data;
  d.core = 'Seismic';
  expect(c.drillCost).toBe(30);
  d.dug = true;
  expect(c.drillCost).toBe(24);
  d.xp = 40;
  c.upgrade('mining');
  c.upgrade('prospecting');
  expect(c.drillCost).toBe(12);
  expect(c.range).toBe(2);
  d.core = 'Orbital';
  expect(c.flightTime).toBe(60);
  d.landed = true;
  expect(c.flightTime).toBe(51);
  expect(c.drillCost).toBe(15);
  c.upgrade('logistics');
  expect(c.flightTime).toBe(34);
  d.core = 'Nursery';
  expect(c.flightTime).toBe(40);
  expect(c.mossRate).toBe(2);
  d.green = true;
  expect(c.mossRate).toBe(2.5);
  c.upgrade('pumping');
  expect(c.mossRate).toBe(2.5);
  expect(c.lifetimeXP).toBe(40);
});

test('orbital only accelerates powered work after equipping, preserving progress across swaps', () => {
  const c = useColonyStore();
  const pad = { id: 'pad', blueprintId: LANDER, position: { x: 0, y: 0, z: 0 } };
  c.setRoute('pad', 'iron');
  const route = c.data.flights.pad;
  c.data.landed = true;
  const ticks = (n: number, power = 1) => {
    for (let i = 0; i < n; i++) c.tick([pad], new Map(), power, 0);
  };
  ticks(40);
  c.data.core = 'Orbital';
  ticks(10, 0);
  expect(route.elapsed).toBe(40);
  ticks(8);
  c.data.core = 'Standard';
  expect(route.elapsed).toBeCloseTo(40 + (8 * 60) / 51);
  c.data.core = 'Orbital';
  ticks(8);
  expect(route.waiting).toBe(0);
  ticks(1);
  expect(route.waiting).toBe(4);
  expect(route.elapsed).toBe(0);
});

test('Nursery accelerates actual bed flow with a two litre cap and one maturity reward', () => {
  const c = useColonyStore();
  c.data.green = true;
  c.data.core = 'Nursery';
  const sites: Site[] = [TANK, SEEDER, 'solar_array_01', 'solar_array_01'].map(
    (blueprintId, i) => ({ id: String(i), blueprintId, position: { x: i, y: 0, z: 0 } })
  );
  const buildings = useBuildingStore();
  buildings.placedBuildings = sites as typeof buildings.placedBuildings;
  const m = useMachineStore();
  c.data.stored['0'] = 2;
  const tick = () => c.tick(buildings.placedBuildings, m.irrigation, 1, 0);
  expect(m.irrigation.get('1')?.litresPerMinute).toBeCloseTo(2.5);
  for (let i = 0; i < 47; i++) tick();
  expect(c.data.green).toBe(true);
  expect(c.data.xp).toBe(0);
  tick();
  expect(buildings.placedBuildings[1].irrigatedLitres).toBe(2);
  expect(c.data.stored['0']).toBeCloseTo(0);
  tick();
  expect(c.data.xp).toBe(10);
});
