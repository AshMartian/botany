import { organicRoom } from './OrganicInlet';
import { bufferCapacity } from './FactoryFlow';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import { CraftingRegistry, isRefineryRecipe, recipeFitsProcessor, recipeOutputs, possibleOutputs } from '@/models/building/CraftingRecipe';
import { AutomationCapability, AutomationRegistry } from './AutomationSDK';
import { atmosphericProcess } from './AtmosphericProcessing';
import { PLANET_INDUSTRY, TARGET_MET } from './PlanetIndustry';
import { refineryIntake, starterRefinery } from './Refinery';
import type { ProductionSite, ProductionState, ProductionUnit } from './Production';

const ingredient = (name: string) => {
  const id = name.toLowerCase().replace(/ /g, '_');
  return id === 'photovoltaic_cell' ? 'solar_cell' : id;
};
const outputHas = (id: string | undefined, item: string) => {
  const recipe = id && CraftingRegistry.getById(id);
  return !!recipe && Object.hasOwn(recipeOutputs(recipe), item);
};

export class StorageAutomation extends AutomationCapability {
  outputs() { return undefined; }
  accepts(_item: string) { return true; }
  requested() { return Infinity; }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) { return unit?.stock[item] ?? 0; }
}
export class FixedAutomation extends AutomationCapability {
  readonly fixedOutputs = true;
  constructor(private product: readonly string[], private inputs: Record<string, number> = {}) { super(); }
  outputs() { return this.product; }
  accepts(item: string) { return Object.hasOwn(this.inputs, item); }
  requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return Math.max(0, (this.inputs[item] ?? 0) - (unit?.stock[item] ?? 0));
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return this.product.includes(item) ? (unit?.stock[item] ?? 0) : 0;
  }
}
export class ProcessorAutomation extends AutomationCapability {
  constructor(protected blueprint: string) { super(); }
  protected recipes() {
    return CraftingRegistry.getAllRecipes().filter((r) => recipeFitsProcessor(r, this.blueprint, this.blueprint === 'industrial_factory_01'));
  }
  outputs() { return [...new Set(this.recipes().flatMap((r) => Object.keys(possibleOutputs(r))))].sort(); }
  accepts(item: string) { return CraftingRegistry.getAllRecipes().some((r) => Object.keys(r.inputs).some((name) => ingredient(name) === item)); }
  protected orders(unit?: ProductionUnit) {
    if (!unit || unit.queueSlot === -1) return [];
    if (unit.automatic && !unit.progress && unit.upcoming?.length) {
      const next = unit.upcoming.find((job) => !job.paused);
      if (next) return [{ order: next, index: -1 }];
    }
    if (unit.bays) return unit.bays.flatMap((bay, index) => bay?.batches && !bay.off ? [{ order: bay, index }] : []);
    if (unit.recipeId && unit.batches) return [{ order: unit, index: -1 }];
    if (unit.repeatRecipe) return [{ order: { recipeId: unit.repeatRecipe, batches: 1 }, index: -1 }];
    return [];
  }
  requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    let needed = 0;
    const orders = this.orders(unit);
    // Goal routes represent already-netted, planned work even just before
    // its borrowed automatic batch is installed on the processor.
    if (!orders.length && unit?.queueSlot !== -1 && unit?.goal?.remaining)
      return unit.goal.routes.reduce((sum, route) =>
        sum + (route.to === _site.id && route.item === item ? route.amount : 0), 0);
    for (const { order, index } of orders) {
      const recipe = order.recipeId && CraftingRegistry.getById(order.recipeId);
      if (!recipe || recipe.retired) continue;
      // A machine-to-machine inlet owns its ingredients; only its buffer-fed
      // inlet can draw shared stock delivered by an external conveyor.
      const inlets = unit?.belts?.filter((belt) => belt.to === index && belt.item === item) ?? [];
      if (inlets.length && !inlets.some((belt) => belt.from === -1)) continue;
      const count = Object.entries(recipe.inputs).filter(([name]) => ingredient(name) === item).reduce((n, [, q]) => n + q, 0);
      const received = 'received' in order ? (order.received?.[item] ?? 0) : 0;
      const committed = inlets.reduce((n, belt) => n + (belt.cargo?.quantity ?? 0), 0);
      needed += Math.max(0, count - received - committed);
    }
    return Math.max(0, needed - (unit?.stock[item] ?? 0));
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    if (!unit) return 0;
    const evidence = (unit.produced?.[item] ?? 0) > 0 || outputHas(unit.recipeId, item) ||
      outputHas(unit.repeatRecipe, item) || (unit.bays ?? []).some((b) => outputHas(b?.recipeId, item));
    if (!evidence) return 0;
    let reserved = 0;
    const add = (order?: { recipeId?: string; batches: number }, index = -1, received = 0, current = false) => {
      const recipe = order?.recipeId && CraftingRegistry.getById(order.recipeId);
      if (!recipe || !order?.batches) return;
      const inlets = index < 0 ? [] : (unit.belts ?? []).filter((belt) => belt.to === index && belt.item === item);
      if (inlets.length && !inlets.some((belt) => belt.from === -1)) return;
      const count = Object.entries(recipe.inputs).filter(([name]) => ingredient(name) === item).reduce((n, [, q]) => n + q, 0);
      const committed = current ? inlets.reduce((n, belt) => n + (belt.cargo?.quantity ?? 0), 0) : 0;
      reserved += Math.max(0, count * order.batches - received - committed);
    };
    if (unit.bays) {
      for (const [index, bay] of unit.bays.entries()) {
        if (!bay) continue;
        add(bay, index, bay.received?.[item] ?? 0, true);
        for (const next of bay.upcoming ?? []) add(next, index);
      }
    } else {
      add(unit);
      for (const next of unit.upcoming ?? []) add(next);
      if (unit.repeatRecipe && (!unit.batches || unit.recipeId !== unit.repeatRecipe)) add({ recipeId: unit.repeatRecipe, batches: 1 });
    }
    const finalRecipe = (unit.goal?.remaining || unit.goal?.storage) && CraftingRegistry.getById(unit.goal.recipeId);
    const finalInput = finalRecipe ? Object.entries(finalRecipe.inputs).filter(([name]) => ingredient(name) === item).reduce((n, [, q]) => n + q, 0) : 0;
    if ((unit.goal?.remaining || unit.goal?.storage) && unit.recipeId !== unit.goal.recipeId) reserved += finalInput;
    else reserved = Math.max(reserved, finalInput);
    return Math.max(0, (unit.stock[item] ?? 0) - reserved);
  }
  ambiguous(unit: ProductionUnit | undefined, item: string) {
    return !!unit && !unit.recipeId && !unit.repeatRecipe && !unit.bays?.some((b) => b?.recipeId) &&
      !((unit.produced?.[item] ?? 0) > 0) && (unit.stock[item] ?? 0) > 0 && this.outputs().includes(item);
  }
}
class RefineryAutomation extends ProcessorAutomation {
  readonly fixedOutputs = true;
  constructor() { super('refinery_01'); }
  protected recipes() { return CraftingRegistry.getAllRecipes().filter((r) => isRefineryRecipe(r.id)); }
  accepts(item: string) { return ['water', 'iron_ore', 'silica_ore', 'regolith'].includes(item); }
  manualAccepts(item: string) { return this.accepts(item); }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    const settings = unit?.refinery ?? starterRefinery;
    if (unit?.batches && (!unit.automatic || unit.supplyFor)) return super.requested(site, unit, item);
    return settings.auto ? refineryIntake(unit, item) : 0;
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return this.outputs().includes(item) ? (unit?.stock[item] ?? 0) : 0;
  }
  manualAllows(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) { return refineryIntake(unit, item) > 0; }
  ambiguous() { return false; }
}
class HabitatAutomation extends FixedAutomation {
  permanentClosure(site: ProductionSite, state: Readonly<ProductionState>) {
    return state.biology?.beds[site.id]?.health === 0 ? 'Dome lost' : undefined;
  }
}
class RestrictedSinkAutomation extends FixedAutomation {
  manualAccepts(item: string) { return this.accepts(item); }
  canConnect(source: boolean) { return !source; }
}
class GardenAutomation extends FixedAutomation {
  constructor() { super(['food', 'spoiled_food', 'biomass'], { enriched_soil: 1 }); }
  manualAccepts(item: string) { return this.accepts(item); }
  manualAllows(site: ProductionSite, unit: ProductionUnit | undefined, item: string, incoming = 0) {
    return this.requested(site, unit, item) > incoming;
  }
}
class FoodStorageAutomation extends FixedAutomation {
  constructor(frozen: boolean) {
    super(frozen ? ['food', 'spoiled_food'] : ['spoiled_food'], { food: frozen ? 48 : 8 });
  }
  manualAccepts(item: string) { return this.accepts(item); }
}
// A batch takes one base ingredient plus one of two alternatives.
// Request at most one of each so a mixed inlet cannot crowd out the base.
class OrganicAutomation extends FixedAutomation {
  constructor(output: string[], base: string, private preferred: string, private fallback: string, private explicit?: string) {
    super(output, { [base]: 1, [preferred]: 1, [fallback]: 1 });
  }
  // Fresh rations require a filtered belt or a deliberate manual load.
  manualAccepts(item: string) { return item === this.explicit || this.accepts(item); }
  manualAllows(site: ProductionSite, unit: ProductionUnit | undefined, item: string, incoming = 0) {
    return this.manualAccepts(item) &&
      organicRoom(site.blueprintId, unit?.stock, item, bufferCapacity(site.blueprintId)) > incoming;
  }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    if (!this.manualAllows(site, unit, item)) return 0;
    if (item === this.fallback && unit?.stock[this.preferred]) return 0;
    return super.requested(site, unit, item);
  }
}
class GeneratorAutomation extends RestrictedSinkAutomation {
  constructor() { super([], METHANE_GENERATOR.fuel); }
  manualAllows(_site: ProductionSite, unit: ProductionUnit | undefined, item: string, incoming = 0) {
    return generatorRoom(unit?.stock, item) - incoming >= 1;
  }
}
class TargetAutomation extends RestrictedSinkAutomation {
  constructor(private id: string, private item: string, quantity: number) { super([], { [item]: quantity }); }
  manualAccepts(item: string) { return this.accepts(item); }
  canConnect(source: boolean) { return !source; }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string, atTarget?: (id: string) => boolean) {
    return (atTarget?.(this.id) ?? (unit?.status === TARGET_MET)) ? 0 : super.requested(site, unit, item);
  }
  reason(_site: ProductionSite, unit: ProductionUnit | undefined, atTarget?: (id: string) => boolean) {
    return (atTarget?.(this.id) ?? (unit?.status === TARGET_MET)) ? TARGET_MET : undefined;
  }
}
const storage = new StorageAutomation();
const fallback = new FixedAutomation([]);
export function automationCapability(blueprintId?: string): AutomationCapability {
  return (blueprintId && AutomationRegistry.get(blueprintId)) || fallback;
}
export function autoRequested(site: ProductionSite, unit: ProductionUnit | undefined, item: string, atTarget?: (id: string) => boolean) {
  return automationCapability(site.blueprintId).requested(site, unit, item, atTarget);
}
AutomationRegistry.register(METHANE_GENERATOR.host, new GeneratorAutomation());
AutomationRegistry.register('storage_depot_01', storage);
AutomationRegistry.register('hydroponics_01', new GardenAutomation());
AutomationRegistry.register('freezer_01', new FoodStorageAutomation(true));
for (const id of ['restaurant_01', 'grocery_01'])
  AutomationRegistry.register(id, new FoodStorageAutomation(false));
