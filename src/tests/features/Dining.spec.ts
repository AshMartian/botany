import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import { newProduction, unitFor, type ProductionSite } from '@/models/machines/Production';
import { initial, validateColony } from '@/models/ColonyState';
import { allocateBeds, restoreResidents, SOL } from '@/services/Residents';
import { advanceMeals, diningStatus, availableRations, mealRoute } from '@/services/Dining';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useSupplyStore } from '@/stores/supplyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { failRecord, freshStorage, seedColony, seedSites } from '../persistence/gameStorage';

freshStorage();
function site(id: string, blueprintId: string, x: number, z: number, reversed = false) {
  return {
    id,
    blueprintId,
    position: { x, y: 0, z },
    anchorVersion: 2 as const,
    rotation: { x: 0, y: reversed ? 1 : 0, z: 0, w: reversed ? 0 : 1 },
    placedByPlayerId: 'dining',
  };
}
const home = site('home', 'habitat_dome_01', 0, 0);
const table = site('table', 'restaurant_01', 0, 18, true);
const shop = site('shop', 'grocery_01', -12, 19, true);
function dinner(count = 2) {
  const d = initial(),
    p = newProduction();
  d.clock = 95;
  d.food = 3;
  d.settlers = count;
  allocateBeds(d, ['home']);
  unitFor(p, table.id).stock.food = 1;
  unitFor(p, shop.id).stock.food = 1;
  const sites: ProductionSite[] = [home, table, shop];
  const step = (until: number) => {
    while (d.clock < until) {
      d.clock++;
      const fed = advanceMeals(d, sites, p, () => 1);
      d.food -= (d.settlers - fed.size) / 300;
    }
  };
  return { d, p, sites, step };
}

it('one final seat portion is reserved, then the next resident takes the nearest stocked alternative', () => {
  const { d, p, sites, step } = dinner();
  const [first, second] = d.residents;
  step(100);
  expect(first.meal?.site).toBe(table.id);
  expect(second.meal?.site).toBe(shop.id);
  expect(diningStatus(table, sites, d.residents, d.disabled)).toEqual({
    homes: 1,
    seats: 4,
    guests: 1,
    reserved: 1,
  });
  expect(mealRoute(home, table, first, 96)).toMatchObject({ x: -1.5, z: 5.5 });
  expect(mealRoute(home, table, first, 116)).toMatchObject({ activity: 1, floor: 1 });
  step(116);
  expect(first.mealSeconds).toBe(295);
  expect(second.mealSeconds).toBe(300);
  expect(p.units.shop.stock.food).toBe(0);
  expect(p.units.table.stock.food).toBe(0);
  step(131);
  expect(second.mealSeconds).toBe(300);
  step(132);
  expect(second.mealSeconds).toBe(299);
  step(148);
  expect(first.meal).toBeUndefined();
  expect(second.meal).toBeUndefined();
  expect(d.food + (first.mealSeconds! + second.mealSeconds!) / 300).toBeCloseTo(5 - (2 * 53) / 300);
});

it('ignores blocked or distant walks, cancels a closed reservation and never deletes a paid meal', () => {
  const { d, p, sites, step } = dinner(1);
  const r = d.residents[0];
  sites.push(site('rock', 'storage_depot_01', 0, 10));
  expect(diningStatus(table, sites, d.residents, d.disabled).homes).toBe(0);
  expect(
    diningStatus(site('far', 'restaurant_01', 0, 60, true), sites, d.residents, d.disabled).homes
  ).toBe(0);
  step(96);
  expect(r.meal?.site).toBe('shop');
  d.disabled.shop = true;
  step(97);
  expect(r.meal).toBeUndefined();
  expect(p.units.shop.stock.food).toBe(1);
  sites.pop();
  d.food = 0;
  r.nutrition = 5;
  step(114);
  expect(r.meal?.served).toBe(true);
  d.disabled.table = true;
  step(115);
  expect(r.meal).toBeUndefined();
  expect(r.mealSeconds).toBe(298);
  expect(p.units.table.stock.food).toBe(0);
});

it('counts only stocked, reachable venues once through reservation, service and manual closure', () => {
  const { d, p, sites, step } = dinner(1);
  const reserve = (power = 1) => availableRations(d, sites, p, () => power);
  expect(reserve().total).toBe(5);
  expect(reserve(0).total).toBe(4);
  step(96);
  expect(reserve().admission).toBeCloseTo(5 - 1 / 300);
  step(112);
  expect(reserve().total).toBeCloseTo(5 - 17 / 300);
  d.disabled.shop = true;
  expect(reserve().total).toBeCloseTo(4 - 17 / 300);
  d.residents[0].mealSeconds = 450;
  expect(reserve().admission).toBeCloseTo(d.food + 1);
  expect(reserve().total).toBeCloseTo(d.food + 1.5);
});

it('prepaid carry never drifts across repeated sols or bypasses resident validation', () => {
  const { d, p, step } = dinner(1);
  let delivered = 2;
  for (let i = 0; i < 60; i++) {
    step(d.clock + SOL);
    validateColony(d);
    d.residents = restoreResidents(d.residents, 1);
    delivered += 1 - p.units.table.stock.food;
    p.units.table.stock.food = 1;
  }
  expect(
    d.food +
      p.units.table.stock.food +
      p.units.shop.stock.food +
      (d.residents[0].mealSeconds ?? 0) / 300
  ).toBeCloseTo(3 + delivered - (60 * SOL) / 300);
  d.residents[0].mealSeconds = 999;
  expect(() => validateColony(d)).toThrow(/residents/);
});

