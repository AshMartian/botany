import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { isWetFallback } from '@/models/machines/Refinery';
import { automaticRecipes } from '@/models/QuestProgress';
import type { WorldPoint } from '@/models/machines/Spatial';
import {
  productionItem,
  recipeInputs,
} from '@/models/machines/Production';
import { useMaterialStore } from './materialStore';
import { useBuildingStore } from './buildingStore';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';
import type { QuestObjective } from './questStore';

export function questOrders(veins: Partial<Record<string, WorldPoint>>) {
  const sites = useBuildingStore().placedBuildings,
    machines = useMachineStore();
  const { units, completed } = useProductionStore().data;
  function done(goal: string) {
    const ids = automaticRecipes[goal] ?? [];
    return goal === 'ore-refining'
      ? ids.every((id) => completed[id] > 0)
      : ids.some((id) => completed[id] > 0);
  }
  // Automatic orders need inputs in the machine or the pack. Construction
  // storage is not a direct feed, and changing a draft must never start work.
  const pack =
    sites.some((s) => s.blueprintId === 'replicator_01' || s.blueprintId === 'refinery_01') &&
    !Object.keys(automaticRecipes).every(done)
      ? useMaterialStore().accessSnapshot()
      : undefined;
  function orderTarget(goal: string): Partial<QuestObjective> {
    const refining = goal === 'processing' || goal === 'ore-refining';
    const station = refining ? 'Refinery' : 'Replicator';
    const processors = sites.filter(
      (s) => s.blueprintId === (refining ? 'refinery_01' : 'replicator_01')
    );
    if (!processors.length) return {};
    const enabled = processors.filter((site) => machines.isMachineEnabled(site.id));
    const idle = enabled.filter(
      ({ id }) => !units[id]?.batches || (units[id].automatic && !units[id].progress)
    );
    if (!pack || done(goal))
      return { inspectId: enabled[0]?.id ?? processors[0].id, section: 'production-panel' };
    if (!enabled.length)
      return {
        inspectId: processors[0].id,
        section: 'widget-status-banner',
        cue: 'enable',
        detail: 'Resume the ' + station + ' in Manage before starting an order.',
      };
    const choices = (automaticRecipes[goal] ?? []).filter(
      (id) => goal !== 'ore-refining' || !completed[id]
    );
    const running = enabled.find(
      ({ id }) =>
        units[id]?.batches &&
        (!units[id].automatic || units[id].progress > 0) &&
        choices.includes(units[id].recipeId ?? '')
    );
    // Prefer an existing order, then an idle machine that is ready or needs
    // only a pack transfer. Consider storage only after checking both.
    const candidates = (running ? [running] : idle.length ? idle : [enabled[0]]).flatMap((site) =>
      choices
        .filter((recipe) => {
          if (running) return recipe === units[site.id].recipeId;
          // Respect the player's decision to preserve water.
          return (
            units[site.id]?.refinery?.allowRegolith !== false || !isWetFallback(recipe)
          );
        })
        .map((recipe) => {
          const inputs = Object.entries(recipeInputs(recipe)).map(([item, n]) => ({
            item,
            load: Math.max(0, n - (units[site.id]?.stock[item] ?? 0)),
          }));
          const rank = inputs.every((i) => !i.load)
            ? 0
            : inputs.every((i) => i.load <= (pack.personal[i.item] ?? 0))
              ? 1
              : inputs.every((i) => i.load <= (pack.available[i.item] ?? 0))
                ? 2
                : 3;
          const known = inputs.some((i) => veins[i.item]);
          return { site, recipe, inputs, rank, known };
        })
    );
    const pick = candidates.sort(
      (a, b) => a.rank - b.rank || (a.rank === 3 ? Number(b.known) - Number(a.known) : 0)
    )[0];
    if (!pick) return { inspectId: enabled[0].id, section: 'production-panel' };
    const { site, recipe, inputs, rank } = pick;
    const target: Partial<QuestObjective> = {
      inspectId: site.id,
      section: 'production-panel',
      orderRecipe: recipe,
    };
    const unit = units[site.id];
    if (unit?.batches && !unit.automatic && (!running || unit.queueSlot === -1))
      return {
        inspectId: site.id,
        section: 'queue',
        detail: running
          ? 'Resume the paused batch in Queue.'
          : 'A different order is running. Check Queue before starting another batch.',
      };
    const product = CraftingRegistry.getById(recipe)?.outputItemId;
    if (!running && refining && unit?.refinery?.auto === false) target.cue = 'auto';
    const pickGoal =
      !running && refining
        ? 'Choose ' +
          (product === 'silicon' ? 'Silicon' : 'Iron') +
          (target.cue === 'auto' ? ', then turn on Auto. ' : '. ')
        : '';
    if (running && rank === 0) {
      target.detail =
        unit.status === 'Output buffer full'
          ? 'Take items from the ' + station + ' to clear output space.'
          : 'Keep the ' + station + ' powered until the batch finishes. Then collect the output.';
      target.progress = [Math.floor(unit.progress), cycleSeconds(recipe), 'powered seconds'];
    } else if (rank === 2) {
      const take = inputs
        .map(({ item, load }) => ({ item, n: load - (pack.personal[item] ?? 0) }))
        .filter((i) => i.n > 0)
        .map((i) => i.n + ' ' + productionItem(i.item).name)
        .join(' and ');
      target.detail =
        'Take ' + take + ' from Storage into your pack. ' + pickGoal + 'Load the ' + station + '.';
    } else if (rank < 2) {
      const load = inputs
        .filter((i) => i.load)
        .map((i) => i.load + ' ' + productionItem(i.item).name)
        .join(' and ');
      const instruction = load ? 'Load ' + load + ' from your pack. ' : 'Inputs ready. ';
      target.detail =
        pickGoal +
        instruction +
        (running
          ? 'The saved order will continue automatically.'
          : refining
            ? 'Auto starts when loaded. Collect the output after ' +
              cycleSeconds(recipe) +
              ' powered seconds.'
            : 'Save one batch in Orders. It counts after ' +
              cycleSeconds(recipe) +
              ' powered seconds.');
    }
    if (rank === 3 && refining) {
      const input = inputs.find((i) => i.load > (pack.available[i.item] ?? 0));
      if (input && (input.item === 'iron_ore' || input.item === 'silica_ore')) {
        const amount = input.load - (pack.available[input.item] ?? 0);
        target.detail =
          'Gather ' +
          amount +
          ' ' +
          productionItem(input.item).name +
          ' with the Field Auger. ' +
          pickGoal +
          'Load the ore at the Refinery.';
        target.waypoint = veins[input.item];
      }
    }
    return target;
  }
  return { orderTarget, orderDone: done };
}
