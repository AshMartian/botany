import { borerPartIds, borerParts } from '../machines/BorerCrafting';
import { PLANET_INDUSTRY } from '../machines/PlanetIndustry';
import { gearIds, equipment } from './Equipment';
import type { ProceduralBuildingPreset } from '@/models/building/BuildObject';
// src/models/inventory/ItemIconRegistry.ts
export const ITEM_ICON_BASE_PATH = '/resources/graphics/textures/items';
export const FALLBACK_ITEM_ICON = `${ITEM_ICON_BASE_PATH}/unknown.jpg`;

export type IconGenerationSource =
  | { kind: 'handcrafted' }
  | { kind: 'prefab'; prefabPath: string; yawDeg?: number; pitchDeg?: number; padding?: number }
  | {
      kind: 'procedural-building';
      preset: ProceduralBuildingPreset;
      yawDeg?: number;
      pitchDeg?: number;
      padding?: number;
    }
  | {
      kind: 'studio-prop';
      propId:
        | 'iron_ore'
        | 'silica_ore'
        | 'silicon'
        | 'wire'
        | 'silicon_wafer'
        | 'solar_cell'
        | 'rotor_blade'
        | 'maintenance_kit'
        | 'concrete'
        | 'power_core';
      yawDeg?: number;
      pitchDeg?: number;
      padding?: number;
    };

export interface ItemIconSpec {
  /** Canonical file stem under public/resources/graphics/textures/items/<fileStem>.jpg */
  fileStem: string;
  fileExtension?: 'jpg' | 'svg';
  /** Human-readable display label */
  displayName: string;
  /** Item IDs that resolve to this icon */
  itemIds: string[];
  /** Display names / resourceCost keys (case-insensitive) that resolve to this icon */
  aliases: string[];
  /** Blueprint IDs (BuildRegistry / MachineRegistry) that reuse this icon */
  blueprintIds?: string[];
  /** Standardized generation source for npm run icons:generate */
  source: IconGenerationSource;
}

