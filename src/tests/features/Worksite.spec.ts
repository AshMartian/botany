import { constructionSupply, enqueueSupply } from '@/models/machines/ConstructionSupply';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { plotCost, presetPlan } from '@/models/building/FloorPlan';
import { installRoomFab, roomFabs } from '@/models/building/ResidentRooms';
import { normalizedMaterialCost } from '@/models/machines/MaterialAccess';
import { foundationCost, normalizeFoundation } from '@/models/building/FoundationFootprint';
import { it, expect } from 'vitest';
import {
  advanceProduction,
  unitFor,
  newProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import { planBuildStaging, startBuildFreight } from '@/models/machines/BuildFreight';
import { outstanding, progressOf, dockInUse, validWorksites, type Worksite } from '@/models/machines/Worksite';

function setup() {
  const sites: ProductionSite[] = [
    { id: 'depot', blueprintId: 'storage_depot_01', position: { x: -12, y: 0, z: 5 } },
    { id: 'mill', blueprintId: 'replicator_01', position: { x: 14, y: 0, z: 5 } },
    { id: 'truck', blueprintId: 'hauler_01', position: { x: 0, y: 0, z: 16 } },
  ];
  const state = newProduction();
  const id = 'site_target';
  const position = { x: 0, y: 0, z: -10 };
  const site: Worksite = {
    building: {
      id,
      blueprintId: 'storage_depot_01',
      placedByPlayerId: 'local_player',
      position,
      globalPosition: position,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      paidMaterials: { Iron: 2, Regolith: 2 },
    },
    required: { iron: 2, regolith: 2 },
    delivered: {},
    fill: 0,
  };
  state.worksites = { [id]: site };
  unitFor(state, 'depot').stock = { regolith: 2, iron_ore: 4 };
  Object.assign(unitFor(state, 'mill'), { recipeId: 'refine_iron_ore', batches: 2 });
  const queue = () =>
    startBuildFreight(state, sites, {
      siteId: id,
      stores: ['depot'],
      cost: site.required,
      jobs: [{ id: 'mill', recipeId: 'refine_iron_ore' }],
      area: [id, ...sites.map((s) => s.id)],
      pack: {},
    });
  const tick = () =>
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] } }
    );
  return { state, sites, site, id, queue, tick };
}
it('brings ingredients to the mill then delivers directly to an inert site across reloads', () => {
  const { state, id, queue, tick } = setup();
  queue();
  const cargo = new Set<string>();
  let partial = false;
  for (let i = 0; i < 240; i++) {
    tick();
    const site = state.worksites?.[id];
    if (!site) throw Error('Site disappeared before commissioning');
    const { truck, mill, depot } = state.units;
    const stock = (item: string) =>
      (depot.stock[item] ?? 0) +
      (mill.stock[item] ?? 0) +
      (site.delivered[item] ?? 0) +
      (truck.cargo?.itemId === item ? truck.cargo.quantity : 0);
    expect(stock('regolith')).toBe(2);
    expect(stock('iron_ore') + 2 * stock('iron')).toBe(4);
    if (truck.cargo && truck.destinationId === id) {
      cargo.add(truck.sourceId + ' ' + truck.cargo.itemId);
      expect(dockInUse(state, id)).toBe(true);
      expect(
        (outstanding(site, state)[truck.cargo.itemId] ?? 0) +
          truck.cargo.quantity +
          (site.delivered[truck.cargo.itemId] ?? 0)
      ).toBe(2);
    }
    partial ||= progressOf(site).fraction > 0 && !progressOf(site).complete;
    expect(state.units[id]).toBeUndefined();
    if (i % 5 === 0) Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
  }
  expect(cargo).toEqual(new Set(['depot regolith', 'mill iron']));
  expect(partial).toBe(true);
  expect(state.worksites?.[id].delivered).toEqual({ regolith: 2, iron: 2 });
  expect(state.buildFreight).toBeUndefined();
  expect(state.units.truck.autopilot).toBeUndefined();
});
it('does not count undelivered site costs as funded and rejects corrupted custody', () => {
  const { state, site, id, queue, tick } = setup();
  state.units.depot.stock.iron = 2;
  queue();
  tick();
  expect(state.buildFreight?.[0].siteId).toBe(id);
  site.delivered.iron = 3;
  expect(() => restoreProduction(state)).toThrow(/construction site/);
});

