import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useColonyStore } from '@/stores/colonyStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, isRefineryRecipe } from '@/models/building/CraftingRecipe';
import { planConstruction, planCrafting, planMaterials } from '@/models/machines/Progression';
import { productionItem, productionItemIds } from '@/models/machines/Production';
import { metals } from '@/models/machines/Refinery';
import { worldPosition } from '@/models/machines/Spatial';
import {
  materialId,
  storageDistance,
  STORAGE_ACCESS_RADIUS,
} from '@/models/machines/MaterialAccess';
import { pointTo, pointToObjective } from './guideTarget';
import { requestHubCard } from './hubNavigation';
import { computed, type ComputedRef } from 'vue';
import { useQuestStore, type QuestObjective } from '@/stores/questStore';

const gatheringHints: Record<string, string> = {
  regolith: 'Equip a Survey Shovel and use Interact on bare ground near your feet.',
  iron: 'Chip loose Iron from surface rocks.',
  aluminium:
    'Collect pale surface Aluminium, or recover it from 8 Regolith per unit at the Refinery.',
  iron_ore: 'Dig with the Field Auger or collect loose Iron.',
  silica_ore: 'Scan for Silica Ore and dig with the Field Auger.',
  water_ice: 'Bottle water from a tank or harvest polar ice with Terr-E.',
  frozen_co2: 'Send Terr-E to a polar CO₂ deposit.',
  water: 'Bottle water from a filled tank.',
  mycelium_culture: 'Collect a culture at the Research Center after studying mycelium.',
  dome_spore: 'Collect a spore at the Research Center after studying vault spores.',
};

