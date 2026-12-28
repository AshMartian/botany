import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { defaultPose } from '@/models/building/FactoryLayout';
import {
  bayCatalog,
  bayForRecipe,
  BELT_COST,
  emptyBays,
  beltError,
  ingredientId,
  type FactoryBelt,
} from './FactoryBays';
import { BELT_KW, BAY_KW } from './FactoryEnergy';
import { borerParts, BORER_RECIPE } from './BorerCrafting';

// Order from raw inputs to final output. Omitting a destination releases the
// output to shared stock. Each inlet consumes from either a belt or shared
// stock, exactly as in advanceProduction.
type Stage = readonly [mount: number, recipe: string, destination?: number];
const plans = {
  wire: [
    [0, 'refine_iron', 3],
    [3, 'craft_wire'],
  ],
  wafer: [
    [0, 'refine_silicon', 3],
    [3, 'craft_silicon_wafer'],
  ],
  ore: [
    [0, 'refine_iron_ore', 3],
    [3, 'craft_wire'],
  ],
  both: [
    [0, 'refine_iron', 3],
    [3, 'craft_wire'],
    [1, 'refine_silicon', 4],
    [4, 'craft_silicon_wafer'],
  ],
  borer: [
    [0, borerParts.cutter_disc.recipe, 1],
    [2, borerParts.crawler_drive.recipe, 1],
    [4, borerParts.guidance_array.recipe, 1],
    [1, BORER_RECIPE],
  ],
} as const satisfies Record<string, readonly Stage[]>;
export type FactoryStarter = keyof typeof plans;
export const starterNames: Record<FactoryStarter, string> = {
  wire: 'Wire · wet regolith',
  wafer: 'Silicon wafers · wet regolith',
  ore: 'Wire from ore',
  both: 'Wire + wafers · wet regolith',
  borer: 'TBM-1 · Tunnel Borer Kit',
};
export function starterLine(id: FactoryStarter, expanded = false) {
  if (!Object.prototype.hasOwnProperty.call(plans, id)) throw Error('Choose a production line.');
  const stages: readonly Stage[] = plans[id];
  const bays = emptyBays(expanded),
    belts: FactoryBelt[] = [];
  const cost: Record<string, number> = {},
    inputs: Record<string, number> = {},
    outputs: Record<string, number> = {};
  let power = 0,
    level = 1;
  const add = (totals: Record<string, number>, parts: Record<string, number>, multiple = 1) => {
    for (const [name, n] of Object.entries(parts))
      totals[name] = (totals[name] ?? 0) + n * multiple;
  };
  // Size each upstream order from the actual recipes on the receiving bays.
  for (const [i, recipeId, to] of [...stages].reverse()) {
    const recipe = CraftingRegistry.getById(recipeId);
    if (!recipe || bays[i]) throw Error('Check the production line layout.');
    const item = recipe.outputItemId;
    let batches = 1;
    if (to !== undefined) {
      const receiver = bays[to];
      const target = CraftingRegistry.getById(receiver?.recipeId ?? '');
      const required =
        target && Object.entries(target.inputs).find(([name]) => ingredientId(name) === item)?.[1];
      if (!receiver || !required) throw Error('Check the receiving recipe.');
      batches = Math.ceil((required * receiver.batches) / recipe.outputQuantity);
      belts.unshift({ from: i, to, item });
      add(cost, BELT_COST);
      power += BELT_KW;
    } else outputs[item] = (outputs[item] ?? 0) + recipe.outputQuantity;
    const kind = bayForRecipe(recipeId);
    bays[i] = {
      kind,
      pose: defaultPose(i),
      recipeId,
      batches,
      progress: 0,
      status: 'Queued',
    };
    add(cost, bayCatalog[kind].cost);
    level = Math.max(recipe.level ?? 1, level);
    power += recipe.batchPowerKw ?? BAY_KW[kind];
  }
  for (const [i, recipeId] of stages) {
    const recipe = CraftingRegistry.getById(recipeId);
    const bay = bays[i];
    if (!bay || !recipe) throw Error('Production recipe unavailable.');
    for (const [name, quantity] of Object.entries(recipe.inputs)) {
      if (!belts.some((b) => b.to === i && b.item === ingredientId(name)))
        add(inputs, { [name]: quantity }, bay.batches);
    }
  }
  for (const [i, belt] of belts.entries()) {
    const error = beltError(bays, belts.slice(0, i), belt.from, belt.to, belt.item);
    if (error) throw Error(error);
  }
  return { bays, belts, cost, inputs, outputs, power, level };
}
