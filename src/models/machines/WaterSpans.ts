import type { Circuit } from './Irrigation';

// routeWater builds a forest. The net consumption on one side of an edge
// determines its signed flow, even when several pumps and tanks share a pipe.
export function waterSpans(circuits: ReadonlyMap<string, Circuit>) {
  const edges = new Map<string, string[]>(),
    balance = new Map<string, number>();
  for (const [id, c] of circuits) {
    edges.set(id, []);
    balance.set(id, c.source ? c.litresPerMinute : (c.storedDelta - c.drawn) * 60);
  }
  for (const [id, c] of circuits)
    for (const { id: other } of c.links) {
      if (!edges.has(other)) continue;
      edges.get(id)?.push(other);
      edges.get(other)?.push(id);
    }
  const parent = new Map<string, string>(),
    order: string[] = [];
  for (const id of circuits.keys()) {
    if (parent.has(id)) continue;
    parent.set(id, id);
    const stack = [id];
    while (stack.length) {
      const here = stack.pop() as string;
      order.push(here);
      for (const next of edges.get(here) ?? []) {
        if (parent.has(next)) continue;
        parent.set(next, here);
        stack.push(next);
      }
    }
  }
  for (const id of order.reverse()) {
    const up = parent.get(id);
    if (up && up !== id) balance.set(up, (balance.get(up) ?? 0) + (balance.get(id) ?? 0));
  }
  return (a: string, b: string) => {
    const value =
      parent.get(b) === a ? balance.get(b) : parent.get(a) === b ? -(balance.get(a) ?? 0) : 0;
    return value && Math.abs(value) > 1e-7 ? value : 0;
  };
}