AutomationRegistry.register('digester_01', new OrganicAutomation(['methane', 'nutrients'], 'water', 'spoiled_food', 'biomass', 'food'));
AutomationRegistry.register('soil_reclaimer_01', new OrganicAutomation(['soil', 'enriched_soil'], 'regolith', 'nutrients', 'biomass'));
for (const id of ['replicator_01', 'industrial_factory_01']) AutomationRegistry.register(id, new ProcessorAutomation(id));
AutomationRegistry.register('refinery_01', new RefineryAutomation());
for (const [id, outputs, inputs] of [
  ['excavator_01', ['regolith', 'soil', 'iron_ore', 'silica_ore'], {}],
  ['polar_harvester_01', ['water_ice', 'frozen_co2'], {}],
  ['biology_lab_01', ['mycelium_culture', 'dome_spore'], {}],
  ['mycelium_bed_01', [], { soil: 1, water: 1 }],
  ['mycelium_dome_01', [], { soil: 1 }],
] as [string, string[], Record<string, number>][]) AutomationRegistry.register(id, new FixedAutomation(outputs, inputs));
AutomationRegistry.register('living_dome_01', new HabitatAutomation([], { soil: 1, water: 1 }));
AutomationRegistry.register('rover_pad_01', new RestrictedSinkAutomation([], { maintenance_kit: 1 }));
for (const id of ['moxie_01', 'sabatier_01']) {
  const process = atmosphericProcess(id)!;
  AutomationRegistry.register(id, new FixedAutomation(Object.keys(process.outputs), process.inputs));
}
for (const industry of PLANET_INDUSTRY) AutomationRegistry.register(industry.id, new TargetAutomation(industry.id, industry.item, industry.quantity));
