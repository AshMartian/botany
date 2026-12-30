import type { SiteLine } from '@/models/building/SitePlan';
import type { Circuit, Quantities, Site } from './Irrigation';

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
    const fraction = component.reduce((n, id) => n + amount(id), 0) / totalCapacity;
    const receivers = component.filter((id) => amount(id) < room(id) * fraction - 1e-9);
    for (const from of component) {
      let available = Math.min(1, Math.max(0, amount(from) - room(from) * fraction));
      for (const to of receivers) {
        // Reserves on any paid span protect water at the source, in either direction.
        const pending = [{ id: from, reserve: 0 }];
        const visited = new Set([from]);
        let reserve = Infinity;
        for (const current of pending) {
          if (current.id === to) {
            reserve = current.reserve;
            break;
          }
          for (const next of neighbours.get(current.id) ?? []) {
            if (visited.has(next)) continue;
            visited.add(next);
            const edge = lines.find(
              (l) =>
                (l.from === current.id && l.to === next) || (l.to === current.id && l.from === next)
            );
            pending.push({ id: next, reserve: Math.max(current.reserve, edge?.reserve ?? 0) });
          }
        }
        const move = Math.min(
          available,
          Math.max(0, amount(from) - reserve),
          Math.max(0, room(to) * fraction - amount(to))
        );
        if (move <= 1e-9) continue;
        circuits.get(from)!.storedDelta -= move;
        circuits.get(to)!.storedDelta += move;
        available -= move;
      }
    }
  }
  for (const tank of tanks) {
    const circuit = circuits.get(tank.id)!;
    circuit.litresPerMinute = Math.abs(circuit.storedDelta) * 60;
  }
}
