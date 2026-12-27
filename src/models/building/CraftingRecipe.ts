// src/models/building/CraftingRecipe.ts
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import {
  Soil,
  MyceliumCulture,
  DomeSpore,
  Concrete,
  Iron,
  IronOre,
  SilicaOre,
  Silicon,
  Water,
  Regolith,
  Wire,
  SiliconWafer,
  SolarCell,
  RotorBlade,
  PowerCore,
  MaintenanceKit,
  SolarArrayKit,
  WindTurbineKit,
  PowerPylonKit,
  ReplicatorKit,
} from '@/models/inventory/items';
import {
  IndustrialPart,
  isIndustrialPart,
  type IndustrialPartId,
} from '@/models/inventory/items/components/IndustrialPart';
import { BuildCategory, BuildResourceCost } from './BuildObject';

import { gearIds, equipment, type EquipmentId } from '../inventory/Equipment';
import { Tool } from '../inventory/Tool';
export type CraftableItemId =
  | IndustrialPartId
  | 'concrete'
  | 'iron'
  | 'iron_ore'
  | 'silica_ore'
  | 'silicon'
  | 'water'
  | 'regolith'
  | 'soil'
  | 'mycelium_culture'
  | 'dome_spore'
  | EquipmentId
  | 'wire'
  | 'silicon_wafer'
  | 'solar_cell'
  | 'rotor_blade'
  | 'power_core'
  | 'maintenance_kit'
  | 'solar_array_kit'
  | 'wind_turbine_kit'
  | 'power_pylon_kit'
  | 'replicator_kit';

export type CraftableOutputItemId = CraftableItemId;

export interface ICraftingRecipe {
  id: string;
  name: string;
  description: string;
  category: BuildCategory;
  tier: number;
  level?: number;
  inputs: BuildResourceCost;
  outputItemId: CraftableItemId;
  outputQuantity: number;
  requiresBuildingId?: string;
  /** A fitted factory uses the assembly cell unless the recipe specifies a different tool. */
  factoryBay?: 'mill' | 'press' | 'assembler';
  /** Only a timed machine order can make these parts. */
  automationOnly?: 'replicator_01' | 'industrial_factory_01';
  tags: string[];
}

/** Legacy stand-alone processors lack the equipment of a fitted industrial bay. */
export function recipeFitsProcessor(
  recipe: ICraftingRecipe,
  blueprintId: string,
  fittedBay = false
) {
  if (!recipe.automationOnly) return true;
  return (
    recipe.automationOnly === blueprintId &&
    (recipe.automationOnly !== 'industrial_factory_01' || fittedBay)
  );
}

export function createCraftedItem(outputItemId: CraftableItemId, quantity = 1): IInventoryItem {
  const safeQuantity = Math.max(1, Math.floor(quantity));
  if (isIndustrialPart(outputItemId))
    return new IndustrialPart(outputItemId, safeQuantity).serialize();
  switch (outputItemId) {
    case 'concrete':
      return new Concrete(safeQuantity).serialize();
    case 'iron_ore':
      return new IronOre(safeQuantity).serialize();
    case 'silica_ore':
      return new SilicaOre(safeQuantity).serialize();
    case 'iron':
      return new Iron(safeQuantity).serialize();
    case 'silicon':
      return new Silicon(safeQuantity).serialize();
    case 'water':
      return new Water(safeQuantity).serialize();
    case 'soil':
      return new Soil(safeQuantity).serialize();
    case 'mycelium_culture':
      return new MyceliumCulture(safeQuantity).serialize();
    case 'dome_spore':
      return new DomeSpore(safeQuantity).serialize();
    case 'regolith':
      return new Regolith(safeQuantity).serialize();

    case 'wire':
      return new Wire(safeQuantity).serialize();
    case 'silicon_wafer':
      return new SiliconWafer(safeQuantity).serialize();
    case 'solar_cell':
      return new SolarCell(safeQuantity).serialize();
    case 'rotor_blade':
      return new RotorBlade(safeQuantity).serialize();
    case 'maintenance_kit':
      return new MaintenanceKit(safeQuantity).serialize();
    case 'power_core':
      return new PowerCore(safeQuantity).serialize();
    case 'solar_array_kit':
      return new SolarArrayKit(safeQuantity).serialize();
    case 'wind_turbine_kit':
      return new WindTurbineKit(safeQuantity).serialize();
    case 'power_pylon_kit':
      return new PowerPylonKit(safeQuantity).serialize();
    case 'replicator_kit':
      return new ReplicatorKit(safeQuantity).serialize();
    default: {
      if (!gearIds.includes(outputItemId))
        throw new Error('Unknown craftable item ID: ' + outputItemId);
      return new Tool(outputItemId, safeQuantity).serialize();
    }
  }
}

