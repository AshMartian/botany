import test from 'node:test';
import assert from 'node:assert/strict';
import { readQuestSnapshot } from './quests.mjs';
function fixture(t, entries) {
  const previous = globalThis.window;
  globalThis.window = { __colonyStores: () => new Map(entries) };
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
}
test('quest snapshot preserves urgent recovery instead of historical completion', (t) => {
  const historical = Object.freeze({
    id: 'food',
    title: 'Grow food',
    detail: 'Grow soy.',
    complete: true,
    progress: [1, 1, 'harvest'],
  });
  const recovery = Object.freeze({
    ...historical,
    title: 'Restore food supply',
    detail: 'Grow food before the reserve runs out.',
    complete: false,
  });
  const optional = Object.freeze({
    id: 'optional',
    title: 'Explore',
    complete: false,
    optional: true,
  });
  const guidance = Object.freeze({
    trackedQuestId: null,
    selectedQuestId: null,
    trackedObjective: recovery,
    submittedIds: ['food'],
    journalOpen: false,
    journalPage: 'quests',
    journalView: 'list',
    saving: 0,
    submitting: '',
    remember() {
      throw Error('Mutation forbidden');
    },
  });
  fixture(t, [
    [
      'quests',
      Object.freeze({
        objectives: [historical, optional],
        next: recovery,
        warnings: ['Food low'],
        remember() {
          throw Error('Mutation forbidden');
        },
      }),
    ],
    ['guidance', guidance],
    ['colony', { data: { questAwards: { food: {} } } }],
  ]);
  const s = readQuestSnapshot();
  assert.equal(s.next.title, 'Restore food supply');
  assert.equal(s.next.complete, false);
  assert.equal(s.next.recovery, true);
  assert.equal(s.next.trackable, false);
  assert.equal(s.next.turnInAvailable, false);
  assert.equal(s.selected.title, 'Restore food supply');
  assert.deepEqual(s.counts, { total: 2, complete: 1, main: 1, mainComplete: 1 });
  assert.deepEqual(s.warnings, ['Food low']);
  assert.match(s.scope, /Shared-world/);
});
test('selected quest reflects journal fallback and real claim/submission state', (t) => {
  const row = { id: 'ore', title: 'Gather ore', detail: 'Gather 2 ore.', complete: true };
  fixture(t, [
    ['quests', { objectives: [row], next: undefined, warnings: [] }],
    [
      'guidance',
      {
        selectedQuestId: 'ore',
        trackedObjective: undefined,
        submittedIds: [],
        submitting: 'ore',
        saving: 0,
        storageMessage: 'Retry save',
      },
    ],
    ['colony', { data: { questAwards: {} } }],
  ]);
  const s = readQuestSnapshot();
  assert.equal(s.selected.id, 'ore');
  assert.equal(s.selected.claimed, false);
  assert.equal(s.selected.turnInAvailable, false);
  assert.equal(s.pending, true);
  assert.equal(s.error, 'Retry save');
});
test('missing quest stores return a readiness constraint', (t) => {
  fixture(t, []);
  assert.equal(readQuestSnapshot().ready, false);
});
