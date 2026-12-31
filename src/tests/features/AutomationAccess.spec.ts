import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { bayForRecipe, emptyBays } from '@/models/machines/FactoryBays';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { port, type SiteLine } from '@/models/building/SitePlan';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { materialId } from '@/models/machines/MaterialAccess';
import { planMaterials } from '@/models/machines/Progression';
import {
  advanceProduction,
  restoreProduction,
  newProduction,
  unitFor,
  productionItem,
  productionItemIds,
  recipeInputs,
  PRODUCTION_BLUEPRINTS,
  bufferCapacity,
} from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';

const blueprints = BuildRegistry.getAllBlueprints(),
  recipes = CraftingRegistry.getAllRecipes(),
  items = productionItemIds();
const player = 'catalog';
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
});
it.each(blueprints)(
  'charges the configured cost of $name and registers its console',
  async (bp) => {
    const buildings = useBuildingStore(),
      pack = useInventoryStore();
    expect(MachineRegistry.get(bp.id)?.subtitle).toBeTruthy();
    const cost = buildings.configuredBlueprint(bp).resourceCost;
    expect(Object.keys(cost).length).toBeGreaterThan(0);
    for (const [name, q] of Object.entries(cost)) {
      await pack.addItem(player, productionItem(materialId(name), q));
    }
    buildings.selectBlueprintToBuild(bp.id);
    expect(buildings.isPlacing).toBe(true);
    // Isolate payment from terrain, which is exercised with the camera in Playwright.
    buildings.setPlacementStatus(true);
    expect(
      await buildings.confirmPlacement(new Vector3(8, 0, 0), Quaternion.Identity()),
      buildings.placementError ?? bp.name
    ).toBe(true);
    expect(buildings.placedBuildings[0]).toMatchObject({ blueprintId: bp.id, paidMaterials: cost });
    expect(pack.items).toHaveLength(0);
  }
);
it.each(['fiber_roll', 'alloy_frame', 'exchange_membrane', 'spoiled_food', 'enriched_soil'])(
  'restores %s via the inventory item factory',
  (id) => {
    const restored = useInventoryStore().createItemClassFromId(id, 3);
    expect(restored?.serialize()).toEqual(productionItem(id, 3));
  }
);
it('restricts kit placement to the matching kit, including on final payment', async () => {
  const b = useBuildingStore(),
    pack = useInventoryStore();
  await pack.addItem(player, productionItem('iron', 1));
  expect(b.startPlacementFromInventory(pack.items[0].stackId, 'wind_turbine_01')).toBe(false);
  await pack.addItem(player, productionItem('wind_turbine_kit', 1));
  const kit = pack.items.find((i) => i.id === 'wind_turbine_kit');
  if (!kit) throw Error('Missing kit');
  expect(b.startPlacementFromInventory(kit.stackId, 'wind_turbine_01')).toBe(true);
  b.setPlacementStatus(true);
  expect(
    await pack.withExclusiveAccess(player, async (commit) =>
      commit(
        pack.items.map((item) =>
          item.stackId === kit.stackId ? { ...item, placeableBlueprintId: 'solar_array_01' } : item
        )
      )
    )
  ).toBe(true);
  expect(await b.confirmPlacement(Vector3.Zero(), Quaternion.Identity())).toBe(false);
  expect(pack.items).toHaveLength(2);
});
it('maps every stationary item buffer to a world delivery pin', () => {
  const stops = blueprints.filter((bp) => port('belt', bp.id, false)).map((bp) => bp.id);
  expect(port('belt', 'hydroponics_01', true)).toBe(true);
  expect(port('belt', 'hydroponics_01', false)).toBe(true);
  expect(stops.sort()).toEqual(
    PRODUCTION_BLUEPRINTS.filter((id) => bufferCapacity(id) > 0).sort()
  );
});
it('includes fill, on-hand concrete and batch leftovers in the plan', () => {
  const cost = { Concrete: 5, Iron: 1, Regolith: 7 };
  const guide = planMaterials(cost, { Concrete: 1, 'Iron Ore': 2, Regolith: 7 });
  const mix = CraftingRegistry.getById('mix_concrete');
  if (!mix) throw Error('Missing concrete recipe');
  expect(guide.steps).toContainEqual({
    recipeId: mix.id,
    batches: Math.ceil(4 / mix.outputQuantity),
  });
  expect(guide.steps).toContainEqual({ recipeId: 'refine_iron_ore', batches: 1 });
  expect(guide.gather.Regolith).toBeGreaterThan(0);
});
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
});
it.each(recipes)('runs $name on its supported powered processors', (r) => {
  if (r.requiresBuildingId === 'refinery_01') {
    const state = newProduction(),
      unit = unitFor(state, 'mill');
    unit.stock = recipeInputs(r.id);
    unit.recipeId = r.id;
    unit.batches = 1;
    for (let t = 0; t < cycleSeconds(r.id); t++)
      advanceProduction(state, [site('mill', 'refinery_01')], () => 1, {});
    expect(state.completed[r.id]).toBe(1);
    expect(unit.stock[r.outputItemId]).toBe(r.outputQuantity);
    expect(useBuildingStore().canCraftRecipe(r.id).ok).toBe(false);
    return;
  }
  if (r.requiresFactory || r.poweredOnly) {
    const state = newProduction(),
      unit = unitFor(state, 'processor');
    unit.stock = recipeInputs(r.id);
    unit.recipeId = r.id;
    unit.batches = 1;
    advanceProduction(state, [site('processor', 'replicator_01')], () => 1, {});
    expect(state.completed[r.id]).toBeUndefined();
    expect(unit.stock).toEqual(recipeInputs(r.id));
    expect(unit.status).toMatch(/powered industrial factory/);
    delete unit.recipeId;
    unit.batches = 0;
    const bays = emptyBays();
    bays[0] = { kind: bayForRecipe(r.id), recipeId: r.id, batches: 1, progress: 0 };
    unit.bays = bays;
    const factory = { ...site('processor', 'industrial_factory_01'), factoryLayout: 1 as const };
    const solar = [0, 1, 2].map((i) => site('power' + i, 'solar_array_01'));
    state.lines = solar.map((s) => ({
      id: s.id,
      from: s.id,
      to: factory.id,
      kind: 'wire' as const,
      item: 'iron',
      bends: [],
      sections: 1,
      reserve: 0,
      fast: false,
      paused: false,
      progress: 0,
    }));
    for (let i = 0; i < cycleSeconds(r.id); i++) {
      const energy = dispatchFactoryEnergy(state, [factory, ...solar], {});
      advanceProduction(
        state,
        [factory, ...solar],
        () => 1,
        {},
        undefined,
        undefined,
        r.level ?? 1,
        energy.gridEfficiency,
        energy
      );
    }
    expect(state.completed[r.id]).toBe(1);
    expect(bays[0]?.batches).toBe(0);
    for (const [id, q] of Object.entries(recipeOutputs(r)))
      expect(restoreProduction(JSON.parse(JSON.stringify(state))).units.processor.stock[id]).toBe(
        q
      );
    return;
  }
  for (const type of ['replicator_01', 'industrial_factory_01']) {
    const state = newProduction(),
      unit = unitFor(state, 'processor');
    unit.stock = recipeInputs(r.id);
    unit.batches = 1;
    unit.recipeId = r.id;
    const sites = [site('processor', type)];
    for (let i = 0; i < cycleSeconds(r.id); i++)
      advanceProduction(state, sites, () => 1, {}, undefined, undefined, r.level ?? 1);
    if (r.automationOnly && (type !== r.automationOnly || type === 'industrial_factory_01')) {
      expect(state.completed[r.id]).toBeUndefined();
      expect(unit.stock).toEqual(recipeInputs(r.id));
      expect(unit.batches).toBe(1);
      expect(unit.status).toMatch(/different machinery/);
      continue;
    }
    expect(state.completed[r.id], type + ' ' + unit.status).toBe(1);
    expect(unit.batches).toBe(0);
    expect(
      restoreProduction(JSON.parse(JSON.stringify(state))).units.processor.stock[r.outputItemId]
    ).toBe(r.outputQuantity);
  }
});
it.each(items)('transfers %s across a belt, preserving reserves through reload', (item) => {
  const start = site('a', 'storage_depot_01'),
    end = site('b', 'industrial_factory_01', 14);
  const line: SiteLine = {
    id: 'ab',
    from: 'a',
    to: 'b',
    kind: 'belt',
    bends: [],
    item,
    reserve: 1,
    fast: false,
    paused: false,
    progress: 0,
    sections: 2,
  };
  const state = newProduction();
  state.lines = [line];
  unitFor(state, 'a').stock[item] = 2;
  for (let i = 0; i < 8; i++) advanceProduction(state, [start, end], () => 1, {});
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(saved.units.a.stock[item]).toBe(1);
  expect(saved.units.b.stock[item]).toBe(1);
  expect(productionItem(item).id).toBe(item);
});
