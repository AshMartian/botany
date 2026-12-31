import { Vector3 } from '@babylonjs/core';
import { moveCost, moveIssue, moveBlueprint } from '@/models/machines/Relocation';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { setActivePinia, createPinia } from 'pinia';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { productionItem } from '@/models/machines/Production';
import { extendConstructionNetwork } from '@/models/machines/ConstructionNetwork';
import { it, expect, beforeEach, afterEach } from 'vitest';
import WorldManager from '@/models/terrain/WorldManager';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { quoteLine, type LineKind } from '@/models/building/SitePlan';
import { normalizedMaterialCost } from '@/models/machines/MaterialAccess';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { startBuildFreight } from '@/models/machines/BuildFreight';
import {
  queueOf,
  orderId,
  moveOrder,
  planningSites,
  constructionPorts,
  dependsOn,
  allLines,
  commissionLines,
  type Worksite,
} from '@/models/machines/Worksite';

const origin = { x: 0, z: 0 };
let previousOrigin: Vector3;
let previousChart: typeof WorldManager.terrainChart;
beforeEach(() => {
  previousOrigin = WorldManager.getGlobalPlayerPosition();
  previousChart = WorldManager.terrainChart;
  // These queue/line fixtures intentionally model the legacy zero-based raster.
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
});
afterEach(() => WorldManager.setGlobalPlayerPosition(previousOrigin, previousChart));
function blueprint(id: string, blueprintId: string, x: number): Worksite {
  const position = { x, y: 0, z: -9 },
    paidMaterials = BuildRegistry.getById(blueprintId)?.resourceCost;
  if (!paidMaterials) throw Error(blueprintId);
  return {
    building: {
      id,
      blueprintId,
      position,
      globalPosition: position,
      placedByPlayerId: 'local_player',
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      paidMaterials,
    },
    required: normalizedMaterialCost(paidMaterials),
    delivered: {},
    fill: 0,
  };
}
function setup(kind: LineKind = 'belt') {
  const from = 'site_left',
    to = 'site_right',
    id = 'site_link_pair';
  const a = blueprint(
    from,
    kind === 'belt' ? 'replicator_01' : kind === 'wire' ? 'solar_array_01' : 'water_extractor_01',
    -7
  );
  const b = blueprint(
    to,
    kind === 'belt' ? 'replicator_01' : kind === 'wire' ? 'water_extractor_01' : 'water_tank_01',
    7
  );
  const state = newProduction();
  state.worksites = { [from]: a, [to]: b };
  const draft = {
    kind,
    from,
    to,
    fast: false,
    item: kind === 'pipe' ? 'water' : 'regolith',
    reserve: 0,
    bends: [{ x: 7, z: 1 }],
  };
  const sites = planningSites(state, [], origin);
  const q = quoteLine(draft, sites, []);
  expect(q.issue).toBeFalsy();
  const order = {
    line: { ...draft, sections: q.sections, id, paused: false, progress: 0 },
    required: normalizedMaterialCost(q.cost),
    delivered: {},
  };
  state.lineSites = { [id]: order };
  moveOrder(state, id);
  return { state, order, id, a, b, sites, from, to };
}
it.each(['wire', 'pipe', 'belt'] as const)(
  'reserves a %s and opens its dock only when both ends exist',
  (kind) => {
    const { state, order, sites, id, from, to } = setup(kind);
    expect(dependsOn(state, from)).toBe(true);
    const duplicate = quoteLine(order.line, sites, allLines(state)).issue;
    if (kind === 'belt') expect(duplicate).toBe('Already linked. Pick another destination.');
    else expect(duplicate).toMatch(/exists/);
    expect(constructionPorts(state, []).map((s) => s.id)).toEqual([from, to]);
    delete state.worksites?.[from];
    expect(constructionPorts(state, sites.slice(0, 1)).map((s) => s.id)).toEqual([to]);
    delete state.worksites?.[to];
    expect(constructionPorts(state, sites)).toMatchObject([{ id, position: sites[1].position }]);
    commissionLines(state, sites, origin);
    expect(state.lines ?? []).toHaveLength(0);
    order.delivered = { ...order.required };
    const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
    commissionLines(restored, sites, origin);
    commissionLines(restored, sites, origin);
    expect(restored.lines).toHaveLength(1);
    expect(restored.lines?.[0]).toMatchObject({ id, kind, from, to });
    expect(dependsOn(restored, to)).toBe(false);
    expect(constructionPorts(restored, sites)).toHaveLength(0);
  }
);
it('keeps early payments inert and rechecks the route before connecting', () => {
  const { state, order, sites, id } = setup();
  order.delivered = { ...order.required };
  commissionLines(state, sites, origin);
  expect(state.lines ?? []).toHaveLength(0);
  state.worksites = {};
  commissionLines(
    state,
    [
      ...sites,
      { id: 'obstacle', blueprintId: 'storage_depot_01', position: { x: 0, y: 0, z: -8 } },
    ],
    origin
  );
  expect(state.lineSites?.[id].issue).toBeTruthy();
  expect(state.lineSites?.[id].delivered).toEqual(order.required);
  expect(state.lines ?? []).toHaveLength(0);
});
it('rejects a forged bill, overdelivery, active duplicate or invalid rank', () => {
  const { state, order } = setup();
  for (const edit of [{ required: { iron: 1 } }, { delivered: { wire: 99 } }, { rank: 0 }]) {
    const copy = JSON.parse(JSON.stringify(state));
    Object.assign(copy.lineSites[order.line.id], edit);
    expect(() => restoreProduction(copy)).toThrow();
  }
  state.lines = [order.line];
  expect(() => restoreProduction(state)).toThrow();
});
it('saves priority, skips blocked lines, and lets a loaded truck finish before serving another order', () => {
  const { state, from, to, id } = setup();
  const live: ProductionSite[] = [
    { id: 'depot', blueprintId: 'storage_depot_01', position: { x: -13, y: 0, z: 5 } },
    { id: 'truck', blueprintId: 'hauler_01', position: { x: 0, y: 0, z: 12 } },
  ];
  unitFor(state, 'depot').stock.regolith = 6;
  for (const o of queueOf(state)) {
    startBuildFreight(state, live, {
      siteId: orderId(o),
      stores: ['depot'],
      cost: o.required,
      jobs: [],
      area: ['depot', 'truck', orderId(o)],
      pack: {},
    });
  }
  moveOrder(state, from, to, true);
  moveOrder(state, id, to);
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(queueOf(saved).map(orderId)).toEqual([id, to, from]);
  const drops = new Set<string>();
  for (let i = 0; i < 160; i++) {
    advanceProduction(
      saved,
      live,
      () => 1,
      {},
      { engineOrigin: origin, ground: { sample: () => 0, obstacles: [] } }
    );
    const truck = saved.units.truck;
    if (truck.cargo && truck.destinationId) {
      if (!drops.size) moveOrder(saved, from, id);
      drops.add(truck.destinationId);
    }
  }
  expect([...drops]).toEqual([to, from]);
  expect(saved.worksites?.[to].delivered.regolith).toBe(3);
  expect(saved.worksites?.[from].delivered.regolith).toBe(3);
  expect(saved.units.depot.stock.regolith ?? 0).toBe(0);
});

