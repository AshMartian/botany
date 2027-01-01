import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignDecision, measuredProgress, ledgerConstraint } from './campaign.mjs';

const ready = extra => campaignDecision({ campaign: { enabled: true }, goal: { paused: false }, worker: { ActiveState: 'inactive' }, playerReady: true, modelReady: true, now: 1000, ...extra });

test('disabled campaign never starts, including with a healthy model', () => {
  assert.equal(ready({ campaign: null }).reason, 'disabled');
  assert.equal(ready({ campaign: { enabled: false } }).action, 'idle');
});
test('paused/missing operator goal blocks, without implicitly resuming it', () => {
  assert.equal(ready({ goal: { paused: true } }).reason, 'goal-paused');
  assert.equal(ready({ goal: {} }).reason, 'goal-paused');
});
test('every live worker phase prevents another batch', () => {
  for (const ActiveState of ['active', 'activating', 'deactivating', 'reloading']) assert.deepEqual(ready({ worker: { ActiveState } }), { action: 'idle', reason: 'worker-active' });
});
test('offline or wrong alias is blocked and backoff suppresses probes', () => {
  assert.deepEqual(ready({ modelReady: false }), { action: 'blocked', reason: 'model-unavailable' });
  assert.equal(ready({ campaign: { enabled: true, nextAttemptAt: 2000 }, modelReady: false }).reason, 'backoff');
});
test('only a ready own player plus exact model and unpaused goal permits start', () => {
  assert.equal(ready({ playerReady: false }).reason, 'own-player-not-ready');
  assert.deepEqual(ready(), { action: 'start', reason: 'ready' });
});
test('incidents and no-progress hold even across later healthy ticks', () => {
  assert.deepEqual(ready({ incident: true }), { action: 'hold', reason: 'new-incident' });
  assert.equal(ready({ noProgress: true }).action, 'hold');
  assert.equal(ready({ campaign: { enabled: true, hold: 'new-incident' } }).reason, 'new-incident');
});
test('ledger distinguishes useful time-budget walking from blocked actions', () => {
  assert.equal(ledgerConstraint([{ kind: 'action', value: { source: 'agent', unchanged: 0, result: { status: 'progress', metresCloser: 6.1 } } }]), null);
  assert.equal(ledgerConstraint([{ kind: 'action', value: { source: 'agent', result: { status: 'blocked' } } }]), 'no-progress-action');
  const blocked = { kind: 'action', value: { source: 'agent', result: { status: 'blocked' } } };
  assert.equal(ledgerConstraint([blocked, { kind: 'action', value: { source: 'agent', result: { status: 'progress', gained: 1 } } }]), null);
  assert.equal(ledgerConstraint([blocked, { kind: 'action', value: { source: 'agent', result: { status: 'progress' } } }]), 'no-progress-action');
});
test('operator actions cannot create agent no-progress, but every new incident needs review', () => {
  assert.equal(ledgerConstraint([{ kind: 'action', value: { source: 'operator', unchanged: 9, result: { status: 'blocked' } } }]), null);
  assert.equal(ledgerConstraint([{ kind: 'incident', value: {} }]), 'new-incident');
  assert.equal(ledgerConstraint([{ kind: 'startup-error', value: {} }]), 'new-incident');
});
test('three zero-action turns and worker errors stop repeated scheduling', () => {
  const idle = { kind: 'model-turn', value: { actions: 0, code: 0, incidents: 0 } };
  assert.equal(ledgerConstraint([idle, idle]), null);
  assert.equal(ledgerConstraint([idle, idle, idle]), 'no-progress-turns');
  assert.equal(ledgerConstraint([{ kind: 'model-turn', value: { code: 1, actions: 1 } }]), 'worker-error');
  assert.equal(ledgerConstraint([{ kind: 'model-turn', value: { code: 1, actions: 1, outcome: 'budget-progress', continuable: true } }]), null);
});
test('measured progress ignores UI, clock and shared progress, accepts real own changes', () => {
  const before = { position: { x: 10, z: 20 }, pack: [{ id: 'soil', quantity: 1 }], owned: ['one'], ui: 'Menu', clock: 0 };
  const fingerprint = measuredProgress(before);
  assert.equal(measuredProgress({ ...before, ui: 'Journal', clock: 99, shared: { xp: 50 }, camera: { x: 3 } }), fingerprint);
  for (const update of [{ position: { x: 11, z: 20 } }, { pack: [{ id: 'soil', quantity: 2 }] }, { owned: ['one', 'two'] }]) assert.notEqual(measuredProgress({ ...before, ...update }), fingerprint);
  assert.notEqual(measuredProgress({ ...before, identity: { name: 'Chosen' } }), fingerprint);
  assert.equal(measuredProgress({}), null);
});
