import type { BuildResourceCost } from './BuildObject';
import type { FloorPlan } from './FloorPlan';
import { firstInterior, furniture, furnishingCosts, type Item, type Furnishing } from './InteriorLayout';

// A recipe produces one installed fixture. All ingredients use the same
// inventory names as structural payments and programmable processors.
export const fabRecipes: Record<Furnishing, BuildResourceCost> = {
  seat: { Iron: 1, Regolith: 1 },
  sofa: { Iron: 2, Regolith: 3, Wire: 1 },
  bunk: { Iron: 3, Regolith: 2, Wire: 1 },
  locker: { Iron: 2, Wire: 1 },
  bench: { Iron: 2, Wire: 2, 'Silicon Wafer': 1 },
  table: { Iron: 1, Regolith: 2 },
  pot: { Regolith: 2, Water: 1 },
  grow: { Iron: 2, Wire: 1, Water: 2, 'Silicon Wafer': 1 },
  lamp: { Iron: 1, Wire: 1, Silicon: 1 },
  footstool: { Regolith: 2, Wire: 1 },
  shelf: { Iron: 2, Regolith: 1 },
  screen: { Iron: 1, Wire: 2, 'Silicon Wafer': 2 },
  sink: { Iron: 2, Wire: 1, Water: 1 },
  stove: { Iron: 2, Wire: 2, 'Power Core': 1 },
};
export type FabPricing = 'basic' | 'components';

/** The choice affects new pieces only; already-owned pieces remain reusable. */
export function fabCosts(mode?: FabPricing): Record<Furnishing, BuildResourceCost> {
  if (mode === undefined || mode === 'basic') return fabRecipes;
  if (mode === 'components') return furnishingCosts;
  throw Error('Unknown furniture pricing mode.');
}

export function fabLabel(kind: Furnishing, mode?: FabPricing) {
  return [
    furniture[kind].label,
    ...Object.entries(fabCosts(mode)[kind]).map(([k, q]) => q + ' ' + k),
  ].join(' · ');
}

export type FabCounts = Partial<Record<Furnishing, number>>;
type Contents = { floorPlan?: FloorPlan; domeFurniture?: Item[]; fabInventory?: FabCounts; fabPricing?: FabPricing };
const kinds = Object.keys(furniture) as Furnishing[];
export function installedFabs(site: Contents) {
  const counts: FabCounts = {};
  const add = (items: Item[]) => {
    for (const { kind } of items) counts[kind] = (counts[kind] ?? 0) + 1;
  };
  if (site.floorPlan) {
    const { floors, interiors } = site.floorPlan;
    floors.forEach((f, level) => add((interiors?.[level] ?? firstInterior(f)).items));
  } else add(site.domeFurniture ?? []);
  return counts;
}

// The installed layout is the initial inventory on old saves. A removed
// chair stays at the building. It never creates stackable inventory or stock.
function owned(site: Contents, installed: FabCounts) {
  const counts = { ...installed };
  for (const k of kinds) {
    const value = site.fabInventory?.[k] ?? 0;
    if (Number.isSafeInteger(value) && value > (counts[k] ?? 0)) counts[k] = value;
  }
  return counts;
}
export function fabSpare(site: Contents, kind: Furnishing) {
  const installed = installedFabs(site);
  return (owned(site, installed)[kind] ?? 0) - (installed[kind] ?? 0);
}
export function fabQuote(site: Contents, next: Contents) {
  const inventory = owned(site, installedFabs(site));
  const wanted = installedFabs(next),
    costs = fabCosts(site.fabPricing),
    cost: BuildResourceCost = {};
  for (const kind of kinds) {
    const extra = (wanted[kind] ?? 0) - (inventory[kind] ?? 0);
    if (extra <= 0) continue;
    inventory[kind] = wanted[kind];
    for (const [name, n] of Object.entries(costs[kind]))
      cost[name] = (cost[name] ?? 0) + extra * n;
  }
  return { inventory, cost };
}
