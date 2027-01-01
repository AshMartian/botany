import { cycleSeconds } from './ProcessorQueue';
import { validSplit, type Split } from './BranchFlow';
import {
  possibleOutputs,
  CraftingRegistry,
  recipeFitsProcessor,
  type ICraftingRecipe,
} from '@/models/building/CraftingRecipe';

import {
  defaultPose,
  factoryBayCount,
  moduleCount,
  MAX_FLOOR_MODULES,
  type FactoryExpansion,
  placementError,
  type MachinePose,
} from '@/models/building/FactoryLayout';

export const BAY_COUNT = 6;
export const BELT_SECONDS = 4;
export const BELT_COST = { Iron: 1, Wire: 1 };
export const EXPANSION_COST = { Iron: 6, Wire: 3, 'Power Core': 1 };

export interface FactoryBelt {
  /** -1 denotes the shared stock. Nonnegative endpoints identify machine slots. */
  from: number;
  off?: boolean;
  to: number;
  item: string;
  split?: Split;
  merge?: Split;
  // Carry fractional turns across integer loads and save/reload.
  splitCredit?: number;
  mergeCredit?: number;
  delivered?: number;
  cargo?: { quantity: number; progress: number };
}
export type BayKind = NonNullable<ICraftingRecipe['factoryBay']>;
export const MAX_UPCOMING_ORDERS = 32;
export interface SupplyOrder {
  progress?: number;
  paused?: boolean;
  recipeId: string;
  batches: number;
}

export function validUpcoming(
  value: unknown,
  kind?: BayKind,
  index = -1,
  belts: readonly FactoryBelt[] = []
) {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= MAX_UPCOMING_ORDERS &&
      value.every((job) => {
        const recipe = job && CraftingRegistry.getById(job.recipeId);
        return (
          !!recipe &&
          (job.paused === undefined || (!kind && job.paused === true)) &&
          (job.progress === undefined ||
            (!kind &&
              Number.isFinite(job.progress) &&
              job.progress >= 0 &&
              job.progress < cycleSeconds(job.recipeId))) &&
          Number.isInteger(job.batches) &&
          job.batches >= 1 &&
          job.batches <= 100 &&
          (!kind || (bayForRecipe(job.recipeId) === kind && recipeFitsBelts(recipe, index, belts)))
        );
      }))
  );
}

export interface FactoryBay {
  upcoming?: SupplyOrder[];
  kind: BayKind;
  off?: boolean;
  pose?: MachinePose;
  /** Dedicated inlet stock, separate from the shared buffer and belt cargo. */
  received?: Record<string, number>;
  recipeId?: string;
  batches: number;
  progress: number;
  status?: string;
}

export const bayTypes: BayKind[] = ['mill', 'press', 'assembler'];
// Costs use the same resource names as construction and nearby Storage.
// The layout version fixes this schedule for both installation and refunds.
export const bayCatalog: Record<
  BayKind,
  { name: string; cost: Record<string, number>; description: string }
> = {
  mill: {
    name: 'Ore mill',
    cost: { Iron: 2, Wire: 1 },
    description: 'Refine ores, process regolith, melt ice and mix concrete.',
  },
  press: {
    name: 'Component press',
    cost: { Iron: 3, Wire: 2 },
    description: 'Draw wire, cut silicon wafers and form rotor blades.',
  },
  assembler: {
    name: 'Assembly cell',
    cost: { Iron: 3, Wire: 2, 'Silicon Wafer': 1 },
    description: 'Build tools, electronics, power cores and equipment kits.',
  },
};

export function bayForRecipe(entry: string | ICraftingRecipe): BayKind {
  const recipe = typeof entry === 'string' ? CraftingRegistry.getById(entry) : entry;
  if (!recipe) throw Error('Unknown production recipe.');
  if (recipe.factoryBay) return recipe.factoryBay;
  switch (recipe.outputItemId) {
    case 'iron':
    case 'silicon':
    case 'oxygen':
    case 'hydrogen':
    case 'methane':
    case 'water':
    case 'concrete':
      return 'mill';
    case 'wire':
    case 'silicon_wafer':
    case 'cutter_disc':
    case 'rotor_blade':
      return 'press';
    default:
      return 'assembler';
  }
}

