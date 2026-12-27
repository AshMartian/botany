import { LAB, DOME, COMPOSTER } from '@/models/biology/Biosphere';
import { indicatorStats } from '@/models/machines/IndicatorStats';
import { faultTrails } from '@/models/machines/FaultTrails';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemDisplayName as item } from '@/models/inventory/ItemIconRegistry';
import { automationFlow, type FlowContext, type Reading } from '@/models/machines/AutomationFlow';
import {
  bufferCapacity,
  productionItem,
  productionItemIds,
  recipeInputs,
  stockSize,
  type ProductionSite,
  type ProductionUnit,
} from '@/models/machines/Production';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useInventoryStore, planInventoryAddition, type ProductionDraft } from './inventoryStore';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';

type Offer =
  | { kind: 'enable'; label: string }
  | { kind: 'harvest'; label: string }
  | { kind: 'deposit' | 'withdraw'; label: string; itemId: string; quantity: number };
interface Glance {
  reading: Reading;
  hint?: string;
  offer?: Offer;
}

// Only take finished output. Leave ingredients, cargo and scheduled pickups in place.
function outputs(site: ProductionSite, unit: ProductionUnit) {
  if (site.blueprintId === COMPOSTER) return ['soil'];
  if (site.blueprintId === LAB) return ['mycelium_culture', 'dome_spore'];
  if (['excavator_01', 'polar_harvester_01'].includes(site.blueprintId))
    return Object.keys(unit.stock);
  if (!['industrial_factory_01', 'replicator_01'].includes(site.blueprintId)) return [];
  const orders = (
    unit as ProductionUnit & { bays?: (Pick<ProductionUnit, 'recipeId' | 'batches'> | null)[] }
  ).bays ?? [unit];
  const inputs = new Set<string>();
  const products = new Set<string>();
  for (const order of orders) {
    if (!order?.recipeId) continue;
    const recipe = CraftingRegistry.getById(order.recipeId);
    if (!recipe) continue;
    products.add(recipe.outputItemId);
    if (order.batches) for (const id of Object.keys(recipeInputs(recipe.id))) inputs.add(id);
  }
  return [...products].filter((id) => !inputs.has(id));
}

export function machineGlance(
  context: FlowContext,
  site: ProductionSite,
  pack: ProductionDraft['items'],
  capacity: number,
  reading = automationFlow(context).machines.get(site.id)
): Glance | undefined {
  if (!reading) return;
  const { id } = site,
    { data } = context;
  if (data.recovery?.['building:' + id]?.phase === 'reserved') return { reading };
  if (context.disabled[id]) return { reading, offer: { kind: 'enable', label: 'Enable' } };
  if (reading.state === 'paused') return { reading };
  const unit = data.units[id];
  if (!unit) return { reading };
  if (site.blueprintId === DOME && data.biology?.beds[id]?.pods)
    return { reading, offer: { kind: 'harvest', label: 'Harvest dome spore' } };
  if (reading.need) {
    const { itemId, quantity } = reading.need;
    const held = pack.reduce((sum, entry) => sum + (entry.id === itemId ? entry.quantity : 0), 0);
    const room = bufferCapacity(site.blueprintId) - stockSize(unit.stock);
    const hint =
      held < quantity
        ? 'Pack short by ' + (quantity - held) + ' ' + item(itemId)
        : room < quantity
          ? 'Free ' + (quantity - room) + (quantity - room === 1 ? ' buffer slot' : ' buffer slots')
          : undefined;
    if (hint || !productionItemIds().includes(itemId)) return { reading, hint };
    return {
      reading,
      offer: { kind: 'deposit', itemId, quantity, label: 'Load ' + quantity + ' ' + item(itemId) },
    };
  }
  for (const itemId of outputs(site, unit)) {
    const stock = unit.stock[itemId] ?? 0;
    if (!stock || !productionItemIds().includes(itemId)) continue;
    if (
      data.lines?.some((l) => l.kind === 'belt' && l.from === id && l.item === itemId) ||
      Object.values(data.units).some((u) => u.sourceId === id && u.itemId === itemId)
    )
      continue;
    const quantity = planInventoryAddition(pack, productionItem(itemId, stock), capacity).added;
    if (!quantity)
      return { reading, hint: 'Pack full · ' + stock + ' ' + item(itemId) + ' waiting' };
    return {
      reading,
      offer: { kind: 'withdraw', itemId, quantity, label: 'Take ' + quantity + ' ' + item(itemId) },
    };
  }
  return { reading };
}

