import { isRefineryRecipe } from '../building/CraftingRecipe';
import { eligibleHauler, startBuildFreight } from './BuildFreight';
import { planProcessorOrders } from './ProcessorPlanning';
import { enqueueSupply } from './ConstructionSupply';
import { materialCounts, storageDistance } from './MaterialAccess';
import { productionItem, type ProductionSite, type ProductionState } from './Production';
import { worldPosition, type Point2 } from './Spatial';
import { queueOf, orderId, outstanding, progressOf } from './Worksite';

// Discover new equipment from the site's apron, including when Terr-A is away.
// Do not restage a pack, re-enable a stopped rover, or repeat existing batches.
export function extendConstructionNetwork(
  state: ProductionState,
  sites: readonly ProductionSite[],
  origin: Point2,
  level: number,
  disabled: Record<string, boolean>,
  useStorage: boolean
) {
  if (!state.buildFreight?.some((d) => d.siteId)) return;
  const equipment = sites.filter(
    (s) =>
      [
        'hauler_01',
        'replicator_01',
        'refinery_01',
        'industrial_factory_01',
        'storage_depot_01',
        'excavator_01',
        'polar_harvester_01',
      ].includes(s.blueprintId) &&
      !disabled[s.id] &&
      state.recovery?.['building:' + s.id]?.phase !== 'reserved'
  );
  for (const order of queueOf(state)) {
    const request = state.buildFreight.find((d) => d.siteId === orderId(order));
    if (!request || progressOf(order).complete) continue;
    const apron =
      'building' in order
        ? order.building
        : (sites.find((s) => s.id === order.line.to) ?? state.worksites?.[order.line.to]?.building);
    if (!apron) continue;
    const center = worldPosition(apron, origin);
    const nearby = equipment.filter(
      (s) =>
        !request.area.includes(s.id) &&
        storageDistance(worldPosition(s, origin), center, origin) <= 80
    );
    if (!nearby.length) continue;
    for (const site of nearby) {
      request.area.push(site.id);
      if (site.blueprintId === 'storage_depot_01' && useStorage) request.stores.push(site.id);
    }
    if (nearby.some((s) => eligibleHauler(state, s, disabled)))
      startBuildFreight(state, nearby, request, disabled);
    if (
      !nearby.some(
        (s) =>
          s.blueprintId === 'refinery_01' ||
          s.blueprintId === 'replicator_01' ||
          s.blueprintId === 'industrial_factory_01'
      )
    )
      continue;
    const local = equipment.filter((s) => request.area.includes(s.id));
    const stock = materialCounts(
      [],
      state,
      local.filter((s) => request.stores.includes(s.id))
    );
    const cost = Object.fromEntries(
      Object.entries(outstanding(order, state)).map(([id, n]) => [productionItem(id).name, n])
    );
    if (!Object.keys(cost).length) continue;
    const plan = planProcessorOrders(
      cost,
      stock,
      state,
      local,
      level,
      disabled,
      {},
      request.siteId
    );
    if (!plan.canScheduleSite) continue;
    // Only the missing production stage may join an existing delivery.
    // A completed batch might still be on a truck or waiting for pickup.
    const scheduled = new Set(request.jobs.map((j) => isRefineryRecipe(j.recipeId)));
    const unclaimed = plan.steps.filter((s) => !scheduled.has(isRefineryRecipe(s.recipeId)));
    const jobs = unclaimed.filter((s) => s.stage === 'planned');
    if (jobs.length) enqueueSupply(state, jobs);
    for (const { id, recipeId } of unclaimed) request.jobs.push({ id, recipeId });
  }
}