export function recipeFitsBay(
  recipe: ICraftingRecipe | undefined,
  kind: BayKind | undefined
): recipe is ICraftingRecipe {
  return (
    !!recipe &&
    recipeFitsProcessor(recipe, 'industrial_factory_01', true) &&
    bayForRecipe(recipe) === kind
  );
}

export function emptyBays(expanded: FactoryExpansion = false): (FactoryBay | null)[] {
  return Array(factoryBayCount(expanded)).fill(null);
}

type Slots = readonly (FactoryBay | null)[];

export function ingredientId(name: string): string {
  const id = name.toLowerCase().replace(/ /g, '_');
  return id === 'photovoltaic_cell' ? 'solar_cell' : id;
}

function inputs(recipe: ICraftingRecipe) {
  return Object.keys(recipe.inputs).map(ingredientId);
}

// The very first order may be set after laying out the belts. Until then,
// require that at least one recipe fits *all* of this machine's connections.
function recipesFor(bay: FactoryBay) {
  if (bay.recipeId) {
    const selected = CraftingRegistry.getById(bay.recipeId);
    return recipeFitsBay(selected, bay.kind) ? [selected] : [];
  }
  return CraftingRegistry.getAllRecipes().filter((r) => recipeFitsBay(r, bay.kind));
}

/** Keep at most one batch at the intake. A larger output travels as
 * one load and waits at the discharge until the consumer makes space. */
export function inletLimit(bay: FactoryBay, item: string) {
  return Math.max(
    0,
    ...recipesFor(bay).map(
      (recipe) =>
        Object.entries(recipe.inputs).find(([name]) => ingredientId(name) === item)?.[1] ?? 0
    )
  );
}

export function beltItems(bays: Slots, from: number, to: number): string[] {
  if (from === to || ![from, to].every((i) => Number.isInteger(i) && (i === -1 || !!bays[i])))
    return [];
  const src = bays[from],
    dst = bays[to];
  const outputs = src ? recipesFor(src).flatMap((r) => Object.keys(possibleOutputs(r))) : null;
  const accepted = dst ? recipesFor(dst).flatMap(inputs) : null;
  return [
    ...new Set(outputs?.filter((id) => !accepted || accepted.includes(id)) ?? accepted ?? []),
  ];
}

export function recipeFitsBelts(
  recipe: ICraftingRecipe,
  index: number,
  belts: readonly FactoryBelt[]
) {
  return belts.every(
    (b) =>
      (b.from !== index || Object.hasOwn(possibleOutputs(recipe), b.item)) &&
      (b.to !== index || inputs(recipe).includes(b.item))
  );
}

export function beltError(
  bays: Slots,
  belts: readonly FactoryBelt[],
  from: number,
  to: number,
  item: string
): string {
  if (!beltItems(bays, from, to).includes(item))
    return 'Choose two different ports and a compatible item.';
  if (belts.some((b) => b.from === from && b.to === to && b.item === item))
    return 'These ports already carry this item.';
  const connected = [...belts, { from, to, item }];
  for (const index of [from, to]) {
    const bay = bays[index];
    if (bay && !validUpcoming(bay.upcoming, bay.kind, index, connected))
      return 'Finish or stop queued recipes before routing this belt.';
    if (bay && !recipesFor(bay).some((r) => recipeFitsBelts(r, index, connected)))
      return 'No recipe uses this combination of belts.';
  }
  return '';
}

function validCargo(bays: Slots, belt: FactoryBelt): boolean {
  if (belt.cargo === undefined) return true;
  const cargo = belt.cargo;
  if (
    !cargo ||
    typeof cargo !== 'object' ||
    Array.isArray(cargo) ||
    !Number.isSafeInteger(cargo.quantity) ||
    cargo.quantity < 1 ||
    !Number.isFinite(cargo.progress) ||
    cargo.progress < 0 ||
    cargo.progress > 1
  )
    return false;
  // Orders may have changed during transit. Validate against every recipe
  // supported by the same hardware, including alternate wafer yields.
  const source = bays[belt.from],
    target = bays[belt.to];
  return CraftingRegistry.getAllRecipes().some((recipe) =>
    source
      ? recipeFitsBay(recipe, source.kind) &&
        (possibleOutputs(recipe)[belt.item] ?? 0) >= cargo.quantity
      : recipeFitsBay(recipe, target?.kind) &&
        Object.entries(recipe.inputs).some(
          ([name, q]) => ingredientId(name) === belt.item && q >= cargo.quantity
        )
  );
}

