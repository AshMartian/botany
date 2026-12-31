import 'fake-indexeddb/auto';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import { quoteLine, type SiteLine } from '@/models/building/SitePlan';
import {
  conveyorSites,
  quoteConveyor,
  type ConveyorDraft,
} from '@/models/machines/ConveyorNetwork';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';

const site = (id: string, x: number, z = 0) => ({
  id,
  position: { x, y: 0, z },
  blueprintId: 'storage_depot_01',
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'tap',
  moveReceipt: 'old' + id,
});
const direct: ConveyorDraft = {
  from: { site: 'a' },
  to: { site: 'b' },
  auto: true,
  item: 'iron',
  bends: [],
  reserve: 0,
  fast: false,
};
const flat = { ground: () => 0, origin: { x: 0, z: 0 }, expanded: () => false };
const sites = [site('a', 0), site('b', 16), site('c', 5, 8), site('fund', -7, 6)];
function tap(expected: SiteLine, x = 5, z = 0) {
  const point = worldPosition({ position: { x, y: 0.29, z } }, WorldManager.getSpatialOrigin());
  return { ...direct, from: { point, tap: expected }, to: { site: 'c' } };
}
async function setup() {
  setActivePinia(createPinia());
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  usePlayerStore().setPlayerId('tap');
  await useInventoryStore().initializeInventory('tap');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  useBuildingStore().placedBuildings = sites;
  const p = useProductionStore(),
    plan = useSitePlanStore();
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'fund').stock = { iron: 20, wire: 20 };
    return '';
  });
  expect(await plan.commitConveyor(direct), plan.message).toBe(true);
  return { p, plan };
}
afterEach(() => vi.unstubAllGlobals());

it('charges each fitting once, splits exact paid credit, edits a fragment, reloads and removes without phantom credit', async () => {
  const { p, plan } = await setup();
  expect(p.data.units.fund.stock).toEqual({ iron: 18, wire: 18 });
  expect(plan.lines[0]).toMatchObject({ fromPort: 'buffer', toPort: 'buffer', surveyLength: 16 });
  const before = JSON.stringify(p.data);
  const draft = tap(plan.lines[0]);
  expect(plan.quoteConveyor(draft)).toMatchObject({ issue: '', cost: { Iron: 2, Wire: 2 } });
  expect(JSON.stringify(p.data)).toBe(before);
  expect(await plan.commitConveyor(draft), plan.message).toBe(true);
  expect(p.data.units.fund.stock).toEqual({ iron: 16, wire: 16 });
  expect(await p.load()).toBe(true);
  const [first, second, branch] = plan.lines;
  expect(first.to).toBe(second.from);
  expect(second.from).toBe(branch.from);
  expect(Number(first.paidSections) + Number(second.paidSections)).toBeCloseTo(2);
  expect(first.paidSections).toBeCloseTo(5 / 8);
  expect(p.data.units[first.to]).toBeUndefined();
  expect(useBuildingStore().placedBuildings[0].moveReceipt).toBe('olda');
  const edit = {
    ...direct,
    to: { site: first.to },
    expected: first,
    bends: [{ x: 2.5, y: 0.6, z: 0 }],
  };
  expect(plan.quoteConveyor(edit)).toMatchObject({ issue: '', cost: { Iron: 1, Wire: 1 } });
  expect(await plan.commitConveyor(edit), plan.message).toBe(true);
  expect(await p.load()).toBe(true);
  expect(plan.lines[0].paidSections).toBeCloseTo(1 + 5 / 8);
  expect(plan.lines[0].bends[0].y).toBeCloseTo(0.6);
  expect(await plan.commitConveyor(edit)).toBe(false);
  for (const l of [...plan.lines]) expect(await plan.changeLine(l.id, true)).toBe(true);
  expect(await p.load()).toBe(true);
  expect(plan.lines).toHaveLength(0);
  expect(p.data.conveyorJunctions).toHaveLength(0);
  expect(p.data.units.fund.stock).toEqual({ iron: 15, wire: 15 });
});

