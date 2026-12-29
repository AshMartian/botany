import 'fake-indexeddb/auto';
import { refineMaterials } from './refineMaterials';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useQuestStore } from '@/stores/questStore';
import { useMachineStore } from '@/stores/machineStore';
import { Aluminium, Alternator } from '@/models/inventory/items';
import { CraftingRegistry, createCraftedItem } from '@/models/building/CraftingRecipe';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { planConstruction } from '@/models/machines/Progression';
import {
  newProduction,
  advanceProduction,
  restoreProduction,
  productionItem,
  productionItemIds,
} from '@/models/machines/Production';
import { storageGroup } from '@/models/machines/StoragePresentation';
import { getItemIconById, getItemIconByName } from '@/models/inventory/ItemIconRegistry';

let player: string,
  serial = 0;
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  player = 'wind-bootstrap-' + ++serial;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
});
const give = async (id: 'iron' | 'regolith' | 'aluminium', quantity: number) => {
  expect(await useInventoryStore().addItem(player, createCraftedItem(id, quantity))).toBe(quantity);
};
async function place(id: string, x: number) {
  const buildings = useBuildingStore();
  buildings.selectBlueprintToBuild(id);
  buildings.setPlacementStatus(true);
  expect(await buildings.confirmPlacement(new Vector3(x, 0, 0), Quaternion.Identity())).toBe(true);
  const placed = buildings.placedBuildings.at(-1);
  if (!placed) throw Error('Expected paid building');
  return placed;
}
it('pays the complete level-one wind grid and Terr-C from loose iron and regolith, without silicon, water or an existing grid', async () => {
  const buildings = useBuildingStore(),
    machines = useMachineStore();
  await give('iron', 11);
  await give('regolith', 46);
  const bench = await place('replicator_01', 0);
  expect(machines.getMachinePowerMode(bench.id)).toBe('auxiliary');
  const refinery = await place('refinery_01', 6);
  expect(buildings.getResourceCount('Regolith')).toBe(38);
  const plan = planConstruction(
    'wind_turbine_01',
    { Iron: 11, Regolith: 38 },
    {},
    'field-bootstrap'
  );
  expect(plan.gather).toEqual({});
  expect(plan.steps.map((s) => s.recipeId)).toContain('recover_aluminium');
  expect(plan.steps.map((s) => s.recipeId)).not.toContain('craft_power_core');
  for (const step of plan.steps) {
    if (step.recipeId === 'recover_aluminium') {
      await refineMaterials(refinery.id, step.recipeId, step.batches);
      continue;
    }
    expect((await buildings.craftRecipe(step.recipeId, step.batches)).success, step.recipeId).toBe(
      true
    );
  }
  expect(buildings.getResourceCount('Aluminium')).toBe(0);
  expect(buildings.getResourceCount('Alternator')).toBe(1);
  await place('wind_turbine_01', -12);
  const excavator = await place('excavator_01', 12);
  expect(machines.isMachinePowered(excavator.id)).toBe(true);
  expect(machines.powerGridStats.totalGenerationKw).toBe(18);
  expect(machines.powerGridStats.efficiency).toBe(1);
  for (const name of ['Silicon', 'Water', 'Power Core', 'Iron', 'Regolith', 'Wire', 'Alternator'])
    expect(buildings.getResourceCount(name), name).toBe(0);
  expect(buildings.getResourceCount('Rotor Blade')).toBe(1);
  // Electronics retain their own silicon requirement.
  expect(CraftingRegistry.getById('craft_power_core')?.inputs).toHaveProperty('Silicon Wafer');
  expect(CraftingRegistry.getById('craft_solar_cell')?.inputs).toHaveProperty('Silicon Wafer');
});
it('plans surface aluminium first and offers the soil fallback only when already funded', () => {
  const loose = planConstruction('wind_turbine_01', {}, {}, 'field-bootstrap');
  expect(loose.gather).toEqual({ Iron: 8, Regolith: 4, Aluminium: 4 });
  expect(loose.steps.some((step) => step.recipeId === 'recover_aluminium')).toBe(false);
  expect(BuildRegistry.getById('wind_turbine_01')?.resourceCost).toEqual({
    'Rotor Blade': 3,
    Alternator: 1,
    Wire: 2,
  });
  expect(CraftingRegistry.getById('craft_wind_turbine_kit')?.inputs).toEqual(
    BuildRegistry.getById('wind_turbine_01')?.resourceCost
  );
});
it('preserves old aluminium orders on the starter processor and preserves new and legacy cargo through restore', () => {
  const state = newProduction();
  state.units.bench = {
    stock: { regolith: 8 },
    recipeId: 'recover_aluminium',
    batches: 1,
    progress: 0,
  };
  const sites = [{ id: 'bench', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } }];
  for (let i = 0; i < 19; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.bench.stock).toEqual({ regolith: 8 });
  advanceProduction(state, sites, () => 1, {});
  expect(state.units.bench.stock).toEqual({ regolith: 0, aluminium: 1 });
  state.units.stock = {
    stock: { aluminium: 7, alternator: 2, power_core: 3 },
    batches: 0,
    progress: 0,
  };
  state.units.rover = {
    stock: {},
    batches: 0,
    progress: 0,
    cargo: { itemId: 'aluminium', quantity: 4, remaining: 0 },
  };
  const saved = JSON.stringify(state);
  expect(JSON.stringify(restoreProduction(JSON.parse(saved)))).toBe(saved);
  expect(productionItemIds()).toEqual(
    expect.arrayContaining(['aluminium', 'alternator', 'power_core'])
  );
  expect(storageGroup('aluminium')).toBe('minerals');
  expect(storageGroup('alternator')).toBe('components');
});
it('round-trips real item classes, inventory and icons without aliasing iron or advanced Power Cores', async () => {
  const inventory = useInventoryStore();
  const aluminium = new Aluminium(4),
    alternator = new Alternator(2);
  for (const item of [aluminium, alternator]) {
    expect(inventory.createItemClassFromId(item.id, item.quantity)?.serialize()).toEqual(
      item.serialize()
    );
    expect(productionItem(item.id, item.quantity)).toEqual(item.serialize());
    expect(await inventory.addItem(player, item.serialize())).toBe(item.quantity);
  }
  expect(getItemIconById('aluminium')).toBe(getItemIconByName('Aluminum'));
  expect(getItemIconById('aluminium')).not.toBe(getItemIconById('iron'));
  expect(getItemIconById('alternator')).not.toBe(getItemIconById('power_core'));
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  expect(useInventoryStore().getItemById('aluminium')?.quantity).toBe(4);
  expect(useInventoryStore().getItemById('alternator')?.quantity).toBe(2);
});

