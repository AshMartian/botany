import { organicRoom } from './OrganicInlet';
import { storageTargets, storageBalance } from './StorageGoals';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import {
  CraftingRegistry,
  isRefineryRecipe,
  recipeFitsProcessor,
  recipeOutputs,
  possibleOutputs,
} from '@/models/building/CraftingRecipe';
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
  outputs() {
    return undefined;
  }
  accepts(_item: string) {
    return true;
  }
  requested() {
    return Infinity;
  }
  demandClass(
    site: ProductionSite,
    _unit: ProductionUnit | undefined,
    item: string,
    state: Readonly<ProductionState>
  ) {
    return storageTargets(state, site.id).some(
      (target) =>
        target.item === item &&
        storageBalance(state, { id: site.id, target: target.target }, item).needed > 0
    )
      ? ('stock' as const)
      : ('overflow' as const);
  }
  priorityDemand(
    site: ProductionSite,
    unit: ProductionUnit | undefined,
    item: string,
    state: Readonly<ProductionState>
  ) {
    return Math.max(
      0,
      ...storageTargets(state, site.id)
        .filter((target) => target.item === item)
        .map((target) => target.target - (unit?.stock[item] ?? 0))
    );
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return unit?.stock[item] ?? 0;
  }
}
export class FixedAutomation extends AutomationCapability {
  readonly fixedOutputs = true;
  constructor(
    private product: readonly string[],
    private inputs: Record<string, number> = {}
  ) {
    super();
  }
  outputs() {
    return this.product;
  }
  accepts(item: string) {
    return Object.hasOwn(this.inputs, item);
  }
  requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return Math.max(0, (this.inputs[item] ?? 0) - (unit?.stock[item] ?? 0));
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return this.product.includes(item) ? (unit?.stock[item] ?? 0) : 0;
  }
}
export class ProcessorAutomation extends AutomationCapability {
  constructor(protected blueprint: string) {
    super();
  }
  protected recipes() {
    return CraftingRegistry.getAllRecipes().filter((r) =>
      recipeFitsProcessor(r, this.blueprint, this.blueprint === 'industrial_factory_01')
    );
  }
  outputs() {
    return [...new Set(this.recipes().flatMap((r) => Object.keys(possibleOutputs(r))))].sort();
  }
  accepts(item: string) {
    return CraftingRegistry.getAllRecipes().some((r) =>
      Object.keys(r.inputs).some((name) => ingredient(name) === item)
    );
  }
  protected orders(unit?: ProductionUnit) {
    if (!unit || unit.queueSlot === -1) return [];
    if (unit.automatic && !unit.progress && unit.upcoming?.length) {
      const next = unit.upcoming.find((job) => !job.paused);
      if (next) return [{ order: next, index: -1 }];
    }
    if (unit.bays)
      return unit.bays.flatMap((bay, index) =>
        bay?.batches && !bay.off ? [{ order: bay, index }] : []
      );
    if (unit.recipeId && unit.batches) return [{ order: unit, index: -1 }];
    if (unit.repeatRecipe)
      return [{ order: { recipeId: unit.repeatRecipe, batches: 1 }, index: -1 }];
    return [];
  }
  demandWait(site: ProductionSite, unit: ProductionUnit | undefined) {
    if (unit?.queueSlot === -1) return 'Orders paused' as const;
    if (!this.orders(unit).length)
      return unit?.goal?.remaining
        ? ('No demand for this stock' as const)
        : ('No work queued' as const);
    const intake = Object.entries(this.intake(unit));
    return !intake.length || intake.some(([item, count]) => count > (unit?.stock[item] ?? 0))
      ? ('No demand for this stock' as const)
      : ('Inputs supplied' as const);
  }
  /** Count only externally fed ingredients; a dedicated inlet owns its cargo. */
  private batchInputs(
    unit: ProductionUnit | undefined,
    order: { recipeId?: string; received?: Record<string, number> },
    index: number,
    current: boolean
  ) {
    const needed: Record<string, number> = {};
    const recipe = order.recipeId && CraftingRegistry.getById(order.recipeId);
    if (!recipe || recipe.retired) return needed;
    for (const [name, count] of Object.entries(recipe.inputs)) {
      const item = ingredient(name);
      const inlets = unit?.belts?.filter((belt) => belt.to === index && belt.item === item) ?? [];
      if (inlets.length && !inlets.some((belt) => belt.from === -1)) continue;
      const committed = current
        ? inlets.reduce((sum, belt) => sum + (belt.cargo?.quantity ?? 0), 0)
        : 0;
      needed[item] = Math.max(0, count - (current ? (order.received?.[item] ?? 0) : 0) - committed);
    }
    return needed;
  }
  /** Keep one full batch ahead only when it cannot crowd out current work. */
  private intake(unit: ProductionUnit | undefined) {
    const orders = this.orders(unit);
    const needed: Record<string, number> = {};
    const add = (inputs: Record<string, number>) => {
      for (const [item, count] of Object.entries(inputs))
        needed[item] = (needed[item] ?? 0) + count;
    };
    for (const { order, index } of orders) add(this.batchInputs(unit, order, index, true));
    const missing = () =>
      Object.entries(needed).reduce(
        (sum, [item, count]) => sum + Math.max(0, count - (unit?.stock[item] ?? 0)),
        0
      );
    let room = bufferCapacity(this.blueprint) - usedCapacity(unit) - missing();
    for (const { order, index } of orders) {
      const upcoming =
        index >= 0 && 'upcoming' in order
          ? order.upcoming
          : order === unit
            ? unit.upcoming
            : unit?.upcoming?.slice((unit.upcoming.findIndex((job) => job === order) ?? -1) + 1);
      const queued = upcoming?.find((job) => !job.paused);
      const repeats =
        index === -1 && (!!unit?.continuous || (!queued && unit?.repeatRecipe === order.recipeId));
      const next =
        order.batches > 1 || repeats
          ? { recipeId: order.recipeId }
          : (queued ??
            (index === -1 && unit?.repeatRecipe ? { recipeId: unit.repeatRecipe } : undefined));
      if (!next) continue;
      const inputs = this.batchInputs(unit, next, index, false);
      const extra = Object.entries(inputs).reduce(
        (sum, [item, count]) =>
          sum + Math.max(0, count - Math.max(0, (unit?.stock[item] ?? 0) - (needed[item] ?? 0))),
        0
      );
      if (extra > room) continue;
      add(inputs);
      room -= extra;
    }
    return needed;
  }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    if (!this.orders(unit).length && unit?.queueSlot !== -1 && unit?.goal?.remaining)
      return unit.goal.routes.reduce(
        (sum, route) => sum + (route.to === site.id && route.item === item ? route.amount : 0),
        0
      );
    return Math.max(0, (this.intake(unit)[item] ?? 0) - (unit?.stock[item] ?? 0));
  }
  acceptsCommittedInput(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    // New work can need another ingredient than the parcel already on its
    // final branch. Land that committed item so the new recipe can be fed.
    // Idle processors and paused queues retain their physical wait behavior.
    return (
      this.accepts(item) &&
      unit?.queueSlot !== -1 &&
      (this.orders(unit).length > 0 || !!unit?.goal?.remaining)
    );
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    if (!unit) return 0;
    const evidence =
      (unit.produced?.[item] ?? 0) > 0 ||
      outputHas(unit.recipeId, item) ||
      outputHas(unit.repeatRecipe, item) ||
      (unit.bays ?? []).some((b) => outputHas(b?.recipeId, item));
    if (!evidence) return 0;
    let reserved = 0;
    const add = (
      order?: { recipeId?: string; batches: number },
      index = -1,
      received = 0,
      current = false
    ) => {
      const recipe = order?.recipeId && CraftingRegistry.getById(order.recipeId);
      if (!recipe || !order?.batches) return;
      const inlets =
        index < 0
          ? []
          : (unit.belts ?? []).filter((belt) => belt.to === index && belt.item === item);
      if (inlets.length && !inlets.some((belt) => belt.from === -1)) return;
      const count = Object.entries(recipe.inputs)
        .filter(([name]) => ingredient(name) === item)
        .reduce((n, [, q]) => n + q, 0);
      const committed = current
        ? inlets.reduce((n, belt) => n + (belt.cargo?.quantity ?? 0), 0)
        : 0;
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
      if (unit.repeatRecipe && (!unit.batches || unit.recipeId !== unit.repeatRecipe))
        add({ recipeId: unit.repeatRecipe, batches: 1 });
    }
    const finalRecipe =
      (unit.goal?.remaining || unit.goal?.storage) && CraftingRegistry.getById(unit.goal.recipeId);
    const finalInput = finalRecipe
      ? Object.entries(finalRecipe.inputs)
          .filter(([name]) => ingredient(name) === item)
          .reduce((n, [, q]) => n + q, 0)
      : 0;
    if ((unit.goal?.remaining || unit.goal?.storage) && unit.recipeId !== unit.goal.recipeId)
      reserved += finalInput;
    else reserved = Math.max(reserved, finalInput);
    return Math.max(0, (unit.stock[item] ?? 0) - reserved);
  }
  ambiguous(unit: ProductionUnit | undefined, item: string) {
    return (
      !!unit &&
      !unit.recipeId &&
      !unit.repeatRecipe &&
      !unit.bays?.some((b) => b?.recipeId) &&
      !((unit.produced?.[item] ?? 0) > 0) &&
      (unit.stock[item] ?? 0) > 0 &&
      this.outputs().includes(item)
    );
  }
}
class RefineryAutomation extends ProcessorAutomation {
  readonly fixedOutputs = true;
  constructor() {
    super('refinery_01');
  }
  protected recipes() {
    return CraftingRegistry.getAllRecipes().filter((r) => isRefineryRecipe(r.id));
  }
  accepts(item: string) {
    return ['water', 'iron_ore', 'silica_ore', 'regolith'].includes(item);
  }
  manualAccepts(item: string) {
    return this.accepts(item);
  }
  demandWait(site: ProductionSite, unit: ProductionUnit | undefined) {
    if (unit?.queueSlot === -1) return 'Orders paused' as const;
    return (unit?.refinery ?? starterRefinery).auto
      ? ('No demand for this stock' as const)
      : super.demandWait(site, unit);
  }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    const settings = unit?.refinery ?? starterRefinery;
    if (unit?.batches && (!unit.automatic || unit.supplyFor))
      return super.requested(site, unit, item);
    return settings.auto ? refineryIntake(unit, item) : 0;
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return this.outputs().includes(item) ? (unit?.stock[item] ?? 0) : 0;
  }
  manualAllows(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return refineryIntake(unit, item) > 0;
  }
  ambiguous() {
    return false;
  }
}
class HabitatAutomation extends FixedAutomation {
  permanentClosure(site: ProductionSite, state: Readonly<ProductionState>) {
    return state.biology?.beds[site.id]?.health === 0 ? 'Dome lost' : undefined;
  }
}
class RestrictedSinkAutomation extends FixedAutomation {
  manualAccepts(item: string) {
    return this.accepts(item);
  }
  canConnect(source: boolean) {
    return !source;
  }
}
class GardenAutomation extends FixedAutomation {
  preferredCargo(source: boolean) {
    return source ? ['food'] : [];
  }
  constructor() {
    super(['food', 'spoiled_food', 'biomass'], { enriched_soil: 1 });
  }
  manualAccepts(item: string) {
    return this.accepts(item);
  }
  manualAllows(site: ProductionSite, unit: ProductionUnit | undefined, item: string, incoming = 0) {
    return this.requested(site, unit, item) > incoming;
  }
}
class FoodStorageAutomation extends FixedAutomation {
  demandClass() {
    return 'stock' as const;
  }
  constructor(frozen: boolean) {
    super(frozen ? ['food', 'spoiled_food'] : ['spoiled_food'], { food: frozen ? 48 : 8 });
  }
  manualAccepts(item: string) {
    return this.accepts(item);
  }
}
// A batch takes one base ingredient plus one of two alternatives.
// Request at most one of each so a mixed inlet cannot crowd out the base.
class OrganicAutomation extends FixedAutomation {
  constructor(
    output: string[],
    base: string,
    private preferred: string,
    private fallback: string,
    private explicit?: string,
    private retainPreferred = false
  ) {
    super(output, { [base]: 1, [preferred]: 1, [fallback]: 1 });
  }
  preferredCargo(source: boolean) {
    return source ? [] : [this.preferred, this.fallback];
  }
  retainsInput(item: string) {
    return this.retainPreferred && item === this.preferred;
  }
  explicitInput(item: string) {
    return item === this.explicit;
  }
  // Fresh rations require a filtered belt or a deliberate manual load.
  manualAccepts(item: string) {
    return item === this.explicit || this.accepts(item);
  }
  manualAllows(site: ProductionSite, unit: ProductionUnit | undefined, item: string, incoming = 0) {
    return (
      this.manualAccepts(item) &&
      organicRoom(site.blueprintId, unit?.stock, item, bufferCapacity(site.blueprintId)) > incoming
    );
  }
  requested(site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    if (!this.manualAllows(site, unit, item)) return 0;
    if (item === this.fallback && unit?.stock[this.preferred]) return 0;
    return super.requested(site, unit, item);
  }
}
class GeneratorAutomation extends RestrictedSinkAutomation {
  constructor() {
    super([], METHANE_GENERATOR.fuel);
  }
  manualAllows(
    _site: ProductionSite,
    unit: ProductionUnit | undefined,
    item: string,
    incoming = 0
  ) {
    return generatorRoom(unit?.stock, item) - incoming >= 1;
  }
}
class TargetAutomation extends RestrictedSinkAutomation {
  constructor(
    private id: string,
    private item: string,
    quantity: number
  ) {
    super([], { [item]: quantity });
  }
  manualAccepts(item: string) {
    return this.accepts(item);
  }
  canConnect(source: boolean) {
    return !source;
  }
  requested(
    site: ProductionSite,
    unit: ProductionUnit | undefined,
    item: string,
    atTarget?: (id: string) => boolean
  ) {
    return (atTarget?.(this.id) ?? unit?.status === TARGET_MET)
      ? 0
      : super.requested(site, unit, item);
  }
  reason(
    _site: ProductionSite,
    unit: ProductionUnit | undefined,
    atTarget?: (id: string) => boolean
  ) {
    return (atTarget?.(this.id) ?? unit?.status === TARGET_MET) ? TARGET_MET : undefined;
  }
}
const storage = new StorageAutomation();
const fallback = new FixedAutomation([]);
export function automationCapability(blueprintId?: string): AutomationCapability {
  return (blueprintId && AutomationRegistry.get(blueprintId)) || fallback;
}
export function autoRequested(
  site: ProductionSite,
  unit: ProductionUnit | undefined,
  item: string,
  atTarget?: (id: string) => boolean
) {
  return automationCapability(site.blueprintId).requested(site, unit, item, atTarget);
}
AutomationRegistry.register(METHANE_GENERATOR.host, new GeneratorAutomation());
AutomationRegistry.register('storage_depot_01', storage);
AutomationRegistry.register('hydroponics_01', new GardenAutomation());
AutomationRegistry.register('freezer_01', new FoodStorageAutomation(true));
for (const id of ['restaurant_01', 'grocery_01'])
  AutomationRegistry.register(id, new FoodStorageAutomation(false));
