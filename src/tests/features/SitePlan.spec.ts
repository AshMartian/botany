import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { it, expect } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { openDB } from 'idb';
import { intersectsRun, quoteLine, linePoints, type SiteLine } from '@/models/building/SitePlan';
import { routeWater } from '@/models/machines/Irrigation';
import { commissionLines } from '@/models/machines/Worksite';
import { normalizedMaterialCost } from '@/models/machines/MaterialAccess';
import { newAutoBeltIssue } from '@/models/machines/BeltRoutePolicy';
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
it('saves gas direction overrides and rejects stale edits', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('gas-direction-plan');
  await useInventoryStore().initializeInventory('gas-direction-plan');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const p = useProductionStore(),
    plan = useSitePlanStore();
  await p.load();
  const gas = { ...line('pipe'), item: 'oxygen' };
  expect(
    await p.transact(({ production }) => {
      production.lines = [gas];
      return '';
    })
  ).toBe(true);
  expect(await plan.setGasDirection({ ...plan.lines[0] }, 'reverse')).toBe(true);
  expect(await p.load()).toBe(true);
  expect(plan.lines[0].gasDirection).toBe('reverse');
  expect(await plan.setGasDirection(gas, 'forward')).toBe(false);
  expect(await plan.setGasDirection({ ...plan.lines[0] }, 'auto')).toBe(true);
  expect(plan.lines[0].gasDirection).toBeUndefined();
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
  await p.transact(({ production }) => {
    production.lines![0].progress = 2;
    return '';
  });
  const shown = { ...plan.lines[0] };
  expect(await plan.setBeltSetting(shown, 'auto', true), plan.message).toBe(true);
  expect(plan.lines[0]).toMatchObject({ auto: true, progress: 2 });
  expect(await plan.setBeltSetting(shown, 'fast', true)).toBe(false);
  const automatic = { ...plan.lines[0] };
  expect(await plan.setBeltSetting(automatic, 'cargo', 'wire'), plan.message).toBe(true);
  expect(plan.lines[0]).toMatchObject({ auto: false, item: 'wire', progress: 2 });
  expect(await plan.setBeltSetting({ ...plan.lines[0] }, 'cargo', '__auto__')).toBe(true);
  await p.load();
  expect(plan.lines[0]).toMatchObject({ auto: true, item: 'wire', progress: 2 });
  expect(await plan.commitLine({ ...l, bends: [{ x: 7, z: 12 }] }, id)).toBe(false);
  expect(await plan.commitLine({ ...l, reserve: 3 }, id)).toBe(true);
  expect(await plan.changeLine(id)).toBe(true);
  await p.load();
  expect(plan.lines[0]).toMatchObject({ id, bends: [], reserve: 3, paused: true });
  expect(await plan.changeLine(id, true)).toBe(true);
  expect(plan.lines).toHaveLength(0);
});
it('holds the displayed reserve and pause state stable across competing edits', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('full-pack-plan');
  const inv = useInventoryStore();
  await inv.initializeInventory('full-pack-plan');
  inv.maxInventorySize = 0;
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const p = useProductionStore(),
    plan = useSitePlanStore();
  useBuildingStore().placedBuildings = [storage, factory];
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'a').stock = { iron: 2, wire: 2, regolith: 5 };
    return '';
  });
  expect(await plan.commitLine({ ...line('belt'), reserve: 5 }), plan.message).toBe(true);
  const shown = { ...plan.lines[0] };
  expect(await plan.changeLine(shown.id, false, shown, 4)).toBe(true);
  expect(await plan.changeLine(shown.id, false, shown, 4)).toBe(false);
  const fresh = { ...plan.lines[0] };
  expect(await plan.changeLine(fresh.id, false, fresh)).toBe(true);
  expect(await plan.changeLine(fresh.id, false, fresh)).toBe(false);
  await p.load();
  expect(plan.lines[0]).toMatchObject({ paused: true, reserve: 4 });
  expect(p.data.units.a.stock).toEqual({ iron: 0, wire: 0, regolith: 5 });
});

