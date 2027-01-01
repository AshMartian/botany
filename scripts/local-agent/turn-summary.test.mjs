import test from 'node:test';
import assert from 'node:assert/strict';
import { factualCursor, ownProgress, turnOutcome } from './turn-summary.mjs';
const before = { position: { x: 10, z: 20 }, identity: { name: 'Explorer' }, pack: [], owned: [], ui: 'old', shared: { clock: 1 } };
const after = { ...before, position: { x: 12, z: 20 } };
test('cursor retains facts, excludes stale UI refs and model text', () => {
  const cursor = factualCursor({ ...before, controls: [{ ref: 'old:1' }], reasoning: 'untrusted text' });
  assert.equal(cursor.controls, undefined); assert.equal(cursor.reasoning, undefined);
  assert.deepEqual(cursor.position, before.position);
});
test('ambient/UI changes cannot establish own progress', () => {
  assert.equal(ownProgress(before, { ...before, ui: 'new', shared: { clock: 999 } }), false);
  assert.equal(ownProgress(before, after), true);
  assert.equal(ownProgress(before, { ...before, pack: [{ id: 'regolith', quantity: 1 }] }), true);
  assert.equal(ownProgress({}, after), false);
  assert.equal(ownProgress({ ...before, camera: { rotation: { x: 0, y: 0, z: 0 } } }, { ...before, camera: { rotation: { x: 0.3, y: 0, z: 0 } } }), true);
});
test('only explicit Hermes budget receipt plus measured action permits partial continuation', () => {
  const facts = { code: 1, actions: 1, incidents: 0, before, after, usage: { failed: false, partial: true, turn_exit_reason: 'budget_exhausted' } };
  assert.deepEqual(turnOutcome(facts), { outcome: 'budget-progress', continuable: true });
  assert.equal(turnOutcome({ ...facts, usage: { ...facts.usage, turn_exit_reason: 'max_iterations_reached(6/6)' } }).continuable, true);
  for (const update of [{ usage: null }, { usage: { ...facts.usage, failed: true } }, { usage: { ...facts.usage, turn_exit_reason: 'provider_error' } }, { after: before }, { actions: 0 }, { incidents: 1 }, { interrupted: true }])
    assert.equal(turnOutcome({ ...facts, ...update }).continuable, false);
});

test('only private pause or own interruption marks a turn intentional', () => {
  assert.deepEqual(turnOutcome({ code: 1, actions: 0, incidents: 0, operatorPaused: true }), { outcome: 'operator-paused', continuable: false, intentional: true });
  assert.deepEqual(turnOutcome({ code: null, actions: 0, incidents: 0, interrupted: true }), { outcome: 'interrupted', continuable: false, intentional: true });
  assert.equal(turnOutcome({ code: 1, actions: 0, incidents: 0, usage: { interrupted: true } }).intentional, undefined);
});
