import { CraftingRegistry, possibleOutputs } from '@/models/building/CraftingRecipe';
import { beltKey } from './FactoryEnergy';
import type { FactoryBay, FactoryBelt } from './FactoryBays';

/** Trace upstream from each delivered product. A visited set keeps recycle loops finite. */
export function factoryStreams(
  bays: readonly (FactoryBay | null)[],
  belts: readonly FactoryBelt[]
) {
  const groups = new Map<string, { item: string; steps: Set<number>; routes: Set<string> }>();
  const configured = bays.flatMap((bay, i) => (bay ? [i] : []));
  const terminals = configured.filter(
    (i) =>
      !belts.some((b) => b.from === i && b.to >= 0) ||
      belts.some((b) => b.from === i && b.to === -1)
  );
  const covered = new Set<number>();
  function add(index: number) {
    const bay = bays[index];
    if (!bay) return;
    const recipe = bay.recipeId && CraftingRegistry.getById(bay.recipeId);
    const outputs = recipe ? Object.keys(possibleOutputs(recipe)) : [];
    for (const item of outputs.length ? outputs : ['unassigned']) {
      const group = groups.get(item) ?? {
        item,
        steps: new Set<number>(),
        routes: new Set<string>(),
      };
      const visit = (i: number) => {
        if (group.steps.has(i)) return;
        group.steps.add(i);
        covered.add(i);
        for (const belt of belts.filter((b) => b.to === i)) {
          group.routes.add(beltKey(belt));
          if (belt.from >= 0 && bays[belt.from]) visit(belt.from);
        }
      };
      visit(index);
      belts
        .filter((b) => b.from === index && b.to === -1)
        .forEach((b) => group.routes.add(beltKey(b)));
      groups.set(item, group);
    }
  }
  terminals.forEach(add);
  configured.filter((i) => !covered.has(i)).forEach(add);
  return [...groups.values()].map((group) => {
    const steps: number[] = [];
    const seen = new Set<number>();
    function visit(i: number) {
      if (seen.has(i)) return;
      seen.add(i);
      for (const belt of belts.filter((b) => b.to === i))
        if (group.steps.has(belt.from)) visit(belt.from);
      steps.push(i);
    }
    // Keep parallel producers in bay order, with upstream work before its consumers.
    [...group.steps].sort((a, b) => a - b).forEach(visit);
    return { item: group.item, steps, routes: belts.filter((b) => group.routes.has(beltKey(b))) };
  });
}
