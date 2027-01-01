import { furniture, furnishingCosts, type Furnishing } from './InteriorLayout';
import { type IBuildObject, bill, type BuildResourceCost } from './BuildObject';
import { BuildRegistry } from './BuildRegistry';
import { CraftingRegistry, recipeFitsProcessor, type ICraftingRecipe } from './CraftingRecipe';
import { productionItem, productionItemIds } from '../machines/Production';
import { bayCatalog, bayForRecipe } from '../machines/FactoryBays';
import { gatheringAdvice } from '../machines/AutomationGuidance';

export type FabricationEntry = IBuildObject | ICraftingRecipe;
type Stock = Readonly<Record<string, number>>;
export interface ResourceSource {
  title: string;
  text: string;
  station?: string;
}
const sources: Record<string, ResourceSource[]> = {
  iron: [{ title: 'Loose surface iron', text: gatheringAdvice('Iron') }],
  aluminium: [{ title: 'Loose surface aluminium', text: gatheringAdvice('Aluminium') }],
  regolith: [
    {
      title: 'Surface collection',
      text: 'Aim at ordinary ground a few metres ahead. Press F or tap Interact. Move between patches as the ground deepens. Save three for a Replicator.',
    },
    {
      title: 'Automated digging',
      station: 'excavator_01',
      text: 'Power a Terr-C on fresh ground. Use a Terr-D to take its output to a Storage Zone.',
    },
  ],
  water: [
    {
      title: 'Buried ice',
      station: 'water_extractor_01',
      text: 'Site an extractor on an ice lens. Supply power and route water to a tank for the settlement.',
    },
  ],
  iron_ore: [{ title: 'Survey iron', station: 'excavator_01', text: gatheringAdvice('Iron Ore') }],
  silica_ore: [
    { title: 'Survey silica', station: 'excavator_01', text: gatheringAdvice('Silica Ore') },
  ],
  water_ice: [
    { title: 'Polar deposits', station: 'polar_harvester_01', text: gatheringAdvice('Water Ice') },
  ],
  frozen_co2: [
    {
      title: 'Dry ice deposits',
      station: 'polar_harvester_01',
      text: gatheringAdvice('Frozen CO2'),
    },
  ],
  mycelium_culture: [
    {
      title: 'Biological research',
      station: 'biology_lab_01',
      text: gatheringAdvice('Mycelium Culture'),
    },
  ],
  dome_spore: [
    { title: 'Grow a culture', station: 'mycelium_bed_01', text: gatheringAdvice('Dome Spore') },
  ],
  food: [{ title: 'Soy harvest', station: 'hydroponics_01', text: gatheringAdvice('Food') }],
  spoiled_food: [
    { title: 'Spoilage', station: 'hydroponics_01', text: gatheringAdvice('Spoiled Food') },
  ],
  enriched_soil: [
    { title: 'Enrich soil', station: 'soil_reclaimer_01', text: gatheringAdvice('Enriched Soil') },
  ],
  nutrients: [
    { title: 'Digestion', station: 'digester_01', text: gatheringAdvice('Nutrients') },
  ],
  biomass: [
    { title: 'Soy harvest', station: 'hydroponics_01', text: gatheringAdvice('Biomass') },
  ],
  soil: [
    {
      title: 'Recover soil',
      station: 'soil_reclaimer_01',
      text: gatheringAdvice('Soil'),
    },
  ],
};
export interface FabricationConfig {
  designs: readonly IBuildObject[];
  recipes: readonly ICraftingRecipe[];
  sources?: Record<string, ResourceSource[]>;
}
const key = (value: string) => value.trim().toLowerCase().replace(/₂/g, '2');

/** The blueprint and recipe registries are the authoritative catalog. A quote never
 * consumes inventory. Placement, crafting and timed orders keep their own commit checks. */
