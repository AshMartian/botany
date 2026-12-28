import { BuildRegistry } from '@/models/building/BuildRegistry';
import { kinds, port, type LineKind } from '@/models/building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { atmosphericProcess } from './AtmosphericProcessing';
import { MachineRegistry, createFallbackMachineDefinition } from './MachineSDK';
import { PRODUCTION_BLUEPRINTS, bufferCapacity } from './Production';
import { gases } from './PipeMedia';

export function definitionForSite(site: Pick<PlacedBuildingData, 'id' | 'blueprintId'>) {
  const bp = BuildRegistry.getById(site.blueprintId);
  return (
    MachineRegistry.get(site.blueprintId) ??
    createFallbackMachineDefinition(site.blueprintId, {
      title: bp?.name,
      subtitle: bp?.description,
      category: bp?.category,
    })
  );
}
export function inspectorCapabilities(site: Pick<PlacedBuildingData, 'id' | 'blueprintId'>) {
  const type = site.blueprintId,
    production = (PRODUCTION_BLUEPRINTS as readonly string[]).includes(type);
  return {
    production,
    inventory:
      (production && (bufferCapacity(type) > 0 || type === 'hauler_01')) ||
      type === 'water_tank_01',
    replicator: type === 'replicator_01',
    utilityWater: type === 'water_tank_01',
    excavator: type === 'excavator_01',
    hauler: type === 'hauler_01',
    trade: type === 'landing_pad_01',
  };
}
export interface BuildingConnection {
  kind: LineKind;
  source: boolean;
  item?: string;
  label: string;
}
export function buildingConnections(
  site: Pick<PlacedBuildingData, 'id' | 'blueprintId'>
): BuildingConnection[] {
  const result: BuildingConnection[] = [];
  const plant = atmosphericProcess(site.blueprintId);
  for (const kind of kinds)
    for (const source of [false, true]) {
      if (port(kind, site.blueprintId, source))
        result.push({
          kind,
          source,
          item: kind === 'pipe' ? 'water' : undefined,
          label:
            (kind === 'wire' ? 'Power' : kind === 'belt' ? 'Conveyor' : 'Water pipe') +
            (source ? ' out' : ' in'),
        });
    }
  for (const [item, gas] of Object.entries(gases))
    for (const source of [false, true]) {
      if (plant && (!source || !plant.outputs[item])) continue;
      if (port('pipe', site.blueprintId, source, item))
        result.push({
          kind: 'pipe',
          source,
          item,
          label: gas.name + ' pipe ' + (source ? 'out' : 'in'),
        });
    }
  return result;
}
