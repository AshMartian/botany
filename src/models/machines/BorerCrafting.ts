import type { ICraftingRecipe } from '../building/CraftingRecipe';

export const BORER_LEVEL = 8;
export const BORER_KIT = 'borer_kit';
export const BORER_RECIPE = 'assemble_tunnel_borer';

// The icon registry, inventory, quest journal and factory all refer to these
// same four paid products. The kit deploys at Terr-C, never as a free building.
export const borerParts = {
  cutter_disc: {
    name: 'Cutter Disc',
    recipe: 'forge_cutter_disc',
    order: 'Forge Cutter Disc',
    description: 'A hardened, water-cooled cutting wheel. The TBM-1 head takes eight discs.',
    level: 5,
    power: 16,
    inputs: { Iron: 4, Silicon: 1, Water: 1 },
  },
  crawler_drive: {
    name: 'Crawler Drive',
    recipe: 'build_crawler_drive',
    order: 'Build Crawler Drive',
    description: 'A sealed traction motor and reduction gear. The TBM-1 uses one per track.',
    level: 6,
    power: 20,
    inputs: { Iron: 6, 'Power Core': 2, Wire: 4 },
  },
  guidance_array: {
    name: 'Guidance Array',
    recipe: 'calibrate_guidance_array',
    order: 'Calibrate Guidance Array',
    description: 'Inertial sensors keep the cutting head on course below the surface.',
    level: 7,
    power: 18,
    inputs: { 'Silicon Wafer': 6, 'Power Core': 2, Wire: 2 },
  },
  [BORER_KIT]: {
    name: 'Tunnel Borer Kit',
    recipe: BORER_RECIPE,
    order: 'Assemble Tunnel Borer Kit',
    description: 'A complete TBM-1. Collect it into your pack and install it at a powered Terr-C.',
    level: BORER_LEVEL,
    power: 24,
    inputs: {
      'Cutter Disc': 8,
      'Crawler Drive': 2,
      'Guidance Array': 1,
      Iron: 6,
      'Maintenance Kit': 2,
    },
  },
} as const;

export type BorerPartId = keyof typeof borerParts;
export const borerPartIds = Object.keys(borerParts) as BorerPartId[];
export const borerRecipes = borerPartIds.map((id): ICraftingRecipe => {
  const part = borerParts[id];
  return {
    id: part.recipe,
    name: part.order,
    description: part.description,
    category: 'terrain',
    tier: 3,
    level: part.level,
    requiresBuildingId: 'industrial_factory_01',
    poweredOnly: true,
    requiresFactory: true,
    batchPowerKw: part.power,
    inputs: part.inputs,
    outputItemId: id,
    outputQuantity: 1,
    tags: ['Mining', 'TBM-1', id === BORER_KIT ? 'Kit' : 'Component'],
  };
});