it('picks up a newly built depot, processor and rover once without pulling from another colony or a manual route', () => {
  const { state, id, order } = setup();
  startBuildFreight(state, [], {
    siteId: id,
    stores: [],
    cost: order.required,
    jobs: [],
    area: [id],
    pack: {},
  });
  const site = (id: string, blueprintId: string, x: number) => ({
    id,
    blueprintId,
    position: { x, z: 10, y: 0 },
  });
  const live = [
    site('remote', 'storage_depot_01', 400),
    site('local', 'storage_depot_01', 10),
    site('truck', 'hauler_01', 0),
    site('operator', 'hauler_01', 6),
    site('mill', 'replicator_01', 14),
  ];
  unitFor(state, 'operator').sourceId = 'local';
  const update = () => extendConstructionNetwork(state, live, origin, 10, {}, true);
  update();
  expect(state.buildFreight?.[0].stores).toEqual(['local']);
  expect(state.units.truck.buildHaul).toBe(true);
  expect(state.units.operator.autopilot).toBeFalsy();
  expect(state.units.mill.batches).toBeGreaterThan(0);
  const once = JSON.stringify(state);
  update();
  expect(JSON.stringify(state)).toEqual(once);
});
it('pre-pays a run, protects both unfinished ends and refunds a cancelled reservation once', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('early-wire');
  const inv = useInventoryStore(),
    p = useProductionStore();
  await inv.initializeInventory('early-wire');
  await p.load();
  const { a, b, from, to, order } = setup('wire');
  expect(await p.supplyWorksite(from, a), p.message).toBe(true);
  expect(await p.supplyWorksite(to, b), p.message).toBe(true);
  const id = await p.planRun(order.line);
  if (!id) throw Error(p.message);
  expect(await p.planRun(order.line)).toBeUndefined();
  expect(await inv.addItem('early-wire', productionItem('wire', 2))).toBe(2);
  expect(await p.deliverWorksite(id), p.message).toBe(true);
  await p.load();
  expect(p.data.lineSites?.[id].delivered).toEqual({ wire: 2 });
  expect(p.data.lines ?? []).toHaveLength(0);
  for (const endpoint of [from, to]) {
    expect(await p.cancelWorksite(endpoint)).toBe(false);
    expect(p.message).toMatch(/planned connections/);
  }
  expect(await p.cancelWorksite(id)).toBe(true);
  expect(await p.cancelWorksite(id)).toBe(false);
  expect(inv.items.map((i) => [i.id, i.quantity])).toEqual([['wire', 2]]);
  expect(await p.cancelWorksite(from)).toBe(true);
});