it('rejects stale topology, unsurveyed terrain, unpaid fitting and reserved endpoints without touching originals', async () => {
  const { p, plan } = await setup();
  const original = plan.lines[0],
    draft = tap(original);
  const same = async (d: ConveyorDraft) => {
    const before = JSON.stringify(p.data);
    expect(await plan.commitConveyor(d)).toBe(false);
    expect(JSON.stringify(p.data)).toBe(before);
  };
  await same(tap({ ...original, fast: true }));
  await same(tap(original, 5, 1));
  vi.stubGlobal('terrainManager', undefined);
  await same(draft);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  await p.transact(({ production }) => {
    production.units.fund.stock = { iron: 1, wire: 2 };
    return '';
  });
  await same(draft);
  expect(await p.load()).toBe(true);
  expect(p.data.units.fund.stock).toEqual({ iron: 1, wire: 2 });
  expect(plan.lines).toHaveLength(1);
  p.data.recovery = {
    'building:a': {
      phase: 'reserved',
      id: 'building:a',
      buildingId: 'a',
      blueprintId: 'storage_depot_01',
      position: { x: 0, y: 0, z: 0 },
      stock: {},
    },
  };
  expect(plan.quoteConveyor(draft).issue).toMatch(/dismantled/);
});

it('maps a moving load onto the second cut span, preserves progress on edit, blocks removal and delivers once', async () => {
  const { p, plan } = await setup();
  expect(await plan.commitConveyor(tap(plan.lines[0])), plan.message).toBe(true);
  const id = plan.lines[1].id;
  expect(
    await p.transact(({ production }) => {
      unitFor(production, 'a').stock = { iron: 1 };
      assert(production.lines);
      production.lines[2].paused = true;
      for (let i = 0; i < 7; i++) advanceProduction(production, sites, () => 1, {});
      return '';
    })
  ).toBe(true);
  const loaded = p.data.conveyorParcels?.[0];
  assert(loaded);
  expect(loaded.path[loaded.leg]).toBe(id);
  expect(await plan.changeLine(id, true)).toBe(false);
  useBuildingStore().placedBuildings.push(site('extra', 11, -8));
  const branch = { ...tap(plan.lines[1], 11), to: { site: 'extra' } };
  expect(await plan.commitConveyor(branch), plan.message).toBe(true);
  expect(await p.load()).toBe(true);
  const parcel = p.data.conveyorParcels?.[0];
  assert(parcel);
  expect(parcel.id).toBe(loaded.id);
  expect(parcel.leg).toBe(2);
  expect(parcel.progress).toBeCloseTo((loaded.progress * 11 - 6) / 5);
  const last = plan.lines.find((l) => l.id === parcel.path[2]);
  assert(last);
  const edit = {
    ...direct,
    expected: last,
    from: { site: last.from },
    bends: [{ x: 2, y: 0.4, z: 0 }],
  };
  expect(await plan.commitConveyor(edit), plan.message).toBe(true);
  expect(p.data.conveyorParcels?.[0].progress).toBeCloseTo(parcel.progress);
  expect(await plan.changeLine(last.id, true)).toBe(false);
  expect(
    await p.transact(({ production }) => {
      for (let i = 0; i < 12; i++) advanceProduction(production, sites, () => 1, {});
      return '';
    })
  ).toBe(true);
  expect(p.data.units.a.stock.iron).toBe(0);
  expect(p.data.units.b.stock.iron).toBe(1);
  expect(p.data.conveyorParcels).toHaveLength(0);
});

