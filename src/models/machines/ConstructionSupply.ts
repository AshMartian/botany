import { processorOrders, scheduleOrders } from './ProcessorQueue';
import { workAt, outstanding } from './Worksite';
import { polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { acceptsLoad } from './FactoryJunctions';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import {
  MAX_UPCOMING_ORDERS,
  bayCatalog,
  bayForRecipe,
  recipeFitsBelts,
  type FactoryBay,
  type SupplyOrder,
} from './FactoryBays';
import { materialId, normalizedMaterialCost } from './MaterialAccess';
import { planMaterials } from './Progression';
import {
  bufferCapacity,
  productionItem,
  productionItemIds,
  recipeInputs,
  unitFor,
  usedCapacity,
  type ProductionSite,
  type ProductionState,
  type ProductionUnit,
} from './Production';

type Stock = Record<string, number>;
const title = (id: string) => productionItem(id).name;
function named(stock: Stock) {
  const supported = new Set(productionItemIds());
  return Object.fromEntries(
    Object.entries(stock)
      .filter(([id, q]) => q > 0 && supported.has(id))
      .map(([id, q]) => [title(id), q])
  );
}
function add(stock: Stock, id: string, amount: number) {
  stock[id] = (stock[id] ?? 0) + amount;
}
interface Target {
  site: ProductionSite;
  index: number;
  bay?: FactoryBay;
  weight: number;
  off: boolean;
}
export interface SupplyStep extends SupplyOrder {
  id: string;
  index: number;
  item: string;
  amount: number;
  surplus?: number;
  status: string;
  stage: 'running' | 'waiting' | 'planned';
  progress: number;
  load: Stock;
}
export interface SupplyCollection {
  id: string;
  item: string;
  amount: number;
}

// Predict the end of existing orders, including their ingredient demand. This
// ledger is only for scheduling. Placement always quotes real accessible stock.
export function constructionSupply(
  cost: Stock,
  available: Stock,
  state: ProductionState,
  sites: readonly ProductionSite[],
  level: number,
  disabled: Record<string, boolean> = {},
  polar: Stock = {},
  // null previews a new connection. It has no existing freight claim.
  siteId?: string | null
) {
  const targets: Target[] = [];
  const steps: SupplyStep[] = [];
  const sharedInputs = new Map<SupplyStep, Stock>();
  const collect: SupplyCollection[] = [];
  const issues: string[] = [];
  const projected = { ...available };
  const normalized = normalizedMaterialCost(cost);
  const needs = { ...normalized };
  const local = sites.filter((s) => state.recovery?.['building:' + s.id]?.phase !== 'reserved');
  const directInput = new Map<string, Stock>();
  const stockBySite = new Map<string, Stock>();
  const demandBySite = new Map<string, Stock>();
  for (const site of local) {
    const truck = state.units[site.id];
    if (
      site.blueprintId === 'hauler_01' &&
      truck?.cargo &&
      truck.destinationId &&
      local.some((s) => s.id === truck.destinationId)
    ) {
      add(projected, truck.cargo.itemId, truck.cargo.quantity);
    }
    const processor = ['replicator_01', 'industrial_factory_01'].includes(site.blueprintId);
    if (!processor && !['excavator_01', 'polar_harvester_01'].includes(site.blueprintId)) continue;
    const u: ProductionUnit = state.units[site.id] ?? { stock: {}, batches: 0, progress: 0 };
    stockBySite.set(site.id, u.stock);
    const demand: Stock = {};
    const routed: Stock = {};
    const consumed: Stock = {};
    directInput.set(site.id, consumed);
    demandBySite.set(site.id, demand);
    for (const [id, q] of Object.entries(u.stock)) add(projected, id, q);
    if (!processor) continue;
    const register = (index: number, bay?: FactoryBay) => {
      const order = bay ?? u;
      const off = !!disabled[site.id] || !!bay?.off;
      const target = { site, index, bay, weight: 0, off };
      targets.push(target);
      if (!order.recipeId || !order.batches) return;
      const jobs = [
        { recipeId: order.recipeId, batches: order.batches, paused: !bay && u.queueSlot === -1 },
        ...(order.upcoming ?? []),
      ];
      const reserved = { ...bay?.received };
      for (const b of u.belts ?? [])
        if (b.to === index && b.cargo) add(reserved, b.item, b.cargo.quantity);
      for (const [i, job] of jobs.entries()) {
        const recipe = CraftingRegistry.getById(job.recipeId);
        if (!recipe) continue;
        if (recipe.retired) {
          if (i && job.paused) continue;
          target.off = true;
          issues.push(site.id + ': Stop/cancel the retired order before continuing this queue.');
          break;
        }
        target.weight += job.batches;
        const item = recipe.outputItemId,
          amount = recipe.outputQuantity * job.batches;
        for (const [output, quantity] of Object.entries(recipeOutputs(recipe))) {
          const paths = u.belts?.filter((b) => b.from === index && b.item === output) ?? [];
          const dedicated = paths.length && !paths.some((b) => b.to === -1);
          add(dedicated ? routed : projected, output, quantity * job.batches);
        }
        const load: Stock = {};
        const inputs: Stock = {};
        const missing: string[] = [];
        for (const [id, n] of Object.entries(recipeInputs(job.recipeId))) {
          const linked = u.belts?.some((b) => b.to === index && b.item === id);
          const q = n * job.batches;
          const held = Math.min(q, reserved[id] ?? 0);
          add(reserved, id, -held);
          const feed =
            !linked || u.belts?.some((b) => b.to === index && b.item === id && b.from === -1);
          if (feed) {
            add(projected, id, held - q);
            add(inputs, id, q - held);
          } else add(consumed, id, q - held);
          const stock = Math.max(0, (u.stock[id] ?? 0) - (demand[id] ?? 0));
          if (feed) add(demand, id, q - held);
          if (!i && linked && (bay?.received?.[id] ?? 0) < n) {
            const links = u.belts?.filter((b) => b.to === index && b.item === id) ?? [];
            missing.push(
              title(id) +
                (links.some((b) => !b.off && acceptsLoad(b))
                  ? ' by belt'
                  : ' · open the inlet belt')
            );
          }
          if (!i && feed && q - held > stock) {
            if (!linked && stock < n) missing.push(q - held - stock + ' ' + title(id));
            const space =
              bufferCapacity(site.blueprintId) -
              usedCapacity(u) -
              Object.values(load).reduce((a, b) => a + b, 0);
            const qty = Math.min(q - held - stock, available[id] ?? 0, space);
            if (qty > 0) load[id] = qty;
          }
        }
        const current = order.status ?? 'Queued';
        const status = job.paused
          ? 'Order paused'
          : i
            ? 'Next in queue'
            : off
              ? 'Powered off'
              : /power|paused|full|output belt|level/i.test(current)
                ? current
                : missing.length
                  ? 'Needs ' + missing.join(' + ')
                  : current === 'Processing'
                    ? current
                    : 'Ready to start';
        const step: SupplyStep = {
          ...job,
          id: site.id,
          index,
          item,
          amount,
          status,
          stage: i ? 'waiting' : 'running',
          progress: i ? 0 : order.progress,
          load,
        };
        steps.push(step);
        sharedInputs.set(step, inputs);
      }
    };
    if (site.factoryLayout === 1 || u.bays) {
      u.bays?.forEach((bay, i) => {
        if (bay) register(i, bay);
      });
      for (const b of u.belts ?? [])
        if (b.to === -1 && b.cargo) add(projected, b.item, b.cargo.quantity);
      // A machine-only belt can satisfy its downstream recipe, but its
      // cargo cannot be collected to pay for a building.
      for (const [id, q] of Object.entries(routed))
        consumed[id] = Math.max(0, (consumed[id] ?? 0) - q);
    } else register(-1);
  }
  // A second blueprint in this supply area cannot spend the first one's
  // forecast output. Loaded cargo is already absent from producer stock.
  if (siteId !== undefined) {
    const network = new Set(local.map((s) => s.id));
    for (const order of state.buildFreight ?? []) {
      if (!order.siteId || order.siteId === siteId || !order.area.some((id) => network.has(id)))
        continue;
      const other = workAt(state, order.siteId);
      if (!other) continue;
      for (const [item, q] of Object.entries(outstanding(other, state))) {
        const held = projected[item] ?? 0;
        if (held > 0) projected[item] = Math.max(0, held - q);
      }
    }
  }
  const relevant = new Set(Object.keys(needs).filter((id) => (available[id] ?? 0) < needs[id]));
  // A spare metal is useful, but must not pull an unrelated queued line's
  // entire input debt into a bill already covered by the primary supplier.
  const primary: Stock = {};
  for (const step of steps) add(primary, step.item, step.amount);
  const touches = (step: SupplyStep) => {
    const recipe = CraftingRegistry.getById(step.recipeId);
    return !!recipe && Object.keys(recipeOutputs(recipe)).some((id) =>
      relevant.has(id) && (step.item === id || !normalized[id] ||
        (primary[id] ?? 0) + (available[id] ?? 0) < normalized[id]));
  };
  // Follow existing orders before expanding new work. Only their related shared
  // inputs need replenishing; a remote/unrelated order must not enlarge this bill.
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const step of steps)
      if (touches(step))
        for (const id of Object.keys(recipeInputs(step.recipeId)))
          if (!relevant.has(id)) {
            relevant.add(id);
            expanded = true;
          }
  }
  const debt: Stock = {};
  for (const step of steps)
    if (touches(step))
      for (const [id, amount] of Object.entries(sharedInputs.get(step) ?? {}))
        add(debt, id, amount);
  // Account for outstanding orders that will consume the same material.
  // Otherwise pressing queue twice can repeatedly schedule a partial deficit.
  const requirements = { ...cost };
  const expandedDebt = new Set<string>();
  for (const name of Object.keys(cost)) {
    const id = materialId(name);
    requirements[name] += Math.max(0, -(projected[id] ?? 0));
  }
  for (const [id, amount] of Object.entries(debt)) {
    if (normalized[id]) continue;
    const missing = Math.min(amount, Math.max(0, -(projected[id] ?? 0)));
    if (!missing) continue;
    add(requirements, title(id), missing);
    expandedDebt.add(id);
  }
  const forecast = planMaterials(requirements, named(projected));
  const assigned: SupplyStep[] = [];
  // Pick destinations first so that a dedicated line is scheduled only
  // when it actually leads to a consumer. Dispatch in original recipe order.
  for (const { recipeId, batches } of [...forecast.steps].reverse()) {
    const recipe = CraftingRegistry.getById(recipeId);
    if (!recipe) continue;
    const kind = bayForRecipe(recipeId);
    const item = recipe.outputItemId;
    relevant.add(item);
    for (const [id, n] of Object.entries(recipeInputs(recipeId))) add(needs, id, n * batches);
    if ((recipe.level ?? 1) > level) {
      issues.push(title(item) + ' requires colony level ' + recipe.level);
      continue;
    }
    const line = siteId === null || (siteId && state.lineSites?.[siteId]);
    let full = false;
    const candidates = targets.flatMap((t) => {
      if (t.off) return [];
      const belts = state.units[t.site.id]?.belts ?? [];
      const machine = t.bay ?? state.units[t.site.id];
      if (line && machine?.batches && (machine.upcoming?.length ?? 0) >= MAX_UPCOMING_ORDERS) {
        if (!t.bay || t.bay.kind === kind) full = true;
        return [];
      }
      if (!t.bay) return [{ t, rank: line && t.site.blueprintId === 'replicator_01' ? -1 : 1 }];
      if (t.bay.kind !== kind || !recipeFitsBelts(recipe, t.index, belts)) return [];
      const output = belts.filter((b) => b.from === t.index && b.item === item);
      const through = output.some(
        (b) =>
          !b.off &&
          acceptsLoad(b) &&
          assigned.some(
            (s) => s.id === t.site.id && s.index === b.to && recipeInputs(s.recipeId)[item]
          )
      );
      const final = (available[item] ?? 0) < (normalized[item] ?? 0);
      if (
        output.length &&
        !output.some((b) => b.to === -1 && !b.off && acceptsLoad(b)) &&
        (!through || final)
      )
        return [];
      for (const id of Object.keys(recipeInputs(recipeId))) {
        const paths = belts.filter((b) => b.to === t.index && b.item === id);
        if (
          paths.length &&
          !paths.some(
            (b) =>
              !b.off &&
              acceptsLoad(b) &&
              (b.from === -1 ||
                forecast.steps.some(
                  (step) => CraftingRegistry.getById(step.recipeId)?.outputItemId === id
                ))
          )
        )
          return [];
      }
      return [{ t, rank: through ? 0 : 1 }];
    });
    const target = candidates.sort((a, b) => a.rank - b.rank || a.t.weight - b.t.weight)[0]?.t;
    if (!target) {
      if (full) {
        issues.push('Machine queue full · refresh supplies when a slot opens');
        continue;
      }
      issues.push(
        'For ' +
          title(item) +
          (recipe.requiresBuildingId === 'refinery_01'
            ? ', use a Refinery or an enabled '
            : ', use a Replicator or connect the buffer to an enabled ') +
          bayCatalog[kind].name +
          '.'
      );
      continue;
    }
    target.weight += batches;
    assigned.unshift({
      recipeId,
      batches,
      id: target.site.id,
      index: target.index,
      item,
      amount: recipe.outputQuantity * batches,
      surplus: forecast.surplus[item],
      status: 'Ready to queue',
      stage: 'planned',
      progress: 0,
      load: {},
    });
  }
  steps.push(...assigned);
  // Follow dependencies backwards, including already scheduled intermediates.
  for (const id of Object.keys(needs)) if (needs[id] > (available[id] ?? 0)) relevant.add(id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of steps)
      if (touches(s))
        for (const id of Object.keys(recipeInputs(s.recipeId))) {
          if (!relevant.has(id)) {
            relevant.add(id);
            changed = true;
          }
        }
  }
  const related = steps.filter(
    (s, i) =>
      touches(s) ||
      steps.slice(i + 1).some((n) => n.id === s.id && n.index === s.index && touches(n))
  );
  for (const [id, missing] of directInput)
    for (const [item, amount] of Object.entries(missing)) {
      if (
        amount > 0 &&
        relevant.has(item) &&
        related.some((s) => s.id === id && recipeInputs(s.recipeId)[item])
      )
        issues.push(
          'Feed ' + amount + ' ' + title(item) + ' through the inlet or connect the shared buffer.'
        );
    }
  for (const s of related)
    if (s.stage !== 'planned')
      for (const [id, n] of Object.entries(recipeInputs(s.recipeId))) add(needs, id, n * s.batches);
  for (const [item, total] of Object.entries(needs)) {
    let remaining = total - (available[item] ?? 0);
    for (const [id, stock] of stockBySite) {
      const own = demandBySite.get(id)?.[item] ?? 0;
      remaining -= Math.min(own, stock[item] ?? 0);
    }
    for (const [id, stock] of stockBySite) {
      const amount = Math.min(remaining, (stock[item] ?? 0) - (demandBySite.get(id)?.[item] ?? 0));
      if (amount <= 0) continue;
      collect.push({ id, item, amount });
      remaining -= amount;
    }
  }
  for (const [id, balance] of Object.entries(projected)) {
    if (
      balance >= 0 ||
      !relevant.has(id) ||
      normalized[id] ||
      expandedDebt.has(id) ||
      CraftingRegistry.getAllRecipes().some((r) => r.outputItemId === id)
    )
      continue;
    add(forecast.gather, title(id), -balance);
  }
  // Extraction has its own work orders and depletion checks. Locate the
  // current source, but never credit an unmined deposit as incoming stock.
  const sources = local.flatMap((site) => {
    const u = state.units[site.id];
    const item =
      site.blueprintId === 'excavator_01'
        ? u?.oreDepositId
          ? state.ore?.deposits[u.oreDepositId]?.itemId
          : 'regolith'
        : site.blueprintId === 'polar_harvester_01'
          ? polarSurfaceAt(site.globalPosition ?? site.position, polar).kind
          : undefined;
    if (!item || !forecast.gather[title(item)]) return [];
    return [
      {
        id: site.id,
        item,
        status: disabled[site.id]
          ? 'Powered off'
          : u?.status?.startsWith('Collecting ')
            ? 'Collecting'
            : (u?.status ?? 'Check extraction'),
      },
    ];
  });
  const planned = related.filter((s) => s.stage === 'planned');
  // A queue limit can prevent batch scheduling, but never prevent a player
  // from surveying a site or delivering its materials by hand.
  const slots = new Map<string, number>();
  for (const step of planned) {
    const key = step.id + ':' + step.index;
    const unit = state.units[step.id];
    const machine = step.index < 0 ? unit : unit?.bays?.[step.index];
    const left =
      (slots.get(key) ??
        MAX_UPCOMING_ORDERS - (machine?.upcoming?.length ?? 0) + (machine?.batches ? 0 : 1)) -
      Math.ceil(step.batches / 100);
    if (left < 0) {
      issues.push('Machine queue full · refresh supplies when a slot opens');
      break;
    }
    slots.set(key, left);
  }
  return {
    sources,
    steps: related,
    collect,
    issues,
    gather: forecast.gather,
    planned,
  };
}

export function enqueueSupply(
  state: ProductionState,
  steps: Pick<SupplyStep, 'id' | 'index' | 'stage' | 'batches' | 'recipeId'>[]
) {
  if (!steps.length) throw Error('No new batches needed.');
  for (const s of steps) {
    const u = unitFor(state, s.id);
    const order = s.index < 0 ? u : u.bays?.[s.index];
    if (!order || s.stage !== 'planned' || !Number.isSafeInteger(s.batches) || s.batches <= 0)
      throw Error('Check the supply plan again.');
    for (let left = s.batches; left > 0; left -= 100) {
      const job = { recipeId: s.recipeId, batches: Math.min(100, left) };
      if (s.index < 0 && u.queueSlot === -1) {
        if ((u.upcoming?.length ?? 0) >= MAX_UPCOMING_ORDERS) throw Error('Machine queue full.');
        scheduleOrders(u, [...processorOrders(u), job]);
      } else if (!order.batches) Object.assign(order, job, { progress: 0, status: 'Queued' });
      else {
        if ((order.upcoming?.length ?? 0) >= MAX_UPCOMING_ORDERS)
          throw Error('Machine queue full.');
        (order.upcoming ??= []).push(job);
      }
    }
  }
}