it('retains an old wind kit order and its advanced Power Core, waiting for a paid Alternator instead of silently converting stock', () => {
  const state = newProduction();
  state.units.old = {
    stock: { rotor_blade: 3, power_core: 1, wire: 2 },
    recipeId: 'craft_wind_turbine_kit',
    batches: 1,
    progress: 19,
  };
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  const sites = [{ id: 'old', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } }];
  for (let i = 0; i < 30; i++) advanceProduction(restored, sites, () => 1, {});
  expect(restored.units.old.stock).toEqual(state.units.old.stock);
  expect(restored.units.old.batches).toBe(1);
  expect(restored.units.old.stock.wind_turbine_kit).toBeUndefined();
  restored.units.old.stock.alternator = 1;
  for (let i = 0; i < 20; i++) advanceProduction(restored, sites, () => 1, {});
  expect(restored.units.old.stock.power_core).toBe(1);
  expect(restored.units.old.stock.alternator).toBe(0);
  expect(restored.units.old.stock.wind_turbine_kit).toBe(1);
});

it('guides the first external grid to wind before underground tools, with no silicon shopping step', () => {
  const q = useQuestStore();
  q.completed = ['starter-shovel', 'gather', 'replicator', 'first-wire', 'refinery'];
  expect(q.next).toMatchObject({
    id: 'power',
    blueprintId: 'wind_turbine_01',
    fundingMode: 'field-bootstrap',
  });
  const next = q.next;
  if (!next) throw Error('Expected first power lesson');
  const plan = planConstruction('wind_turbine_01', {}, {}, next.fundingMode);
  expect(plan.gather).toEqual({ Iron: 8, Aluminium: 4, Regolith: 4 });
  expect(plan.steps.some((s) => s.recipeId === 'craft_power_core')).toBe(false);
});