it('rechecks a changed grade, keeps the paid bill on failure and refunds a top-up once', async () => {
  setActivePinia(createPinia());
  const player = 'site-fill';
  usePlayerStore().setPlayerId(player);
  const inv = useInventoryStore(),
    p = useProductionStore();
  await inv.initializeInventory(player);
  await p.load();
  const { a, from } = setup();
  expect(await p.supplyWorksite(from, a)).toBe(true);
  await inv.addItem(player, productionItem('regolith', 3));
  expect(await p.deliverWorksite(from)).toBe(true);
  const before = JSON.stringify(p.data.worksites?.[from]);
  const shown = { extra: 2, levelY: -1 };
  const apply = (now = shown) =>
    p.supplyWorksite(from, undefined, { action: 'supply', shown, measure: () => now });
  expect(await apply()).toBe(false);
  expect(JSON.stringify(p.data.worksites?.[from])).toBe(before);
  await inv.addItem(player, productionItem('regolith', 2));
  expect(await apply({ ...shown, extra: 3 })).toBe(false);
  expect(
    await p.supplyWorksite(from, undefined, {
      action: 'level',
      shown,
      measure: () => ({ ...shown, levelY: -2 }),
    })
  ).toBe(false);
  expect(JSON.stringify(p.data.worksites?.[from])).toBe(before);
  expect(await apply(), p.message).toBe(true);
  await p.load();
  expect(p.data.worksites?.[from]).toMatchObject({
    fill: 2,
    required: { regolith: 5 },
    delivered: { regolith: 5 },
  });
  expect(await p.cancelWorksite(from)).toBe(true);
  expect(await p.cancelWorksite(from)).toBe(false);
  expect(inv.items.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0)).toBe(5);
});

it('moves a partially delivered blueprint without losing rank, paid fill or freight', () => {
  const { state, a, from, order } = setup();
  a.required.regolith = 7;
  a.fill = 4;
  a.delivered.regolith = 5;
  a.rank = 3;
  startBuildFreight(state, [], {
    siteId: from,
    stores: [],
    area: [from],
    cost: a.required,
    jobs: [],
    pack: {},
  });
  const pose = {
    position: { x: -5, y: 0, z: -9 },
    globalPosition: { x: -5, y: 0, z: -9 },
    rotation: a.building.rotation,
  };
  expect(moveCost(3, a)).toEqual({ Regolith: 2 });
  moveBlueprint(state, a, 3, pose);
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(saved.worksites?.[from]).toMatchObject({
    rank: 3,
    fill: 3,
    delivered: { regolith: 6 },
    required: { regolith: 6 },
  });
  expect(saved.buildFreight?.[0].cost.regolith).toBe(6);
  expect(saved.lineSites?.[order.line.id].line.from).toBe(from);
});
it('keeps paid lines on a shorter move, and rejects extensions, occupied supports and loaded trucks', () => {
  const { state, a, b, from, order } = setup();
  const move = { id: from, planned: true };
  expect(moveIssue(state, [], move, origin, { x: -4, z: -9 })).toBe('');
  expect(moveIssue(state, [], move, origin, new Vector3(-35, 0, -9))).toBeTruthy();
  const truck = unitFor(state, 'truck');
  truck.destinationId = from;
  truck.cargo = { itemId: 'regolith', quantity: 1, remaining: 1 };
  expect(moveIssue(state, [], move, origin)).toMatch(/truck/);
  delete state.units.truck;
  delete state.worksites;
  const live = [a.building, b.building];
  b.building.foundationId = from;
  expect(moveIssue(state, live, { id: from, planned: false }, origin)).toMatch(/supported/);
  delete b.building.foundationId;
  a.building.position = { x: -4, y: 0, z: -9 };
  order.delivered = { ...order.required };
  commissionLines(state, live, origin);
  expect(state.lines?.[0].id).toBe(order.line.id);
});

it.each(['wire', 'pipe', 'belt'] as const)(
  'uses the engine hit position for a paid %s when moving a finished structure',
  (kind) => {
    const { state, a, b, from, order } = setup(kind);
    delete state.worksites;
    delete state.lineSites;
    state.lines = [order.line];
    const move = { id: from, planned: false };
    const live = [a.building, b.building];
    expect(moveIssue(state, live, move, origin, new Vector3(-5, 0, -9))).toBe('');
    expect(moveIssue(state, live, move, origin, new Vector3(-14, 0, -9))).toMatch(/closer|Shorten/);
  }
);
