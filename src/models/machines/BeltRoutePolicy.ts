import { servesMeals } from './PlanetIndustry';
import { beltSourceAvailable } from './BeltSource';
import type { GoalRoute } from './GoalRoutes';
import { goalBeltAllows, goalIncoming, goalInputs, goalReserve, storageGoal } from './GoalFreight';
import { storageBalance } from './StorageGoals';
import { buildInput, buildReserve, buildBelt } from './BuildFreight';
import type { LineDraft, SiteLine } from '@/models/building/SitePlan';
import type { ProductionSite, ProductionState } from './Production';
import { automationCapability } from './MachineAutomation';

/** Reject only new routes whose immutable output catalog cannot ever feed the receiver. */
export function newAutoBeltIssue(line: LineDraft, sites: readonly ProductionSite[]): string | undefined {
  if (line.kind !== 'belt' || !line.auto) return;
  const source = sites.find((site) => site.id === line.from);
  const destination = sites.find((site) => site.id === line.to);
  if (!source || !destination) return;
  const producer = automationCapability(source.blueprintId);
  const outputs = producer.outputs();
  if (producer.fixedOutputs && outputs?.length && !outputs.some((item) => automationCapability(destination.blueprintId).accepts(item)))
    return 'No source output is accepted here. Choose a compatible receiver or select manual cargo.';
}

// Recheck at settlement, since two runs can feed the same last slot.
export function beltLimits(
  state: ProductionState,
  line: SiteLine,
  goals: GoalRoute[],
  sourceSite?: ProductionSite
) {
  const d = state.buildFreight?.find((request) => buildBelt(request, line));
  const { from, to, item } = line;
  const source = state.units[from];
  // Never release a resident's meal through a filtered line or a junction.
  if (servesMeals(sourceSite?.blueprintId) && item !== 'spoiled_food')
    return { keep: line.reserve, supplied: true };
  if (line.kind === 'belt' && !goalBeltAllows(state, line, item))
    return { keep: line.reserve, supplied: true };
  const local =
    d || source?.goal?.remaining || source?.goal?.storage || source?.supplyFor || source?.automatic
      ? Math.max(buildReserve(source, item), goalInputs(source, item))
      : 0;
  const inputReserve =
    line.auto && sourceSite
      ? Math.max(0, (source?.stock[item] ?? 0) - beltSourceAvailable(sourceSite, source, item))
      : 0;
  let supplied =
    !!d &&
    buildInput(d, to, item) &&
    (state.units[to]?.stock[item] ?? 0) >= buildReserve(state.units[to], item);
  if (goals.length && line.kind === 'belt') {
    const matching = goals.filter((r) => r.to === to && r.item === item);
    const assigned = matching.filter((r) => r.from === from);
    if (assigned.length) {
      const storage = storageGoal(source, item);
      const balance = storage && storageBalance(state, storage, item);
      const incoming = balance?.incoming ?? goalIncoming(state, to, item);
      supplied ||=
        balance?.needed === 0 || incoming >= assigned.reduce((sum, r) => sum + r.amount, 0);
    } else {
      // A mixed belt mustn't fill the hopper with unrelated output while
      // waiting for an ingredient. Keep explicit unrelated runs independent.
      if (matching.length || (line.auto && goals.some((r) => r.from === from && r.to === to)))
        supplied = true;
      return {
        keep: Math.max(
          line.reserve,
          Math.max(local, inputReserve) + goalReserve(goals, from, item, state)
        ),
        supplied,
      };
    }
  }
  return { keep: Math.max(line.reserve, local), supplied };
}