it('funds wire and pipe from Storage without staging and rolls back an unaffordable edit', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('utility-plan');
  const inv = useInventoryStore();
  await inv.initializeInventory('utility-plan');
  inv.maxInventorySize = 0;
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const p = useProductionStore(),
    plan = useSitePlanStore();
  useBuildingStore().placedBuildings = [
    storage,
    site('solar', 'solar_array_01', 0, 12),
    site('pump', 'water_extractor_01', 14, 12),
    site('tank', 'water_tank_01', 28, 12),
  ];
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'a').stock = { wire: 2, iron: 2 };
    return '';
  });
  const wire = line('wire', 'solar', 'pump'),
    pipe = line('pipe', 'pump', 'tank');
  expect(await plan.commitLine(wire), plan.message).toBe(true);
  expect(p.data.units.a.stock).toEqual({ wire: 0, iron: 2 });
  expect(await plan.commitLine(pipe), plan.message).toBe(true);
  expect(p.data.units.a.stock).toEqual({ wire: 0, iron: 0 });
  expect(await plan.commitLine({ ...pipe, bends: [{ x: 7, z: 9 }] }, plan.lines[1].id)).toBe(false);
  await p.load();
  expect(plan.lines.map((l) => [l.kind, l.sections, l.bends])).toEqual([
    ['wire', 2, []],
    ['pipe', 2, []],
  ]);
  expect(p.data.units.a.stock).toEqual({ wire: 0, iron: 0 });
  expect(inv.items).toHaveLength(0);
});

it('snaps a splice to a bend, rebases the remaining bends and keeps surplus paid sections', async () => {
  const { junctionQuote, tapPoint } = await import('@/models/building/UtilityJunction');
  const a = site('a', 'pipe_joint_01', 10, 10),
    b = site('b', 'water_tank_01', 22, 16),
    hub = site('j', 'pipe_joint_01', 16, 10);
  const run = {
    ...line('pipe'),
    bends: [
      { x: 6, z: 0 },
      { x: 6, z: 6 },
    ],
    sections: 4,
    paused: true,
  };
  expect(tapPoint(run, [a, b], { x: 16, z: 10.22 })?.point).toEqual({ x: 16, z: 10 });
  const q = junctionQuote(run, hub, [a, b, hub], [run]);
  expect(q?.issue).toBe('');
  expect(q?.cost).toEqual({});
  expect(q?.first).toMatchObject({ from: 'a', to: 'j', bends: [], paused: true, sections: 2 });
  expect(q?.second).toMatchObject({
    from: 'j',
    to: 'b',
    bends: [{ x: 0, z: 6 }],
    paused: true,
    sections: 2,
  });
  expect(junctionQuote(run, site('x', 'pipe_joint_01', 12, 14), [a, b], [run])).toBeUndefined();
  expect(junctionQuote(run, site('x', 'power_pylon_01', 16, 10), [a, b], [run])).toBeUndefined();
});
it('keeps the paid run intact on failed insertion and debits just the extra wire once', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('splice');
  const inv = useInventoryStore();
  await inv.initializeInventory('splice');
  inv.maxInventorySize = 0;
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const p = useProductionStore(),
    plan = useSitePlanStore(),
    b = useBuildingStore();
  b.placedBuildings = [
    storage,
    site('solar', 'solar_array_01', 0, 12),
    site('pump', 'water_extractor_01', 16, 12),
  ];
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'a').stock = { wire: 2 };
    return '';
  });
  expect(await plan.commitLine(line('wire', 'solar', 'pump')), plan.message).toBe(true);
  const original = { ...plan.lines[0] };
  b.placedBuildings.push(site('j', 'power_pylon_01', 6, 12));
  expect(await plan.insertJunction(original, 'j')).toBe(false);
  expect(plan.lines).toEqual([original]);
  await p.transact(({ production }) => {
    unitFor(production, 'a').stock = { wire: 1 };
    return '';
  });
  expect(await plan.insertJunction({ ...original, bends: [{ x: 6, z: 1 }] }, 'j')).toBe(false);
  expect(await plan.insertJunction(original, 'j'), plan.message).toBe(true);
  expect(await plan.insertJunction(original, 'j')).toBe(false);
  await p.load();
  expect(plan.lines.map((l) => [l.from, l.to, l.sections])).toEqual([
    ['solar', 'j', 1],
    ['j', 'pump', 2],
  ]);
  expect(plan.lines[0].id).toBe(original.id);
  expect(plan.lines[1].id).not.toBe(original.id);
  expect(p.data.units.a.stock.wire).toBe(0);
  expect(inv.items).toHaveLength(0);
});
it('allows a refinery water inlet from a tank, water junction, or extractor', () => {
  const tank = site('tank', 'water_tank_01', 0),
    junction = site('junction', 'pipe_joint_01', 12),
    refinery = site('refinery', 'refinery_01', 24),
    extractor = site('extractor', 'water_extractor_01', 0, 20);
  const draft = { ...line('pipe', 'junction', 'refinery'), item: 'water' };
  expect(quoteLine(draft, [junction, refinery], []).issue).toBe('');
  expect(quoteLine({ ...draft, from: 'tank' }, [tank, refinery], []).issue).toBe('');
  expect(quoteLine({ ...draft, from: 'extractor' }, [extractor, refinery], []).issue).toBe('');
});

