import { recoverSoil } from '@/models/machines/RegolithRecovery';
import { batchReady, nextOrderIndex, replicatorBatch } from '@/models/machines/ReplicatorBatch';
import { isRefineryRecipe } from '@/models/building/CraftingRecipe';
import { refiningRecipe, isWetFallback, starterRefinery, type Metal } from '@/models/machines/Refinery';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { bufferCapacity, stockSize, type ProductionUnit } from '@/models/machines/Production';
import {
  BATCH_WEAR,
  cycleSeconds,
  PRODUCTION_CYCLE_SECONDS,
  processorOrders,
  queueStamp,
} from '@/models/machines/ProcessorQueue';
import { conditionFactor, wear } from '@/models/machines/ServiceJobs';

export function duration(seconds: number) {
  const m = Math.floor(seconds / 60),
    s = seconds % 60;
  return m >= 60
    ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
    : m
      ? m + 'm' + (s ? ' ' + s + 's' : '')
      : s + 's';
}

// Forecast only the machine's buffer. Future deliveries and collection are never assumed.
export function describeQueue(
  unit: ProductionUnit | undefined,
  enabled: boolean,
  power: number,
  level: number,
  refinery = false
) {
  const orders = processorOrders(unit);
  const stock = { ...unit?.stock };
  const machine = { condition: unit?.condition };
  const capacity = bufferCapacity('replicator_01');
  const skipBlocked = !refinery && (unit?.skipBlocked ?? (!orders.length || !!unit?.automatic));
  const stopped = !enabled ? 'Standby' : power <= 0 ? 'No power' : '';
  const batches = orders.map((job) => replicatorBatch(job.recipeId, level));
  const remaining = orders.map((job) => ({ ...job }));
  let used = stockSize(stock);
  let residue = unit?.residue;
  // A Refinery reevaluates ore versus wet feed between cycles, never mid-batch.
  const ready = (i: number) => {
    const job = remaining[i];
    if (refinery && !job.progress && isRefineryRecipe(job.recipeId)) {
      const settings = unit?.refinery ?? starterRefinery;
      const goal = batches[i].recipe?.outputItemId as Metal;
      const fixedWet = !unit?.automatic && settings.allowRegolith && isWetFallback(job.recipeId);
      batches[i] = replicatorBatch(fixedWet ? job.recipeId : refiningRecipe(goal, stock, settings.allowRegolith), level);
    }
    return batchReady(batches[i], stock, used);
  };
  const candidates = () => nextOrderIndex(remaining, unit?.queueSlot ?? 0, skipBlocked, ready);
  const active = candidates();
  const canStart = active >= 0 && ready(active);
  const names = batches.map((batch) => batch.recipe);
  const times = orders.map(() => ({ seconds: 0, eta: '' }));
  let total = 0;
  let next = -1;
  function countCycle(index: number) {
    const duration = cycleSeconds(remaining[index].recipeId);
    const seconds = Math.ceil(
      (duration - (remaining[index].progress ?? 0) - 1e-9) /
        ((power > 0 ? Math.min(1, power) : 1) * conditionFactor(machine.condition))
    );
    wear(machine, BATCH_WEAR * (duration / PRODUCTION_CYCLE_SECONDS));
    times[index].seconds += seconds;
    total += seconds;
    remaining[index].progress = 0;
  }

  // Simulate actual runnable cycles only. A lower priority job may create
  // the ingredient or free the slot that lets a higher priority job start.
  for (let i = active; i >= 0 && ready(i); i = candidates()) {
    if (i !== active && next < 0) next = i;
    const batch = batches[i];
    countCycle(i);
    remaining[i].batches--;
    if (!remaining[i].batches && !stopped) times[i].eta = duration(total);
    for (const [id, n] of batch.inputs) stock[id] -= n;
    const recovery = batch.recipe && recoverSoil(batch.recipe.id, residue);
    if (recovery) residue = recovery.residue;
    for (const [id, n] of recovery ? Object.entries(recovery.outputs) : batch.outputs)
      stock[id] = (stock[id] ?? 0) + n;
    used = stockSize(stock);
  }
  let blocked = '';
  const rows = orders.map((job, index) => {
    const { inputs, unavailable, delta } = batches[index];
    const recipe = names[index];
    const left = remaining[index].batches;
    const missing = inputs.flatMap(([id, amount]) => {
      const needed = amount * left - (stock[id] ?? 0);
      return needed > 0 ? [needed + ' ' + getItemDisplayName(id)] : [];
    });
    const excess = used + (delta > 0 ? left : 1) * delta - capacity;
    const issue = !left
      ? ''
      : unavailable ||
        (missing.length
          ? 'Need ' + missing.join(' + ')
          : excess > 0
            ? 'Clear ' + excess + (excess === 1 ? ' buffer slot' : ' buffer slots')
            : '');
    const running = index === active;
    const state = job.paused
      ? 'Paused'
      : stopped ||
        (running
          ? canStart
            ? 'Processing'
            : 'Blocked'
          : times[index].eta
            ? 'Queued'
            : issue
              ? 'Blocked'
              : 'Waiting');
    if (!job.paused) {
      for (let i = 0; i < left; i++) countCycle(index);
      blocked ||= stopped || issue;
    }
    return {
      ...job,
      automatic: !!unit?.automatic && index === 0,
      recipe,
      name: recipe?.name ?? job.recipeId,
      progress: job.progress ?? 0,
      state,
      issue,
      running,
      ...times[index],
    };
  });
  const time = !rows.length
    ? 'Empty'
    : active < 0
      ? 'Paused'
      : (blocked ? 'Work ' : 'ETA ') + duration(total);
  return {
    rows,
    skipBlocked,
    batches: orders.reduce((sum, job) => sum + job.batches, 0),
    stamp: queueStamp(orders),
    time,
    blocked,
    current: rows[active],
    next: rows[next],
  };
}
export type QueueView = ReturnType<typeof describeQueue>;
