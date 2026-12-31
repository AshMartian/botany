import { tankCapacity } from '@/models/building/StructureUpgrades';
import { wiredSites } from '@/models/building/SitePlan';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import type { FlowContext } from './AutomationFlow';
import {
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
  MachineRegistry,
} from './MachineSDK';
import { isModular, motorDemand, BATTERY_KWH } from './FactoryEnergy';
import {
  bufferCapacity,
  usedCapacity,
  PRODUCTION_BLUEPRINTS,
  type ProductionSite,
} from './Production';
import { POWERPACK, powerpackModules } from './Powerpack';
import { ROVER_BATTERY_WH } from './ServiceJobs';
import { TANK } from './Irrigation';

export function indicatorStats(ctx: FlowContext, site: ProductionSite) {
  const { id, blueprintId: type } = site,
    unit = ctx.data.units[id],
    lines = ctx.data.lines ?? [];
  const stats: { label: string; value: string }[] = [];
  const add = (label: string, value: string) => stats.push({ label, value });
  const circuit = ctx.circuits.get(id),
    def = MachineRegistry.get(type);
  const kw = (n: number) => Number(n.toFixed(2)) + ' kW';
  if (type === POWERPACK.host) {
    const count = powerpackModules(unit);
    add(
      'Stored',
      Number((unit?.reserveKwh ?? 0).toFixed(3)) + ' / ' + POWERPACK.capacityKwh * count + ' kWh'
    );
    add('Modules', count + ' / ' + POWERPACK.maxModules);
    add('Max rate', kw(POWERPACK.rateKw * count));
  } else if (type === 'hauler_01') {
    add(
      'Battery',
      Math.round(((unit?.energyWh ?? ROVER_BATTERY_WH) * 100) / ROVER_BATTERY_WH) + '%'
    );
    add(
      'Cargo',
      unit?.cargo ? unit.cargo.quantity + ' ' + getItemDisplayName(unit.cargo.itemId) : 'Empty'
    );
  } else if ((PRODUCTION_BLUEPRINTS as readonly string[]).includes(type)) {
    add('Buffer', usedCapacity(unit) + ' / ' + bufferCapacity(type));
    if (isModular(site))
      add('Active orders', String(unit?.bays?.filter((b) => b?.batches).length ?? 0));
    else if (type === 'replicator_01' || type === 'refinery_01' || type === 'industrial_factory_01')
      add('Batches left', String(unit?.batches ?? 0));
    else if (type === 'storage_depot_01')
      add('Item types', String(Object.values(unit?.stock ?? {}).filter((n) => n > 0).length));
    else if (unit?.oreDepositId) {
      const vein = ctx.data.ore?.deposits[unit.oreDepositId];
      if (vein) add('This vein', String(vein.capacity - vein.spent));
    }
  }
  if (circuit) {
    if (type === TANK)
      add('Stored', (ctx.stored[id] ?? 0).toFixed(1) + ' / ' + tankCapacity(site) + ' L');
    add('Clients', String(circuit.clients));
  }
  if (unit?.condition != null) add('Condition', Math.round(unit.condition) + '%');
  if (isModular(site)) {
    add('Demand', kw(ctx.disabled[id] ? 0 : motorDemand(unit)));
    if (unit?.meter) add('Battery', Math.round((100 * unit.meter.chargeKwh) / BATTERY_KWH) + '%');
  } else if (def) {
    const demand = getMachineDemandKw(def),
      generation = getMachineGenerationKw(def),
      internal = getMachineInternalPowerKw(def);
    if (generation)
      add('Generation', kw(ctx.disabled[id] ? 0 : ctx.generationKw?.get(id) ?? generation));
    if (demand)
      add(
        'Demand',
        kw(
          ctx.disabled[id]
            ? 0
            : ctx.growLights?.get(id)?.demandKw ?? demand * (wiredSites(ctx.sites, ctx.disabled, lines).has(id) ? 0.9 : 1)
        )
      );
    if (internal && stats.length < 4) add('Auxiliary', kw(ctx.disabled[id] ? 0 : internal));
  }
  const connections = lines.filter((l) => l.to === id || l.from === id);
  if (connections.length || stats.length < 2)
    add('Lines on', connections.filter((l) => !l.paused).length + ' / ' + connections.length);
  if (stats.length < 4) add('Grid supply', Math.round(ctx.efficiency * 100) + '%');
  return stats.slice(0, 4);
}
