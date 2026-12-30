import { beltAccepts, type LineDraft } from '@/models/building/SitePlan';
import type { ProductionSite } from './Production';
import { beltSourceOutputs } from './BeltSource';

/** Reject only newly requested Auto routes whose fixed producer has no
 * compatible output. Existing paid routes and configurable processors may
 * remain in place while their destinations or recipes change. */
export function newAutoBeltIssue(line: LineDraft, sites: readonly ProductionSite[]): string | undefined {
  if (line.kind !== 'belt' || !line.auto) return;
  const source = sites.find((site) => site.id === line.from);
  const destination = sites.find((site) => site.id === line.to);
  if (!source || !destination || source.blueprintId !== 'refinery_01') return;
  const outputs = beltSourceOutputs(source.blueprintId);
  if (outputs?.length && !outputs.some((item) => beltAccepts(destination.blueprintId, item)))
    return 'No Refinery output is accepted here. Choose a Replicator or storage, or select manual cargo.';
}
