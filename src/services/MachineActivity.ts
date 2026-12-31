import { quarryInFrame, quarryWorkKey } from '@/models/terrain/QuarryPlan';
import { batchReady, replicatorBatch } from '@/models/machines/ReplicatorBatch';
import { backhoeHeading, backhoeWorkKey } from '@/models/terrain/BackhoeWorkPlan';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { excavationSitePoint } from './ExcavationRoots';
import { conditionFactor } from '@/models/machines/ServiceJobs';
import {
  bufferCapacity,
  groundDeposit,
  stockSize,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';

/** Work eligibility follows the committed production callback; ore jobs do not use local regolith budgets. */
export function excavatorWorkEligible(
  site: ProductionSite,
  production: ProductionState,
  oreCursorAdvanced = false
): boolean {
  const unit = production.units[site.id];
  if (
    site.blueprintId !== 'excavator_01' ||
    !unit ||
    (unit.goalDrill?.held && unit.drill?.phase !== 'return') ||
    production.recovery?.['building:' + site.id]?.phase === 'reserved' ||
    stockSize(unit.stock) >= bufferCapacity(site.blueprintId)
  )
    return false;
  if (!unit.oreDepositId) {
    const key =
      unit.excavationPlan?.mode === 'tunnel'
        ? `tunnel-v1:${site.id}:${unit.excavationPlan.yaw}:${unit.excavationPlan.pitch}`
        : unit.quarryPlan
          ? quarryWorkKey(
              quarryInFrame(unit.quarryPlan, activeOreFrame()),
              excavationSitePoint(site)
            )
          : backhoeWorkKey(
              site.id,
              excavationSitePoint(site),
              activeOreFrame(),
              backhoeHeading(site.rotation, unit.excavationPlan)
            );
    const sameWorkface = !unit.excavationWorkKey || unit.excavationWorkKey === key;
    return (
      !(
        sameWorkface &&
        (unit.excavationWorkState === 'complete' ||
          unit.excavationWorkState === 'blocked' ||
          /^(Bench complete|Backhoe paused|Tunnel workface complete|Boring paused)/.test(
            unit.status ?? ''
          ))
      ) &&
      ((!!unit.quarryPlan && unit.excavationPlan?.mode !== 'tunnel') ||
        groundDeposit(
          site,
          production.groundSpent,
          production.groundCapacity,
          production.groundAliases
        ).left >= 1)
    );
  }
  const deposit = production.ore?.deposits[unit.oreDepositId];
  const status = unit.status ?? '';
  if (!deposit) return false;
  if (unit.drill) {
    // Returning cargo has already debited the vein, including its last unit.
    if (
      /^(Clear the tracks|Shaft approach|Load the local terrain|Return to the surveyed|Ore workface|No exposed|Travel back|Ore drilling is preparing|Paused)/.test(
        status
      )
    )
      return false;
    return unit.drill.phase === 'return' || deposit.spent < deposit.capacity;
  }
  if (deposit.spent >= deposit.capacity) return false;
  // These are the actual work statuses emitted by advanceProduction/mineOre, not inferred output.
  if (
    /^(Extracting |Boring access|Exposing |Collected |Previously excavated access cleared)/.test(
      status
    )
  )
    return true;
  // A newly committed access stroke is evidence even if an older save has no status text.
  return status === '' && oreCursorAdvanced;
}

/** Read-only work eligibility shared by visual mechanisms, independent of UI text. */
export interface MachineActivitySignal {
  enabled: boolean;
  powerFraction: number;
  canWork: boolean;
  condition?: number;
}
export function machineActivity(signal: MachineActivitySignal) {
  if (!signal.enabled) return { state: 'paused', rate: 0 } as const;
  if (!(signal.powerFraction > 0)) return { state: 'unpowered', rate: 0 } as const;
  if (!signal.canWork) return { state: 'idle', rate: 0 } as const;
  return {
    state: 'active',
    rate: Math.min(1, signal.powerFraction) * conditionFactor(signal.condition),
  } as const;
}
/** Unwrapped radians, at most half a revolution per active second at full output. */
export function advanceMechanismPhase(phase: number, rate: number, seconds: number) {
  return phase + Math.PI * Math.max(0, Math.min(1, rate)) * Math.max(0, Math.min(0.1, seconds));
}

/** The processor's committed work state plus live batch readiness prevents stale completion effects. */
export function processorWorkEligible(
  unit: import('@/models/machines/Production').ProductionUnit | undefined,
  level: number
) {
  return (
    !!unit?.recipeId &&
    unit.batches > 0 &&
    unit.queueSlot !== -1 &&
    unit.status === 'Processing' &&
    batchReady(replicatorBatch(unit.recipeId, level), unit.stock)
  );
}
