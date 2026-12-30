import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { PLANET_INDUSTRY } from '@/models/machines/PlanetIndustry';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { loadOrder, missingLoad, recipeSlots } from '@/models/machines/RecipeOrders';
import { newProduction, unitFor, type ProductionSite } from '@/models/machines/Production';
import { useQuestStore } from '@/stores/questStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';

const catalog = new FabricationCatalog();
const site: ProductionSite = {
  id: 'line',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
};
function recipe(id: string) {
  const r = CraftingRegistry.getById(id);
  if (!r) throw Error(id);
  return r;
}
beforeEach(() => setActivePinia(createPinia()));
it('reads configured structure, furniture and station entries without spending anything', () => {
  const pylon = catalog.structure('power_pylon_01');
  const sofa = catalog.furnishings.find((f) => f.kind === 'sofa');
  if (!pylon || !sofa) throw Error('Fixture missing');
  const stock = Object.freeze({ iron: 1, wire: 3, alloy_frame: 1, fiber_roll: 2 });
  const quote = catalog.quote({ ...pylon, resourceCost: { Iron: 5, Wire: 3 } }, stock);
  expect(catalog.quote(recipe('refine_iron'), { regolith: 15, water: 1 }, 2).readyBatches).toBe(1);
  expect(catalog.quote(recipe('spin_fiber'), { regolith: 20, water: 2 }, 4).readyBatches).toBe(2);
  expect(quote.cost[0]).toMatchObject({ id: 'iron', missing: 4 });
  expect(catalog.quote(sofa, stock).funded).toBe(true);
  expect(catalog.quote(recipe('craft_wire'), stock, 3).bill).toEqual({ Iron: 6 });
  expect(catalog.id('Frozen CO₂')).toBe('frozen_co2');
  expect(catalog.matches(recipe('laminate_membrane'), 'assembly cell')).toBe(true);
  expect(() => FabricationCatalog.bill(pylon, 1.5)).toThrow();
  expect(() => FabricationCatalog.bill({ inputs: { Iron: -1 } })).toThrow();
});
it('uses both metal sources, credits buffered materials once and retains overproduction between tasks', () => {
  expect(catalog.plan({ Iron: 2 }, { iron_ore: 2, regolith: 15, water: 1 })).toEqual({
    gather: {},
    collect: {},
    steps: [
      { recipeId: 'refine_iron_ore', batches: 1 },
      { recipeId: 'refine_iron', batches: 1 },
    ],
  });
  const bank = Object.freeze({ iron: 2 });
  expect(catalog.plan({ Wire: 6 }, { regolith: 30, water: 2 }, bank)).toEqual({
    gather: {},
    collect: { Iron: 2 },
    steps: [
      { recipeId: 'refine_iron', batches: 2 },
      { recipeId: 'craft_wire', batches: 2 },
    ],
  });
  expect(catalog.plan({ Wire: 1, wire: 2 }, { Iron: 2 }).steps).toEqual([
    { recipeId: 'craft_wire', batches: 1 },
  ]);
});
it('leaves blocked recipes visible with their machine and cannot hand-craft a machine-only output', async () => {
  const buildings = useBuildingStore();
  expect(buildings.canCraftRecipe('spin_fiber').reason).toContain('Replicator');
  const result = await buildings.craftRecipe('laminate_membrane');
  expect(result.success).toBe(false);
  expect(result.message).toContain('Assembly cell');
  const membrane = recipe('laminate_membrane');
  expect(recipeSlots(membrane, site)).toEqual([]);
  expect(recipeSlots(membrane, { ...site, blueprintId: 'industrial_factory_01' })).toEqual([]);
});
it('charges the exact deficit for a saved order, rechecks it, and never debits a failed load', () => {
  const unit = unitFor(newProduction(), site.id);
  const fiber = recipe('spin_fiber');
  Object.assign(unit, { stock: { regolith: 1 }, recipeId: fiber.id, batches: 2 });
  const fail = () => {
    throw Error('Payment failed');
  };
  expect(() => loadOrder(site, unit, fiber, -1, 2, fail)).toThrow('Payment failed');
  expect(unit.stock).toEqual({ regolith: 1 });
  const pay = vi.fn();
  loadOrder(site, unit, fiber, -1, 9, pay);
  expect(pay).toHaveBeenCalledWith({ regolith: 5, water: 2 });
  expect(unit.stock).toEqual({ regolith: 6, water: 2 });
  expect(() => loadOrder(site, unit, fiber, -1, 1, pay)).toThrow(/already supplied/);
  unit.recipeId = 'craft_wire';
  expect(() => loadOrder(site, unit, fiber, -1, 1, pay)).toThrow(/changed/);
  expect(pay).toHaveBeenCalledTimes(1);
});
it('routes dedicated bay inputs to belts and only loads the rest', () => {
  const unit = unitFor(newProduction(), site.id);
  const membrane = recipe('laminate_membrane');
  unit.bays = [{ kind: 'assembler', batches: 2, recipeId: membrane.id, progress: 0 }];
  unit.belts = [{ from: -1, to: 0, item: 'fiber_roll' }];
  const factory = { ...site, blueprintId: 'industrial_factory_01', factoryLayout: 1 as const };
  expect(missingLoad(unit, membrane.id, 0, 2)).toEqual({
    bill: { silicon_wafer: 2 },
    linked: ['fiber_roll'],
  });
  loadOrder(factory, unit, membrane, 0, 2, vi.fn());
  expect(unit.stock).toEqual({ silicon_wafer: 2 });
});

it('derives machine names and cost from a configured recipe without registering it globally', () => {
  const entry = {
    ...recipe('craft_wire'),
    id: 'new-part',
    factoryBay: 'mill' as const,
    inputs: { Iron: 8 },
  };
  const book = new FabricationCatalog({ designs: catalog.designs, recipes: [entry] });
  expect(book.matches(entry, 'ore mill')).toBe(true);
  expect(book.routes('wire')).toEqual([entry]);
  expect(book.plan({ Wire: 3 }, {}).gather).toEqual({ Iron: 8 });
  expect(book.quote(entry, { iron: 4 }).cost[0].missing).toBe(4);
});
it('follows the starter chapter with an actual membrane and the atmospheric goals', () => {
  const quests = useQuestStore();
  quests.completed = quests.objectives.filter((row) => !row.optional).map((row) => row.id);
  expect(quests.next?.id).toBe('exchange-line');
  useProductionStore().data.completed.laminate_membrane = 1;
  expect(quests.next?.id).toBe('exchange-network');
  useColonyStore().data.atmosphere.awards = 2;
  const production = useProductionStore();
  production.data.planetCycles = {};
  for (const { id } of PLANET_INDUSTRY) {
    expect(quests.next?.blueprintId).toBe(id);
    const buildings = useBuildingStore();
    buildings.placedBuildings.push({
      id,
      blueprintId: id,
      position: { x: 0, y: 0, z: 0 },
    } as (typeof buildings.placedBuildings)[number]);
    expect(quests.next?.inspectId).toBe(id);
    production.data.planetCycles[id] = 1;
  }
  expect(quests.next?.id).toBe('oxygen-goal');
  useColonyStore().data.atmosphere.awards = 3;
  expect(quests.next?.id).toBe('planet-open-sky');
  useColonyStore().data.atmosphere.awards = 4;
  expect(quests.next).toBeUndefined();
});