export const ITEM_ICON_SPECS: readonly ItemIconSpec[] = [
  { fileStem: 'battery', fileExtension: 'svg', displayName: 'Battery', itemIds: ['battery'], aliases: ['Battery'], source: { kind: 'handcrafted' } },
  { fileStem: 'lithium', fileExtension: 'svg', displayName: 'Lithium', itemIds: ['lithium'], aliases: ['Lithium'], source: { kind: 'handcrafted' } },
  { fileStem: 'aluminium', fileExtension: 'svg', displayName: 'Aluminium', itemIds: ['aluminium'], aliases: ['Aluminium', 'Aluminum'], source: { kind: 'handcrafted' } },
  { fileStem: 'alternator', fileExtension: 'svg', displayName: 'Alternator', itemIds: ['alternator'], aliases: ['Alternator'], source: { kind: 'handcrafted' } },
  ...borerPartIds.map(
    (id): ItemIconSpec => ({
      fileStem: id,
      fileExtension: 'svg',
      displayName: borerParts[id].name,
      itemIds: [id],
      aliases: [borerParts[id].name],
      source: { kind: 'handcrafted' },
    })
  ),
  {
    fileStem: 'slag',
    fileExtension: 'svg',
    displayName: 'Slag',
    itemIds: ['slag'],
    aliases: ['Slag'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'refinery',
    displayName: 'Refinery',
    itemIds: [],
    aliases: ['Refinery'],
    blueprintIds: ['refinery_01'],
    source: { kind: 'procedural-building', preset: 'refinery', yawDeg: 34, pitchDeg: 23 },
  },
  {
    fileStem: 'moxie',
    fileExtension: 'svg',
    displayName: 'MOXIE Oxygen Plant',
    itemIds: [],
    aliases: ['MOXIE', 'MOXIE Oxygen Plant'],
    blueprintIds: ['moxie_01'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'sabatier',
    fileExtension: 'svg',
    displayName: 'Sabatier Methane Plant',
    itemIds: [],
    aliases: ['Sabatier', 'Sabatier Methane Plant'],
    blueprintIds: ['sabatier_01'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'methane_generator',
    fileExtension: 'svg',
    displayName: 'Methane Generator',
    itemIds: [],
    aliases: ['Methane Generator'],
    blueprintIds: ['methane_generator_01'],
    source: { kind: 'handcrafted' },
  },
  ...PLANET_INDUSTRY.map(
    ({ id, name, preset }): ItemIconSpec => ({
      fileStem: preset,
      displayName: name,
      itemIds: [preset],
      aliases: [name],
      blueprintIds: [id],
      source: {
        kind: 'procedural-building',
        preset,
        yawDeg: preset === 'air_terminal' ? 27 : 36,
        pitchDeg: preset === 'carbon_vault' ? 34 : 23,
      },
    })
  ),
  ...[
    ['alloy_frame', 'Alloy Frame', ''],
    ['fiber_roll', 'Fiber Roll', ''],
    ['exchange_membrane', 'Exchange Membrane', ''],
    ['atmosphere_exchange', 'Atmospheric Exchange', 'atmosphere_exchange_01'],
    ['soil', 'Soil', ''],
    ['enriched_soil', 'Enriched Soil', ''],
    ['restaurant', 'Colony Restaurant', 'restaurant_01'],
    ['grocery', 'Grocery', 'grocery_01'],
    ['freezer', 'Freezer Chest', 'freezer_01'],
    ['digester', 'Bio Digester', 'digester_01'],
    ['nutrients', 'Nutrients', ''],
    ['food', 'Food', ''],
    ['spoiled_food', 'Spoiled Food', ''],
    ['soy_seed', 'Soy Seed', ''],
    ['biomass', 'Biomass', ''],
    ['mycelium_culture', 'Mycelium Culture', 'mycelium_bed_01'],
    ['dome_spore', 'Dome Spore', 'living_dome_01'],
    ['flower_seed', 'Flower Seed', ''],
    ['biology_lab', 'Biological Research Center', 'biology_lab_01'],
    ['soil_reclaimer', 'Soil Reclaimer', 'soil_reclaimer_01'],
  ].map(
    ([id, displayName, blueprint]): ItemIconSpec => ({
      displayName,
      fileStem: id,
      fileExtension: 'svg',
      itemIds: [id],
      aliases: [displayName],
      blueprintIds: blueprint ? [blueprint] : [],
      source: { kind: 'handcrafted' },
    })
  ),
  ...gearIds
    .filter((id) => id !== 'pickaxe')
    .map(
      (id): ItemIconSpec => ({
        fileStem: id,
        fileExtension: 'svg',
        displayName: equipment[id].name,
        itemIds: [id],
        aliases: [equipment[id].name],
        source: { kind: 'handcrafted' },
      })
    ),
  {
    fileStem: 'concrete',
    displayName: 'Concrete',
    itemIds: ['concrete'],
    aliases: ['Concrete'],
    source: { kind: 'studio-prop', propId: 'concrete', yawDeg: 34, pitchDeg: 28 },
  },
  {
    fileStem: 'maintenance_kit',
    displayName: 'Maintenance Kit',
    itemIds: ['maintenance_kit'],
    aliases: ['Maintenance Kit'],
    source: { kind: 'studio-prop', propId: 'maintenance_kit', yawDeg: 29, pitchDeg: 28 },
  },
  {
    fileStem: 'water_ice',
    fileExtension: 'svg',
    displayName: 'Water Ice',
    itemIds: ['water_ice'],
    aliases: ['Water Ice', 'H2O Ice'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'oxygen',
    fileExtension: 'svg',
    displayName: 'Oxygen',
    itemIds: ['oxygen'],
    aliases: ['Oxygen', 'O₂'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'hydrogen',
    fileExtension: 'svg',
    displayName: 'Hydrogen',
    itemIds: ['hydrogen'],
    aliases: ['Hydrogen', 'H₂'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'methane',
    fileExtension: 'svg',
    displayName: 'Methane',
    itemIds: ['methane'],
    aliases: ['Methane', 'CH₄'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'frozen_co2',
    fileExtension: 'svg',
    displayName: 'Frozen CO2',
    itemIds: ['frozen_co2'],
    aliases: ['Frozen CO2', 'Frozen CO₂', 'Dry Ice'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'hydroponics',
    displayName: 'Hydroponic Garden',
    itemIds: [],
    aliases: ['Hydroponic Garden'],
    blueprintIds: ['hydroponics_01'],
    source: { kind: 'procedural-building', preset: 'hydroponics' },
  },
  {
    fileStem: 'commons',
    displayName: 'Recreation Dome',
    itemIds: [],
    aliases: ['Recreation Dome'],
    blueprintIds: ['commons_01'],
    source: { kind: 'procedural-building', preset: 'commons' },
  },
  {
    fileStem: 'landing_pad',
    displayName: 'Earth Landing Pad',
    itemIds: [],
    aliases: ['Earth Landing Pad'],
    blueprintIds: ['landing_pad_01'],
    source: { kind: 'procedural-building', preset: 'landing_pad', pitchDeg: 37 },
  },
  {
    fileStem: 'pipe_joint',
    displayName: 'Pipe Junction',
    itemIds: [],
    aliases: ['Pipe Junction'],
    blueprintIds: ['pipe_joint_01'],
    source: { kind: 'procedural-building', preset: 'pipe_joint' },
  },
  {
    fileStem: 'water_tank',
    displayName: 'Water Tank',
    itemIds: [],
    aliases: ['Water Tank'],
    blueprintIds: ['water_tank_01'],
    source: { kind: 'procedural-building', preset: 'water_tank' },
  },
  // Hand-crafted starter icons (preserved by default during icons:generate)
  {
    fileStem: 'regolith',
    displayName: 'Regolith',
    itemIds: ['regolith'],
    aliases: ['Regolith', 'Martian Regolith'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'iron_ore',
    displayName: 'Iron Ore',
    itemIds: ['iron_ore'],
    aliases: ['Iron Ore'],
    source: { kind: 'studio-prop', propId: 'iron_ore', padding: 1.22 },
  },
  {
    fileStem: 'silica_ore',
    displayName: 'Silica Ore',
    itemIds: ['silica_ore'],
    aliases: ['Silica Ore', 'Quartz Ore'],
    source: { kind: 'studio-prop', propId: 'silica_ore', padding: 1.22 },
  },
  {
    fileStem: 'iron',
    displayName: 'Iron',
    itemIds: ['iron'],
    aliases: ['Iron'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'water',
    displayName: 'Water',
    itemIds: ['water'],
    aliases: ['Water'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'chest',
    displayName: 'Structure Kit',
    itemIds: ['chest', 'placeable_kit'],
    aliases: ['Chest', 'Structure Kit', 'Storage Chest'],
    source: { kind: 'handcrafted' },
  },
  {
    fileStem: 'storage_depot',
    displayName: 'Storage Depot',
    itemIds: [],
    aliases: ['Storage Depot'],
    blueprintIds: ['storage_depot_01'],
    source: { kind: 'procedural-building', preset: 'storage_depot' },
  },

  // Materials, Tools, and Multi-Step Power Components
  {
    fileStem: 'silicon',
    displayName: 'Silicon',
    itemIds: ['silicon'],
    aliases: ['Silicon'],
    source: { kind: 'studio-prop', propId: 'silicon', yawDeg: 35, pitchDeg: 24, padding: 0.98 },
  },
  {
    fileStem: 'pickaxe',
    displayName: 'Pickaxe',
    itemIds: ['pickaxe'],
    aliases: ['Pickaxe'],
    source: {
      kind: 'prefab',
      prefabPath: '/resources/graphics/prefabs/tools/pickaxe.glb',
      yawDeg: 28,
      pitchDeg: 14,
      padding: 0.92,
    },
  },
  {
    fileStem: 'wire',
    displayName: 'Wire',
    itemIds: ['wire'],
    aliases: ['Wire', 'Cable', 'Copper Wire'],
    source: { kind: 'studio-prop', propId: 'wire', yawDeg: 32, pitchDeg: 28, padding: 1.02 },
  },
  {
    fileStem: 'silicon_wafer',
    displayName: 'Silicon Wafer',
    itemIds: ['silicon_wafer'],
    aliases: ['Silicon Wafer'],
    source: {
      kind: 'studio-prop',
      propId: 'silicon_wafer',
      yawDeg: 25,
      pitchDeg: 36,
      padding: 1.04,
    },
  },
  {
    fileStem: 'solar_cell',
    displayName: 'Photovoltaic Cell',
    itemIds: ['solar_cell'],
    aliases: ['Photovoltaic Cell', 'Solar Cell'],
    source: {
      kind: 'studio-prop',
      propId: 'solar_cell',
      yawDeg: 34,
      pitchDeg: 30,
      padding: 1.04,
    },
  },
  {
    fileStem: 'rotor_blade',
    displayName: 'Rotor Blade',
    itemIds: ['rotor_blade'],
    aliases: ['Rotor Blade'],
    source: {
      kind: 'studio-prop',
      propId: 'rotor_blade',
      yawDeg: 30,
      pitchDeg: 22,
      padding: 1.0,
    },
  },
  {
    fileStem: 'power_core',
    displayName: 'Power Core',
    itemIds: ['power_core'],
    aliases: ['Power Core'],
    source: {
      kind: 'studio-prop',
      propId: 'power_core',
      yawDeg: 35,
      pitchDeg: 22,
      padding: 1.02,
    },
  },

  // Colony Structures & Placeable Kits (shared seamlessly across Inventory, Build, Craft, Machine UI)
  {
    fileStem: 'replicator',
    displayName: 'Replicator',
    itemIds: ['replicator_kit'],
    aliases: ['Replicator', 'Replicator Kit'],
    blueprintIds: ['replicator_01'],
    source: {
      kind: 'prefab',
      prefabPath: '/resources/graphics/prefabs/building/replicator.glb',
      yawDeg: 38,
      pitchDeg: 24,
      padding: 1.06,
    },
  },
  {
    fileStem: 'solar_array',
    displayName: 'Solar Array',
    itemIds: ['solar_array_kit'],
    aliases: ['Solar Array', 'Solar Array Kit'],
    blueprintIds: ['solar_array_01'],
    source: {
      kind: 'procedural-building',
      preset: 'solar_array',
      yawDeg: 38,
      pitchDeg: 26,
      padding: 1.08,
    },
  },
  {
    fileStem: 'wind_turbine',
    displayName: 'Wind Turbine',
    itemIds: ['wind_turbine_kit'],
    aliases: ['Wind Turbine', 'Wind Turbine Kit'],
    blueprintIds: ['wind_turbine_01'],
    source: {
      kind: 'procedural-building',
      preset: 'wind_turbine',
      yawDeg: 32,
      pitchDeg: 18,
      padding: 1.08,
    },
  },
  {
    fileStem: 'powerpack_kit',
    displayName: 'Powerpack',
    itemIds: ['powerpack_kit'],
    aliases: ['Powerpack', 'Powerpack Kit'],
    blueprintIds: ['powerpack_01'],
    source: { kind: 'procedural-building', preset: 'powerpack', yawDeg: 36, pitchDeg: 22 },
  },
  {
    fileStem: 'floodlight',
    displayName: 'Floodlight',
    itemIds: [],
    aliases: ['Floodlight', 'Streetlight', 'Spotlight'],
    blueprintIds: ['floodlight_01'],
    source: { kind: 'procedural-building', preset: 'floodlight', yawDeg: 56, pitchDeg: 12 },
  },
  {
    fileStem: 'power_pylon',
    displayName: 'Power Pylon',
    itemIds: ['power_pylon_kit'],
    aliases: ['Power Pylon', 'Power Pylon Kit'],
    blueprintIds: ['power_pylon_01'],
    source: {
      kind: 'procedural-building',
      preset: 'power_pylon',
      yawDeg: 36,
      pitchDeg: 20,
      padding: 1.08,
    },
  },
  {
    fileStem: 'water_extractor',
    displayName: 'Water Extractor',
    itemIds: ['water_extractor_kit'],
    aliases: ['Water Extractor', 'Water Extractor Kit'],
    blueprintIds: ['water_extractor_01'],
    source: {
      kind: 'procedural-building',
      preset: 'water_extractor',
      yawDeg: 38,
      pitchDeg: 24,
      padding: 1.08,
    },
  },
  {
    fileStem: 'moss_seeder',
    displayName: 'Moss Seeder',
    itemIds: ['moss_seeder_kit'],
    aliases: ['Moss Seeder', 'Moss Seeder Kit'],
    blueprintIds: ['moss_seeder_01'],
    source: {
      kind: 'procedural-building',
      preset: 'moss_seeder',
      yawDeg: 38,
      pitchDeg: 26,
      padding: 1.08,
    },
  },
  {
    fileStem: 'habitat_dome',
    displayName: 'Habitat Dome',
    itemIds: ['habitat_dome_kit'],
    aliases: ['Habitat Dome', 'Habitat Dome Kit'],
    blueprintIds: ['habitat_dome_01'],
    source: {
      kind: 'procedural-building',
      preset: 'habitat_dome',
      yawDeg: 38,
      pitchDeg: 26,
      padding: 1.06,
    },
  },
  {
    fileStem: 'terrain_pad',
    displayName: 'Terrain Leveler Pad',
    itemIds: ['terrain_pad_kit'],
    aliases: ['Terrain Leveler Pad', 'Terrain Pad'],
    blueprintIds: ['terrain_pad_01'],
    source: {
      kind: 'procedural-building',
      preset: 'terrain_pad',
      yawDeg: 38,
      pitchDeg: 32,
      padding: 1.06,
    },
  },
  {
    fileStem: 'rover_pad',
    displayName: 'Rover Charging Pad',
    itemIds: ['rover_pad_kit'],
    aliases: ['Rover Charging Pad', 'Rover Pad'],
    blueprintIds: ['rover_pad_01'],
    source: {
      kind: 'procedural-building',
      preset: 'rover_pad',
      yawDeg: 38,
      pitchDeg: 28,
      padding: 1.06,
    },
  },
  ...[
    ['industrial_factory', 'Industrial Factory', 'industrial_factory_01'],
    ['residential_tower', 'Residential Tower', 'residential_tower_01'],
    ['mycelium_dome', 'Glasshouse Forest', 'mycelium_dome_01'],
    ['excavator', 'Terr-C Excavator', 'excavator_01'],
    ['hauler', 'Terr-D Dumptruck Rover', 'hauler_01'],
    ['polar_harvester', 'Terr-E Polar Harvester', 'polar_harvester_01'],
  ].map(([preset, displayName, id]) => ({
    fileStem: preset,
    displayName,
    itemIds: [],
    aliases: [displayName],
    blueprintIds: [id],
    source: {
      kind: 'procedural-building' as const,
      preset: preset as ProceduralBuildingPreset,
      yawDeg: preset === 'hauler' ? -79 : 38,
      pitchDeg: 28,
      padding: 1.06,
    },
  })),
];

const iconByItemId = new Map<string, string>();
const iconByAlias = new Map<string, string>();
const iconByBlueprintId = new Map<string, string>();
const displayNameByItemId = new Map<string, string>();

const KIT_DISPLAY_NAME_OVERRIDES: Record<string, string> = {
  replicator_kit: 'Replicator Kit',
  solar_array_kit: 'Solar Array Kit',
  wind_turbine_kit: 'Wind Turbine Kit',
  power_pylon_kit: 'Power Pylon Kit',
  water_extractor_kit: 'Water Extractor Kit',
  moss_seeder_kit: 'Moss Seeder Kit',
  habitat_dome_kit: 'Habitat Dome Kit',
  terrain_pad_kit: 'Terrain Pad Kit',
  rover_pad_kit: 'Rover Pad Kit',
};

function buildIconPath(fileStem: string, extension = 'jpg'): string {
  return `${ITEM_ICON_BASE_PATH}/${fileStem}.${extension}`;
}

for (const spec of ITEM_ICON_SPECS) {
  const path = buildIconPath(spec.fileStem, spec.fileExtension);
  iconByItemId.set(spec.fileStem.toLowerCase(), path);
  for (const id of spec.itemIds) {
    const key = id.toLowerCase();
    iconByItemId.set(key, path);
    displayNameByItemId.set(key, KIT_DISPLAY_NAME_OVERRIDES[key] ?? spec.displayName);
  }
  for (const alias of spec.aliases) {
    iconByAlias.set(alias.trim().toLowerCase(), path);
  }
  if (spec.blueprintIds) {
    for (const blueprintId of spec.blueprintIds) {
      iconByBlueprintId.set(blueprintId.toLowerCase(), path);
    }
  }
}

export function getItemIconById(itemId: string): string {
  if (itemId === 'survey_scout') return ITEM_ICON_BASE_PATH + '/survey_scout.svg';
  if (!itemId) return FALLBACK_ITEM_ICON;
  return iconByItemId.get(itemId.trim().toLowerCase()) ?? FALLBACK_ITEM_ICON;
}

export function getItemIconByName(resourceNameOrId: string): string {
  if (!resourceNameOrId) return FALLBACK_ITEM_ICON;
  const key = resourceNameOrId.trim().toLowerCase();
  return iconByAlias.get(key) ?? iconByItemId.get(key) ?? FALLBACK_ITEM_ICON;
}

export function getBlueprintIcon(blueprintId: string): string {
  if (!blueprintId) return FALLBACK_ITEM_ICON;
  const key = blueprintId.trim().toLowerCase();
  return iconByBlueprintId.get(key) ?? iconByItemId.get(key) ?? FALLBACK_ITEM_ICON;
}

export function getItemDisplayName(itemId: string): string {
  if (!itemId) return '';
  const key = itemId.trim().toLowerCase();
  const known = displayNameByItemId.get(key);
  if (known) return known;
  return itemId
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
