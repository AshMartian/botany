import { gasPipe } from './PipeMedia';
import type { SiteLine } from '../building/SitePlan';

export interface Split {
  weight: number;
  priority: number;
}
export function validSplit(value: Split) {
  return (
    !!value &&
    Number.isInteger(value.weight) &&
    value.weight >= 0 &&
    value.weight <= 100 &&
    Number.isInteger(value.priority) &&
    value.priority >= 0 &&
    value.priority <= 2
  );
}
export function sameFork(a: SiteLine, b: SiteLine) {
  return forkKey(a) === forkKey(b);
}
export function forkKey(l: SiteLine) {
  return JSON.stringify([
    l.from,
    l.kind,
    l.kind === 'belt' && l.auto ? '*auto*' : l.kind === 'belt' || gasPipe(l) ? l.item : '',
  ]);
}

// Integer percentages with largest-remainder rounding, including after adding/removing a leg.
export function percentages(
  lines: readonly Pick<SiteLine, 'id' | 'split'>[],
  change?: { id: string; value: number }
): Split[] {
  const rest = lines.filter((l) => l.id !== change?.id);
  const weights = rest.map((l) => l.split?.weight ?? 100 / lines.length);
  const sum = weights.reduce((a, b) => a + b, 0);
  const budget = 100 - (change?.value ?? 0);
  const exact = weights.map((w) => (sum ? (budget * w) / sum : budget / rest.length));
  const result = exact.map(Math.floor);
  const left = budget - result.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, rem: x - result[i] })).sort((a, b) => b.rem - a.rem);
  for (const { i } of order.slice(0, left)) result[i]++;
  let i = 0;
  return lines.map((l) => ({
    priority: l.split?.priority ?? 1,
    weight: l.id === change?.id ? change.value : result[i++],
  }));
}

interface Demand {
  capacity: number;
  weight: number;
  priority: number;
}
// Saturate small sinks, then redistribute unused shares within the tier before spilling down.
export function distribute(amount: number, requests: Demand[]) {
  const sent = requests.map(() => 0);
  for (const tier of [...new Set(requests.map((request) => request.priority))].sort(
    (a, b) => b - a
  )) {
    if (amount <= 1e-10) break;
    let open = requests
      .map((_, i) => i)
      .filter(
        (i) => requests[i].priority === tier && requests[i].weight > 0 && requests[i].capacity > 0
      );
    while (open.length && amount > 1e-10) {
      const share = amount / open.reduce((n, i) => n + requests[i].weight, 0);
      for (const i of open) {
        const n = Math.min(requests[i].capacity - sent[i], share * requests[i].weight);
        sent[i] += n;
        amount -= n;
      }
      open = open.filter((i) => requests[i].capacity - sent[i] > 1e-10);
    }
  }
  return sent;
}

export interface Sink {
  path: SiteLine[];
  capacity: number;
  receive: (amount: number) => void;
}
// Collapse unregulated spans. Each fork receives a single budget even when an
// outlet feeds multiple downstream consumers. Closed subtrees claim nothing.
export function routeShares(
  amount: number,
  sinks: Sink[],
  equal = false,
  limit?: (line: SiteLine) => number,
  priority?: (line: SiteLine) => number
) {
  function tree(group: Sink[], depth: number): Demand & { send: (n: number) => void } {
    const children = new Map<SiteLine, Sink[]>();
    const branches: (Demand & { send: (n: number) => void })[] = [];
    for (const s of group) {
      const line = s.path[depth];
      if (!line)
        branches.push({
          capacity: s.capacity,
          weight: equal ? 1 : s.capacity,
          priority: 1,
          send: s.receive,
        });
      else {
        if (!children.has(line)) children.set(line, []);
        children.get(line)?.push(s);
      }
    }
    // Separate unrelated forks sharing the same upstream source.
    const forks = new Map<string, typeof branches>();
    for (const [line, targets] of children) {
      const child = tree(targets, depth + 1);
      const list = forks.get(line.from) ?? [];
      list.push({
        ...child,
        ...line.split,
        priority: priority?.(line) ?? line.split?.priority ?? child.priority,
        capacity: Math.min(child.capacity, limit?.(line) ?? Infinity),
      });
      forks.set(line.from, list);
    }
    function combine(list: typeof branches) {
      const capacity = list.reduce((n, b) => n + (b.weight > 0 ? b.capacity : 0), 0);
      return {
        capacity,
        weight: equal ? 1 : capacity,
        priority: 1,
        send(n: number) {
          distribute(n, list).forEach((v, i) => {
            if (v > 0) list[i].send(v);
          });
        },
      };
    }
    for (const list of forks.values()) branches.push(combine(list));
    return combine(branches);
  }
  tree(
    sinks.filter((s) => s.capacity > 1e-10),
    0
  ).send(amount);
}