// Walking tracker and journal re-plan from the same stock after every purchase.
export function useQuestPlan(selected: ComputedRef<QuestObjective | undefined>) {
  const materials = useMaterialStore(),
    buildings = useBuildingStore(),
    colony = useColonyStore();
  const target = computed(() => {
    const goal = selected.value;
    const recipe = goal?.recipeId ? CraftingRegistry.getById(goal.recipeId) : undefined;
    if (recipe)
      return {
        id: recipe.id,
        name: recipe.name,
        description: recipe.description,
        resourceCost: Object.fromEntries(
          Object.entries(recipe.inputs).map(([name, n]) => [name, n * (goal?.recipeBatches ?? 1)])
        ),
        recipe: true,
      };
    if (goal?.inspectId && buildings.placedBuildings.some((site) => site.id === goal.inspectId))
      return;
    const blueprint = goal?.blueprintId ? BuildRegistry.getById(goal.blueprintId) : undefined;
    return blueprint ? { ...blueprint, recipe: false } : undefined;
  });
  // Include the current factory's stock and parts already committed to
  // this recipe. This is a planning quote only, never a withdrawal path.
  const workshop = computed(() => {
    const job = selected.value;
    if (job?.section !== 'factory-bays' || !job.inspectId) return;
    return useProductionStore().data.units[job.inspectId];
  });
  const funding = computed(() => {
    if (!target.value) return;
    const quote = materials.accessSnapshot(target.value.resourceCost);
    const available = { ...quote.available };
    const plant = workshop.value;
    if (plant) {
      const add = (id: string, q: number) => {
        available[id] = (available[id] ?? 0) + q;
      };
      for (const [id, q] of Object.entries(plant.stock)) add(id, q);
      for (const bay of plant.bays ?? []) {
        if (bay?.recipeId !== selected.value?.recipeId) continue;
        for (const [id, q] of Object.entries(bay?.received ?? {})) add(id, q);
      }
      for (const belt of plant.belts ?? []) {
        if (belt.cargo && plant.bays?.[belt.to]?.recipeId === selected.value?.recipeId)
          add(belt.item, belt.cargo.quantity);
      }
    }
    return { ...quote, available };
  });
  function onHand(name: string) {
    if (!workshop.value) return materials.count(name);
    return funding.value?.available[materialId(name)] ?? 0;
  }
  const plan = computed(() => {
    const blueprint = target.value,
      quote = funding.value;
    if (!blueprint || !quote) return undefined;
    const counts = Object.fromEntries(
      productionItemIds()
        .filter((id) => quote.available[id] > 0)
        .map((id) => [productionItem(id).name, quote.available[id] ?? 0])
    );
    const mode = selected.value?.fundingMode;
    const expand = (buffered: Record<string, number>) => {
      const batches = selected.value?.recipeBatches ?? 1;
      if (blueprint.recipe && batches > 1) {
        const plan = planMaterials(blueprint.resourceCost, counts, buffered, mode);
        plan.steps.push({ recipeId: blueprint.id, batches });
        return plan;
      }
      return blueprint.recipe
        ? planCrafting(blueprint.id, counts, buffered, mode)
        : planConstruction(blueprint.id, counts, buffered, mode);
    };
    // Buffered metal still needs a pickup. Never count it as paid construction stock.
    const output: Record<string, number> = {};
    const pickups = new Map<string, { siteId: string; available: number }>();
    for (const site of buildings.placedBuildings) {
      if (site.blueprintId !== 'refinery_01') continue;
      const stock = useProductionStore().data.units[site.id]?.stock;
      if (!stock) continue;
      const origin = materials.spatialOrigin();
      if (
        storageDistance(worldPosition(site, origin), materials.center(), origin) >
        STORAGE_ACCESS_RADIUS
      )
        continue;
      for (const id of metals) {
        if (!stock[id]) continue;
        const name = productionItem(id).name;
        output[name] = (output[name] ?? 0) + stock[id];
        if (!pickups.has(name)) pickups.set(name, { siteId: site.id, available: stock[id] });
      }
    }
    let result = expand(output);
    // Utility litres still require bottling. Protect the drinking reserve.
    const melt = result.steps.find((step) => step.recipeId === 'melt_water_ice');
    const needed =
      (result.gather.Water ?? 0) + Math.min(melt?.batches ?? 0, result.gather['Water Ice'] ?? 0);
    const tank =
      needed > 0
        ? buildings.placedBuildings.find(
            (s) =>
              s.blueprintId === 'water_tank_01' &&
              !colony.data.disabled[s.id] &&
              colony.data.stored[s.id] >= 2 * colony.data.settlers + needed
          )
        : undefined;
    if (tank) result = expand({ ...output, Water: needed });
    const name = Object.keys(result.collect).find((key) => pickups.has(key));
    const pickup = name && pickups.get(name);
    // These are repeatable errands, never saved milestones. Spending a stack
    // can reopen a shortfall without paying the same quest reward again.
    const collections = Object.entries(result.gather).map(([name, missing]) => {
      const id = materialId(name);
      const have = counts[name] ?? 0;
      return {
        id,
        name,
        missing,
        have,
        total: have + missing,
        pack: quote.personal?.[id] ?? 0,
        storage: quote.storage?.[id] ?? 0,
        hint: gatheringHints[id],
      };
    });
    // Prefer a funded step even when the player mined the second ore first.
    const steps = result.steps.map((step) => {
      const recipe = CraftingRegistry.getById(step.recipeId);
      if (!recipe) return;
      const batches = Math.min(
        step.batches,
        100,
        ...Object.entries(recipe.inputs).map(([name, n]) => Math.floor((counts[name] ?? 0) / n))
      );
      return { recipe, batches };
    });
    const ready = steps.find((step) => step && step.batches > 0);
    const raw = collections[0];
    const task = tank
      ? 'Bottle ' + needed + ' L of water'
      : pickup && name
        ? 'Take ' + Math.min(pickup.available, result.collect[name]) + ' ' + name + ' from Refinery'
        : ready
          ? ready.recipe.name + (ready.batches > 1 ? ' × ' + ready.batches : '')
          : raw
            ? 'Gather ' + raw.missing + ' ' + raw.name
            : undefined;
    return { ...result, collections, ready: pickup ? undefined : ready, task, tank, pickup };
  });
  return { target, plan, workshop, onHand };
}

// Selecting the next step only focuses a recipe. Craft still confirms payment.
export function focusQuestRecipe(id: string, batches: number) {
  const buildings = useBuildingStore();
  if (isRefineryRecipe(id)) {
    const quests = useQuestStore();
    const goal = quests.objectives.find((q) => q.id === 'processing');
    const requested = {
      ...(goal ?? { id: 'processing', title: 'Refinery', detail: '', complete: false }),
      blueprintId: 'refinery_01',
      section: goal?.cue === 'enable' ? goal.section : 'production-panel',
      orderRecipe: id,
    };
    quests.openTarget(requested);
    pointToObjective(requested);
    return;
  }
  buildings.craftBatches = Math.max(1, Math.min(100, batches));
  buildings.activeTab = 'craft';
  buildings.activeCategory = 'all';
  buildings.showAffordableOnly = false;
  buildings.searchQuery = CraftingRegistry.getById(id)?.name ?? '';
  requestHubCard('craft', id);
  pointTo(['[data-testid="craft-button-' + id + '"]']);
}
