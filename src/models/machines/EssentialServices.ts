/** Active simulation time only. Existing residents evacuate; they never die. */
export const SHORTAGE_GRACE_SECONDS = 60;
export const EVACUATION_INTERVAL_SECONDS = 30;
export interface EssentialShortage {
  active: boolean;
  remaining: number;
  elapsed: number;
  evacuated: number;
}
export function newShortage(): EssentialShortage {
  return { active: false, remaining: SHORTAGE_GRACE_SECONDS, elapsed: 0, evacuated: 0 };
}
export function advanceShortage(state: EssentialShortage, shortage: boolean): boolean {
  if (!shortage) {
    state.active = false;
    state.elapsed = 0;
    state.remaining = SHORTAGE_GRACE_SECONDS;
    return false;
  }
  state.active = true;
  state.elapsed++;
  state.remaining = Math.max(0, state.remaining - 1);
  if (state.remaining > 0) return false;
  state.evacuated++;
  state.remaining = EVACUATION_INTERVAL_SECONDS;
  return true;
}
export function restoreShortage(value: unknown): EssentialShortage {
  if (value === undefined) return newShortage();
  const s = value as EssentialShortage;
  if (
    !s ||
    typeof s.active !== 'boolean' ||
    !Number.isInteger(s.remaining) ||
    s.remaining < 0 ||
    s.remaining > 60 ||
    !Number.isInteger(s.elapsed) ||
    s.elapsed < 0 ||
    !Number.isInteger(s.evacuated) ||
    s.evacuated < 0
  )
    throw new Error('Invalid essential-service clock.');
  return { ...s };
}
