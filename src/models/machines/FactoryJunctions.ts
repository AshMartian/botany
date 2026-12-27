import { percentages, validSplit, type Split } from './BranchFlow';
import type { FactoryBelt } from './FactoryBays';
export const beltKey = (belt: FactoryBelt) => belt.from + '>' + belt.to + ':' + belt.item;

export type JunctionSide = 'split' | 'merge';
export function junction(belts: FactoryBelt[], b: FactoryBelt, side: JunctionSide) {
  const key = side === 'split' ? 'from' : 'to';
  // Returns to the shared buffer never compete for an inlet slot.
  if (side === 'merge' && b.to === -1) return [];
  return belts.filter((other) => other[key] === b[key] && other.item === b.item);
}
export function shares(
  group: FactoryBelt[],
  side: JunctionSide,
  change?: { id: string; value: number }
) {
  return percentages(
    group.map((b) => ({ id: beltKey(b), split: b[side] })),
    change
  );
}
export function tuneJunction(
  belts: FactoryBelt[],
  key: string,
  side: JunctionSide,
  value: Split | null
) {
  const b = belts.find((x) => beltKey(x) === key);
  if (!b || !['split', 'merge'].includes(side) || (value !== null && !validSplit(value)))
    throw Error('Choose a belt, share and priority.');
  const group = junction(belts, b, side);
  if (group.length < 2) throw Error('Connect a second belt first.');
  const next = value && shares(group, side, { id: key, value: value.weight });
  group.forEach((leg, i) => {
    if (next && value) leg[side] = leg === b ? { ...value } : next[i];
    else delete leg[side];
    delete leg[side === 'merge' ? 'mergeCredit' : 'splitCredit'];
  });
}
export function resizeJunctions(belts: FactoryBelt[], b: FactoryBelt) {
  for (const side of ['split', 'merge'] as const) {
    const group = junction(belts, b, side);
    const next = shares(group, side);
    const manual = group.some((x) => x[side]);
    group.forEach((leg, i) => {
      if (group.length <= 1) delete leg[side];
      else if (manual) leg[side] = next[i];
      delete leg[side === 'merge' ? 'mergeCredit' : 'splitCredit'];
    });
  }
}
export const acceptsLoad = (b: FactoryBelt) => b.split?.weight !== 0 && b.merge?.weight !== 0;

// Smooth weighted round-robin. Only available legs earn turns. A tier must
// exhaust its capacity before lower priorities can take the remainder.
export function allocateLoads(
  group: FactoryBelt[],
  side: JunctionSide,
  quantity: number,
  capacity: (b: FactoryBelt) => number
) {
  const credit = side === 'split' ? 'splitCredit' : 'mergeCredit';
  const legs = group.map((b) => ({
    b,
    left: capacity(b),
    weight: b[side]?.weight ?? 1,
    priority: b[side]?.priority ?? 1,
  }));
  const loads = new Map<FactoryBelt, number>();
  for (let tier = 2; tier >= 0 && quantity > 0; tier--) {
    const candidates = legs.filter((l) => l.priority === tier && l.weight > 0);
    while (quantity > 0) {
      const open = candidates.filter((l) => l.left > 0);
      if (!open.length) break;
      const total = open.reduce((n, l) => n + l.weight, 0);
      if (open.length > 1)
        for (const { b, weight } of open) b[credit] = (b[credit] ?? 0) + weight / total;
      const winner = open.reduce((a, b) =>
        (b.b[credit] ?? 0) > (a.b[credit] ?? 0) + 1e-9 ? b : a
      );
      if (open.length > 1) winner.b[credit] = (winner.b[credit] ?? 0) - 1;
      const take = open.length === 1 ? Math.min(quantity, winner.left) : 1;
      loads.set(winner.b, (loads.get(winner.b) ?? 0) + take);
      winner.left -= take;
      quantity -= take;
    }
  }
  return loads;
}
