import { soilRecipe, recoverSoil } from '../machines/RegolithRecovery';
import { borerRecipes, type BorerPartId } from '../machines/BorerCrafting';
import { borerItems } from '../inventory/items/components/BorerParts';
import { gases } from '../machines/PipeMedia';
// src/models/building/CraftingRecipe.ts
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import {
  Soil,
  EnrichedSoil,
  SpoiledFood,
  SoySeed,
  Nutrients,
  Food,
  Biomass,
  MyceliumCulture,
  DomeSpore,
  Concrete,
  Iron,
  Aluminium,
  Lithium,
  Battery,
  Alternator,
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
import { SurveyScout } from '../inventory/SurveyScout';
import { Tool } from '../inventory/Tool';
export type CraftableItemId =
  | BorerPartId
  | 'survey_scout'
  | IndustrialPartId
  | 'concrete'
  | 'iron'
  | 'aluminium'
  | 'lithium'
  | 'battery'
  | 'alternator'
  | 'iron_ore'
  | 'silica_ore'
  | 'slag'
  | 'silicon'
  | 'oxygen'
  | 'hydrogen'
  | 'methane'
  | 'water'
  | 'regolith'
  | 'soil'
  | 'soy_seed'
  | 'nutrients'
  | 'food'
  | 'spoiled_food'
  | 'enriched_soil'
  | 'biomass'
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
  /** Retained for save/layout validation only; cannot be crafted or processed. */
  retired?: string;
  byproducts?: Record<string, number>;
  poweredOnly?: boolean;
  requiresFactory?: boolean;
  batchPowerKw?: number;
}

/** All products settle together; keys are canonical inventory IDs. */
export function recipeOutputs(recipe: ICraftingRecipe): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, quantity] of [
    [recipe.outputItemId, recipe.outputQuantity],
    ...Object.entries(recipe.byproducts ?? {}),
  ] as [string, number][]) {
    const id = name.toLowerCase().replace(/ /g, '_');
    if (!Number.isSafeInteger(quantity) || quantity <= 0)
      throw Error('Invalid recipe output quantity.');
    result[id] = (result[id] ?? 0) + quantity;
  }
  return result;
}

// Logistics must allow a fractional byproduct before its first whole unit.
export function possibleOutputs(recipe: ICraftingRecipe) {
  return recoverSoil(recipe.id)?.possible ?? recipeOutputs(recipe);
}

