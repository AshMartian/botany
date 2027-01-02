import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { it, expect, vi } from 'vitest';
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
it('quotes every overlapping pipe and rejects incompatible fluids', async () => {
  const { overlappingPipes, pipeJunctionQuote, pendingJunction } = await import(
    '@/models/building/UtilityJunction'
  );
  const sites = [
    site('a', 'pipe_joint_01', -8),
    site('b', 'pipe_joint_01', 8),
    site('c', 'pipe_joint_01', 0, -8),
    site('d', 'pipe_joint_01', 0, 8),
  ];
  const first = { ...line('pipe', 'a', 'b'), item: 'water' };
  const second = { ...line('pipe', 'c', 'd'), item: 'water' };
  const hub = site('j', 'pipe_joint_01', 0.2, 0.2);
  const cuts = overlappingPipes(hub.position, sites, [first, second]);
  expect(cuts).toHaveLength(2);
  const quote = pipeJunctionQuote(hub, sites, [first, second], cuts);
  expect(quote.issue).toBe('');
  expect(quote.splits.map((s) => [s.first.from, s.first.to, s.second.from, s.second.to])).toEqual([
    ['a', 'j', 'j', 'b'],
    ['c', 'j', 'j', 'd'],
  ]);
  expect(pendingJunction(first, [...sites, hub], [first])).toEqual(hub);
  expect(
    pendingJunction(
      quote.splits[0].first,
      [...sites, hub],
      [quote.splits[0].first, quote.splits[0].second]
    )
  ).toBeUndefined();
  expect(
    pendingJunction(
      second,
      [...sites, hub],
      [quote.splits[0].first, quote.splits[0].second, second]
    )
  ).toEqual(hub);
  const gas = { ...second, item: 'oxygen' };
  expect(pipeJunctionQuote(hub, sites, [first, gas], [first, gas]).issue).toContain(
    'separate junction'
  );
});
it('preserves the received-gas latch on the outside of a newly inserted junction', async () => {
  const { pipeJunctionQuote } = await import('@/models/building/UtilityJunction');
  const sites = [site('a', 'storage_depot_01', -8), site('b', 'storage_depot_01', 8)];
  const hub = site('j', 'pipe_joint_01', 0);
  const original = { ...line('pipe'), item: 'oxygen', gasAutoTarget: 'b', gasAutoSeen: 2 };
  const q = pipeJunctionQuote(hub, sites, [original], [original]);
  expect(q.issue).toBe('');
  expect(q.splits[0].first.gasAutoTarget).toBeUndefined();
  expect(q.splits[0].second.gasAutoTarget).toBe('b');
  const state = newProduction();
  state.lines = [q.splits[0].first, { ...q.splits[0].second, id: 'jb' }];
  unitFor(state, 'b').stock.oxygen = 2;
  for (let i = 0; i < 10; i++) advanceProduction(state, [...sites, hub], () => 1, {});
  expect(state.units.b.stock.oxygen).toBe(2);
  expect(state.units.a?.stock.oxygen ?? 0).toBe(0);
});
it('delivers water through the new junction and stops when it is disabled', async () => {
  const { pipeJunctionQuote } = await import('@/models/building/UtilityJunction');
  const sites = [site('a', 'water_extractor_01', -12), site('b', 'water_tank_01', 12)];
  const hub = site('j', 'pipe_joint_01', 0);
  const original = { ...line('pipe'), item: 'water', sections: 3 };
  const q = pipeJunctionQuote(hub, sites, [original], [original]);
  expect(q.issue).toBe('');
  const lines = [q.splits[0].first, { ...q.splits[0].second, id: 'jb' }];
  const flow = (disabled: Record<string, boolean>) =>
    routeWater([...sites, hub], disabled, 1, {}, {}, 1, true, {}, undefined, {}, 2, lines);
  expect(flow({}).get('b')!.storedDelta).toBeGreaterThan(0);
  expect(flow({ j: true }).get('b')!.storedDelta).toBe(0);
});
it('splices overlapping runs together atomically and rejects stale changes', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('multi-junction');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('multi-junction');
  inventory.maxInventorySize = 0;
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    plan = useSitePlanStore();
  buildings.placedBuildings = [
    site('a', 'pipe_joint_01', -8),
    site('b', 'pipe_joint_01', 10),
    site('c', 'pipe_joint_01', 0, -8),
    site('d', 'pipe_joint_01', 0, 8),
    site('j', 'pipe_joint_01', 0),
    site('s', 'storage_depot_01', -25, -25),
  ];
  await production.load();
  const runs = [
    { ...line('pipe', 'a', 'b'), item: 'water' },
    { ...line('pipe', 'c', 'd'), item: 'water' },
  ];
  expect(
    await production.transact(({ production }) => {
      production.lines = runs;
      return '';
    })
  ).toBe(true);
  expect(await plan.insertPipeJunction([{ ...runs[0], reserve: 1 }, runs[1]], 'j')).toBe(false);
  expect(plan.lines).toHaveLength(2);
  expect(await plan.insertPipeJunction(runs, 'j')).toBe(false);
  expect(plan.lines).toHaveLength(2);
  await production.transact(({ production }) => {
    unitFor(production, 's').stock.iron = 1;
    return '';
  });
  buildings.placedBuildings.find((item) => item.id === 'j')!.pendingPipeSplice = runs;
  await seedSites(buildings.placedBuildings);
  const failing = vi.spyOn(production, 'transact').mockResolvedValueOnce(false);
  expect(await buildings.finishPipeSplice('j')).toBe(false);
  failing.mockRestore();
  expect(plan.lines).toHaveLength(2);
  await buildings.initializeBuildingStore();
  expect(buildings.placedBuildings.find((item) => item.id === 'j')?.pendingPipeSplice).toHaveLength(
    2
  );
  const insert = plan.insertPipeJunction.bind(plan);
  const concurrent = vi.spyOn(plan, 'insertPipeJunction').mockImplementation(async (...args) => {
    const ok = await insert(...args);
    const db = await openDB('game-buildings');
    const latest = await db.get('placed-structures', 'j');
    latest.paidMaterials = { Iron: 7 }; // A second client updates the durable row.
    await db.put('placed-structures', latest);
    db.close();
    return ok;
  });
  await buildings.recoverPipeSplices();
  concurrent.mockRestore();
  await production.load();
  expect(plan.lines).toHaveLength(4);
  expect(plan.lines.every((item) => item.from === 'j' || item.to === 'j')).toBe(true);
  expect(production.data.units.s.stock.iron).toBe(0);
  const saved = await openDB('game-buildings');
  expect((await saved.get('placed-structures', 'j')).paidMaterials).toEqual({ Iron: 7 });
  saved.close();
  const hub = buildings.placedBuildings.find((item) => item.id === 'j')!;
  expect(hub.pendingPipeSplice).toBeUndefined();
  hub.pendingPipeSplice = runs; // Crash after the split committed, before receipt cleanup.
  await seedSites([hub]);
  await buildings.initializeBuildingStore();
  await buildings.recoverPipeSplices();
  expect(plan.lines).toHaveLength(4);
  expect(production.data.units.s.stock.iron).toBe(0);
  expect(
    buildings.placedBuildings.find((item) => item.id === 'j')?.pendingPipeSplice
  ).toBeUndefined();
  const attached = plan.lines.filter((item) => item.from === 'a' || item.to === 'b');
  await production.transact(({ production }) => {
    production.lines = [...attached, runs[1]];
    return '';
  });
  expect(await plan.insertPipeJunction([runs[1]], 'j'), plan.message).toBe(true);
  expect(plan.lines).toHaveLength(4);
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

it('pays for the visible raised pipe survey and preserves bend height through edits and reload', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('raised-pipe-plan');
  const inventory=useInventoryStore();
  await inventory.initializeInventory('raised-pipe-plan');
  inventory.maxInventorySize=0;
  const db=await openDB('game-inventory');
  await db.delete('player-inventories','terraform-production-v1');
  db.close();
  const production=useProductionStore(), plan=useSitePlanStore();
  const sites=[site('depot','storage_depot_01',0,12),site('pump','water_extractor_01',0),site('tank','water_tank_01',10)];
  useBuildingStore().placedBuildings=sites;
  const terrain=window.terrainManager;
  window.terrainManager={sampleHeightAtEngine:()=>({y:0,chunkId:''})} as unknown as typeof terrain;
  try {
    await production.load();
    await production.transact(({production:state})=>{unitFor(state,'depot').stock={iron:10,wire:10};return '';});
    const draft={...line('pipe','pump','tank'),item:'water',bends:[{x:5,z:0,y:8}]};
    const quote=quoteLine(draft,sites,[],'',{ground:()=>0});
    expect(quote.issue).toBe('');
    expect(quote.sections).toBeGreaterThan(quoteLine({...draft,bends:[{x:5,z:0}]},sites,[]).sections);
    expect(await plan.commitLine(draft),plan.message).toBe(true);
    const id=plan.lines[0].id, iron=10-quote.cost.Iron;
    expect(plan.lines[0]).toMatchObject({sections:quote.sections,bends:[{x:5,z:0,y:8}]});
    expect(production.data.units.depot.stock.iron).toBe(iron);
    await production.load();
    expect(plan.lines[0].bends).toEqual([{x:5,z:0,y:8}]);
    expect(await plan.commitLine({...draft,bends:[{x:5,z:0,y:3.1}]},id),plan.message).toBe(true);
    await production.load();
    expect(plan.lines[0].bends).toEqual([{x:5,z:0,y:3.1}]);
    expect(production.data.units.depot.stock.iron).toBe(iron);
  } finally {window.terrainManager=terrain;}
});
