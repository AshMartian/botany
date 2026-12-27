import type { ProductionUnit } from './Production';
import type { SupplyOrder } from './FactoryBays';

export const PRODUCTION_CYCLE_SECONDS = 20;
export const BATCH_WEAR = 100 / 180;
export type QueueEdit =
  | { type: 'move'; to: number }
  | { type: 'batches'; count: number }
  | { type: 'pause' | 'resume' | 'cancel' };

// Keep the running recipe in the existing processor fields for logistics, signals and saves.
// Only a paused prefix can precede it in the player's priority list. -1 means all paused.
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
  const slot = unit.queueSlot;
  if (slot === undefined) return true;
  if (!unit.batches || !unit.recipeId || unit.bays || !Number.isInteger(slot)) return false;
  const rest = unit.upcoming ?? [];
  return slot === -1
    ? rest.every((job) => job.paused)
    : slot > 0 && slot <= rest.length && rest.slice(0, slot).every((job) => job.paused);
}

// Progress ticks are harmless. Changes to membership, priority or remaining counts
// invalidate an in-flight gesture so it cannot act on the next order by mistake.
export function queueStamp(jobs: SupplyOrder[]) {
  return JSON.stringify(jobs.map((job) => [job.recipeId, job.batches, !!job.paused]));
}

export function scheduleOrders(unit: ProductionUnit, jobs: SupplyOrder[]) {
  const slot = jobs.findIndex((job) => !job.paused);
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
  const job = jobs[index];
  if (unit.bays || !Number.isInteger(index) || !job || queueStamp(jobs) !== stamp)
    throw Error('Queue changed. Check the order and try again.');
  const previous = jobs.find((j) => !j.paused);
  switch (edit.type) {
    case 'move':
      if (!Number.isInteger(edit.to) || !jobs[edit.to]) throw Error('Choose a queue position.');
      jobs.splice(index, 1);
      jobs.splice(edit.to, 0, job);
      break;
    case 'batches':
      if (!Number.isInteger(edit.count) || edit.count < 1 || edit.count > 100)
        throw Error('Choose 1–100 batches.');
      jobs[index] = { ...job, batches: edit.count };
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
  const current = jobs.find((j) => !j.paused);
  const status = unit.status;
  scheduleOrders(unit, jobs);
  if (current && current === previous && status) unit.status = status;
}
