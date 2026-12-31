import { usedCapacity, bufferCapacity } from './Production';
import { wireRelay, type SiteLine } from '@/models/building/SitePlan';
import type { automationFlow, FlowContext } from './AutomationFlow';

export interface FaultLeg {
  from: string;
  to: string;
  line?: SiteLine;
  /** The fault is in the span itself (paused or holding a reserve). */
  stopOnLine?: boolean;
}
type Network = ReturnType<typeof automationFlow>;

// Trace only known dependencies. In particular, a shared grid outage doesn't
// identify a particular generator, and a running conveyor isn't a fault.
export function faultTrails(ctx: FlowContext, flow: Network, inlets: Record<string, string> = {}) {
  const lines = ctx.data.lines ?? [];
  const byId = new Map(lines.map((l) => [l.id, l]));
  const sites = new Map(ctx.sites.map((s) => [s.id, s]));
  const incoming = new Map<string, SiteLine[]>();
  const outgoing = new Map<string, SiteLine[]>();
  for (const line of lines) {
    const outputs = outgoing.get(line.from) ?? [];
    outputs.push(line);
    outgoing.set(line.from, outputs);
    const feeds = incoming.get(line.to) ?? [];
    feeds.push(line);
    incoming.set(line.to, feeds);
  }
  const pipes = new Map<string, string[]>();
  function link(a: string, b: string) {
    const adjacent = pipes.get(a) ?? [];
    adjacent.push(b);
    pipes.set(a, adjacent);
  }
  for (const [id, c] of ctx.circuits)
    for (const other of c.links) {
      link(id, other.id);
      link(other.id, id);
    }
  // A dry well can be several hose joints upstream. Follow the actual
  // allocated water tree, including automatic hoses and reversed pipes.
  const dryNext = new Map<string, string>();
  const queue = [...ctx.circuits].filter(([, c]) => c.status === 'Dry lens').map(([id]) => id);
  const visited = new Set(queue);
  for (const id of queue)
    for (const next of pipes.get(id) ?? []) {
      if (visited.has(next) || ctx.circuits.get(next)?.status !== 'No water') continue;
      visited.add(next);
      dryNext.set(next, id);
      queue.push(next);
    }
  const legs = new Map<string, FaultLeg>();
  const sources = new Map<string, string>();
  const causes = new Map<string, { id: string; reason: string }>();
  for (const [start, reading] of flow.machines) {
    if (reading.state !== 'blocked') continue;
    const path: FaultLeg[] = [];
    const seen = new Set<string>();
    let id = start,
      reason = reading.label,
      resource: string | undefined;
    let stopOnLine = false,
      arriving = false;
    while (!seen.has(id)) {
      seen.add(id);
      const r = flow.machines.get(id);
      if (!r) break;
      if (r.state === 'paused') {
        reason = r.label;
        break;
      }
      const feeds = incoming.get(id) ?? [];
      let line = r.follow ? byId.get(r.follow) : undefined;
      let next = r.state === 'blocked' && !line ? r.follow : undefined;
      if (r.state === 'blocked') {
        reason = r.label;
        resource = r.need?.itemId;
        const unit = ctx.data.units[id];
        if (unit && next && unit.sourceId === next) resource = unit.itemId;
        // A full buffer can be backed up by a full or disabled receiver.
        // Only follow outlets that can actually carry the stock on hand.
        if (
          !next &&
          !line &&
          unit &&
          !resource &&
          ctx.efficiency > 0 &&
          usedCapacity(unit) >= bufferCapacity(sites.get(id)?.blueprintId ?? '')
        ) {
          const outlets = (outgoing.get(id) ?? []).filter(
            (l) => l.kind === 'belt' && unit.stock[l.item] > l.reserve
          );
          if (
            !outlets.some((l) => ['running', 'ready'].includes(flow.lines.get(l.id)?.state ?? ''))
          )
            line =
              outlets.find((l) => flow.lines.get(l.id)?.follow === l.to) ??
              outlets.find((l) => l.paused);
        }
        if (wireRelay(sites.get(id)?.blueprintId))
          line =
            feeds.find((l) => l.kind === 'wire' && !l.paused) ??
            feeds.find((l) => l.kind === 'wire');
        const circuit = ctx.circuits.get(id);
        if (circuit && ctx.efficiency > 0) {
          next = dryNext.get(id) ?? next;
          if (circuit.status === 'Selected inlet offline')
            next = feeds.find((l) => l.kind === 'pipe' && !l.paused)?.from ?? inlets[id];
          if (next)
            line = lines.find(
              (l) =>
                l.kind === 'pipe' &&
                !l.paused &&
                ((l.from === next && l.to === id) || (l.from === id && l.to === next))
            );
        }
      } else if (resource && sites.get(id)?.blueprintId === 'storage_depot_01') {
        // An empty intermediate depot can itself be waiting for the same material.
        const inputs = feeds.filter((l) => l.kind === 'belt' && l.item === resource);
        line =
          inputs.find((l) => flow.lines.get(l.id)?.state === 'running') ??
          inputs.find((l) => !l.paused) ??
          inputs[0];
      } else break;
      if (!line && resource && !next)
        line = feeds.find((l) => l.kind === 'belt' && l.item === resource);
      if (line) {
        const status = flow.lines.get(line.id);
        if (!status) break;
        if (status.state === 'running' || status.state === 'ready') {
          arriving = true;
          break;
        }
        next = line.from === id ? line.to : line.from;
        if (!sites.has(next)) break;
        if (line.kind === 'belt' && !line.paused) {
          if (status.follow !== next) break;
          resource = next === line.from ? line.item : undefined;
        }
        stopOnLine =
          line.paused ||
          (line.kind === 'belt' &&
            next === line.from &&
            line.reserve > 0 &&
            !ctx.disabled[next] &&
            flow.machines.get(next)?.state !== 'paused');
        reason = line.paused ? 'Line paused' : status.label;
      }
      if (!next || !sites.has(next)) break;
      if (seen.has(next)) {
        // A loop has no single source. Don't point players in circles.
        path.length = 0;
        reason = 'Check supply loop';
        id = start;
        break;
      }
      path.push({ from: id, to: next, line, stopOnLine });
      if (stopOnLine) break;
      id = next;
    }
    if (arriving) continue;
    if (!stopOnLine) sources.set(id, reason);
    for (const leg of path) {
      legs.set(leg.line?.id ?? JSON.stringify([leg.from, leg.to]), leg);
      causes.set(leg.from, { id: stopOnLine ? '' : id, reason });
    }
  }
  return { legs, sources, causes };
}
