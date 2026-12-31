import type { ProductionSite, ProductionUnit } from './Production';
import { automationCapability } from './MachineAutomation';

/** Compatibility facade for existing route selectors. */
export function beltSourceOutputs(blueprintId: string): string[] | undefined {
  const outputs = automationCapability(blueprintId).outputs();
  return outputs === undefined ? undefined : [...outputs];
}
export function beltSourceAvailable(site: ProductionSite | undefined, unit: ProductionUnit | undefined, item: string): number {
  return site ? automationCapability(site.blueprintId).exportable(site, unit, item) : (unit?.stock[item] ?? 0);
}
