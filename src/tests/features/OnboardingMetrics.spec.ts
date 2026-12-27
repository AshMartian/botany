import { expect, it } from 'vitest';
import {
  newPlaytest,
  restorePlaytest,
  samplePlaytest,
  recordObservation,
} from '@/models/machines/OnboardingMetrics';
it('distinguishes inherited progress from new milestones and excludes paused/offline time', () => {
  const r = newPlaytest('run', 'now', 'touch', ['gather']);
  samplePlaytest(r, 1, true, ['gather', 'power'], '', '');
  expect(r.milestones.gather).toBeUndefined();
  expect(r.milestones.power).toBe(1);
  samplePlaytest(r, 3600, false, ['arrival'], '', '');
  expect(r.foregroundSeconds).toBe(1);
  expect(r.milestones.arrival).toBeUndefined();
});
it('records blockage duration, separate occurrences and bounded hints', () => {
  const r = newPlaytest('r', 'now', 'keyboard', []);
  samplePlaytest(r, 1, true, [], 'Tank full', '');
  samplePlaytest(r, 2, true, [], 'Tank full', 'Tank full');
  expect(r.blockages['Tank full']).toEqual({ occurrences: 1, seconds: 3 });
  for (let i = 0; i < 600; i++) recordObservation(r, 'hint', String(i));
  expect(r.events).toHaveLength(500);
});

it('rejects malformed local measurements without accepting invalid timing or event shapes', () => {
  const r = newPlaytest('r', 'now', 'touch', []);
  expect(restorePlaytest(r)).toEqual(r);
  for (const bad of [
    null,
    { ...r, feedback: null },
    { ...r, milestones: { power: -1 } },
    { ...r, blockages: { bad: { seconds: 1, occurrences: NaN } } },
    { ...r, events: [{ kind: 'hint', at: 2 }] },
  ])
    expect(restorePlaytest(bad)).toBeNull();
});
