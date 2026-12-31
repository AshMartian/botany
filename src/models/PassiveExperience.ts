import { SOL, type Resident } from '@/services/Residents';

/** A window is active simulation time, not wall-clock or offline time. */
export const PASSIVE_SOL_SECONDS = SOL;
export const FACTORY_UNITS_PER_XP = 5;
export const FACTORY_XP_CAP = 3;
export const HEALTHY_FRACTION = 0.8;
export const HEALTHY_THRESHOLD = 40;

export interface PassiveExperience {
  seconds: number;
  factoryCursor: number | null;
  currentlyWell: boolean;
  factoryUnits: number;
  healthySeconds: number;
  lastFactoryXp: number;
  lastWellbeingXp: number;
}
export function initialPassiveExperience(): PassiveExperience {
  return {
    seconds: 0,
    factoryCursor: null,
    currentlyWell: false,
    factoryUnits: 0,
    healthySeconds: 0,
    lastFactoryXp: 0,
    lastWellbeingXp: 0,
  };
}
export function restorePassiveExperience(value: unknown): PassiveExperience {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return initialPassiveExperience();
  const candidate = value as PassiveExperience;
  const integer = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
  if (
    !integer(candidate.seconds, SOL - 1) ||
    !(
      candidate.factoryCursor === null || integer(candidate.factoryCursor, Number.MAX_SAFE_INTEGER)
    ) ||
    typeof candidate.currentlyWell !== 'boolean' ||
    !integer(candidate.factoryUnits, FACTORY_UNITS_PER_XP * FACTORY_XP_CAP) ||
    !integer(candidate.healthySeconds, candidate.seconds) ||
    !integer(candidate.lastFactoryXp, FACTORY_XP_CAP) ||
    !integer(candidate.lastWellbeingXp, 1)
  )
    return initialPassiveExperience();
  return { ...candidate };
}
export function factoryRewardUnits(tier: number): number {
  return Number.isFinite(tier) ? Math.max(1, Math.min(3, Math.floor(tier))) : 1;
}
export function residentsWell(
  residents: readonly Resident[],
  settlers: number,
  disabled: Record<string, boolean>,
  essential: readonly string[]
): boolean {
  if (
    !Number.isSafeInteger(settlers) ||
    settlers < 1 ||
    residents.length !== settlers ||
    essential.length
  )
    return false;
  const healthy = residents.filter(
    (r) =>
      r.home &&
      !disabled[r.home] &&
      Math.min(r.nutrition, r.hydration, r.energy, r.social) >= HEALTHY_THRESHOLD
  ).length;
  return healthy / settlers >= HEALTHY_FRACTION;
}
export function projectPassiveExperience(state: PassiveExperience) {
  return {
    factory: Math.min(FACTORY_XP_CAP, Math.floor(state.factoryUnits / FACTORY_UNITS_PER_XP)),
    wellbeing: state.healthySeconds >= Math.ceil(SOL * HEALTHY_FRACTION) ? 1 : 0,
  };
}
/** Pure candidate; caller must save cursor, window and XP together. */
export function advancePassiveExperience(
  previous: PassiveExperience,
  factoryTotal: number | undefined,
  healthy: boolean
) {
  const total =
    factoryTotal !== undefined && Number.isSafeInteger(factoryTotal) && factoryTotal >= 0
      ? factoryTotal
      : previous.factoryCursor;
  // Keep the high-water mark if production is restored from an older snapshot.
  // Replaying already-counted batches must not mint the same reward again.
  const delta =
    total === null || previous.factoryCursor === null
      ? 0
      : Math.max(0, total - previous.factoryCursor);
  const cursor =
    previous.factoryCursor === null || total === null
      ? total ?? previous.factoryCursor
      : Math.max(total, previous.factoryCursor);
  const next = {
    ...previous,
    factoryCursor: cursor,
    currentlyWell: healthy,
    factoryUnits: Math.min(FACTORY_UNITS_PER_XP * FACTORY_XP_CAP, previous.factoryUnits + delta),
    healthySeconds: previous.healthySeconds + Number(healthy),
    seconds: previous.seconds + 1,
  };
  if (next.seconds < SOL) return { next, xp: 0 };
  const reward = projectPassiveExperience(next);
  return {
    next: {
      ...next,
      seconds: 0,
      factoryUnits: 0,
      healthySeconds: 0,
      lastFactoryXp: reward.factory,
      lastWellbeingXp: reward.wellbeing,
    },
    xp: reward.factory + reward.wellbeing,
  };
}
