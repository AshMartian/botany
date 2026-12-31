import type { ColonyData } from '@/models/ColonyState';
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
export async function gainExperience(
  input: ExperienceGain,
  owner = useColonyStore()
): Promise<ExperienceResult> {
  const gain: ExperienceGain = {
    ...input,
    ...(input.once && {
      once: { key: input.once.key, relatedKeys: input.once.relatedKeys?.slice() },
    }),
  };
  let status: ExperienceResult = 'save-failed';
  const saved = await owner.edit((data) => {
    status = planExperience(data, gain);
    return status === 'awarded';
  });
  if (!saved) return (status as ExperienceResult) === 'awarded' ? 'save-failed' : status;
  notifyExperience(gain);
  return 'awarded';
}

export function planExperience(data: ColonyData, gain: ExperienceGain): ExperienceResult {
  const { source, amount, once } = gain;
  if (
    !source.trim() ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    (once && (!once.key.trim() || once.relatedKeys?.some((key) => !key.trim())))
  )
    return 'invalid';
  if (!Number.isSafeInteger(data.xp + amount)) return 'invalid';
  if (once) {
    if (Object.hasOwn(data.activityAwards, once.key)) return 'already-awarded';
    for (const key of [once.key, ...(once.relatedKeys ?? [])])
      Object.defineProperty(data.activityAwards, key, {
        value: true,
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  data.xp += amount;
  return 'awarded';
}

export function notifyExperience(gain: ExperienceGain) {
  // A feedback or analytics listener must never invalidate an already committed gain.
  for (const listener of [...listeners]) {
    try {
      listener(gain);
    } catch (error) {
      console.error('XP listener failed', error);
    }
  }
}