it('accepts every construction design, including a custom pad with fill, and rejects a short bill', () => {
  for (const bp of BuildRegistry.getAllBlueprints()) {
    if (bp.id === 'living_dome_01') continue;
    const { state, site } = setup();
    const b = site.building;
    b.blueprintId = bp.id;
    if (bp.id === 'terrain_pad_01')
      b.foundationFootprint = normalizeFoundation({ shape: 'rectangle', width: 13, depth: 6 });
    b.paidMaterials = b.foundationFootprint
      ? foundationCost(bp.resourceCost, b.foundationFootprint)
      : bp.resourceCost;
    site.required = normalizedMaterialCost(b.paidMaterials);
    site.fill = 3;
    site.required.regolith = (site.required.regolith ?? 0) + site.fill;
    expect(() => restoreProduction(state), bp.id).not.toThrow();
    site.required.regolith--;
    expect(() => restoreProduction(state), bp.id).toThrow(/construction site/);
  }
});
it('counts committed loads once when two idle rovers supply the same site', () => {
  const { state, sites, id, queue, tick } = setup();
  sites.push({ id: 'second', blueprintId: 'hauler_01', position: { x: 20, y: 0, z: -15 } });
  state.units.depot.stock = { iron: 9, regolith: 8 };
  state.units.mill.batches = 0;
  queue();
  for (let i = 0; i < 100; i++) {
    tick();
    for (const item of ['iron', 'regolith']) {
      const held = Object.values(state.units).reduce(
        (sum, u) =>
          sum + (u.destinationId === id && u.cargo?.itemId === item ? u.cargo.quantity : 0),
        0
      );
      expect((state.worksites?.[id].delivered[item] ?? 0) + held).toBeLessThanOrEqual(2);
    }
  }
  expect(state.units.depot.stock).toMatchObject({ iron: 7, regolith: 6 });
  expect(state.hauled).toBe(4);
  expect(state.buildFreight).toBeUndefined();
});

it('schedules separate output for two blueprints without duplicating batches on refresh', () => {
  const { state, sites, queue } = setup();
  queue();
  const forecast = () =>
    constructionSupply({ Iron: 2 }, { iron_ore: 8, regolith: 2 }, state, sites, 1, {}, {}, 'site_next');
  expect(forecast().planned.map((s) => s.batches)).toEqual([2]);
  enqueueSupply(state, forecast().planned);
  expect(forecast().planned).toHaveLength(0);
});

it('refreshing supplies does not stage a second copy of depot or loaded inputs', () => {
  const { state, site, queue } = setup();
  queue();
  const request = state.buildFreight?.[0];
  if (!request) throw Error('No delivery order');
  const pack = { iron_ore: 8, regolith: 2 };
  const stage = () => planBuildStaging(state, request, pack, true, outstanding(site, state));
  expect(stage()).toEqual([]);
  state.units.depot.stock.iron_ore = 2;
  expect(stage()).toEqual([{ depot: 'depot', item: 'iron_ore', quantity: 2 }]);
  Object.assign(state.units.truck, {
    destinationId: 'mill',
    cargo: { itemId: 'iron_ore', quantity: 2 },
  });
  expect(stage()).toEqual([]);
});


it.each(['basic', 'components'] as const)('retains and validates a %s priced tower worksite across reload', (mode) => {
  const { state, site, id } = setup();
  const tower = BuildRegistry.getById('residential_tower_01');
  const plan = installRoomFab(presetPlan(), 1, 6, roomFabs[1]);
  if (!tower || !plan) throw Error('Tower design unavailable');
  const price = plotCost(tower.resourceCost, plan, mode);
  Object.assign(site.building, { blueprintId: tower.id, floorPlan: plan, fabPricing: mode, paidMaterials: price });
  site.fabVersion = 1;
  site.required = normalizedMaterialCost(price);
  site.delivered = {};
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(restored.worksites?.[id].building).toMatchObject({ fabPricing: mode, paidMaterials: price });
  const tampered = restored.worksites![id];
  tampered.building.fabPricing = mode === 'basic' ? 'components' : 'basic';
  expect(() => restoreProduction(restored)).toThrow(/construction site/);
});

it('rejects a fresh worksite that claims an unpaid upgrade', () => {
  const { state, site } = setup();
  expect(validWorksites(state.worksites, ['iron', 'regolith'])).toBe(true);
  site.building.upgradeLevel = 1;
  expect(validWorksites(state.worksites, ['iron', 'regolith'])).toBe(false);
});
