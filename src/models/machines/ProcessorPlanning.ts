import { isRefineryRecipe } from '../building/CraftingRecipe';
import { constructionSupply } from './ConstructionSupply';
import { MAX_UPCOMING_ORDERS } from './FactoryBays';
import { REFINERY, releaseIdleOrder, isWetFallback } from './Refinery';

// A standing goal isn't a promise to deliver the next item. Only funded,
// running batches and actual finite orders can offset a construction bill.
export function planProcessorOrders(...args: Parameters<typeof constructionSupply>) {
  const [cost, available, state, sites, level, disabled = {}, polar, siteId] = args;
  const units = { ...state.units };
  const loads = new Map<string, number>();
  const processors = sites.filter(
    (s) =>
      [REFINERY, 'replicator_01', 'industrial_factory_01'].includes(s.blueprintId) &&
      s.factoryLayout !== 1 &&
      !units[s.id]?.bays &&
      !disabled[s.id] &&
      state.recovery?.['building:' + s.id]?.phase !== 'reserved'
  );
  for (const { id } of processors) {
    if (units[id]?.automatic) {
      units[id] = { ...units[id] };
      releaseIdleOrder(units[id]);
    }
    loads.set(id, (units[id]?.upcoming?.length ?? 0) + Number(!!units[id]?.batches));
  }
  // The dependency solver handles single-buffer machines identically. Fit
  // its uncommitted jobs to the correct machine family before dispatch.
  const buffers = sites.map((s) =>
    s.blueprintId === REFINERY ? { ...s, blueprintId: 'replicator_01' } : s
  );
  const plan = constructionSupply(
    cost,
    available,
    { ...state, units },
    buffers,
    level,
    disabled,
    polar,
    siteId
  );
  // Never advertise a placeholder buffer as a destination for freight.
  // A ghost site can still reserve its other jobs while a station is missing.
  const unmatched = new Set<(typeof plan.planned)[number]>();
  for (const step of plan.planned) {
    if (step.index >= 0) continue;
    const refining = isRefineryRecipe(step.recipeId);
    const target = processors
      .filter(
        (s) =>
          (s.blueprintId === REFINERY) === refining &&
          !(units[s.id]?.refinery?.allowRegolith === false && isWetFallback(step.recipeId))
      )
      .sort((a, b) => loads.get(a.id)! - loads.get(b.id)!)[0];
    if (!target) {
      unmatched.add(step);
      plan.issues.push(
        refining
          ? isWetFallback(step.recipeId)
            ? 'Build or enable a Refinery. Wet recovery needs Regolith mode on.'
            : 'Build or enable a Refinery.'
          : 'Build or enable a Replicator.'
      );
      continue;
    }
    step.id = target.id;
    const count = loads.get(step.id)! + Math.ceil(step.batches / 100);
    loads.set(step.id, count);
    if (count > MAX_UPCOMING_ORDERS + 1) plan.issues.push('Machine queue full · ' + target.id);
  }
  return {
    ...plan,
    steps: plan.steps.filter((step) => !unmatched.has(step)),
    planned: plan.planned.filter((step) => !unmatched.has(step)),
    canScheduleSite: plan.issues.length === unmatched.size,
  };
}
