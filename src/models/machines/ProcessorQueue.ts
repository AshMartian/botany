import type { ProductionUnit } from './Production';
import type { SupplyOrder } from './FactoryBays';
import { batchReady, nextOrderIndex, replicatorBatch } from './ReplicatorBatch';

export const PRODUCTION_CYCLE_SECONDS = 20;
// A lithium order processes three standard wet loads. Equal throughput
// prevents switching the target to bypass the iron and silicon cycle.
export function cycleSeconds(recipeId?: string, base = PRODUCTION_CYCLE_SECONDS) {
  return recipeId === 'recover_lithium' ? 3 * base : base;
}
export const BATCH_WEAR = 100 / 180;
export type QueueEdit =
  | { type: 'skipBlocked'; enabled: boolean }
  | { type: 'move'; to: number }
  | { type: 'batches'; count: number }
  | { type: 'pause' | 'resume' | 'cancel' };

// Keep the running recipe in the existing processor fields for logistics, signals and saves.
// queueSlot records its position in the original list even when earlier jobs are
// waiting on stock. -1 means all paused.
export function processorOrders(unit?: ProductionUnit): SupplyOrder[] {
  if (!unit?.recipeId || !unit.batches) return [];
  const jobs = [...(unit.upcoming ?? [])];
  jobs.splice(Math.max(0, unit.queueSlot ?? 0), 0, {
    recipeId: unit.recipeId,
    batches: unit.batches,
    ...(unit.progress ? { progress: unit.progress } : {}),
    ...(unit.queueSlot === -1 ? { paused: true } : {}),
  });
  return jobs;
}

export function validQueueSlot(unit: ProductionUnit) {
  if (unit.skipBlocked !== undefined && typeof unit.skipBlocked !== 'boolean') return false;
  const slot = unit.queueSlot;
  if (slot === undefined) return true;
  if (!unit.batches || !unit.recipeId || unit.bays || !Number.isInteger(slot)) return false;
  const rest = unit.upcoming ?? [];
  return slot === -1
    ? rest.every((job) => job.paused)
    : slot > 0 &&
        slot <= rest.length &&
        (unit.skipBlocked !== undefined || rest.slice(0, slot).every((job) => job.paused));
}

// Progress ticks are harmless. Changes to membership, priority or remaining counts
// invalidate an in-flight gesture so it cannot act on the next order by mistake.
export function queueStamp(jobs: SupplyOrder[]) {
  return JSON.stringify(jobs.map((job) => [job.recipeId, job.batches, !!job.paused]));
}

export function selectReadyOrder(unit: ProductionUnit, level: number) {
  if (!unit.upcoming?.length || unit.progress || unit.automatic || unit.queueSlot === -1) return;
  if (!unit.skipBlocked && !unit.queueSlot) return;
  const jobs = processorOrders(unit);
  const current = unit.queueSlot ?? 0;
  const slot = nextOrderIndex(jobs, current, !!unit.skipBlocked, (i) =>
    batchReady(replicatorBatch(jobs[i].recipeId, level), unit.stock)
  );
  if (slot !== current) scheduleOrders(unit, jobs, slot);
}

export function scheduleOrders(
  unit: ProductionUnit,
  jobs: SupplyOrder[],
  slot = jobs.findIndex((job) => !job.paused)
) {
  const running = Math.max(0, slot);
  const job = jobs[running];
  delete unit.queueSlot;
  delete unit.upcoming;
  unit.batches = job?.batches ?? 0;
  unit.progress = job?.progress ?? 0;
  if (!job) {
    unit.status = 'Select recipe and batches';
    return;
  }
  unit.recipeId = job.recipeId;
  if (slot !== 0) unit.queueSlot = slot;
  if (jobs.length > 1) unit.upcoming = jobs.filter((_, i) => i !== running);
  unit.status = slot === -1 ? 'Orders paused' : 'Queued';
}

export function editProcessorOrder(
  unit: ProductionUnit,
  stamp: string,
  index: number,
  edit: QueueEdit
) {
  const jobs = processorOrders(unit);
  if (edit.type === 'skipBlocked') {
    if (unit.bays || typeof edit.enabled !== 'boolean' || stamp !== queueStamp(jobs))
      throw Error('Check the queue and try again.');
    unit.skipBlocked = edit.enabled;
    return;
  }
  const job = jobs[index];
  if (unit.bays || !Number.isInteger(index) || !job || queueStamp(jobs) !== stamp)
    throw Error('Queue changed. Check the order and try again.');
  if (unit.automatic && (index === 0 || (edit.type === 'move' && edit.to === 0)))
    throw Error('Change automatic production in Orders. An active batch finishes first.');
  const previous = jobs[unit.queueSlot ?? 0];
  switch (edit.type) {
    case 'move':
      if (!Number.isInteger(edit.to) || !jobs[edit.to]) throw Error('Choose a queue position.');
      jobs.splice(index, 1);
      jobs.splice(edit.to, 0, job);
      break;
    case 'batches':
      if (!Number.isInteger(edit.count) || edit.count < 1 || edit.count > 100)
        throw Error('Choose 1–100 batches.');
      job.batches = edit.count;
      break;
    case 'pause':
      jobs[index] = { ...job, paused: true };
      break;
    case 'resume':
      jobs[index] = { ...job };
      delete jobs[index].paused;
      break;
    case 'cancel':
      jobs.splice(index, 1);
      break;
    default:
      throw Error('Unknown queue action.');
  }
  // An unrelated edit must not interrupt a lower-priority batch in progress.
  // Explicit reordering still suspends progress, as in strict mode.
  const current =
    unit.skipBlocked !== undefined &&
    previous?.progress &&
    edit.type !== 'move' &&
    jobs.includes(previous)
      ? previous
      : jobs.find((j) => !j.paused);
  const status = unit.status;
  scheduleOrders(unit, jobs, current ? jobs.indexOf(current) : -1);
  if (current && current === previous && status) unit.status = status;
}