/** Legacy stand-alone processors lack the equipment of a fitted industrial bay. */
export function recipeFitsProcessor(
  recipe: ICraftingRecipe,
  blueprintId: string,
  fittedBay = false
) {
  // The starter refinery and established factory orders may run refining
  // recipes; a replicator must never inherit that exception.
  if (recipe.requiresBuildingId === 'refinery_01')
    return blueprintId === 'refinery_01' || blueprintId === 'industrial_factory_01';
  if ((recipe.requiresFactory || recipe.poweredOnly) &&
      (blueprintId !== 'industrial_factory_01' || !fittedBay)) return false;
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
    case 'cutter_disc':
    case 'crawler_drive':
    case 'guidance_array':
    case 'borer_kit':
      return new borerItems[outputItemId](safeQuantity).serialize();
    case 'slag':
      return {
        id: 'slag',
        name: 'Slag',
        quantity: safeQuantity,
        iconPath: '/resources/graphics/textures/items/slag.svg',
        maxStackSize: 30,
        stackable: true,
        consumable: false,
      };
    case 'concrete':
      return new Concrete(safeQuantity).serialize();
    case 'iron_ore':
      return new IronOre(safeQuantity).serialize();
    case 'silica_ore':
      return new SilicaOre(safeQuantity).serialize();
    case 'survey_scout': return new SurveyScout(safeQuantity).serialize();
    case 'lithium':
      return new Lithium(safeQuantity).serialize();
    case 'aluminium':
      return new Aluminium(safeQuantity).serialize();
    case 'battery':
      return new Battery(safeQuantity).serialize();
    case 'alternator':
      return new Alternator(safeQuantity).serialize();
    case 'iron':
      return new Iron(safeQuantity).serialize();
    case 'silicon':
      return new Silicon(safeQuantity).serialize();
    case 'oxygen':
    case 'hydrogen':
    case 'methane':
      return {
        id: outputItemId,
        name: gases[outputItemId].name,
        quantity: safeQuantity,
        iconPath: '/resources/graphics/textures/items/' + outputItemId + '.svg',
        maxStackSize: 30,
        stackable: true,
        consumable: false,
      };
    case 'water':
      return new Water(safeQuantity).serialize();
    case 'soy_seed':
      return new SoySeed(safeQuantity).serialize();
    case 'nutrients':
      return new Nutrients(safeQuantity).serialize();
    case 'spoiled_food':
      return new SpoiledFood(safeQuantity).serialize();
    case 'enriched_soil':
      return new EnrichedSoil(safeQuantity).serialize();
    case 'food':
      return new Food(safeQuantity).serialize();
    case 'biomass':
      return new Biomass(safeQuantity).serialize();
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

  public getAllRecipes(includeRetired = false): ICraftingRecipe[] {
    return Array.from(this.recipes.values()).filter((recipe) => includeRetired || !recipe.retired);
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
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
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
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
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
    ...soilRecipe('refine_iron'),
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
    name: 'Wet Regolith Iron Recovery',
    description: 'Wet recovery also separates silicon, aluminium and trace lithium. Ore saves water.',
    category: 'colony',
    tier: 1,
    factoryBay: 'mill',
    tags: ['Refining', 'Metal'],
  },
  {
    ...soilRecipe('refine_silicon'),
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
    name: 'Wet Regolith Silicon Recovery',
    description: 'Wet recovery also separates iron, aluminium and trace lithium. Ore saves water.',
    category: 'colony',
    tier: 1,
    factoryBay: 'mill',
    tags: ['Refining', 'Electronics'],
  },
  {
    id: 'extract_water',
    name: 'Retired: Dry Regolith Water',
    description: 'Historical order only. Ordinary regolith no longer produces water.',
    retired:
      'Dry-regolith water extraction is retired. Stop this order, supply real Water Ice and select Melt Water Ice. Existing stock and connections are retained.',
    category: 'terraforming',
    tier: 1,
    inputs: { Regolith: 4 },
    factoryBay: 'mill',
    outputItemId: 'water',
    outputQuantity: 1,
    tags: ['Retired'],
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
  {
    id: 'assemble_field_auger',
    name: 'Assemble Field Auger',
    description:
      'Level 3 upgrade after shovel work and surveying. Assemble a heavy mechanical auger at Terr-B without requiring buried silicon or water.',
    category: 'terrain',
    tier: 2,
    level: 3,
    inputs: { Iron: 8, Wire: 3, Regolith: 8 },
    outputItemId: 'auger',
    outputQuantity: 1,
    requiresBuildingId: 'replicator_01',
    tags: ['Tool', 'hand', 'Excavation', 'Upgrade'],
  },
  {
    id: 'craft_survey_scout', name: 'Craft Survey Scout', category: 'terrain', tier: 2, level: 2,
    description: 'Reusable survey quadrotor with a charged battery. Needs a Survey Controller. The same scout returns after each mission.',
    inputs: {Iron: 6, Wire: 2, 'Rotor Blade': 2, 'Power Core': 1},
    outputItemId: 'survey_scout', outputQuantity: 1, requiresBuildingId: 'replicator_01', tags: ['Survey', 'Drone', 'Equipment'],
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
      requiresBuildingId: id === 'shovel' ? undefined : 'replicator_01',
      tags: [
        'Tool',
        gear.slot,
        id === 'pickaxe' || id === 'shovel' || id === 'auger' ? 'Excavation' : 'Equipment',
      ],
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
    ...soilRecipe('recover_lithium'),
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
    name: 'Recover Lithium',
    description: 'Concentrate three wet loads into 1 Lithium in 60 powered seconds. Other metals accumulate too.',
    category: 'colony',
    tier: 1,
    level: 1,
    tags: ['Refining', 'Metal', 'Battery', 'Power'],
  },
  {
    ...soilRecipe('recover_aluminium'),
    requiresBuildingId: 'refinery_01',
    requiresFactory: true,
    name: 'Recover Aluminium from Regolith',
    description: 'Dry separation needs no water. Recover aluminium and save traces of the other metals.',
    category: 'colony',
    tier: 1,
    level: 1,
    tags: ['Refining', 'Metal', 'Wind', 'Power'],
  },
  {
    id: 'craft_battery',
    name: 'Craft Battery',
    description: 'Assemble lithium cells for grid storage. A Powerpack module takes 12 batteries.',
    category: 'colony',
    tier: 1,
    level: 1,
    inputs: { Lithium: 1, Iron: 1, Wire: 2 },
    outputItemId: 'battery',
    outputQuantity: 1,
    requiresBuildingId: 'replicator_01',
    tags: ['Battery', 'Component', 'Power', 'Storage'],
  },
  {
    id: 'craft_alternator',
    name: 'Craft Alternator',
    description: 'Wind aluminium generator coils at Terr-B. A mechanical route to wind power without a silicon wafer or Power Core.',
    category: 'colony',
    tier: 1,
    level: 1,
    inputs: { Aluminium: 4, Wire: 2 },
    outputItemId: 'alternator',
    outputQuantity: 1,
    requiresBuildingId: 'replicator_01',
    tags: ['Component', 'Wind', 'Power', 'Mechanical'],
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
    inputs: { 'Rotor Blade': 3, Alternator: 1, Wire: 2 },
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
    id: 'capture_oxygen',
    name: 'Capture oxygen',
    description: 'Split water and collect the oxygen fraction for drone fuel.',
    category: 'terraforming',
    tier: 1,
    inputs: { Water: 1 },
    outputItemId: 'oxygen',
    outputQuantity: 2,
    tags: ['Gas', 'Fuel'],
  },
  {
    id: 'capture_hydrogen',
    name: 'Capture hydrogen',
    description: 'Split water and collect the hydrogen fraction for methane production.',
    category: 'terraforming',
    tier: 1,
    inputs: { Water: 1 },
    outputItemId: 'hydrogen',
    outputQuantity: 2,
    tags: ['Gas', 'Fuel'],
  },
  {
    id: 'synthesize_methane',
    name: 'Synthesize methane',
    description: 'Process frozen CO₂ and hydrogen for the factory flight deck.',
    category: 'terraforming',
    tier: 1,
    inputs: { 'Frozen CO2': 1, Hydrogen: 2 },
    outputItemId: 'methane',
    outputQuantity: 1,
    tags: ['Gas', 'Fuel'],
  },
  {
    id: 'sort_soy_seeds',
    name: 'Recover soy seeds',
    description: 'Sort seeds from harvested biomass for another tray.',
    category: 'terraforming',
    tier: 1,
    inputs: { Biomass: 1 },
    outputItemId: 'soy_seed',
    outputQuantity: 14,
    tags: ['Seeds', 'Recycling'],
  },
  {
    id: 'digest_biomass',
    name: 'Biomass to methane',
    description: 'Convert surplus crop residue into fuel.',
    category: 'terraforming',
    tier: 2,
    level: 3,
    inputs: { Biomass: 2 },
    outputItemId: 'methane',
    outputQuantity: 1,
    tags: ['Gas', 'Fuel', 'Recycling'],
  },
  ...(['Biomass', 'Food'] as const).map(
    (feed): ICraftingRecipe => ({
      id: feed === 'Food' ? 'digest_soy_food' : 'digest_crop_residue',
      name: 'Digest ' + feed.toLowerCase(),
      description: 'Use water to turn ' + feed.toLowerCase() + ' into nutrients and methane.',
      category: 'terraforming',
      tier: 2,
      inputs: { [feed]: 1, Water: 1 },
      outputItemId: 'nutrients',
      outputQuantity: 1,
      byproducts: { methane: 1 },
      factoryBay: 'mill',
      poweredOnly: true,
      requiresFactory: true,
      requiresBuildingId: 'industrial_factory_01',
      batchPowerKw: 4,
      tags: ['Gas', 'Methane', 'Recycling', 'Compost'],
    })
  ),
  {
    id: 'enrich_soil',
    name: 'Enrich regolith',
    description: 'Make two enriched soil. Each boosts soy yield by 25% over four full trays.',
    category: 'terraforming',
    tier: 2,
    inputs: { Regolith: 1, Nutrients: 1 },
    outputItemId: 'enriched_soil',
    outputQuantity: 2,
    factoryBay: 'mill',
    poweredOnly: true,
    requiresFactory: true,
    requiresBuildingId: 'industrial_factory_01',
    batchPowerKw: 2,
    tags: ['Soil', 'Recycling', 'Compost'],
  },
  {
    id: 'mix_slag_concrete', name: 'Mix Slag Concrete',
    description: 'Reuse oxide-electrolysis slag as aggregate with water for concrete.',
    category: 'terrain', tier: 2, inputs: { Slag: 3, Water: 1 },
    outputItemId: 'concrete', outputQuantity: 4, tags: ['Construction', 'Foundation', 'Recycling'],
  },
  ...(['iron', 'silica'] as const).map(
    (ore): ICraftingRecipe => ({
      id: `electrolyze_${ore}_oxide`,
      name: ore === 'iron' ? 'Iron Oxide Electrolysis' : 'Silica Oxide Electrolysis',
      description:
        'Powered industrial oxide electrolysis separates metal, oxygen and slag. Game-scaled process units; ordinary smelting does not recover oxygen.',
      category: 'colony',
      tier: 2,
      inputs: { [ore === 'iron' ? 'Iron Ore' : 'Silica Ore']: 2 },
      outputItemId: ore === 'iron' ? 'iron' : 'silicon',
      outputQuantity: 1,
      byproducts: { oxygen: 1, slag: 1 },
      poweredOnly: true,
      requiresFactory: true,
      requiresBuildingId: 'industrial_factory_01',
      batchPowerKw: 24,
      tags: ['Refining', 'Industrial Electrolysis', 'Coproduct'],
    })
  ),
  ...borerRecipes,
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

// Like factory bay work, these conversions are never available as hand crafts.
// The starter Refinery can also run this subset on its internal supply.
export function isRefineryRecipe(id: string) {
  return CraftingRegistry.getById(id)?.requiresBuildingId === 'refinery_01';
}