/** Reject corrupt or future installations instead of silently discarding paid machines. */
export function validBays(
  value: unknown,
  cycle: number,
  expanded: FactoryExpansion = false,
  belts: readonly FactoryBelt[] = []
): boolean {
  if (
    (typeof expanded !== 'boolean' && typeof expanded !== 'number') ||
    !Number.isInteger(moduleCount(expanded)) ||
    moduleCount(expanded) < 0 ||
    moduleCount(expanded) > MAX_FLOOR_MODULES ||
    !Array.isArray(value) ||
    value.length !== factoryBayCount(expanded) ||
    !Array.isArray(belts)
  )
    return false;
  for (const [index, bay] of value.entries()) {
    if (bay === null) continue;
    if (
      !bay ||
      typeof bay !== 'object' ||
      Array.isArray(bay) ||
      !bayTypes.includes(bay.kind) ||
      !validUpcoming(bay.upcoming, bay.kind, index, belts) ||
      (bay.upcoming?.length && !bay.batches) ||
      (bay.off !== undefined && typeof bay.off !== 'boolean') ||
      !Number.isInteger(bay.batches) ||
      bay.batches < 0 ||
      bay.batches > 100 ||
      !Number.isFinite(bay.progress) ||
      bay.progress < 0 ||
      bay.progress >= cycleSeconds(bay.recipeId, cycle) ||
      (bay.batches === 0 && bay.progress !== 0) ||
      (bay.status !== undefined && typeof bay.status !== 'string')
    )
      return false;
    if (bay.recipeId === undefined) {
      if (bay.batches !== 0) return false;
    } else if (!recipeFitsBay(CraftingRegistry.getById(bay.recipeId), bay.kind)) return false;
    if (
      bay.pose !== undefined &&
      (!bay.pose ||
        typeof bay.pose !== 'object' ||
        Array.isArray(bay.pose) ||
        !Number.isFinite(bay.pose.x) ||
        !Number.isFinite(bay.pose.z) ||
        !Number.isInteger(bay.pose.turn) ||
        bay.pose.turn < 0 ||
        bay.pose.turn > 3)
    )
      return false;
  }
  const checked: FactoryBelt[] = [];
  for (const belt of belts) {
    if (
      !belt ||
      typeof belt !== 'object' ||
      Array.isArray(belt) ||
      (belt.off !== undefined && typeof belt.off !== 'boolean') ||
      (belt.split !== undefined && !validSplit(belt.split)) ||
      (belt.merge !== undefined && !validSplit(belt.merge)) ||
      [belt.splitCredit, belt.mergeCredit].some(
        (x) =>
          x !== undefined && (!Number.isFinite(x) || Math.abs(x) > factoryBayCount(expanded) + 1)
      ) ||
      (belt.delivered !== undefined &&
        (!Number.isSafeInteger(belt.delivered) || belt.delivered < 0)) ||
      beltError(value, checked, belt.from, belt.to, belt.item) ||
      !validCargo(value, belt)
    )
      return false;
    checked.push(belt);
  }
  for (let index = 0; index < value.length; index++) {
    const bay = value[index];
    if (!bay) continue;
    if (placementError(value, index, bay.pose ?? defaultPose(index), expanded)) return false;
    if (bay.received === undefined) continue;
    if (!bay.received || typeof bay.received !== 'object' || Array.isArray(bay.received))
      return false;
    for (const [item, count] of Object.entries(bay.received)) {
      if (
        typeof count !== 'number' ||
        !Number.isSafeInteger(count) ||
        count <= 0 ||
        // The original recipe may have been switched for one that uses less.
        count > inletLimit({ ...bay, recipeId: undefined }, item) ||
        !belts.some((b) => b.to === index && b.item === item)
      )
        return false;
    }
  }
  return true;
}
