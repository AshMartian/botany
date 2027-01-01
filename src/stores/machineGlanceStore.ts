import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import WorldManager from '@/models/terrain/WorldManager';
import { useSitePlanStore } from './sitePlanStore';
import {
  connectionReadout,
  floorReadout,
  type Connection,
} from '@/models/machines/ConnectionReadout';
import { beltKey } from '@/models/machines/FactoryEnergy';
import { LAB, DOME, COMPOSTER } from '@/models/biology/Biosphere';
import { indicatorStats } from '@/models/machines/IndicatorStats';
import { faultTrails } from '@/models/machines/FaultTrails';
import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getItemDisplayName as item } from '@/models/inventory/ItemIconRegistry';
import { automationFlow, type FlowContext, type Reading } from '@/models/machines/AutomationFlow';
import {
  bufferCapacity,
  productionItem,
  productionItemIds,
  recipeInputs,
  usedCapacity,
  type ProductionSite,
  type ProductionUnit,
} from '@/models/machines/Production';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useInventoryStore, planInventoryAddition, type ProductionDraft } from './inventoryStore';
import { useMachineStore } from './machineStore';
import { useMachineControlsStore } from './machineControlsStore';
import { usePlayerStore } from './playerStore';
import { useProductionStore } from './productionStore';

type Offer =
  | { kind: 'enable'; label: string }
  | { kind: 'harvest'; label: string }
  | { kind: 'deposit' | 'withdraw'; label: string; itemId: string; quantity: number };
export interface WorldTargetGlance {
  id: string;
  name: string;
  reading: Reading;
  hint?: string;
}
interface Glance {
  reading: Reading;
  hint?: string;
  offer?: Offer;
}

