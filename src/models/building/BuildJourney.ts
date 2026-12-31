import type { IBuildObject } from './BuildObject';
import type { ICraftingRecipe } from './CraftingRecipe';
import {
  MachineRegistry,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
} from '../machines/MachineSDK';

export const BUILD_STAGES = [
  { label: 'Field base', hint: 'Hand-craft a shovel, dig 3 Regolith and build a Replicator.' },
  {
    label: 'Power grid',
    hint: 'Start with silicon-free wind: surface aluminium or regolith recovery, Wire, Rotor Blades and an Alternator. Add silicon-based PV later.',
  },
  {
    label: 'Water & storage',
    hint: 'Place a pump on buried ice and a tank within 18 m. Save 2 L before starting automation.',
  },
  {
    label: 'Resource automation',
    hint: 'Expand power before digging. Let Terr-C collect materials, then haul them with Terr-D.',
  },
  {
    label: 'Foundations & colony life',
    hint: 'Concrete needs water. Foundations come after a water supply, not before the first field base.',
  },
  {
    label: 'Advanced infrastructure',
    hint: 'Expand power and component production before these larger process and biology systems.',
  },
  {
    label: 'Other plans',
    hint: 'Available to plan and build when funded; review this structure’s own requirements.',
  },
] as const;
const stages = [
  ['replicator_01', 'refinery_01'],
  ['wind_turbine_01', 'solar_array_01', 'power_pylon_01', 'street_light_01', 'powerpack_01'],
  ['water_extractor_01', 'water_tank_01', 'storage_depot_01', 'pipe_joint_01'],
  ['excavator_01', 'hauler_01', 'rover_pad_01', 'polar_harvester_01'],
  ['terrain_pad_01', 'habitat_dome_01', 'hydroponics_01', 'commons_01', 'landing_pad_01', 'restaurant_01', 'grocery_01', 'freezer_01'],
  [
    'industrial_factory_01',
    'moxie_01',
    'sabatier_01',
    'methane_generator_01',
    'moss_seeder_01',
    'digester_01',
    'soil_reclaimer_01',
    'biology_lab_01',
    'mycelium_bed_01',
    'living_dome_01',
    'mycelium_dome_01',
    'residential_tower_01',
  ],
];
const firstTools =
  'Hand-craft a Survey Shovel from 2 loose Iron. After Terr-B, craft Wire and a Portable Scanner; the Field Auger unlocks at level 3.';
