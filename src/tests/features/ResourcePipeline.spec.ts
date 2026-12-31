import { seedColony, freshStorage } from '../persistence/gameStorage';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { recipeInputs } from '@/models/machines/Production';
import { useColonyStore } from '@/stores/colonyStore';
import * as resources from '@/models/inventory/items/resources';

freshStorage();

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
it('provides buildable, powered collection, processing and transport for the full resource pipeline', () => {
  for (const id of [
    'excavator_01',
    'hauler_01',
    'polar_harvester_01',
    'storage_depot_01',
    'rover_pad_01',
  ]) {
    expect(BuildRegistry.getById(id), id).toBeDefined();
    expect(MachineRegistry.get(id), id).toBeDefined();
  }
  const reachable = new Set(['regolith', 'water_ice', 'frozen_co2', 'iron_ore', 'silica_ore']);
  // Living building kits come from field research, outside the processor registry.
  const lab = BuildRegistry.getById('biology_lab_01');
  expect(lab).toBeDefined();
  for (let pass = 0; pass < CraftingRegistry.getAllRecipes().length; pass++) {
    for (const recipe of CraftingRegistry.getAllRecipes()) {
      if (Object.keys(recipeInputs(recipe.id)).every((id) => reachable.has(id)))
        reachable.add(recipe.outputItemId);
    }
  }
  if (lab && Object.keys(lab.resourceCost).every(name => reachable.has(name.toLowerCase().replace(/ /g, '_')))) {
    reachable.add('mycelium_culture');
    reachable.add('dome_spore');
  }
  for (const Resource of Object.values(resources))
    expect(reachable.has(new Resource().id), Resource.name).toBe(true);
  for (const blueprint of BuildRegistry.getAllBlueprints()) {
    for (const name of Object.keys(blueprint.resourceCost)) {
      const match = [...reachable].some(
        (id) =>
          id === name.toLowerCase().replace(/ /g, '_') ||
          (id === 'solar_cell' && name === 'Photovoltaic Cell')
      );
      expect(match, `${blueprint.name} cannot source ${name}`).toBe(true);
    }
  }
});
it('uses Terr letters as machine roles, regardless of construction order or legacy serials', async () => {
  const colony = useColonyStore();
  colony.data.names.old = 'Terr-B';
  await seedColony();
  await colony.identify('truck', 'hauler_01');
  await colony.identify('old', 'water_tank_01');
  await colony.identify('processor', 'replicator_01');
  await colony.identify('drill', 'excavator_01');
  await colony.identify('service', 'rover_pad_01');
  expect(colony.data.names.truck).toMatch(/^Terr-D-/);
  expect(colony.data.names.processor).toMatch(/^Terr-B-/);
  expect(colony.data.names.drill).toMatch(/^Terr-C-/);
  expect(colony.data.names.service).toMatch(/^Terr-H-/);
  expect(colony.data.names.old).not.toMatch(/^Terr-/);
});