it('rejects only new impossible refinery Auto runs while preserving paid and manual routes', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('auto-route-policy');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('auto-route-policy');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const production = useProductionStore(), plan = useSitePlanStore();
  const source = site('source', 'refinery_01', 0), receiver = site('receiver', 'refinery_01', 14);
  const storage = site('storage', 'storage_depot_01', 0, 12);
  useBuildingStore().placedBuildings = [source, receiver, storage];
  await production.load();
  await production.transact(({ production: state }) => {
    unitFor(state, storage.id).stock = { iron: 20, wire: 20 };
    return '';
  });
  const draft = { ...line('belt', source.id, receiver.id), auto: true };
  const before = { ...production.data.units.storage.stock };
  expect(await plan.commitLine(draft)).toBe(false);
  expect(plan.message).toMatch(/no source output is accepted/i);
  expect(await production.planRun(draft)).toBeUndefined();
  expect(production.message).toMatch(/no source output is accepted/i);
  expect(production.data.units.storage.stock).toEqual(before);
  expect(production.data.lineSites).toBeUndefined();
  // A saved paid route remains editable and restorable even if it cannot Auto feed.
  await production.transact(({ production: state }) => {
    state.lines = [{ ...draft, id: 'legacy', sections: 2 }];
    return '';
  });
  expect(await production.load()).toBe(true);
  expect(await plan.commitLine({ ...draft, reserve: 1 }, 'legacy'), plan.message).toBe(true);
  expect(plan.lines[0]).toMatchObject({ id: 'legacy', auto: true, reserve: 1 });
  expect(await plan.changeLine('legacy', true)).toBe(true);
  // Explicit manual cargo and uncommitted configurable outputs retain their existing rules.
  expect(await production.planRun({ ...draft, auto: false })).toBeTruthy();
});


it('allows saved funded incompatible plans to commission, and permits configurable new sources', () => {
  const source = site('source', 'refinery_01', 0), receiver = site('receiver', 'refinery_01', 14);
  const replicator = site('replicator', 'replicator_01', 0, 10);
  const sites = [source, receiver, replicator];
  const legacy = { ...line('belt', source.id, receiver.id), id: 'site_link_legacy', auto: true };
  const quote = quoteLine(legacy, sites, []);
  expect(quote.issue).toBe('');
  const state = newProduction();
  const bill = normalizedMaterialCost(quote.cost);
  state.lineSites = { [legacy.id]: { line: { ...legacy, sections: quote.sections }, required: bill, delivered: { ...bill } } };
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  commissionLines(restored, sites, { x: 0, z: 0 });
  expect(restored.lines?.[0]).toMatchObject({ id: legacy.id, auto: true });
  expect(restored.lineSites?.[legacy.id]).toBeUndefined();
  expect(newAutoBeltIssue({ ...legacy, from: replicator.id }, sites)).toBeUndefined();
  expect(newAutoBeltIssue({ ...legacy, to: replicator.id }, sites)).toBeUndefined();
});