it('persists service in one production transaction, protects booked stock and retries failed pickup once', async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('dining');
  await useInventoryStore().initializeInventory('dining');
  const buildings = useBuildingStore(),
    colony = useColonyStore(),
    p = useProductionStore();
  const sites = [
    home,
    table,
    site('tank', 'water_tank_01', -9, 2),
    site('wind', 'wind_turbine_01', 11, 2),
  ];
  buildings.placedBuildings = sites;
  await seedSites(sites);
  expect(await p.load()).toBe(true);
  Object.assign(colony.data, { clock: 95, settlers: 2, food: 3, stored: { tank: 16 } });
  await seedColony();
  expect(
    await p.transact(({ production }) => {
      unitFor(production, table.id).stock.food = 2;
      return '';
    })
  ).toBe(true);
  const step = async (n: number) => {
    for (let i = 0; i < n; i++) await p.tick(undefined, 'colony');
  };
  await step(16);
  expect(colony.data.clock).toBe(111);
  expect(colony.data.residents[0].meal).toMatchObject({ site: table.id, served: false });
  expect(await p.transfer(table.id, 'food', 1, 'withdraw')).toBe(false);
  expect(p.message).toContain('reserved');
  const failed = failRecord();
  try {
    await step(1);
  } finally {
    failed.mockRestore();
  }
  expect(p.data.units.table.stock.food).toBe(2);
  expect(colony.data.clock).toBe(111);
  await step(1);
  expect(p.data.units.table.stock.food).toBe(1);
  expect(colony.data.residents[0].mealSeconds).toBe(299);
  expect(await colony.save()).toBe(true);
  colony.$reset();
  p.$reset();
  expect(await p.load(sites)).toBe(true);
  await step(5);
  expect(p.data.units.table.stock.food).toBe(0);
  const [a, b] = colony.data.residents;
  expect(a.mealSeconds).toBe(294);
  expect(b.mealSeconds).toBe(298);
  expect(a.bonds[b.id]).toBeGreaterThan(0);
  expect(colony.data.food).toBeCloseTo(3 - (16 + 20) / 300);
  expect(useSupplyStore().reserves.food).toBeCloseTo(5 - 44 / 300);
  expect(
    await p.transact(({ production }) => {
      unitFor(production, table.id).stock.food = 1;
      return '';
    })
  ).toBe(true);
  expect(await useMachineStore().toggleMachineEnabled(table.id, false)).toBe(true);
  expect(a.meal).toBeUndefined();
  expect(a.mealSeconds).toBe(294);
  expect(await p.transfer(table.id, 'food', 1, 'withdraw')).toBe(true);
});

it.each([table, shop])(
  'moves one soy harvest through storage and a freezer to a resident via $blueprintId',
  async (venue) => {
    localStorage.clear();
    setActivePinia(createPinia());
    usePlayerStore().setPlayerId('dining');
    await useInventoryStore().initializeInventory('dining');
    const buildings = useBuildingStore(),
      colony = useColonyStore(),
      p = useProductionStore();
    const sites = [
      home,
      venue,
      site('garden', 'hydroponics_01', -24, 23),
      site('zone', 'storage_depot_01', -18, 23),
      site('chest', 'freezer_01', -10, 24),
      site('tank', 'water_tank_01', -23, 14),
      site('wind', 'wind_turbine_01', 11, 2),
      site('wind2', 'wind_turbine_01', 20, 2),
    ];
    buildings.placedBuildings = sites;
    await seedSites(sites);
    expect(await p.load()).toBe(true);
    Object.assign(colony.data, { clock: 45, settlers: 1, food: 3, stored: { tank: 16 } });
    await seedColony();
    const { newSoyTray } = await import('@/models/biology/Soy');
    const { quoteLine } = await import('@/models/building/SitePlan');
    const route = ['garden', 'zone', 'chest', venue.id];
    expect(
      await p.transact(({ production }) => {
        production.soy = { garden: { ...newSoyTray(14), auto: false } };
        production.lines = [];
        for (const [i, from] of route.slice(0, -1).entries()) {
          const line = {
            id: 'feed' + i,
            from,
            to: route[i + 1],
            kind: 'belt' as const,
            item: 'food',
            auto: true,
            reserve: 0,
            paused: false,
            fast: false,
            sections: 0,
            bends: [],
            progress: 0,
          };
          const quote = quoteLine(line, sites, production.lines);
          if (quote.issue) throw Error(quote.issue);
          line.sections = quote.sections;
          production.lines.push(line);
        }
        return '';
      }),
      p.message
    ).toBe(true);
    const changes = new Set<string>();
    for (let i = 0; i < 84; i++) {
      await p.tick(undefined, 'colony');
      for (const id of route) if (p.data.units[id]?.stock.food) changes.add(id);
    }
    expect(colony.data.clock, p.message).toBe(129);
    expect([...changes]).toEqual(route);
    expect(p.data.soy?.garden).toMatchObject({ harvests: 1, produce: 1, packed: 1 });
    const r = colony.data.residents[0];
    expect(r.meal).toMatchObject({ site: venue.id, served: true });
    expect(r.mealSeconds).toBe(venue.id === table.id ? 282 : 298);
    for (const id of route) expect(p.data.units[id].stock.food).toBe(0);
    expect(colony.data.food + r.mealSeconds! / 300).toBeCloseTo(4 + r.harvest - 84 / 300);
  }
);
