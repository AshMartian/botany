import { MachineRegistry, getMachineDemandKw } from './MachineSDK';

export interface ActiveHours {
  /** Whole solar hours at the site. Equal endpoints mean 24 hours. */
  startHour: number;
  endHour: number;
}

export function supportsActiveHours(site: { blueprintId: string }): boolean {
  const def = MachineRegistry.get(site.blueprintId);
  return !!def && getMachineDemandKw(def) > 0;
}

export function activeHours(value?: ActiveHours): ActiveHours | undefined {
  if (!value || !Number.isFinite(value.startHour) || !Number.isFinite(value.endHour)) return;
  const hour = (n: number) => Math.max(0, Math.min(23, Math.trunc(n)));
  return { startHour: hour(value.startHour), endHour: hour(value.endHour) };
}

export function inActiveHours(hours: ActiveHours | undefined, localHour: number): boolean {
  if (!hours) return true;
  const { startHour, endHour } = hours;
  return startHour < endHour
    ? localHour >= startHour && localHour < endHour
    : localHour >= startHour || localHour < endHour;
}

// Solar noon is 12. Split darkness at midnight to compare the two intervals.
// Only a peak estimate is needed for the existing constant-draw reserve meter.
export function overlapsNight(hours: ActiveHours, nightHours: number) {
  const { startHour, endHour } = hours;
  return (
    nightHours > 0 &&
    (startHour >= endHour || startHour < nightHours / 2 || endHour > 24 - nightHours / 2)
  );
}

/** Never store clock-derived states alongside persistent manual overrides. */
export function effectiveDisabled(
  manual: Record<string, boolean>,
  scheduledOff: ReadonlySet<string>
): Record<string, boolean> {
  if (!scheduledOff.size) return manual;
  const disabled = { ...manual };
  for (const id of scheduledOff) disabled[id] = true;
  return disabled;
}

/** All synchronous simulation passes share the same snapshot. Restore the
 * manual switches before the enclosing draft is persisted, even on error. */
export function runDuringActiveHours<T>(
  colony: { disabled: Record<string, boolean> },
  scheduledOff: ReadonlySet<string>,
  step: () => T
): T {
  if (!scheduledOff.size) return step();
  const manual = colony.disabled;
  colony.disabled = effectiveDisabled(manual, scheduledOff);
  try {
    return step();
  } finally {
    colony.disabled = manual;
  }
}