// Only take finished output. Leave ingredients, cargo and scheduled pickups in place.
function outputs(site: ProductionSite, unit: ProductionUnit) {
  if (site.blueprintId === 'refinery_01') return ['iron', 'silicon', 'aluminium'];
  if (site.blueprintId === COMPOSTER) return ['soil'];
  if (site.blueprintId === 'digester_01') return ['nutrients', 'methane'];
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
    const inPack = (id: string) =>
      pack.reduce((sum, entry) => sum + (entry.id === id ? entry.quantity : 0), 0);
    const alternative = reading.missing?.find(
      (input) => input.alternative && input.quantity && inPack(input.itemId) >= input.quantity
    );
    const { itemId, quantity } =
      inPack(reading.need.itemId) < reading.need.quantity && alternative?.quantity
        ? { itemId: alternative.itemId, quantity: alternative.quantity }
        : reading.need;
    const held = inPack(itemId);
    const room = bufferCapacity(site.blueprintId) - usedCapacity(unit);
    const hint =
      held < quantity
        ? held === 0 && (reading.missing?.length ?? 0) <= 1
          ? 'None in pack'
          : 'Pack short by ' + (quantity - held) + ' ' + item(itemId)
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
  const worldTarget = shallowRef<WorldTargetGlance>();
  const link = ref(false),
    internal = ref('');
  const focus = ref<{ x: number; y: number; z: number }>();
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
    sites: [
      ...buildings.placedBuildings,
      ...conveyorSites(production.data, WorldManager.getSpatialOrigin()),
    ],
    data: production.data,
    circuits: machines.irrigation,
    stored: colony.data.stored,
    disabled: machines.disabledBuildingIds,
    scheduledOff: machines.scheduledOff,
    efficiency: machines.powerGridStats.efficiency,
    growLights: machines.powerDispatch.growLights,
    generationKw: machines.powerDispatch.generationKw,
    wireKw: machines.powerDispatch.wireKw,
    batteryKw: machines.powerDispatch?.batteryKw,
    siteEfficiency: machines.powerDispatch?.siteEfficiency,
    level: colony.level,
  }));
  // The crosshair and scene lamps share one snapshot per production change.
  const network = computed(() => automationFlow(context.value));
  const trails = computed(() => faultTrails(context.value, network.value, colony.data.inlets));
  const line = computed(() =>
    link.value && !internal.value
      ? production.data.lines?.find((l) => l.id === target.value)
      : undefined
  );
  const belt = computed(() =>
    internal.value
      ? production.data.units[target.value]?.belts?.find((b) => beltKey(b) === internal.value)
      : undefined
  );
  const connection = computed<Connection | undefined>(() => {
    if (!link.value || !production.ready) return;
    const id = target.value;
    if (internal.value) {
      const unit = production.data.units[id];
      if (!unit) return;
      if (internal.value === 'junction')
        return {
          title: 'Shared rollers',
          endpoints: 'Factory junction',
          reading: {
            state: 'ready',
            label: 'Multiple belts',
            detail: 'Aim at a load or a side branch to control one belt.',
          },
          edit: 'Edit floor',
          stats: [],
        };
      if (!belt.value) return;
      const result = floorReadout(unit, belt.value, !!context.value.disabled[id]);
      if (context.value.disabled[id])
        result.quick = { kind: 'enable', id, label: 'Enable factory' };
      if (production.data.recovery?.['building:' + id]?.phase === 'reserved') delete result.quick;
      return result;
    }
    const status = network.value.lines.get(id);
    return status && line.value
      ? connectionReadout(context.value, line.value, status, colony.data.names)
      : undefined;
  });
  function editConnection() {
    if (!near.value || !connection.value) return;
    if (line.value) buildings.enterWorldBuild(line.value.from, line.value, line.value.id);
    else {
      buildings.enterWorldBuild(target.value);
      if (buildings.worldBuild) buildings.worldBuild.floorBelt = internal.value;
    }
  }
  async function fixConnection() {
    const fix = connection.value?.quick,
      id = target.value,
      run = internal.value;
    if (!near.value || !fix || pending.value) return;
    if (fix.kind === 'enable') {
      pending.value = true;
      try {
        const ok = await machines.toggleMachineEnabled(fix.id, true);
        if (!ok && id === target.value) feedback.value = 'Could not save power change. Try again.';
      } finally {
        pending.value = false;
      }
      return;
    }
    if (fix.kind === 'manage') {
      buildings.enterWorldBuild(fix.id);
      return;
    }
    pending.value = true;
    feedback.value = '';
    try {
      const plan = useSitePlanStore();
      const b = belt.value;
      const ok =
        fix.kind === 'bay'
          ? await production.setBayPower(id, fix.index, true)
          : fix.kind === 'belt'
            ? b && (await production.setBeltPower(id, b.from, b.to, b.item, !!b.off))
            : line.value &&
              (await plan.changeLine(
                id,
                false,
                { ...line.value },
                fix.kind === 'reserve' ? fix.keep : undefined
              ));
      if (!ok && link.value && id === target.value && run === internal.value)
        feedback.value = (run ? production.message : plan.message) || 'Please try again.';
    } finally {
      pending.value = false;
    }
  }
  const trace = computed(() => {
    if (worldTarget.value || link.value) return;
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
    !worldTarget.value && target.value && production.ready
      ? buildings.placedBuildings.find((s) => s.id === target.value)
      : undefined
  );
  const name = computed(
    () =>
      worldTarget.value?.name ||
      connection.value?.title ||
      (site.value &&
        (colony.data.names[target.value] ||
          BuildRegistry.getById(site.value.blueprintId)?.name ||
          'Station'))
  );
  const card = computed<Glance | undefined>(() => {
    if (worldTarget.value) return worldTarget.value;
    if (link.value)
      return connection.value ? ({ reading: connection.value.reading } as Glance) : undefined;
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
  const stats = computed(
    () =>
      connection.value?.stats ??
      (indicator.value && site.value ? indicatorStats(context.value, site.value) : [])
  );
  const powerAction = computed(() => {
    if (
      !near.value ||
      link.value ||
      !indicator.value ||
      !site.value ||
      pending.value ||
      production.data.recovery?.['building:' + target.value]?.phase === 'reserved'
    )
      return;
    return machines.manuallyDisabled[target.value] ? 'Enable' : 'Standby';
  });
  function aim(
    id = '',
    reachable = false,
    signal = false,
    line = false,
    run?: string,
    point?: { x: number; y: number; z: number }
  ) {
    worldTarget.value = undefined;
    focus.value = id && point ? { x: point.x, y: point.y, z: point.z } : undefined;
    if (internal.value !== (run ?? '') || link.value !== (run !== undefined)) feedback.value = '';
    link.value = run !== undefined;
    internal.value = run ?? '';
    indicator.value = signal;
    span.value = line;
    if (id !== target.value || !reachable) feedback.value = '';
    target.value = id;
    near.value = reachable;
  }
  function aimWorldTarget(
    next: WorldTargetGlance,
    reachable: boolean,
    point?: { x: number; y: number; z: number }
  ) {
    const previous = worldTarget.value;
    aim(next.id, reachable, false, false, undefined, point);
    worldTarget.value = JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
  }
  async function perform(id: string) {
    const offer = action.value,
      current = site.value;
    if (!offer || id !== current?.id) return;
    feedback.value = '';
    if (offer.kind === 'enable') {
      pending.value = true;
      try {
        const ok = await machines.toggleMachineEnabled(id, true);
        if (!ok && id === target.value) feedback.value = 'Could not save power change. Try again.';
      } finally {
        pending.value = false;
      }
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
    readingKey: computed(() =>
      JSON.stringify([target.value, indicator.value, span.value, link.value, internal.value])
    ),
    focus,
    worldTarget,
    aimWorldTarget,
    connection,
    editConnection,
    fixConnection,
    pending,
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

// Global HUD shortcuts yield only to an action the current target actually offers.
export function machineKeyInUse(key: string) {
  const command = useMachineControlsStore().lookup('key', key);
  return (
    !!command &&
    !!useMachineGlanceStore().card &&
    usePlayerStore().interactions.some(
      (action) => action.key === command || action.alias === command.toUpperCase()
    )
  );
}
