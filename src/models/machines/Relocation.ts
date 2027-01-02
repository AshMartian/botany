import { movedBuildingId, type ConstructionPaymentReceipt } from './ConstructionPayment';
import type { SiteLine } from '../building/SitePlan';
import { liveConveyorContext } from './ConveyorNetwork';
import { explicitConveyor } from '../building/ConveyorGeometry';
import { quoteLine } from '../building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { ProductionState } from './Production';
import { allLines, planningSites, type Worksite } from './Worksite';
import { stopInUse } from './FreightOrders';
import type { Point2 } from './Spatial';

function surveyKey(line: SiteLine) {
  return JSON.stringify([
    line.id,
    line.from,
    line.to,
    line.fromPort,
    line.toPort,
    line.bends.map((p) => [p.x, p.y, p.z]),
    line.sections,
    line.paidSections,
    line.inheritedRise,
    line.surveyLength,
  ]);
}
export function movesExcavatorHome(
  before?: PlacedBuildingData,
  after?: Pick<PlacedBuildingData, 'position' | 'globalPosition'>
) {
  if (before?.blueprintId !== 'excavator_01' || !after) return false;
  const a = before.globalPosition && after.globalPosition ? before.globalPosition : before.position;
  const b = before.globalPosition && after.globalPosition ? after.globalPosition : after.position;
  return Math.hypot(a.x - b.x, a.z - b.z) >= 0.01;
}

export function settleSurveys(state: ProductionState, receipt: ConstructionPaymentReceipt) {
  // Only settle the old order after a durable pose write. A later plan may
  // already have replaced it during recovery. Cuts and deposits belong to the land.
  const site = receipt.quarryPlanId && movedBuildingId(receipt.id);
  const rig = site ? state.units[site] : undefined;
  if (
    rig?.quarryPlan &&
    rig.quarryPlan.id === receipt.quarryPlanId &&
    !rig.terrC &&
    !rig.mine?.lift &&
    !rig.oreDepositId &&
    !rig.borer
  ) {
    delete rig.mine;
    delete rig.quarryPlan;
    if (rig.excavationPlan?.mode === 'quarry') delete rig.excavationPlan;
    delete rig.excavationResourceKey;
    delete rig.excavationWorkState;
    delete rig.excavationWorkKey;
    delete rig.excavationOrderStamp;
    delete rig.excavationScoop;
    delete rig.excavationCursor;
    rig.progress = 0;
    rig.status = 'Terr-C moved · previous dig boundary released';
  }

  if (!receipt.surveys) return;
  for (const line of allLines(state)) {
    const entry = receipt.surveys[line.id];
    if (entry && explicitConveyor(line) && entry.before === surveyKey(line))
      line.surveyLength = entry.length;
  }
}

export interface MoveTarget {
  id: string;
  planned: boolean;
}
export const MOVE_FEE = 1;
// A receipt can contain both construction Regolith and earthworks Regolith.
// Credit construction first. Undelivered fill is replaced by the new quote.
function paidFill(job?: Worksite) {
  if (!job) return 0;
  const base = (job.required.regolith ?? 0) - job.fill;
  return Math.max(0, (job.delivered.regolith ?? 0) - base);
}
export function moveCost(fill: number, job?: Worksite) {
  return { Regolith: MOVE_FEE + Math.max(0, fill - paidFill(job)) };
}
export function moveIssue(
  state: ProductionState,
  placed: PlacedBuildingData[],
  move: MoveTarget,
  origin: Point2,
  point?: Point2 & { y?: number },
  rotation?: PlacedBuildingData['rotation'],
  surveys?: ConstructionPaymentReceipt['surveys']
) {
  const { id, planned } = move;
  const job = state.worksites?.[id];
  const source = planned ? job?.building : placed.find((b) => b.id === id);
  if (!source || job?.sealing || !!job !== planned || state.recovery?.['building:' + id])
    return 'Site changed. Reopen Manage.';
  if (
    stopInUse(state, id) ||
    Object.values(state.units).some(
      (u) =>
        u.service?.padId === id ||
        u.sourceId === id ||
        u.destinationId === id ||
        u.manualRoute?.sourceId === id ||
        u.manualRoute?.destinationId === id ||
        u.maintenanceTarget === id ||
        u.borer?.truckId === id
    )
  )
    return 'Wait for the truck to finish its trip.';
  if (!planned) {
    if (['hauler_01', 'living_dome_01'].includes(source.blueprintId))
      return 'This unit cannot be moved as a structure.';
    if (
      placed.some((b) => b.foundationId === id) ||
      Object.values(state.worksites ?? {}).some((w) => w.building.foundationId === id)
    )
      return 'Move the supported buildings first.';
    const unit = state.units[id];
    if (source.blueprintId === 'excavator_01') {
      if (unit?.terrC) return 'Return Terr-C home before moving its dock.';
      if (unit?.mine?.lift) return 'Empty and remove the mine lift before moving Terr-C.';
    }
    if (
      unit?.oreDepositId ||
      unit?.borer ||
      Object.entries(state.trades ?? {}).some(
        ([pad, order]) =>
          order.escrow &&
          [pad, order.sourceId, order.destinationId, order.shipment?.padId].includes(id)
      )
    )
      return 'Finish the current assignment first.';
    if (state.transitPlans?.some((l) => l.from === id || l.to === id))
      return 'Disconnect transit first.';
  }
  if (!point) return '';
  const lines = allLines(state);
  const attached = lines.filter((l) => l.from === id || l.to === id);
  if (attached.length) {
    const sites = planningSites(state, placed, origin).map((s) =>
      s.id === id
        ? {
            ...s,
            globalPosition: undefined,
            rotation: rotation ?? s.rotation,
            position: { x: point.x, y: point.y ?? s.position.y, z: point.z },
          }
        : s
    );
    for (const line of attached) {
      const quote = quoteLine(line, sites, lines, line.id, liveConveyorContext(state, origin));
      if (quote.issue) return quote.issue;
      if (Object.keys(quote.cost).length) return 'Move closer or extend the connection first.';
      if (surveys && explicitConveyor(line))
        surveys[line.id] = { before: surveyKey(line), length: quote.length };
    }
  }
  return '';
}
export function moveBlueprint(
  state: ProductionState,
  job: Worksite,
  fill: number,
  pose: Pick<PlacedBuildingData, 'position' | 'globalPosition' | 'rotation' | 'foundationId'>
) {
  const base = (job.required.regolith ?? 0) - job.fill;
  const credited = paidFill(job);
  const added = moveCost(fill, job).Regolith - MOVE_FEE;
  job.fill = Math.max(credited, fill);
  if (base + job.fill) job.required.regolith = base + job.fill;
  else delete job.required.regolith;
  if (added) job.delivered.regolith = (job.delivered.regolith ?? 0) + added;
  Object.assign(job.building, pose);
  for (const request of state.buildFreight ?? [])
    if (request.siteId === job.building.id) request.cost = { ...job.required };
}
