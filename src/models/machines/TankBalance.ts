import type { SiteLine } from '@/models/building/SitePlan';
import type { Circuit, Quantities, Site } from './Irrigation';
import { routeShares, type Sink } from './BranchFlow';

/** Equalise the usable fill fraction, after serving consumers and pump outlets. */
export function balanceTanks(
  group: Site[],
  tanks: Site[],
  circuits: Map<string, Circuit>,
  stored: Quantities,
  reservations: Quantities,
  capacity: (site: Site) => number,
  lines: readonly SiteLine[]
) {
  const neighbours = new Map(group.map((s) => [s.id, [] as string[]]));
  for (const site of group)
    for (const next of circuits.get(site.id)!.links) {
      const edge = lines.find(
        (l) => (l.from === site.id && l.to === next.id) || (l.to === site.id && l.from === next.id)
      );
      if (edge?.split?.weight === 0) continue;
      neighbours.get(site.id)?.push(next.id);
      neighbours.get(next.id)?.push(site.id);
    }
  const remaining = new Set(tanks.map((t) => t.id));
  const amount = (id: string) => (stored[id] ?? 0) + circuits.get(id)!.storedDelta;
  const byId = new Map(tanks.map((tank) => [tank.id, tank]));
  const room = (id: string) => Math.max(0, capacity(byId.get(id)!) - (reservations[id] ?? 0));
  while (remaining.size) {
    const first = remaining.values().next().value as string;
    const seen = new Set([first]);
    const queue = [first];
    for (const id of queue)
      for (const next of neighbours.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    const component = [...remaining].filter((id) => seen.has(id));
    component.forEach((id) => remaining.delete(id));
    const totalCapacity = component.reduce((n, id) => n + room(id), 0);
    if (!totalCapacity) continue;
    // Balance pre-existing stock; newly produced water keeps its configured split.
    const fraction = component.reduce((n, id) => n + (stored[id] ?? 0), 0) / totalCapacity;
    const receivers = component.filter((id) => (stored[id] ?? 0) < room(id) * fraction - 1e-9);
    for (const from of component) {
      const available = Math.min(
        1,
        Math.max(0, (stored[from] ?? 0) - room(from) * fraction),
        Math.max(0, amount(from))
      );
      const sinks: Sink[] = [];
      const oriented = new Map<string, SiteLine>();
      let maxReserve = 0;
      for (const to of receivers) {
        // Reserves on any paid span protect water at the source, in either direction.
        const pending = [{ id: from, reserve: 0, path: [] as SiteLine[] }];
        const visited = new Set([from]);
        let reserve = Infinity,
          path: SiteLine[] = [];
        for (const current of pending) {
          if (current.id === to) {
            reserve = current.reserve;
            path = current.path;
            break;
          }
          for (const next of neighbours.get(current.id) ?? []) {
            if (visited.has(next)) continue;
            visited.add(next);
            const edge = lines.find(
              (l) =>
                (l.from === current.id && l.to === next) || (l.to === current.id && l.from === next)
            );
            let directed = edge;
            if (edge && edge.from !== current.id) {
              const key = edge.id + ':reverse';
              if (!oriented.has(key)) oriented.set(key, { ...edge, from: current.id, to: next });
              directed = oriented.get(key)!;
            }
            pending.push({
              id: next,
              reserve: Math.max(current.reserve, edge?.reserve ?? 0),
              path: directed ? [...current.path, directed] : current.path,
            });
          }
        }
        const capacity = Math.min(
          Math.max(0, amount(from) - reserve),
          Math.max(0, room(to) * fraction - amount(to)),
          Math.max(0, room(to) - amount(to))
        );
        if (capacity > 0 && Number.isFinite(reserve)) maxReserve = Math.max(maxReserve, reserve);
        sinks.push({
          path,
          capacity,
          receive(move) {
            circuits.get(from)!.storedDelta -= move;
            circuits.get(to)!.storedDelta += move;
          },
        });
      }
      routeShares(Math.min(available, Math.max(0, amount(from) - maxReserve)), sinks);
    }
  }
  for (const tank of tanks) {
    const circuit = circuits.get(tank.id)!;
    circuit.litresPerMinute = Math.abs(circuit.storedDelta) * 60;
  }
}
