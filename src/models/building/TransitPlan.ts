import { MAX_DECKS } from './FloorPlan';
export interface RoutePlan {
  from: string;
  to: string;
  levelA: number;
  levelB: number;
  kind: 'bridge' | 'tube';
  rise: number;
  roadLift: number;
}

export function connects(plan: Pick<RoutePlan, 'from' | 'to'>, a: string, b: string) {
  return (plan.from === a && plan.to === b) || (plan.from === b && plan.to === a);
}

// A pair owns one corridor. Preserve the original direction when editing
// from the far end, since the road runs to the right of the pressure sleeve.
export function validTransitPlans(input: unknown): input is RoutePlan[] {
  if (!Array.isArray(input)) return false;
  const pairs = new Set<string>();
  const level = (v: number) => Number.isInteger(v) && v >= 0 && v < MAX_DECKS;
  for (const p of input as RoutePlan[]) {
    if (
      !p ||
      typeof p.from !== 'string' ||
      !p.from ||
      typeof p.to !== 'string' ||
      !p.to ||
      p.from === p.to ||
      (p.kind !== 'tube' && p.kind !== 'bridge')
    )
      return false;
    const pair = JSON.stringify([p.from, p.to].sort());
    if (pairs.has(pair)) return false;
    pairs.add(pair);
    if (p.levelA === -1 && p.levelB === -1) {
      if (p.kind !== 'tube' || p.rise !== 0 || p.roadLift !== 0) return false;
    } else if (
      !level(p.levelA) ||
      !level(p.levelB) ||
      !Number.isFinite(p.rise) ||
      p.rise < 0 ||
      p.rise > 6 ||
      !Number.isFinite(p.roadLift) ||
      p.roadLift < 0 ||
      p.roadLift > 10
    )
      return false;
  }
  return true;
}