export const useMachineGlanceStore = defineStore('machineGlance', () => {
  const target = ref(''),
    indicator = ref(false),
    span = ref(false),
    near = ref(false),
    pending = ref(false),
    feedback = ref('');
  const production = useProductionStore(),
    machines = useMachineStore(),
    buildings = useBuildingStore(),
    colony = useColonyStore(),
    inventory = useInventoryStore();
  const context = computed<FlowContext>(() => ({
    sites: buildings.placedBuildings,
    data: production.data,
    circuits: machines.irrigation,
    stored: colony.data.stored,
    disabled: machines.disabledBuildingIds,
    efficiency: machines.powerGridStats.efficiency,
    level: colony.level,
  }));
  // The crosshair and scene lamps share one snapshot per production change.
  const network = computed(() => automationFlow(context.value));
  const trails = computed(() => faultTrails(context.value, network.value, colony.data.inlets));
  const trace = computed(() => {
    if (!target.value) return;
    const cause = trails.value.causes.get(target.value);
    if (!cause) {
      const local = trails.value.sources.get(target.value);
      if (local && local !== network.value.machines.get(target.value)?.label)
        return 'Check here · ' + local;
      return;
    }
    const source = buildings.placedBuildings.find((s) => s.id === cause.id);
    const label =
      source && (colony.data.names[source.id] || BuildRegistry.getById(source.blueprintId)?.name);
    return ['Follow amber arrows', label, cause.reason].filter(Boolean).join(' · ');
  });
  const site = computed(() =>
    target.value && production.ready
      ? buildings.placedBuildings.find((s) => s.id === target.value)
      : undefined
  );
  const name = computed(
    () =>
      site.value &&
      (colony.data.names[target.value] ||
        BuildRegistry.getById(site.value.blueprintId)?.name ||
        'Station')
  );
  const card = computed(() => {
    if (!site.value) return;
    const reading = network.value.machines.get(target.value);
    if (!reading) return;
    if (!near.value) return { reading } as Glance;
    return machineGlance(
      context.value,
      site.value,
      inventory.items,
      inventory.maxInventorySize,
      reading
    );
  });
  const action = computed(() => (!pending.value && near.value ? card.value?.offer : undefined));
  const stats = computed(() =>
    indicator.value && site.value ? indicatorStats(context.value, site.value) : []
  );
  const powerAction = computed(() => {
    if (
      !near.value ||
      !indicator.value ||
      !site.value ||
      pending.value ||
      production.data.recovery?.['building:' + target.value]?.phase === 'reserved'
    )
      return;
    return machines.disabledBuildingIds[target.value] ? 'Enable' : 'Standby';
  });
  function aim(id = '', reachable = false, signal = false, line = false) {
    indicator.value = signal;
    span.value = line;
    if (id !== target.value || !reachable) feedback.value = '';
    target.value = id;
    near.value = reachable;
  }
  async function perform(id: string) {
    const offer = action.value,
      current = site.value;
    if (!offer || id !== current?.id) return;
    feedback.value = '';
    if (offer.kind === 'enable') {
      if (machines.disabledBuildingIds[id]) machines.toggleMachineEnabled(id);
      return;
    }
    pending.value = true;
    try {
      if (offer.kind === 'harvest') {
        await production.collectCulture(id, 'dome_spore');
        if (target.value === id) feedback.value = production.message;
        return;
      }
      const ok = await production.transfer(
        id,
        offer.itemId,
        offer.quantity,
        offer.kind,
        (draft) => {
          if (target.value !== id || !near.value || !site.value) return false;
          const next = machineGlance(
            { ...context.value, data: draft.production },
            site.value,
            draft.items,
            inventory.maxInventorySize
          )?.offer;
          return (
            next?.kind === offer.kind &&
            next.itemId === offer.itemId &&
            next.quantity === offer.quantity
          );
        }
      );
      if (!ok && target.value === id) feedback.value = production.message;
    } finally {
      pending.value = false;
    }
  }
  return {
    indicator,
    span,
    stats,
    powerAction,
    network,
    trails,
    trace,
    target,
    near,
    name,
    card,
    action,
    feedback,
    perform,
    aim,
  };
});
