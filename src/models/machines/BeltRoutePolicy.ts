import type { LineDraft } from '@/models/building/SitePlan';
import type { ProductionSite } from './Production';
import { automationCapability } from './MachineAutomation';

/** Reject only new routes whose immutable output catalog cannot ever feed the receiver. */
export function newAutoBeltIssue(line: LineDraft, sites: readonly ProductionSite[]): string | undefined {
  if (line.kind !== 'belt' || !line.auto) return;
  const source = sites.find((site) => site.id === line.from);
  const destination = sites.find((site) => site.id === line.to);
  if (!source || !destination) return;
  const producer = automationCapability(source.blueprintId);
  const outputs = producer.outputs();
  if (producer.fixedOutputs && outputs?.length && !outputs.some((item) => automationCapability(destination.blueprintId).accepts(item)))
    return 'No source output is accepted here. Choose a compatible receiver or select manual cargo.';
}
