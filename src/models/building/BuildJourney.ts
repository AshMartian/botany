import type { IBuildObject } from './BuildObject';
import type { ICraftingRecipe } from './CraftingRecipe';
import {
  MachineRegistry,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
} from '../machines/MachineSDK';

export const BUILD_STAGES = [
  {
    label: 'Field base',
    hint: 'Hand-craft a shovel from loose Iron, dig feedstock and deploy Terr-B.',
  },
  {
    label: 'Power grid',
    hint: 'Start with silicon-free wind: surface aluminium or regolith recovery, Wire, Rotor Blades and an Alternator. Add silicon-based PV later.',
  },
  {
    label: 'Water & storage',
    hint: 'Survey finite buried ice or melt Water Ice. Storage is available early for funding and transfers.',
  },
  {
    label: 'Resource automation',
    hint: 'Power extraction and use funded rover routes to move real stock. Digging (6 kW), water (8 kW) and charging (5 kW) draw 19 kW together at full speed; add generation or stagger jobs.',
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
  ['replicator_01'],
  ['wind_turbine_01', 'solar_array_01', 'power_pylon_01'],
  ['storage_depot_01', 'water_extractor_01', 'water_tank_01', 'pipe_joint_01'],
  ['excavator_01', 'hauler_01', 'rover_pad_01', 'polar_harvester_01'],
  ['terrain_pad_01', 'habitat_dome_01', 'hydroponics_01', 'commons_01', 'landing_pad_01'],
  [
    'industrial_factory_01',
    'moxie_01',
    'sabatier_01',
    'moss_seeder_01',
    'soil_reclaimer_01',
    'biology_lab_01',
    'mycelium_bed_01',
    'living_dome_01',
    'mycelium_dome_01',
    'residential_tower_01',
  ],
];
const hints: Record<string, string> = {
  replicator_01:
    'Dig with a hand-crafted shovel first. Terr-B makes wind components and a Portable Scanner; the Field Auger is a level-3 upgrade.',
  wind_turbine_01:
    'First external power. Craft an Alternator from 4 Aluminium + 2 Wire at Terr-B; rotor blades and wiring require loose Iron and Regolith. No silicon, water or powered Terr-C needed.',
  solar_array_01:
    'Photovoltaic panels require silicon wafers. Wind turbines provide a silicon-free first grid.',
  water_extractor_01:
    'Survey a finite buried-ice site and supply power. Water Ice can also be harvested and melted in Terr-B.',
  storage_depot_01:
    'Build early if useful. Eligible storage can fund construction within 300 m; Terr-D operates on routes within 80 m.',
  excavator_01:
    'Needs external power and a surveyed ore assignment for ore. Keep the output buffer clear.',
  hauler_01:
    'Needs a battery charge, two buffer endpoints and a clear physical route. Storage funding reach is not rover range.',
  rover_pad_01:
    'Needs grid power for charging. Automatic repairs also consume manufactured Maintenance Kits.',
  industrial_factory_01:
    'Empty shell: install bays, connect wired power and load ingredients. Each motor and belt has its own demand; oxide electrolysis needs a 24 kW bay.',
  moxie_01:
    'Powered atmospheric CO₂ processing. No water feed; route or collect Oxygen from the real output buffer.',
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
  if (bp.id === 'industrial_factory_01') return 'Variable bay and conveyor demand';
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
    'craft_rotor_blade',
    'craft_silicon_wafer',
    'craft_solar_cell',
    'craft_power_core',
  ],
  ['melt_water_ice'],
  ['mix_concrete', 'mix_slag_concrete', 'craft_maintenance_kit'],
];
export function recipeJourney(recipe: ICraftingRecipe) {
  if (portableRecipe(recipe))
    return {
      stage: 9,
      label: 'Portable kits',
      hint: 'Optional packed alternatives to direct construction. Existing kits can still be placed from inventory.',
    };
  if (recipe.poweredOnly || recipe.requiresFactory)
    return {
      stage: 8,
      label: 'Powered industry',
      hint: 'Industrial factory bay and allocated external power required; not a hand-crafting recipe.',
    };
  if (['refine_iron', 'refine_silicon'].includes(recipe.id))
    return {
      stage: 7,
      label: 'Wet recovery fallback',
      hint: 'Consumes 15 Regolith + 1 Water per metal. Surveyed ore refining is water-free.',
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
    hint:
      recipe.outputItemId === 'auger'
        ? 'Level 3 · Terr-B required. Keep the shovel for precise surface work; the auger opens deep veins and tunnels.'
        : recipe.id === 'recover_aluminium'
          ? '8 Regolith -> 1 Aluminium at Terr-B. No water, silicon or external grid needed. Collect surface aluminium to save digging.'
          : recipe.id === 'craft_alternator'
            ? '4 Aluminium + 2 Wire at Terr-B. Use in wind turbines instead of a silicon-based Power Core.'
            : group === 0
              ? 'Start with 2 loose Iron for a hand-crafted shovel. After Terr-B, craft Wire and a Portable Scanner.'
              : group === 3
                ? 'Use real Water Ice; ordinary dry regolith cannot produce water.'
                : 'Craft real inputs in the required station. Stage numbers are guidance, not unlocks.',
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