it('splits a legacy horizontal survey on terrain and stores a free junction in stable global deck coordinates', () => {
  const state = newProduction();
  const legacy: SiteLine = {
    ...direct,
    id: 'old',
    kind: 'belt',
    from: 'a',
    to: 'b',
    paused: false,
    progress: 1.5,
    sections: 2,
  };
  state.lines = [legacy];
  const slope = { ...flat, ground: (x: number) => x / 8, origin: { x: 100, z: -70 } };
  const tilted = sites
    .slice(0, 2)
    .map((s) => ({ ...s, position: { ...s.position, y: s.position.x / 8 } }));
  const q = quoteConveyor(
    state,
    tilted,
    {
      ...direct,
      from: { point: { x: 105, y: 0.915, z: -70 }, tap: legacy },
      to: { point: { x: 105, y: 0.915, z: -62 } },
    },
    slope
  );
  expect(q).toMatchObject({ issue: '', cost: { Iron: 3, Wire: 3 } });
  expect(q.lines[0].progress).toBe(1.5);
  expect(Number(q.lines[0].paidSections) + Number(q.lines[1].paidSections)).toBeCloseTo(2);
  expect(q.lines[0].inheritedRise).toBeGreaterThan(0);
  const restored = restoreProduction(
    JSON.parse(JSON.stringify({ ...state, lines: q.lines, conveyorJunctions: q.junctions }))
  );
  const projected = conveyorSites(restored, { x: 90, z: -78 });
  expect(projected[0].position).toMatchObject({ x: 15, z: 8 });
  expect(projected[0].position.y).toBeCloseTo(0.915);
  const all = [...tilted, ...conveyorSites(restored, slope.origin)];
  for (const line of q.lines)
    expect(quoteLine(line, all, q.lines, line.id, slope).cost).toEqual({});
});