AutomationRegistry.register(
  'digester_01',
  new OrganicAutomation(['methane', 'nutrients'], 'water', 'spoiled_food', 'biomass', 'food', true)
);
AutomationRegistry.register(
  'soil_reclaimer_01',
  new OrganicAutomation(['soil', 'enriched_soil'], 'regolith', 'nutrients', 'biomass')
);
for (const id of ['replicator_01', 'industrial_factory_01'])
  AutomationRegistry.register(id, new ProcessorAutomation(id));
AutomationRegistry.register('refinery_01', new RefineryAutomation());
for (const [id, outputs, inputs] of [
  ['excavator_01', ['regolith', 'soil', 'iron_ore', 'silica_ore'], {}],
  ['polar_harvester_01', ['water_ice', 'frozen_co2'], {}],
  ['biology_lab_01', ['mycelium_culture', 'dome_spore'], {}],
  ['mycelium_bed_01', [], { soil: 1, water: 1 }],
  ['mycelium_dome_01', [], { soil: 1 }],
] as [string, string[], Record<string, number>][])
  AutomationRegistry.register(id, new FixedAutomation(outputs, inputs));
AutomationRegistry.register('living_dome_01', new HabitatAutomation([], { soil: 1, water: 1 }));
AutomationRegistry.register(
  'rover_pad_01',
  new RestrictedSinkAutomation([], { maintenance_kit: 1 })
);
for (const id of ['moxie_01', 'sabatier_01']) {
  const process = atmosphericProcess(id)!;
  AutomationRegistry.register(
    id,
    new FixedAutomation(Object.keys(process.outputs), process.inputs)
  );
}
for (const industry of PLANET_INDUSTRY)
  AutomationRegistry.register(
    industry.id,
    new TargetAutomation(industry.id, industry.item, industry.quantity)
  );
