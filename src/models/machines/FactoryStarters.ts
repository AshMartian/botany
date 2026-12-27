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

// Each row describes the two ends of a real belt. Derive batches, costs
// and ingredients from the same catalog used by the individual controls.
const plans = {
  wire: [['refine_iron', 'craft_wire']],
  wafer: [['refine_silicon', 'craft_silicon_wafer']],
  ore: [['refine_iron_ore', 'craft_wire']],
  both: [
    ['refine_iron', 'craft_wire'],
    ['refine_silicon', 'craft_silicon_wafer'],
  ],
} as const;
export type FactoryStarter = keyof typeof plans;
export const starterNames: Record<FactoryStarter, string> = {
  wire: 'Wire · wet regolith',
  wafer: 'Silicon wafers · wet regolith',
  ore: 'Wire from ore',
  both: 'Wire + wafers · wet regolith',
};
export function starterLine(id: FactoryStarter, expanded = false) {
  if (!Object.prototype.hasOwnProperty.call(plans, id)) throw Error('Choose a production line.');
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
  for (const [row, pair] of plans[id].entries()) {
    const [first, second] = pair.map((r) => CraftingRegistry.getById(r));
    if (!first || !second) throw Error('Production recipe unavailable.');
    const item = first.outputItemId;
    const required = Object.entries(second.inputs).find(
      ([name]) => ingredientId(name) === item
    )?.[1];
    if (!required || Object.keys(second.inputs).length !== 1)
      throw Error('Check the press recipe.');
    const batches = Math.ceil(required / first.outputQuantity);
    const from = row,
      to = row + 3;
    for (const [i, r] of [
      [from, first],
      [to, second],
    ] as const) {
      const kind = bayForRecipe(r.id);
      bays[i] = {
        kind,
        pose: defaultPose(i),
        recipeId: r.id,
        batches: i === from ? batches : 1,
        progress: 0,
        status: 'Queued',
      };
      add(cost, bayCatalog[kind].cost);
      level = Math.max(r.level ?? 1, level);
      power += BAY_KW[kind];
    }
    const error = beltError(bays, belts, from, to, item);
    if (error) throw Error(error);
    belts.push({ from, to, item });
    add(cost, BELT_COST);
    power += BELT_KW;
    add(inputs, first.inputs, batches);
    outputs[second.outputItemId] = second.outputQuantity;
  }
  return { bays, belts, cost, inputs, outputs, power, level };
}