it('selects a physical fitting without a building registration and leaves ordinary building picks intact', async () => {
  const { NullEngine, Scene, MeshBuilder } = await import('@babylonjs/core');
  const { ConstructionView } = await import('@/services/ConstructionView');
  const { siteLineMeshes } = await import('@/services/SiteLineMeshes');
  const { plan } = await setup();
  expect(await plan.commitConveyor(tap(plan.lines[0])), plan.message).toBe(true);
  const engine = new NullEngine({
    renderWidth: innerWidth,
    renderHeight: innerHeight,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  try {
    const scene = new Scene(engine);
    const view = new ConstructionView(scene, { x: 5, y: 0, z: 0 });
    const render = siteLineMeshes(scene);
    render(sites, plan.lines, new Map());
    const discs = scene.meshes.filter((m) => m.metadata?.conveyorJunctionId);
    expect(discs).toHaveLength(2);
    const building = MeshBuilder.CreateBox('building', { size: 1 }, scene);
    building.metadata = { buildingId: 'real' };
    building.position.set(5, 0.5, 3);
    scene.meshes.forEach((m) => m.computeWorldMatrix(true));
    for (const [z, y, id] of [
      [0, 0.424, plan.lines[0].to],
      [3, 1, 'real'],
    ] as const) {
      const screen = view.screenPoint({ x: 5, z }, 0, y);
      assert(screen);
      expect(view.pick(screen.x, screen.y).site).toBe(id);
    }
    expect(discs[0].metadata.buildingId).toBeUndefined();
    for (const l of [...plan.lines]) expect(await plan.changeLine(l.id, true)).toBe(true);
    render(sites, plan.lines, new Map());
    expect(discs.every((m) => m.isDisposed())).toBe(true);
    view.dispose();
  } finally {
    engine.dispose();
  }
});

it('rechecks a changing availability hook and geometry in the locked payment transaction', async () => {
  const { AutomationRegistry } = await import('@/models/machines/AutomationSDK');
  const { StorageAutomation } = await import('@/models/machines/MachineAutomation');
  const { p, plan } = await setup();
  const draft = tap(plan.lines[0]);
  class Gate extends StorageAutomation {
    availability() {
      return closed ? 'Dock closed' : undefined;
    }
  }
  let closed = false;
  const id = 'custom-locked-dock';
  AutomationRegistry.register(id, new Gate());
  const c = useBuildingStore().placedBuildings.find((s) => s.id === 'c');
  assert(c);
  c.blueprintId = id;
  try {
    const funding = JSON.stringify(p.data.units.fund);
    const request = plan.commitConveyor(draft);
    closed = true;
    expect(await request).toBe(false);
    expect(plan.message).toBe('Dock closed');
    closed = false;
    const request2 = plan.commitConveyor(draft);
    c.position.z = 9;
    expect(await request2).toBe(false);
    expect(plan.message).toMatch(/Survey changed/);
    expect(await p.load()).toBe(true);
    expect(plan.lines).toHaveLength(1);
    expect(JSON.stringify(p.data.units.fund)).toBe(funding);
  } finally {
    AutomationRegistry.unregister(id);
    c.blueprintId = 'storage_depot_01';
    c.position.z = 8;
  }
});
it('retains both entered deck ports and the 3D survey on ordinary Plan and commissioning', async () => {
  const { commissionLines } = await import('@/models/machines/Worksite');
  const { p, plan } = await setup();
  const draft = { ...plan.lines[0], from: 'a', to: 'c', bends: [{ x: 0, y: 1, z: 4 }] };
  const id = await p.planRun(draft);
  expect(id, p.message).toBeTruthy();
  assert(id && p.data.lineSites);
  const order = p.data.lineSites[id];
  expect(order.line.bends[0].y).toBe(1);
  expect(order.line.surveyLength).toBeCloseTo(Math.hypot(1, 4) + Math.hypot(5, 4, 1));
  order.delivered = { ...order.required };
  commissionLines(p.data, sites, WorldManager.getSpatialOrigin());
  expect(p.data.lines?.find((l) => l.id === id)).toMatchObject({
    fromPort: 'buffer',
    toPort: 'buffer',
    surveyLength: order.line.surveyLength,
  });
});

it('quotes both taps in one atomic operation and preserves the two original bills independently', () => {
  const state = newProduction();
  const base = { ...direct, kind: 'belt' as const, paused: false, sections: 2, progress: 1 };
  const first = { ...base, from: 'a', to: 'b', id: 'first' };
  const second = { ...base, from: 'd', to: 'e', id: 'second' };
  state.lines = [first, second];
  const endpoints = [...sites.slice(0, 2), site('d', 0, 8), site('e', 16, 8)];
  const draft = {
    ...direct,
    from: { tap: first, point: { x: 5, y: 0.29, z: 0 } },
    to: { tap: second, point: { x: 5, y: 0.29, z: 8 } },
  };
  const result = quoteConveyor(state, endpoints, draft, flat);
  expect(result).toMatchObject({ issue: '', cost: { Iron: 3, Wire: 3 } });
  expect(result.junctions).toHaveLength(2);
  expect(result.lines).toHaveLength(5);
  expect(result.lines.slice(0, 4).reduce((n, l) => n + Number(l.paidSections), 0)).toBeCloseTo(4);
  second.reserve = 3;
  expect(
    quoteConveyor(
      state,
      endpoints,
      { ...draft, to: { ...draft.to, tap: { ...second, reserve: 0 } } },
      flat
    ).issue
  ).toMatch(/changed/);
  expect(state.lines).toEqual([first, second]);
  expect(state.conveyorJunctions).toBeUndefined();
});

it.each([false, true])(
  'shares one configured source budget before and after a real cut, direct first=%s',
  (directFirst) => {
    const built = [site('a', 0), site('b', 16), site('c', 5, -8), site('side', 0, 8)];
    const state = newProduction();
    const first = quoteConveyor(state, built, direct, flat, () => 'original');
    expect(first.issue).toBe('');
    state.lines = first.lines;
    const second = quoteConveyor(
      state,
      built,
      { ...direct, to: { site: 'side' } },
      flat,
      () => 'sibling'
    );
    expect(second.issue).toBe('');
    state.lines = second.lines;
    const [original, sibling] = state.lines;
    original.split = { weight: 50, priority: directFirst ? 1 : 2 };
    sibling.split = { weight: 50, priority: directFirst ? 2 : 1 };
    original.progress = sibling.progress = 3;
    unitFor(state, 'a').stock = { iron: 1 };
    const before = restoreProduction(JSON.parse(JSON.stringify(state)));
    advanceProduction(before, built, () => 1, {});
    expect(before.units[directFirst ? 'side' : 'b'].stock.iron).toBe(1);
    expect(before.units.a.stock.iron).toBe(0);

    const q = quoteConveyor(
      state,
      built,
      { ...direct, from: { point: { x: 5, y: 0.29, z: 0 }, tap: original }, to: { site: 'c' } },
      flat
    );
    expect(q.issue).toBe('');
    state.lines = q.lines;
    state.conveyorJunctions = q.junctions;
    advanceProduction(state, built, () => 1, {});
    expect(state.units.a.stock.iron).toBe(0);
    expect(state.units.side?.stock.iron ?? 0).toBe(directFirst ? 1 : 0);
    expect(state.conveyorParcels ?? []).toHaveLength(directFirst ? 0 : 1);
    for (let i = 0; i < 12; i++) advanceProduction(state, built, () => 1, {});
    const total = ['b', 'side', 'c'].reduce(
      (sum, id) => sum + (state.units[id]?.stock.iron ?? 0),
      0
    );
    expect(total).toBe(1);
  }
);

it.each([
  [0, 9],
  [7, 0],
])(
  'rejects a Plan that moved from 7m to (%i,%i) while waiting without staging materials',
  async (dx, dz) => {
    const { p, plan } = await setup();
    const buildings = useBuildingStore();
    const destination = site('end', 0, 7);
    buildings.placedBuildings = [site('a', 0), site('b', 16), site('fund', -7, 6), destination];
    const draft = { ...plan.lines[0], to: 'end' };
    const inv = useInventoryStore();
    const { productionItem } = await import('@/models/machines/Production');
    expect(await inv.addItem('tap', productionItem('wire', 2))).toBe(2);
    const before = JSON.stringify([p.data, inv.items]);
    const request = p.planRun(draft);
    destination.position.x = -dx;
    destination.position.z = dz;
    expect(await request).toBeUndefined();
    expect(p.message).toMatch(/Survey changed/);
    expect(JSON.stringify([p.data, inv.items])).toBe(before);
    const id = await p.planRun(draft);
    assert(id, p.message);
    expect(p.data.lineSites?.[id].line.surveyLength).toBe(Math.hypot(dx, dz));
    expect(p.data.lineSites?.[id].required.wire).toBe(dz === 9 ? 2 : 1);
  }
);

async function stranded() {
  const { DOME, newBiosphere, newHabitat } = await import('@/models/biology/Biosphere');
  const { injureDome } = await import('@/models/biology/DomeHealth');
  const { plan, p } = await setup();
  const buildings = useBuildingStore();
  const built = [
    site('a', 0),
    { ...site('b', 32), blueprintId: DOME },
    site('c', 5, 8),
    site('fund', -7, 6),
  ];
  buildings.placedBuildings = built;
  await (await import('../persistence/gameStorage')).seedSites(built);
  expect(await plan.changeLine(plan.lines[0].id, true)).toBe(true);
  expect(await plan.commitConveyor(direct), plan.message).toBe(true);
  expect(await plan.commitConveyor(tap(plan.lines[0])), plan.message).toBe(true);
  expect(
    await p.transact(({ production }) => {
      unitFor(production, 'a').stock = { soil: 1 };
      const bio = (production.biology = newBiosphere());
      bio.beds.b = newHabitat('b');
      assert(production.lines);
      production.lines[2].paused = true;
      for (let i = 0; i < 4; i++) advanceProduction(production, built, () => 1, {});
      production.lines[1].paused = true;
      return '';
    }),
    p.message
  ).toBe(true);
  const paused = p.data.conveyorParcels?.[0];
  assert(paused);
  expect(paused.leg).toBe(1);
  expect(await plan.returnCargo(paused)).toBe(false);
  expect(p.data.conveyorParcels).toEqual([paused]);
  expect(
    await p.transact(({ production }) => {
      assert(production.lines && production.biology);
      production.lines[1].paused = false;
      injureDome(production.biology.beds.b, 200);
      for (let i = 0; i < 12; i++) advanceProduction(production, built, () => 1, {});
      return '';
    }),
    p.message
  ).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.biology?.beds.b.health).toBe(0);
  expect(p.data.conveyorParcels).toEqual([paused]);
  return { p, plan, paused };
}

it('returns the exact held load once, then allows disconnect and dismantling the dead receiver', async () => {
  const { useRecoveryStore } = await import('@/stores/recoveryStore');
  const { p, plan, paused } = await stranded();
  const recovery = useRecoveryStore();
  expect(paused.id).toBeTruthy();
  expect(await recovery.dismantle('b')).toBe(false);
  expect(await plan.changeLine(paused.path[1], true)).toBe(false);
  expect(await plan.returnCargo({ ...paused, id: 'another' })).toBe(false);
  expect(await plan.returnCargo({ ...paused, progress: 0 })).toBe(false);
  expect(p.data.units.a.stock.soil).toBe(0);
  const request = plan.returnCargo(paused);
  expect(await plan.returnCargo(paused)).toBe(false);
  expect(await request, plan.message).toBe(true);
  expect(await p.load()).toBe(true);
  expect(await plan.returnCargo(paused)).toBe(false);
  expect(p.data.conveyorParcels).toHaveLength(0);
  expect(p.data.units.a.stock.soil).toBe(1);
  expect(p.data.units.b.stock.soil ?? 0).toBe(0);
  expect(p.data.units[plan.lines[0].to]).toBeUndefined();
  expect(plan.lines[1].progress).toBe(0);
  expect(await plan.changeLine(paused.path[1], true)).toBe(true);
  expect(await recovery.dismantle('b'), recovery.message).toBe(true);
  expect(useBuildingStore().placedBuildings.some((s) => s.id === 'b')).toBe(false);
});

it('rechecks source room and preserves legacy cargo across a losing capacity race', async () => {
  const { p, plan, paused } = await stranded();
  const fill = p.transact(({ production }) => {
    production.units.a.stock = { iron: 239 };
    Object.assign(unitFor(production, 'truck'), {
      destinationId: 'a',
      cargo: { itemId: 'water', quantity: 1, remaining: 0 },
    });
    return '';
  });
  const request = plan.returnCargo(paused);
  expect(await fill).toBe(true);
  expect(await request).toBe(false);
  expect(plan.message).toMatch(/space/);
  expect(await p.load()).toBe(true);
  expect(p.data.units.a.stock).toEqual({ iron: 239 });
  expect(p.data.conveyorParcels).toEqual([paused]);
  expect(
    await p.transact(({ production }) => {
      assert(production.conveyorParcels);
      delete production.conveyorParcels[0].id;
      delete production.units.truck;
      production.units.a.stock.iron++;
      return '';
    })
  ).toBe(true);
  expect(await p.load()).toBe(true);
  const legacy = p.data.conveyorParcels?.[0];
  assert(legacy);
  expect(await plan.returnCargo(legacy)).toBe(false);
  expect(p.data.units.a.stock).toEqual({ iron: 240 });
  expect(
    await p.transact(({ production }) => {
      production.units.a.stock.iron--;
      return '';
    })
  ).toBe(true);
  expect(await plan.returnCargo(paused)).toBe(false);
  expect(await plan.returnCargo(legacy)).toBe(true);
  expect(p.data.units.a.stock).toEqual({ iron: 239, soil: 1 });
});

it('accepts the displayed survey between unfinished ports and rejects a stale displayed quote', async () => {
  const { p, plan } = await setup();
  const origin = WorldManager.getSpatialOrigin();
  const from = 'site_ghost_a',
    to = 'site_ghost_b';
  for (const [id, x] of [
    [from, 0],
    [to, 8],
  ] as const) {
    const b = site(id, x, -12);
    expect(
      await p.supplyWorksite(id, {
        building: {
          ...b,
          globalPosition: worldPosition(b, origin),
          paidMaterials: { Iron: 2, Regolith: 2 },
        },
        required: { iron: 2, regolith: 2 },
        delivered: {},
        fill: 0,
      }),
      p.message
    ).toBe(true);
  }
  const q = plan.quoteConveyor({ ...direct, from: { site: from }, to: { site: to } });
  expect(q.waitingForPorts).toBe(true);
  assert(q.line);
  expect(await p.planRun(q.line, { ...q, cost: {} })).toBeUndefined();
  expect(p.message).toMatch(/Survey changed/);
  const id = await p.planRun(q.line, q);
  assert(id, p.message);
  expect(await p.load()).toBe(true);
  expect(p.data.lineSites?.[id].required).toEqual({ wire: 1, iron: 1 });
});
