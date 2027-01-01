/** Agent-editable timing in milliseconds; contact is an observed frame, never a timer grant. */
export const actionMotions = {
  Pick: { anticipation: 185, contact: 365, releaseDelay: 20, recovery: 260 },
  Dig: { anticipation: 130, contact: 315, releaseDelay: 20, recovery: 260 },
  Raise: { anticipation: 130, contact: 315, releaseDelay: 20, recovery: 260 },
  Flatten: { anticipation: 130, contact: 315, releaseDelay: 20, recovery: 260 },
  Smooth: { anticipation: 130, contact: 315, releaseDelay: 20, recovery: 260 },
  Collect: { anticipation: 110, contact: 350, releaseDelay: 20, recovery: 280 },
  Scoop: { anticipation: 110, contact: 370, releaseDelay: 20, recovery: 280 },
} as const;

export type ActionMotion = keyof typeof actionMotions;
/** Metres and milliseconds for the current Humanoit actor; validated against its actual skin. */
export const collectionMotion = {
  reachM: 1,
  minReachM: 0.18,
  minHeightM: 0.04,
  maxHeightM: 0.85,
  approachM: 0.85,
  arrivalToleranceM: 0.1,
  palmPaddingM: 0.015,
  contactToleranceM: 0.05,
  cancelTravelM: 0.32,
  maxDropM: 0.6,
  weightShiftM: 0.14,
  extendedShiftStartM: 0.72,
  maxExtendedShiftM: 0.28,
  nearShiftM: -0.18,
  nearExtraDropM: 0.16,
  nearBendRad: 0.65,
  nearCollarDropM: 0.05,
  nearSupportSpanM: 0.2,
  cadenceMs: 675,
} as const;
export const easeMotion = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

/** Pure sampling lets an agent seek, compare and validate a pose without running a game clock. */
export function sampleActionMotion(action: ActionMotion, elapsed: number, sinceContact?: number) {
  const profile = actionMotions[action];
  const anticipation = easeMotion(elapsed / profile.anticipation);
  const drive = easeMotion(
    (elapsed - profile.anticipation) / (profile.contact - profile.anticipation)
  );
  const release =
    sinceContact === undefined
      ? 0
      : easeMotion((sinceContact - profile.releaseDelay) / profile.recovery);
  return {
    anticipation,
    drive,
    release,
    work: anticipation * (1 - release),
    load: drive * (1 - release),
    contactDue: elapsed >= profile.contact,
    phase:
      sinceContact === undefined
        ? elapsed < profile.anticipation
          ? 'anticipate'
          : 'reach'
        : release >= 1
          ? 'complete'
          : 'recover',
  };
}
