import type { SiteLine } from '../building/SitePlan';
import { forkKey } from './BranchFlow';
import type { ProductionSite } from './Production';

export interface ConveyorChoice {
  path: SiteLine[];
  source: ProductionSite;
  destination: ProductionSite;
  item: string;
  urgency?: number;
}

type Shares = Record<string, number>;

const outlet = (line: SiteLine) => JSON.stringify(['outlet', forkKey(line), line.id]);
const family = (line: SiteLine) => JSON.stringify(['fork', forkKey(line)]);
const clock = (line: SiteLine) =>
  JSON.stringify(['clock', forkKey(line), line.split?.priority ?? 1]);
const source = (choice: ConveyorChoice) => JSON.stringify(['source', choice.source.id]);
const cargo = (choice: ConveyorChoice) => JSON.stringify(['cargo', choice.source.id, choice.item]);
const finish = (shares: Shares, line: SiteLine) =>
  Math.max(shares[outlet(line)] ?? 0, shares[clock(line)] ?? 0) + 100 / (line.split?.weight ?? 100);

export function recordTurn(shares: Shares, choice: ConveyorChoice) {
  for (const line of choice.path) shares[outlet(line)] = finish(shares, line);
  for (const key of [source(choice), cargo(choice), ...choice.path.map(family)])
    shares[key] = (shares[key] ?? 0) + 1;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Compare siblings only. Manual filters and Auto at a site own distinct budgets. */
export function compareOutlets(
  shares: Shares,
  a: SiteLine,
  b: SiteLine,
  urgency?: ReadonlyMap<string, number>
) {
  return (
    compare(forkKey(a), forkKey(b)) ||
    (b.split?.priority ?? 1) - (a.split?.priority ?? 1) ||
    (urgency?.get(b.id) ?? 0) - (urgency?.get(a.id) ?? 0) ||
    finish(shares, a) - finish(shares, b) ||
    compare(a.id, b.id)
  );
}

/** Resolve upstream choices before their descendants. A subtree gets a
 * single vote at its parent, even if it has many items, sources or sinks.
 * Losing paths may still compete for the next independent slot this tick. */
export function nextTurn(choices: ConveyorChoice[], shares: Shares) {
  // Start newly active outlets at the fork's current virtual time. Idle
  // history is not a delivery debt. Numeric clocks remain plain saved data.
  const active = new Map<string, { urgency: number; lines: SiteLine[] }>();
  for (const choice of choices)
    for (const line of choice.path) {
      const key = clock(line),
        urgency = choice.urgency ?? 0;
      const group = active.get(key);
      if (!group || urgency > group.urgency) active.set(key, { urgency, lines: [line] });
      else if (urgency === group.urgency && !group.lines.some((other) => other.id === line.id))
        group.lines.push(line);
    }
  for (const [key, { lines }] of active) {
    const served = lines.flatMap((line) =>
      shares[outlet(line)] === undefined ? [] : [shares[outlet(line)]]
    );
    const previous = Math.max(shares[key] ?? 0, served.length ? Math.min(...served) : 0);
    for (const line of lines) shares[outlet(line)] ??= previous;
    shares[key] = Math.max(
      previous,
      Math.min(...lines.map((line) => Math.max(previous, shares[outlet(line)] ?? 0)))
    );
  }
  if (choices.length === 1) return choices[0];
  const urgency = new Map<string, number>();
  for (const choice of choices)
    for (const line of choice.path)
      urgency.set(line.id, Math.max(urgency.get(line.id) ?? 0, choice.urgency ?? 0));
  const forks = new Map<string, Set<string>>();
  for (const { path } of choices) {
    for (const line of path) {
      const key = forkKey(line);
      const outlets = forks.get(key) ?? new Set<string>();
      outlets.add(line.id);
      forks.set(key, outlets);
    }
  }
  // Only competing outlets affect this turn. Order the forks by actual
  // path dependencies, including unequal numbers of hops before a merge.
  const pending = [...forks].filter(([, ids]) => ids.size > 1).sort(([a], [b]) => compare(a, b));
  const before = new Map(pending.map(([key]) => [key, new Set<string>()]));
  for (const { path } of choices) {
    let previous: string | undefined;
    for (const line of path) {
      const key = forkKey(line);
      const parents = before.get(key);
      if (!parents) continue;
      if (previous) parents.add(previous);
      previous = key;
    }
  }
  let remaining = choices;
  while (pending.length && remaining.length > 1) {
    // Two acyclic routes from different sources may traverse the same
    // forks in opposite order. Break that dependency tie by stable ID.
    const first = pending.findIndex(([key]) => !before.get(key)?.size);
    const [[key, outlets]] = pending.splice(Math.max(0, first), 1);
    for (const parents of before.values()) parents.delete(key);
    const eligible = remaining.map((c) => c.path.find((l) => outlets.has(l.id)));
    const winner = eligible
      .filter((l): l is SiteLine => !!l)
      .sort((a, b) => compareOutlets(shares, a, b, urgency))[0];
    remaining = remaining.filter((_, i) => !eligible[i] || eligible[i]?.id === winner?.id);
  }
  // Fair turns at merges and between mixed items use independent counters.
  // Stable IDs settle a tie even if the graph was loaded in another order.
  function separateForks(a: ConveyorChoice, b: ConveyorChoice) {
    if (a.source.id !== b.source.id || a.item !== b.item) return 0;
    const i = a.path.findIndex((l, i) => l.id !== b.path[i]?.id);
    if (i === -1 || !b.path[i]) return 0;
    return (shares[family(a.path[i])] ?? 0) - (shares[family(b.path[i])] ?? 0);
  }
  const rank = (choice: ConveyorChoice) =>
    JSON.stringify([choice.source.id, choice.item, ...choice.path.map((l) => l.id)]);
  return [...remaining].sort(
    (a, b) =>
      (shares[source(a)] ?? 0) - (shares[source(b)] ?? 0) ||
      (shares[cargo(a)] ?? 0) - (shares[cargo(b)] ?? 0) ||
      compare(source(a), source(b)) ||
      compare(cargo(a), cargo(b)) ||
      separateForks(a, b) ||
      compare(rank(a), rank(b))
  )[0];
}
