export interface PlaytestRecord {
  version: 1;
  id: string;
  started: string;
  controlMode: 'keyboard' | 'touch';
  foregroundSeconds: number;
  baseline: string[];
  milestones: Record<string, number>;
  blockages: Record<string, { occurrences: number; seconds: number }>;
  events: Array<{ kind: string; name: string; at: number }>;
  feedback: string;
}
export function newPlaytest(
  id: string,
  started: string,
  mode: 'keyboard' | 'touch',
  baseline: string[]
): PlaytestRecord {
  return {
    version: 1,
    id,
    started,
    controlMode: mode,
    foregroundSeconds: 0,
    baseline: [...baseline],
    milestones: {},
    blockages: {},
    events: [],
    feedback: '',
  };
}
export function recordObservation(record: PlaytestRecord, kind: string, name: string) {
  record.events.push({ kind, name: name.slice(0, 300), at: record.foregroundSeconds });
  if (record.events.length > 500) record.events.shift();
}
export function samplePlaytest(
  record: PlaytestRecord,
  seconds: number,
  active: boolean,
  completed: string[],
  reason: string,
  previousReason: string
): void {
  if (!active || !Number.isFinite(seconds) || seconds < 0) return;
  const elapsed = seconds; // Each source interval is capped before coalescing.
  record.foregroundSeconds += elapsed;
  for (const id of completed)
    if (!record.baseline.includes(id) && record.milestones[id] === undefined) {
      record.milestones[id] = record.foregroundSeconds;
      recordObservation(record, 'milestone', id);
    }
  if (reason) {
    const row = (record.blockages[reason] ??= { occurrences: 0, seconds: 0 });
    row.seconds += elapsed;
    if (reason !== previousReason) {
      row.occurrences++;
      recordObservation(record, 'blocked', reason);
    }
  }
}

/** Reject malformed local records instead of letting damaged metrics block gameplay. */
export function restorePlaytest(value: unknown): PlaytestRecord | null {
  const r = value as PlaytestRecord;
  const object = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  const count = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (
    !object(r) ||
    r.version !== 1 ||
    typeof r.id !== 'string' ||
    typeof r.started !== 'string' ||
    !['keyboard', 'touch'].includes(r.controlMode) ||
    !count(r.foregroundSeconds) ||
    !Array.isArray(r.baseline) ||
    r.baseline.some((v) => typeof v !== 'string') ||
    !object(r.milestones) ||
    Object.values(r.milestones).some((v) => !count(v)) ||
    !object(r.blockages) ||
    Object.values(r.blockages).some(
      (v) =>
        !object(v) || !Number.isInteger(v.occurrences) || !count(v.occurrences) || !count(v.seconds)
    ) ||
    !Array.isArray(r.events) ||
    r.events.length > 500 ||
    r.events.some(
      (v) => !object(v) || typeof v.kind !== 'string' || typeof v.name !== 'string' || !count(v.at)
    ) ||
    typeof r.feedback !== 'string'
  )
    return null;
  return r;
}
