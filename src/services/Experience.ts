import { useColonyStore } from '@/stores/colonyStore';

/** Call only after the gameplay action has committed successfully. */
export interface ExperienceGain {
  /** Stable, descriptive action name, e.g. `terrain.iron`. */
  source: string;
  amount: number;
  /** Stable globally unique receipt for refundable or retryable work. */
  once?: { key: string; relatedKeys?: readonly string[] };
}

export type ExperienceResult = 'awarded' | 'invalid' | 'already-awarded' | 'save-failed';
export type ExperienceListener = (gain: Readonly<ExperienceGain>) => void;

const listeners = new Set<ExperienceListener>();

/** Observe gains made through this SDK. Returns a function that removes the listener. */
export function onExperienceGain(listener: ExperienceListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Persist an XP gain and, if supplied, its one-time receipt in the same save. */
export function gainExperience(gain: ExperienceGain): ExperienceResult {
  const { source, amount, once } = gain;
  if (
    !source.trim() ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    (once && (!once.key.trim() || once.relatedKeys?.some((key) => !key.trim())))
  )
    return 'invalid';
  const colony = useColonyStore();
  if (!Number.isSafeInteger(colony.data.xp + amount)) return 'invalid';
  if (once && colony.data.activityAwards[once.key]) return 'already-awarded';
  const saved = once
    ? colony.creditActivity(once.key, amount, [...(once.relatedKeys ?? [])])
    : colony.savePatch({ xp: colony.data.xp + amount });
  if (!saved) return 'save-failed';
  // A feedback or analytics listener must never invalidate an already committed gain.
  for (const listener of [...listeners]) {
    try {
      listener(gain);
    } catch (error) {
      console.error('XP listener failed', error);
    }
  }
  return 'awarded';
}