const hints: Record<string, string> = {
  street_light_01: 'Rotate to aim the beam. Keep spare grid power for night lighting.',
  powerpack_01: 'Recover Lithium at the Refinery. Craft 12 Batteries at a Replicator, then place a Powerpack. Stack modules to expand it.',
  replicator_01: firstTools,
  refinery_01:
    'Load 2 ore for one metal, or use Regolith to recover four metals together. Dry Aluminium needs no water.',
  wind_turbine_01:
    'First external power: 4 Aluminium + 2 Wire make an Alternator at Terr-B. Blades and wiring use loose Iron and Regolith; no silicon or powered Terr-C needed.',
  solar_array_01:
    'Refine both ores. Craft Silicon Wafers, then two Photovoltaic Cells. Keep 2 Wire and 1 Iron for the array.',
  water_extractor_01:
    'Choose a blue patch with buried ice. Add a tank within 18 m to start pumping.',
  water_tank_01:
    'Place within 18 m of the extractor for an automatic hose. Wait for 2 L in the tank.',
  restaurant_01: 'Four seats. Deliver food for shared meals near homes.',
  grocery_01: 'Neighborhood pickup for take-home meals. Supply food by belt or pack.',
  freezer_01: 'Stores 48 food. Power the chest for automatic transfers.',
  digester_01: 'Water + biomass or food → methane and nutrients. Send nutrients to a Soil Reclaimer.',
  storage_depot_01:
    'Store 4 items, then run an automatic batch at Terr-B. Buildings use stock within 300 m. Terr-D hauls up to 80 m.',
  excavator_01:
    'Budget 6 kW for Terr-C. Choose an ore in Operate. Terr-C works through reachable surveyed veins of that type.',
  hauler_01:
    'Choose Terr-C for pickup and Storage for delivery. Select cargo, clear both docks and set the route.',
  rover_pad_01: 'Supply grid power to charge Terr-D. Stock Maintenance Kits for automatic repairs.',
  industrial_factory_01:
    'Empty shell: install bays, connect wired power and load ingredients. Each motor and belt has its own demand; oxide electrolysis needs a 24 kW bay.',
  moxie_01:
    'Powered atmospheric CO₂ processing. No water feed; route or collect Oxygen from the real output buffer.',
  methane_generator_01:
    'Connect two pipes from a Sabatier plant, one for Methane and one for Oxygen. Store extra canisters for the night.',
  sabatier_01:
    'Needs real Water canisters and external power. Internal recycling is not free water output.',
};
export function blueprintJourney(id: string) {
  const stage = stages.findIndex((ids) => ids.includes(id));
  const index = stage < 0 ? 6 : stage;
  return { stage: index + 1, ...BUILD_STAGES[index], hint: hints[id] ?? BUILD_STAGES[index].hint };
}
/** Catalog order is a plan, never an affordability ranking or a construction lock. */
export function orderBlueprints<T extends Pick<IBuildObject, 'id'>>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const as = blueprintJourney(a.item.id).stage,
        bs = blueprintJourney(b.item.id).stage;
      const row = stages[as - 1] ?? [];
      return (
        as - bs || (as === 7 ? a.index - b.index : row.indexOf(a.item.id) - row.indexOf(b.item.id))
      );
    })
    .map(({ item }) => item);
}
export function blueprintPower(bp: IBuildObject): string {
  const machine = MachineRegistry.get(bp.id);
  const generation = bp.powerOutputKw ?? (machine ? getMachineGenerationKw(machine) : 0);
  const draw = bp.powerDrawKw ?? (machine ? getMachineDemandKw(machine) : 0);
  const internal = machine ? getMachineInternalPowerKw(machine) : 0;
  if (bp.id === 'street_light_01') return `Up to ${draw} kW at night`;
  if (bp.id === 'industrial_factory_01') return 'Variable bay and conveyor demand';
  if (['solar_array_01', 'wind_turbine_01'].includes(bp.id)) return `${generation} kW peak`;
  if (generation) return `${generation} kW generation`;
  if (internal) return `${draw} kW demand · ${internal} kW internal RTG`;
  return `${draw} kW demand`;
}
export function portableRecipe(
  recipe: Pick<ICraftingRecipe, 'id' | 'tags' | 'outputItemId'>
): boolean {
  return (
    recipe.tags.includes('Kit') ||
    (recipe.outputItemId.endsWith('_kit') && recipe.tags.includes('Placeable'))
  );
}
const recipeGroups = [
  ['craft_shovel', 'craft_wire', 'craft_scanner'],
  ['refine_iron_ore', 'refine_silica_ore'],
  [
    'recover_aluminium',
    'craft_alternator',
    'craft_battery',
    'craft_rotor_blade',
    'craft_silicon_wafer',
    'craft_solar_cell',
    'craft_power_core',
  ],
  ['melt_water_ice'],
  ['mix_concrete', 'mix_slag_concrete', 'craft_maintenance_kit'],
];
const recipeHints: Record<string, string> = {
  craft_wire: firstTools,
  craft_shovel: firstTools,
  assemble_field_auger:
    'Level 3 · Terr-B required. Use the shovel for precise surface work; bore toward a surveyed vein for deep ore.',
  craft_auger:
    'Level 3 · Electronic auger build at Terr-B. Keep the shovel for precise surface work.',
  recover_aluminium:
    '8 Regolith at the Refinery starts dry recovery. Collect surface Aluminium to save digging.',
  craft_alternator:
    '4 Aluminium + 2 Wire at Terr-B. Wind power uses this instead of a silicon-based Power Core.',
  craft_scanner:
    'Equip the scanner in Hand. Aim at the ground and use Interact. Stay still during the scan.',
  refine_iron_ore: 'Use Iron to make Wire. Reserve 1 Iron for the Solar Array.',
  refine_silica_ore: 'Refine 8 Silica Ore for the 4 Silicon needed to make solar wafers.',
  craft_silicon_wafer: 'Craft two batches for the 4 wafers needed to make two Photovoltaic Cells.',
  craft_solar_cell: 'Make two cells, then open Structures and build the Solar Array.',
  melt_water_ice: 'Melt harvested Water Ice. Dry regolith cannot produce water.',
};
export function recipeJourney(recipe: ICraftingRecipe) {
  if (portableRecipe(recipe))
    return {
      stage: 9,
      label: 'Portable kits',
      hint: 'Optional packed alternatives to direct construction. Existing kits can still be placed from inventory.',
    };
  if (recipe.poweredOnly || (recipe.requiresFactory && recipe.requiresBuildingId !== 'refinery_01'))
    return {
      stage: 8,
      label: 'Powered industry',
      hint: 'Industrial factory bay and allocated external power required; not a hand-crafting recipe.',
    };
  if (['refine_iron', 'refine_silicon'].includes(recipe.id))
    return {
      stage: 7,
      label: 'Wet recovery fallback',
      hint: '15 Regolith and 1 Water recover mixed metals. Ore saves water.',
    };
  const group = recipeGroups.findIndex((ids) => ids.includes(recipe.id));
  return {
    stage: group < 0 ? 6 : group + 1,
    label: [
      'First field tools',
      'Surveyed ore refining',
      'Power components',
      'Ice-derived water',
      'Construction components',
      'Tools & upgrades',
    ][group < 0 ? 5 : group],
    hint: recipeHints[recipe.id] ?? 'Check the ingredients and required station before crafting.',
  };
}
export function orderRecipes<T extends ICraftingRecipe>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const as = recipeJourney(a.item).stage,
        bs = recipeJourney(b.item).stage;
      const row = recipeGroups[as - 1] ?? [];
      return (
        as - bs || (as <= 5 ? row.indexOf(a.item.id) - row.indexOf(b.item.id) : a.index - b.index)
      );
    })
    .map(({ item }) => item);
}
