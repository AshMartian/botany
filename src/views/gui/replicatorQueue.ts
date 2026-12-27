import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import {
  bufferCapacity,
  recipeInputs,
  stockSize,
  type ProductionUnit,
} from '@/models/machines/Production';
import {
  BATCH_WEAR,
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
  level: number
) {
  const orders = processorOrders(unit);
  const stock = { ...unit?.stock };
  const machine = { condition: unit?.condition };
  const capacity = bufferCapacity('replicator_01');
  const active = orders.findIndex((job) => !job.paused);
  const stopped = !enabled ? 'Standby' : power <= 0 ? 'No power' : '';
  let total = 0;
  let blocked = '';
  const rows = orders.map((job, index) => {
    const recipe = CraftingRegistry.getById(job.recipeId);
    const inputs = recipe ? Object.entries(recipeInputs(job.recipeId)) : [];
    const missing = inputs.flatMap(([id, amount]) => {
      const needed = amount * job.batches - (stock[id] ?? 0);
      return needed > 0 ? [needed + ' ' + getItemDisplayName(id)] : [];
    });
    const consumes = inputs.reduce((sum, [, n]) => sum + n, 0);
    const delta = (recipe?.outputQuantity ?? 0) - consumes;
    const excess = stockSize(stock) + (delta > 0 ? job.batches : 1) * delta - capacity;
    const issue =
      !recipe || recipe.retired
        ? 'Recipe unavailable'
        : recipe.level && recipe.level > level
          ? 'Requires colony level ' + recipe.level
          : missing.length
            ? 'Need ' + missing.join(' + ')
            : excess > 0
              ? 'Clear ' + excess + (excess === 1 ? ' buffer slot' : ' buffer slots')
              : '';
    const progress = job.progress ?? 0;
    const running = index === active;
    const canStart =
      recipe &&
      !recipe.retired &&
      (!recipe.level || recipe.level <= level) &&
      inputs.every(([id, amount]) => (stock[id] ?? 0) >= amount) &&
      stockSize(stock) + delta <= capacity;
    const state = job.paused
      ? 'Paused'
      : stopped ||
        (running ? (canStart ? 'Processing' : 'Blocked') : blocked ? 'Waiting' : 'Queued');
    let seconds = 0;
    if (!job.paused) {
      for (let i = 0; i < job.batches; i++) {
        seconds += Math.ceil(
          (PRODUCTION_CYCLE_SECONDS - (i ? 0 : progress) - 1e-9) /
            ((power > 0 ? Math.min(1, power) : 1) * conditionFactor(machine.condition))
        );
        wear(machine, BATCH_WEAR);
      }
      total += seconds;
      blocked ||= stopped || issue;
      for (const [id, amount] of inputs)
        stock[id] = Math.max(0, (stock[id] ?? 0) - amount * job.batches);
      if (recipe && !recipe.retired)
        stock[recipe.outputItemId] =
          (stock[recipe.outputItemId] ?? 0) + recipe.outputQuantity * job.batches;
    }
    return {
      ...job,
      recipe,
      name: recipe?.name ?? job.recipeId,
      progress,
      state,
      issue,
      running,
      seconds,
      eta: job.paused || blocked ? '' : duration(total),
    };
  });
  const time = !rows.length
    ? 'Empty'
    : active < 0
      ? 'Paused'
      : (blocked ? 'Work ' : 'ETA ') + duration(total);
  return {
    rows,
    batches: orders.reduce((sum, job) => sum + job.batches, 0),
    stamp: queueStamp(orders),
    time,
    blocked,
    current: rows[active],
    next: rows.find((row, i) => !row.paused && i > active),
  };
}
export type QueueView = ReturnType<typeof describeQueue>;
