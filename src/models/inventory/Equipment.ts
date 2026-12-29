import type { BuildResourceCost } from '../building/BuildObject';

export type EquipmentSlot = 'hand' | 'back' | 'armor';
interface EquipmentSpec {
  name: string;
  slot: EquipmentSlot;
  level: number;
  description: string;
  inputs: BuildResourceCost;
}

// Stable IDs are shared by saves, recipes, hotbar actions and shell fittings.
// Only the equipped flag is stored on a wearable. Stats always come from here.
export const equipment = {
  scanner: {
    name: 'Portable Scanner', slot: 'hand', level: 1,
    inputs: {Iron: 2, Wire: 1, Regolith: 2},
    description: 'Equip to survey nearby ground or aim a directional scan. R changes mode. Eight charges. Recharge at a powered Replicator or Service Depot.',
  },
  survey_controller: {
    name: 'Survey Controller', slot: 'hand', level: 2,
    inputs: {Iron: 3, Wire: 2, Silicon: 1},
    description: 'Aim at terrain and press F to launch one owned Survey Scout. Recall and recharge scouts from its field panel.',
  },
  pickaxe: {
    name: 'Pickaxe',
    slot: 'hand',
    level: 1,
    inputs: { Iron: 2, Regolith: 2 },
    description: 'A sturdy pickaxe. Mine up to 2 Iron or Aluminium per strike at fixed surface deposits with F.',
  },
  auger: {
    name: 'Field Auger',
    slot: 'hand',
    level: 3,
    inputs: { Iron: 4, Silicon: 2, Wire: 2 },
    description:
      'Select on the hotbar and press F to bore into ground, walls or ceilings. Adjust the radius below the minimap. Protect roots and foundations.',
  },
  shovel: {
    name: 'Survey Shovel',
    slot: 'hand',
    level: 1,
    inputs: { Iron: 2 },
    description:
      'Hand-craft from loose Iron before deploying Terr-B. Choose Dig, Raise, Flatten or Smooth with R. Hold F to work. Raise spends 1 regolith. Flatten uses spare soil first.',
  },
  nutrient_can: {
    name: 'Nutrient Can',
    slot: 'hand',
    level: 2,
    inputs: { Iron: 2, Wire: 1, Water: 1 },
    description:
      'Open a powered Moss Seeder with this in hand. Spend 1 water to feed up to 1 L directly to the bed.',
  },
  impact_armor: {
    name: 'Impact Armor',
    slot: 'armor',
    level: 2,
    inputs: { Iron: 4, 'Rotor Blade': 1, Wire: 2 },
    description: 'Shock absorbers shorten landing and roll recovery by 25%.',
  },
  jetpack: {
    name: 'Jetpack I',
    slot: 'back',
    level: 2,
    inputs: { 'Power Core': 1, Wire: 2, Iron: 3 },
    description:
      'Boost jumps by 15%. Hold jump to hover for up to 2 seconds. Recharges from the atmosphere on land.',
  },
  glide_wings: {
    name: 'Glide Wings',
    slot: 'back',
    level: 3,
    inputs: { 'Rotor Blade': 3, 'Silicon Wafer': 2, Wire: 2 },
    description: 'Deploy automatically on descent. Steer to glide at up to 3 m/s sink speed.',
  },
  jetpack_mk2: {
    name: 'Jetpack II',
    slot: 'back',
    level: 4,
    inputs: { 'Power Core': 2, 'Photovoltaic Cell': 2, Iron: 4 },
    description:
      'Boost jumps by 30%. Hold jump to hover for up to 4 seconds. Recharges from the atmosphere on land.',
  },
} as const satisfies Record<string, EquipmentSpec>;

export type EquipmentId = keyof typeof equipment;
export const gearIds = Object.keys(equipment) as EquipmentId[];
export function gearId(id?: string): EquipmentId | undefined {
  return id && Object.prototype.hasOwnProperty.call(equipment, id)
    ? (id as EquipmentId)
    : undefined;
}

export function jets(id?: string) {
  if (id === 'jetpack') return { boost: 1.15, seconds: 2 };
  if (id === 'jetpack_mk2') return { boost: 1.3, seconds: 4 };
}