export class FabricationCatalog {
  readonly furnishings = (Object.keys(furniture) as Furnishing[]).map((kind) => ({
    kind,
    name: furniture[kind].label,
    resourceCost: furnishingCosts[kind],
  }));
  readonly designs;
  readonly recipes;
  private aliases = new Map<string, string>();
  private names = new Map<string, string>();
  readonly fieldSources;
  constructor(
    config: FabricationConfig = {
      designs: BuildRegistry.getAllBlueprints(),
      recipes: CraftingRegistry.getAllRecipes(),
    }
  ) {
    this.designs = config.designs;
    this.recipes = config.recipes;
    this.fieldSources = config.sources ?? sources;
    for (const id of productionItemIds()) {
      const name = productionItem(id).name;
      this.aliases.set(key(name), id);
      this.aliases.set(key(id), id);
      this.names.set(id, name);
    }
  }
  id(value: string) {
    return this.aliases.get(key(value)) ?? key(value);
  }
  name(value: string) {
    return this.names.get(this.id(value)) ?? value;
  }
  routes(value: string) {
    const id = this.id(value);
    return this.recipes.filter((recipe) => recipe.outputItemId === id);
  }
  gathering(value: string) {
    return this.fieldSources[this.id(value)] ?? [];
  }
  structure(id: string) {
    return this.designs.find((bp) => bp.id === id);
  }
  static bill = bill;
  static handRequirement(
    recipe: ICraftingRecipe,
    level: number,
    installed: (id: string) => boolean,
    label: (id: string) => string
  ) {
    if (recipe.level && recipe.level > level) return 'Requires colony level ' + recipe.level + '.';
    if (recipe.automationOnly)
      return (
        'Queue this order at ' +
        label(recipe.automationOnly) +
        (recipe.automationOnly === 'industrial_factory_01'
          ? ' · ' + bayCatalog[bayForRecipe(recipe)].name
          : '') +
        '.'
      );
    if (recipe.requiresBuildingId && !installed(recipe.requiresBuildingId))
      return 'Requires a placed ' + label(recipe.requiresBuildingId) + '.';
  }
  quote(entry: FabricationEntry | { resourceCost: BuildResourceCost }, stock: Stock, batches = 1) {
    const bill = FabricationCatalog.bill(entry, batches);
    const cost = Object.entries(bill).map(([name, amount]) => {
      const id = this.id(name);
      const have = stock[id] ?? stock[name] ?? 0;
      return { id, name, amount, stock: have, missing: Math.max(0, amount - have) };
    });
    const readyBatches = cost.reduce(
      (ready, row) =>
        row.amount ? Math.min(ready, Math.floor(row.stock / (row.amount / batches))) : ready,
      batches
    );
    return { bill, cost, readyBatches, funded: readyBatches === batches };
  }
  stations(recipe: ICraftingRecipe) {
    const stations = [];
    for (const id of ['replicator_01', 'industrial_factory_01', 'refinery_01']) {
      const bp = this.structure(id);
      if (!bp || !recipeFitsProcessor(recipe, id, true)) continue;
      if (recipe.requiresBuildingId === 'refinery_01' && id !== 'refinery_01') continue;
      if (
        (recipe.requiresFactory || recipe.poweredOnly) &&
        recipe.requiresBuildingId !== 'refinery_01' &&
        id !== 'industrial_factory_01'
      )
        continue;
      const bay = id === 'industrial_factory_01' ? bayCatalog[bayForRecipe(recipe)] : undefined;
      stations.push({ bp, bay });
    }
    return stations;
  }
  matches(entry: FabricationEntry, search: string) {
    const fields = [
      entry.name,
      entry.description,
      entry.category,
      ...(entry.tags ?? []),
      ...Object.keys(FabricationCatalog.bill(entry)),
    ];
    if ('outputItemId' in entry) {
      fields.push(entry.outputItemId, this.name(entry.outputItemId));
      for (const { bp, bay } of this.stations(entry)) fields.push(bp.name, bay?.name ?? '');
    }
    return key(fields.join(' ')).includes(key(search));
  }

  /** Spend available stock once, preserve leftovers, and use a partial alternate
   * (e.g. vein ore) before falling back to a surface recipe for the remainder. */
  plan(
    cost: Stock,
    inventory: Stock,
    buffered: Stock = {},
    eligible: (recipe: ICraftingRecipe) => boolean = () => true
  ) {
    const amounts = (input: Stock) => {
      const map = new Map<string, number>();
      for (const [name, n] of Object.entries(input)) {
        const id = this.id(name);
        map.set(id, (map.get(id) ?? 0) + n);
      }
      return map;
    };
    const available = amounts(inventory),
      bank = amounts(buffered);
    const gather: Record<string, number> = {},
      collect: Record<string, number> = {};
    const steps: Array<{ recipeId: string; batches: number }> = [];
    const visiting = new Set<string>();
    const count = (id: string) => (available.get(id) ?? 0) + (bank.get(id) ?? 0);
    const require = (name: string, quantity: number) => {
      const id = this.id(name),
        label = this.name(name);
      const held = available.get(id) ?? 0,
        used = Math.min(held, quantity);
      available.set(id, held - used);
      let need = quantity - used;
      const stored = bank.get(id) ?? 0,
        taken = Math.min(stored, need);
      if (taken > 0) {
        bank.set(id, stored - taken);
        collect[label] = (collect[label] ?? 0) + taken;
        need -= taken;
      }
      if (need <= 0) return;
      if (visiting.has(id)) throw Error('Circular recipe dependency: ' + label);
      const routes = this.routes(id);
      if (!routes.length) {
        gather[label] = (gather[label] ?? 0) + need;
        return;
      }
      visiting.add(id);
      const accessible = routes.filter(eligible);
      const choices = accessible.length ? accessible : routes;
      const produce = (r: ICraftingRecipe, batches: number) => {
        for (const [part, amount] of Object.entries(r.inputs)) require(part, amount * batches);
        need -= r.outputQuantity * batches;
        const step = steps.find((x) => x.recipeId === r.id);
        if (step) step.batches += batches;
        else steps.push({ recipeId: r.id, batches });
      };
      for (const r of choices) {
        if (need <= 0) break;
        const ready = Math.min(
          Math.ceil(need / r.outputQuantity),
          ...Object.entries(r.inputs).map(([part, q]) => Math.floor(count(this.id(part)) / q))
        );
        if (ready > 0) produce(r, ready);
      }
      if (need > 0) {
        const fallback = choices.find((r) => r.inputs.Regolith !== undefined) ?? choices[0];
        produce(fallback, Math.ceil(need / fallback.outputQuantity));
      }
      available.set(id, (available.get(id) ?? 0) - need);
      visiting.delete(id);
    };
    for (const [name, quantity] of Object.entries(cost)) require(name, quantity);
    // An early funded batch may be merged with later batches which themselves
    // need processing. Place all of their prerequisites before the merged order.
    const ordered: typeof steps = [];
    const seen = new Set<string>();
    const visit = (step: (typeof steps)[number]) => {
      if (seen.has(step.recipeId)) return;
      seen.add(step.recipeId);
      const current = this.recipes.find((r) => r.id === step.recipeId);
      if (current)
        for (const input of Object.keys(current.inputs)) {
          for (const r of this.routes(input)) {
            const prior = steps.find((s) => s.recipeId === r.id);
            if (prior) visit(prior);
          }
        }
      ordered.push(step);
    };
    steps.forEach(visit);
    return { gather, collect, steps: ordered };
  }
}