export class CraftingRegistryStore {
  private recipes = new Map<string, ICraftingRecipe>();

  public registerRecipe(recipe: ICraftingRecipe): void {
    this.recipes.set(recipe.id, recipe);
  }

  public getAllRecipes(): ICraftingRecipe[] {
    return Array.from(this.recipes.values());
  }

  public getByCategory(cat: BuildCategory): ICraftingRecipe[] {
    return this.getAllRecipes().filter((recipe) => recipe.category === cat);
  }

  public getById(id: string): ICraftingRecipe | undefined {
    return this.recipes.get(id);
  }
}

const STARTER_RECIPES: ICraftingRecipe[] = [
  {
    id: 'refine_iron_ore',
    name: 'Smelt Iron Ore',
    description: 'Smelt iron-bearing vein rock into refined construction iron.',
    category: 'colony',
    tier: 1,
    inputs: { 'Iron Ore': 2 },
    factoryBay: 'mill',
    outputItemId: 'iron',
    outputQuantity: 1,
    tags: ['Refining', 'Ore', 'Metal'],
  },
  {
    id: 'refine_silica_ore',
    name: 'Refine Silica Ore',
    description: 'Purify quartz-rich vein rock into electronics-grade silicon.',
    category: 'colony',
    tier: 1,
    inputs: { 'Silica Ore': 2 },
    factoryBay: 'mill',
    outputItemId: 'silicon',
    outputQuantity: 1,
    tags: ['Refining', 'Ore', 'Electronics'],
  },
  {
    id: 'refine_iron',
    name: 'Refine Iron',
    description: 'Extract a small amount of refined iron from ordinary Martian regolith.',
    category: 'colony',
    tier: 1,
    inputs: { Regolith: 3 },
    factoryBay: 'mill',
    outputItemId: 'iron',
    outputQuantity: 1,
    tags: ['Refining', 'Metal'],
  },
  {
    id: 'refine_silicon',
    name: 'Refine Silicon',
    description: 'Purify silica-rich regolith into electronics-grade silicon.',
    category: 'colony',
    tier: 1,
    inputs: { Regolith: 3 },
    factoryBay: 'mill',
    outputItemId: 'silicon',
    outputQuantity: 1,
    tags: ['Refining', 'Electronics'],
  },
  {
    id: 'extract_water',
    name: 'Extract Water',
    description: 'Bake hydrated Martian regolith to capture potable water.',
    category: 'terraforming',
    tier: 1,
    inputs: { Regolith: 4 },
    factoryBay: 'mill',
    outputItemId: 'water',
    outputQuantity: 1,
    tags: ['Extraction', 'Water', 'Terraforming'],
  },
  {
    id: 'mix_concrete',
    name: 'Mix Concrete',
    description: 'Mix regolith aggregate with water to cast 64 m² of reinforced deck per batch.',
    category: 'terrain',
    tier: 1,
    inputs: { Regolith: 3, Water: 1 },
    factoryBay: 'mill',
    outputItemId: 'concrete',
    outputQuantity: 4,
    tags: ['Foundation', 'Construction'],
  },
  ...gearIds.map((id): ICraftingRecipe => {
    const gear = equipment[id];
    return {
      id: 'craft_' + id,
      name: 'Craft ' + gear.name,
      category: id === 'nutrient_can' ? 'terraforming' : 'terrain',
      description: (gear.level > 1 ? 'Level ' + gear.level + ' · ' : '') + gear.description,
      tier: Math.min(2, gear.level),
      level: gear.level,
      inputs: gear.inputs,
      outputItemId: id,
      outputQuantity: 1,
      requiresBuildingId: 'replicator_01',
      tags: ['Tool', gear.slot, id === 'pickaxe' || id === 'shovel' ? 'Excavation' : 'Equipment'],
    };
  }),
  {
    id: 'craft_wire',
    name: 'Craft Wire',
    description: 'Draw refined iron into conductive electrical cabling for power systems.',
    category: 'colony',
    tier: 1,
    inputs: { Iron: 2 },
    factoryBay: 'press',
    outputItemId: 'wire',
    outputQuantity: 3,
    tags: ['Component', 'Power', 'Electronics'],
  },
  {
    id: 'craft_silicon_wafer',
    name: 'Craft Silicon Wafer',
    description: 'Slice purified silicon into precision semiconductor wafers.',
    category: 'colony',
    tier: 1,
    inputs: { Silicon: 2 },
    factoryBay: 'press',
    outputItemId: 'silicon_wafer',
    outputQuantity: 2,
    tags: ['Component', 'Electronics'],
  },
  {
    id: 'craft_rotor_blade',
    name: 'Craft Rotor Blade',
    description: 'Mold aerodynamic composite rotor blades from iron and Martian regolith.',
    category: 'colony',
    tier: 1,
    inputs: { Iron: 2, Regolith: 2 },
    factoryBay: 'press',
    outputItemId: 'rotor_blade',
    outputQuantity: 2,
    tags: ['Component', 'Wind', 'Power'],
  },
  {
    id: 'craft_solar_cell',
    name: 'Craft Photovoltaic Cell',
    description: 'Assemble wired silicon wafers into high-efficiency photovoltaic cells.',
    category: 'colony',
    tier: 2,
    inputs: { 'Silicon Wafer': 2, Wire: 2 },
    outputItemId: 'solar_cell',
    outputQuantity: 1,
    tags: ['Component', 'Solar', 'Power'],
  },
  {
    id: 'craft_power_core',
    name: 'Craft Power Core',
    description:
      'Integrate iron shielding, wiring, and a silicon wafer into a regulated power core.',
    category: 'colony',
    tier: 2,
    inputs: { Iron: 2, Wire: 3, 'Silicon Wafer': 1 },
    outputItemId: 'power_core',
    outputQuantity: 1,
    tags: ['Component', 'Power', 'Electronics'],
  },
  {
    id: 'craft_solar_array_kit',
    name: 'Craft Solar Array Kit',
    description:
      'Prefabricate a portable Solar Array kit ready to deploy directly from your inventory.',
    category: 'colony',
    tier: 2,
    inputs: { 'Photovoltaic Cell': 2, Wire: 2, Iron: 1 },
    outputItemId: 'solar_array_kit',
    outputQuantity: 1,
    tags: ['Kit', 'Placeable', 'Power', 'Solar'],
  },
  {
    id: 'craft_wind_turbine_kit',
    name: 'Craft Wind Turbine Kit',
    description:
      'Prefabricate a portable Wind Turbine kit ready to deploy directly from your inventory.',
    category: 'colony',
    tier: 2,
    inputs: { 'Rotor Blade': 3, 'Power Core': 1, Wire: 2 },
    outputItemId: 'wind_turbine_kit',
    outputQuantity: 1,
    tags: ['Kit', 'Placeable', 'Power', 'Wind'],
  },
  {
    id: 'craft_power_pylon_kit',
    name: 'Craft Power Pylon Kit',
    description:
      'Prefabricate a portable Power Pylon relay kit ready to deploy directly from your inventory.',
    category: 'colony',
    tier: 1,
    inputs: { Iron: 2, Wire: 3 },
    outputItemId: 'power_pylon_kit',
    outputQuantity: 1,
    tags: ['Kit', 'Placeable', 'Power', 'Relay'],
  },
  {
    id: 'craft_replicator_kit',
    name: 'Craft Replicator Kit',
    description:
      'Prefabricate a portable Replicator kit ready to deploy directly from your inventory.',
    category: 'colony',
    tier: 1,
    inputs: { Regolith: 3 },
    outputItemId: 'replicator_kit',
    outputQuantity: 1,
    tags: ['Kit', 'Placeable', 'Crafting'],
  },
  {
    id: 'craft_maintenance_kit',
    name: 'Manufacture Maintenance Kit',
    description:
      'Make one repair kit for 25 condition. Paid parts are consumed only when repair completes.',
    category: 'colony',
    tier: 2,
    inputs: { Iron: 2, Wire: 1 },
    outputItemId: 'maintenance_kit',
    outputQuantity: 1,
    requiresBuildingId: 'replicator_01',
    tags: ['Service', 'Maintenance'],
  },
  {
    id: 'melt_water_ice',
    name: 'Melt Water Ice',
    description: 'Melt and filter 1 kg of harvested H₂O ice into one water canister.',
    category: 'terraforming',
    tier: 1,
    inputs: { 'Water Ice': 1 },
    factoryBay: 'mill',
    outputItemId: 'water',
    outputQuantity: 1,
    tags: ['Polar', 'Ice', 'Water'],
  },
  {
    id: 'cryogenic_wafers',
    name: 'Cryogenic Wafer Cutting',
    description:
      'Consume a dry-ice canister as cutting coolant to recover an extra wafer from a silicon billet. Spent CO₂ vents as gas.',
    category: 'colony',
    tier: 2,
    inputs: { Silicon: 2, 'Frozen CO2': 1 },
    factoryBay: 'press',
    outputItemId: 'silicon_wafer',
    outputQuantity: 3,
    requiresBuildingId: 'replicator_01',
    tags: ['Polar', 'CO2', 'Cooling', 'Electronics'],
  },
  {
    id: 'form_alloy_frame',
    name: 'Form Alloy Frames',
    description:
      'Press iron and regolith into two supporting frames for interiors and filtration racks.',
    category: 'colony',
    tier: 2,
    inputs: { Iron: 3, Regolith: 1 },
    factoryBay: 'press',
    outputItemId: 'alloy_frame',
    outputQuantity: 2,
    tags: ['Furniture', 'Metal', 'Component'],
  },
  {
    id: 'spin_fiber',
    name: 'Spin Mineral Fiber',
    description:
      'Queue in a powered Replicator. Spin washed regolith into fiber for upholstery and gas filters.',
    category: 'colony',
    tier: 2,
    inputs: { Regolith: 3, Water: 1 },
    outputItemId: 'fiber_roll',
    outputQuantity: 2,
    automationOnly: 'replicator_01',
    requiresBuildingId: 'replicator_01',
    tags: ['Furniture', 'Sofa', 'Automation', 'Textiles'],
  },
  {
    id: 'laminate_membrane',
    name: 'Laminate Exchange Membrane',
    description:
      'Queue in a powered Industrial Factory assembly cell. Layer fiber from the Replicator around a silicon wafer.',
    category: 'terraforming',
    tier: 3,
    inputs: { 'Fiber Roll': 2, 'Silicon Wafer': 1 },
    factoryBay: 'assembler',
    outputItemId: 'exchange_membrane',
    outputQuantity: 1,
    automationOnly: 'industrial_factory_01',
    requiresBuildingId: 'industrial_factory_01',
    tags: ['Atmosphere', 'Factory', 'Filter', 'Automation'],
  },
];

export const CraftingRegistry = new CraftingRegistryStore();

for (const recipe of STARTER_RECIPES) {
  CraftingRegistry.registerRecipe(recipe);
}
