import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGoalControl } from './goal-control.mjs';
import { createGoalSession } from './goal-session.mjs';

function fixture(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'goal-session-'));
  fs.chmodSync(data, 0o700); t.after(() => fs.rmSync(data, { recursive: true }));
  fs.writeFileSync(path.join(data, 'goal.json'), JSON.stringify({ objective: 'Earn supplies', paused: true }), { mode: 0o600 });
  let at = 100, consumeStatus = 'consumed', sendStatus = 'confirmed', consumeHook = async () => {};
  const social = { ready: true, self: 'crew_agent', players: [{ id: 'crew_human', name: 'Human' }], messages: [] };
  const snapshot = { ready: true, room: 'ROOM', connection: 'connected', self: social.self, social };
  const receipts = new Map(), sent = [], resumes = [];
  const make = (overrides = {}) => createGoalSession({ room: 'ROOM', now: () => at,
    readSnapshot: async () => snapshot,
    createControl: self => createGoalControl({ data, room: 'ROOM', self, now: () => at }),
    consumeResume: async intent => {
      assert.equal(fs.existsSync(path.join(data, 'goal-control.lock')), false, 'goal lock released before campaign lock');
      resumes.push(intent); await consumeHook(intent); return { status: consumeStatus, currentEnabled: false, reason: 'scheduler-disabled' };
    },
    readAck: id => receipts.get(id), writeAck: (id, value) => receipts.set(id, value),
    sendChat: async message => { assert.equal([...receipts.values()].at(-1).status, 'attempted'); sent.push(message); return { status: sendStatus, messageId: 'ack' }; },
    ...overrides,
  });
  const goal = () => JSON.parse(fs.readFileSync(path.join(data, 'goal.json')));
  const message = (id, action = 'set-goal', sender = 'crew_human') => ({ id, at: ++at, channel: 'dm', kind: 'agent-control', sender, target: social.self, control: { action, ...(action === 'set-goal' ? { objective: 'Gather three Regolith' } : {}) } });
  return { data, snapshot, social, receipts, sent, resumes, make, goal, message,
    consume: status => { consumeStatus = status; }, send: status => { sendStatus = status; }, advance: ms => { at += ms; }, beforeConsume: fn => { consumeHook = fn; },
    override: objective => createGoalControl({ data, room: 'ROOM', self: social.self, now: () => ++at }).applyOperatorGoal({ objective }, { caller: 'operator' }) };
}

test('fresh binding excludes replayed history and ordinary chat; only bound controls apply', async t => {
  const f = fixture(t), session = f.make();
  f.social.messages.push(f.message('historical'));
  await session.bind(['crew_human']);
  f.social.messages.push({ ...f.message('ordinary'), kind: undefined, text: '/goal resume' }, f.message('unbound', 'resume', 'stranger'));
  await session.poll(); assert.equal(f.goal().objective, 'Earn supplies'); assert.equal(f.sent.length, 0);
  f.social.messages.push(f.message('new-goal'));
  await session.poll(); assert.equal(f.goal().objective, 'Gather three Regolith'); assert.equal(f.goal().paused, true);
  await session.drain(); assert.equal(f.sent[0].channel, 'dm'); assert.equal(f.sent[0].target, 'crew_human');
  assert.match(f.sent[0].text, /^Applied set-goal request/);
});

test('private resume outbox retries busy consumer, preserves disabled scheduler and releases goal lock', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('resume', 'resume')); f.consume('blocked');
  await session.poll(); assert.equal(f.goal().paused, false); assert.equal(await session.drain(), null);
  f.consume('consumed'); await session.poll(); await session.drain();
  assert.equal(f.resumes.length, 2); assert.match(f.sent[0].text, /Scheduler is disabled; no model started/);
  await f.make().poll(); assert.equal(f.resumes.length, 2, 'durably handled intent is not consumed again');
});

test('unknown and interrupted acknowledgment attempts never resend after restart', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('pause', 'pause')); await session.poll(); f.send('unknown');
  await session.drain(); await session.poll(); await session.drain();
  const restarted = f.make(); await restarted.poll(); await restarted.drain(); assert.equal(f.sent.length, 1);
  f.social.messages.push(f.message('interrupted', 'pause'));
  f.receipts.set('interrupted', { status: 'attempted' }); await restarted.poll(); await restarted.drain(); assert.equal(f.sent.length, 1);
});

test('only definitely blocked sends can retry, and binding revocation drops pending acknowledgments', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('pause', 'pause')); await session.poll(); f.send('blocked');
  await session.drain(); assert.equal(f.receipts.get('pause').status, 'blocked');
  f.send('confirmed'); assert.equal(await session.drain(), null, 'blocked sends back off');
  f.advance(10001); await session.drain(); assert.equal(f.sent.length, 2);
  f.social.messages.push(f.message('next', 'pause')); await session.poll(); await session.bind([]);
  assert.equal(await session.drain(), null); assert.equal(f.sent.length, 2);
});

test('wrong room, disconnected page, and changed self fail closed before a goal write', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('pause', 'pause'));
  for (const update of [{ room: 'OTHER' }, { connection: 'offline' }, { self: 'different' }]) {
    const original = { ...f.snapshot }; Object.assign(f.snapshot, update);
    await assert.rejects(session.poll(), /matching shared-world|identity changed/); Object.assign(f.snapshot, original);
  }
  assert.equal(f.goal().sourceMessageId, undefined);
});

test('restart drains the durable resume outbox after original DM leaves chat history', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('aged-out-resume', 'resume')); f.consume('blocked');
  await session.poll(); f.social.messages.length = 0; f.consume('consumed');
  const restarted = f.make(); await restarted.poll(); await restarted.drain();
  assert.equal(f.resumes.length, 2); assert.equal(f.sent.length, 1);
  assert.match(f.sent[0].text, /Recovered the prior resume request/);
  assert.equal(f.receipts.get('aged-out-resume').status, 'confirmed');
});

test('rebind while resume awaits its consumer suppresses the old operator acknowledgment', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('async-resume', 'resume'));
  let entered, unblock;
  const ready = new Promise(resolve => { entered = resolve; });
  f.beforeConsume(() => new Promise(resolve => { unblock = resolve; entered(); }));
  const polling = session.poll(); await ready; await session.bind([]); unblock(); await polling;
  assert.equal(await session.drain(), null); assert.equal(f.sent.length, 0);
});

test('replayed applied goal after CLI override gets a historical acknowledgment, not current-goal success', async t => {
  const f = fixture(t), session = f.make(); await session.bind(['crew_human']);
  f.social.messages.push(f.message('original')); await session.poll();
  f.override('Different operator objective');
  const restarted = f.make(); await restarted.poll(); await restarted.drain();
  assert.equal(f.goal().objective, 'Different operator objective');
  assert.match(f.sent[0].text, /Previously applied set-goal request; the goal was subsequently changed/);
});

test('a transient recovery lock failure does not publish half-initialized control state', async t => {
  const f = fixture(t); let attempts = 0;
  const session = f.make({ createControl: self => {
    if (++attempts === 1) return { recover() { throw Error('Another goal writer is active.'); } };
    return createGoalControl({ data: f.data, room: 'ROOM', self, now: () => 100 });
  } });
  await assert.rejects(session.status(), /Another goal writer/);
  const status = await session.status();
  assert.equal(status.operatorControl.self, 'crew_agent'); assert.equal(attempts, 2);
});
