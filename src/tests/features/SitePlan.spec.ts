import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { it, expect } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { openDB } from 'idb';
import { intersectsRun, quoteLine, linePoints, type SiteLine } from '@/models/building/SitePlan';
import { routeWater } from '@/models/machines/Irrigation';
import {
  advanceProduction,
  restoreProduction,
  newProduction,
  unitFor,
} from '@/models/machines/Production';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { computePowerGridStats } from '@/stores/machineStore';

const site = (id: string, blueprintId: string, x: number, z = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'plan',
});
const line = (kind: SiteLine['kind'], from = 'a', to = 'b'): SiteLine => ({
  id: from + to,
  kind,
  from,
  to,
  bends: [],
  item: 'regolith',
  reserve: 0,
  fast: false,
  paused: false,
  progress: 0,
  sections: 2,
});
const storage = site('a', 'storage_depot_01', 0),
  factory = site('b', 'industrial_factory_01', 14);
it('quotes bends, validates obstacles, limits and endpoints, and preserves offsets during travel', () => {
  const l = line('belt'),
    sites = [storage, factory, site('c', 'water_tank_01', 5)];
  expect(quoteLine(l, sites, []).issue).toContain('bend');
  l.bends = [{ x: 5, z: 5 }];
  const q = quoteLine(l, sites, []);
  expect(q.issue).toBe('');
  expect(intersectsRun(q.points, l.kind, { x: 4, z: 4 }, 1)).toBe(true);
  expect(intersectsRun(q.points, l.kind, { x: 4, z: -2 }, 1)).toBe(false);
  expect(q.cost).toEqual({ Iron: 3, Wire: 3 });
  expect(quoteLine(l, sites, [l], l.id).cost).toEqual({ Iron: 1, Wire: 1 });
  expect(linePoints(l, { x: -100, z: 25 }, { x: -86, z: 25 })[1]).toEqual({ x: -95, z: 30 });
  expect(quoteLine({ ...l, to: 'c' }, sites, []).issue).toContain('destination');
  expect(quoteLine({ ...l, bends: [{ x: 2, z: 50 }] }, sites, []).issue).toContain('48 m');
  expect(quoteLine({ ...l, reserve: -1 }, sites, []).issue).toContain('whole');
});
it('relays power through enabled pylons only and accounts for belt load', () => {
  const sites = [
    site('a', 'solar_array_01', 0),
    site('p', 'power_pylon_01', 18),
    site('b', 'water_extractor_01', 32),
  ];
  const lines = [line('wire', 'a', 'p'), line('wire', 'p', 'b')];
  expect(computePowerGridStats(sites, {}, undefined, lines).totalDemandKw).toBe(7.2);
  expect(computePowerGridStats(sites, { p: true }, undefined, lines).totalDemandKw).toBe(8);
  expect(
    computePowerGridStats([storage, factory], {}, undefined, [{ ...line('belt'), fast: true }])
      .totalDemandKw
  ).toBe(20);
});
it('a dedicated pipe extends a finite tank, respects isolation and reverts to auto on pause', () => {
  const sites = [
    site('a', 'water_tank_01', 0),
    site('b', 'hydroponics_01', 24),
    site('c', 'water_tank_01', 28),
  ];
  const l = line('pipe');
  const flow = (disabled = {}) =>
    routeWater(sites, disabled, 1, {}, { a: 1 }, 1, true, {}, undefined, {}, 2, [l]);
  expect(flow().get('b')?.litresPerMinute).toBe(1);
  expect(flow().get('a')?.storedDelta).toBeCloseTo(-1 / 60);
  expect(flow({ a: true }).get('b')?.litresPerMinute).toBe(0);
  l.paused = true;
  expect(flow().get('b')?.source?.id).toBe('c');
});
it('moves only surplus, respects power and capacity, and cannot forward a delivery twice in one tick', () => {
  const state = newProduction(),
    l = line('belt');
  l.reserve = 2;
  l.fast = true;
  state.lines = [l, { ...line('belt', 'b', 'c'), progress: 3 }];
  const src = unitFor(state, 'a'),
    dst = unitFor(state, 'b');
  src.stock.regolith = 3;
  dst.stock.iron = 192;
  const step = (grid = 1) =>
    advanceProduction(
      state,
      [storage, factory, site('c', 'storage_depot_01', 30)],
      () => 1,
      {},
      undefined,
      undefined,
      1,
      grid
    );
  step();
  step();
  expect(l.status).toBe('Destination full');
  dst.stock.iron = 0;
  step(0);
  step(0);
  expect(src.stock.regolith).toBe(3);
  step();
  step();
  expect(dst.stock.regolith).toBe(1);
  step();
  step();
  step();
  expect(src.stock.regolith).toBe(2);
  expect(state.units.c.stock.regolith).toBe(1);
  expect(restoreProduction(JSON.parse(JSON.stringify(state))).lines).toEqual(state.lines);
  expect(() => restoreProduction({ ...state, lines: [{ ...l, item: 'invalid' }] })).toThrow(
    /site plan/
  );
  expect(restoreProduction(newProduction()).lines).toBeUndefined();
});
it('commits storage payment with the line, rolls back failed edits and restores saved settings', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('plan');
  await useInventoryStore().initializeInventory('plan');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const p = useProductionStore(),
    plan = useSitePlanStore();
  useBuildingStore().placedBuildings = [storage, factory];
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'a').stock = { iron: 2, wire: 2 };
    return '';
  });
  const l = line('belt');
  expect(await plan.commitLine(l), plan.message).toBe(true);
  expect(p.data.units.a.stock).toEqual({ iron: 0, wire: 0 });
  const id = plan.lines[0].id;
  expect(await plan.commitLine({ ...l, bends: [{ x: 7, z: 12 }] }, id)).toBe(false);
  expect(await plan.commitLine({ ...l, reserve: 3 }, id)).toBe(true);
  expect(await plan.changeLine(id)).toBe(true);
  await p.load();
  expect(plan.lines[0]).toMatchObject({ id, bends: [], reserve: 3, paused: true });
  expect(await plan.changeLine(id, true)).toBe(true);
  expect(plan.lines).toHaveLength(0);
});
