import type { ProductionUnit, ProductionState } from './Production';
import { ROVER_DRIVE } from './GroundNavigation';

export interface FreightRoute {
  sourceId: string;
  destinationId: string;
  itemId: string;
}
export interface FreightOrder extends Partial<FreightRoute> {
  autopilot?: boolean;
  /** Return from the bore and finish any committed delivery before releasing. */
  boreRecall?: true;
  buildHaul?: true;
  /** An idle truck temporarily assigned to goal supplies only. */
  goalHaul?: true;
  /** The player explicitly parked this truck. Do not borrow it for a goal. */
  goalOptOut?: true;
  manualRoute?: FreightRoute;
  stopAfterDelivery?: boolean;
  dispatchQuantity?: number;
  dispatchReason?: string;
  /** Temporarily skip a job if either loading dock has no drivable approach. */
  blockedJobs?: { key: string; reason: string; ticks: number }[];
}

export function activeFreight(unit: FreightOrder): FreightRoute | undefined {
  const { sourceId, destinationId, itemId } = unit;
  return sourceId && destinationId && itemId ? { sourceId, destinationId, itemId } : undefined;
}

export function assignFreight(unit: ProductionUnit, route?: FreightRoute) {
  const { motion } = unit;
  if (motion && !unit.service && unit.sourceId !== route?.sourceId) {
    motion.phase = 'to-source';
    motion.waypoint = 0;
    motion.path = [];
    motion.dockSeconds = ROVER_DRIVE.dockSeconds;
  }
  delete unit.sourceId;
  delete unit.destinationId;
  delete unit.itemId;
  delete unit.dispatchQuantity;
  delete unit.dispatchReason;
  if (route) {
    unit.sourceId = route.sourceId;
    unit.destinationId = route.destinationId;
    unit.itemId = route.itemId;
  }
}

export function onFreightRoad(unit?: ProductionUnit) {
  const m = unit?.motion;
  return !!(m?.bore || (!unit?.service && m?.path[m.waypoint]?.lane));
}

export function stopInUse(state: ProductionState, id: string) {
  if (state.units[id]?.motion?.bore) return true;
  return Object.values(state.units).some(
    (u) => (u.sourceId === id || u.destinationId === id) && (u.cargo || onFreightRoad(u))
  );
}

function assertEditable(unit: ProductionUnit) {
  if (unit.motion?.bore) throw new Error('Wait for Terr-D to return to the tunnel entrance.');
  if (unit.cargo) throw new Error('Deliver the current cargo before changing this route.');
  if (onFreightRoad(unit))
    throw new Error('Wait for the truck to exit the road before changing its route.');
}

export function setManualFreight(unit: ProductionUnit, route?: FreightRoute) {
  assertEditable(unit);
  assignFreight(unit, route);
  delete unit.autopilot;
  delete unit.buildHaul;
  delete unit.goalHaul;
  delete unit.manualRoute;
  delete unit.stopAfterDelivery;
  delete unit.blockedJobs;
  if (!unit.service)
    unit.status = route ? 'Manual route ready' : 'Select pickup, delivery and resource';
}

export function switchAutopilot(unit: ProductionUnit, enabled: boolean): string {
  if (!enabled && unit.autopilot && unit.cargo) {
    unit.stopAfterDelivery = true;
    return 'Autopilot will switch off after delivery.';
  }
  if (enabled && unit.autopilot) {
    delete unit.buildHaul;
    delete unit.goalHaul;
    delete unit.stopAfterDelivery;
    return 'Autopilot will continue after delivery.';
  }
  if (!enabled && !unit.autopilot) return 'Autopilot off.';
  if (!enabled) {
    setManualFreight(unit, unit.manualRoute);
    return unit.sourceId ? 'Manual route restored.' : 'Autopilot off. Truck parked.';
  }
  assertEditable(unit);
  unit.manualRoute = activeFreight(unit);
  assignFreight(unit);
  unit.autopilot = true;
  unit.dispatchReason = 'Autopilot · checking orders';
  if (!unit.service) unit.status = unit.dispatchReason;
  return 'Autopilot on. Looking for orders with missing ingredients.';
}

export function finishAutoDelivery(unit: ProductionUnit) {
  if (!unit.autopilot || unit.cargo) return;
  if (unit.stopAfterDelivery) {
    setManualFreight(unit, unit.manualRoute);
    return;
  }
  assignFreight(unit);
  unit.dispatchReason = 'Autopilot · checking orders';
  if (!unit.service) unit.status = unit.dispatchReason;
}

export function validFreightOrder(unit: FreightOrder, items: string[]) {
  const manual = unit.manualRoute;
  const waits = unit.blockedJobs;
  return (
    (unit.goalOptOut === undefined || unit.goalOptOut === true) &&
    (unit.goalHaul === undefined ||
      (unit.goalHaul === true && unit.autopilot === true && !unit.buildHaul)) &&
    (unit.buildHaul === undefined || (unit.buildHaul === true && unit.autopilot === true)) &&
    (unit.autopilot === undefined || typeof unit.autopilot === 'boolean') &&
    (unit.stopAfterDelivery === undefined ||
      (unit.autopilot && typeof unit.stopAfterDelivery === 'boolean')) &&
    (unit.dispatchQuantity === undefined ||
      (Number.isInteger(unit.dispatchQuantity) &&
        unit.dispatchQuantity > 0 &&
        unit.dispatchQuantity <= ROVER_DRIVE.loadSize)) &&
    (unit.dispatchReason === undefined || typeof unit.dispatchReason === 'string') &&
    (manual === undefined ||
      (unit.autopilot &&
        manual &&
        typeof manual.sourceId === 'string' &&
        typeof manual.destinationId === 'string' &&
        manual.sourceId !== manual.destinationId &&
        items.includes(manual.itemId))) &&
    (waits === undefined ||
      (Array.isArray(waits) &&
        waits.length <= 15 &&
        waits.every(
          (wait) =>
            wait &&
            typeof wait.key === 'string' &&
            typeof wait.reason === 'string' &&
            Number.isInteger(wait.ticks) &&
            wait.ticks > 0 &&
            wait.ticks <= 15
        )))
  );
}
