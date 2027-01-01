import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { authorizeGoalRequest, createGoalControl, requestedGoal, withGoalWriteLock } from './goal-control.mjs';
const binding = { room: 'EWDSSUWB', self: 'crew_agent', operators: ['crew_operator'], baseline: { at: 1000, ids: ['old','seen_future'] } };
const envelope = (control = { action: 'set-goal', objective: 'Walk to the outpost.' }, extra = {}) => ({ authenticated: true, room: binding.room, self: binding.self, recipient: binding.self, message: { id: 'request_one', at: 2000, sender: 'crew_operator', target: binding.self, channel: 'dm', kind: 'agent-control', control, ...extra } });
const snapshot = { authenticated: true, room: binding.room, self: binding.self, recipient: binding.self, serverAt: 1000, observedMessageIds: ['old','seen_future'] };
function fixture(t, options = {}) {
  const parent = process.env.TERRAFORM_QA_TEST_ROOT || '/mnt/TeeBee/agent-sandboxes';
  const data = mkdtempSync(path.join(parent, 'goal-control-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const file = path.join(data, 'goal.json');
  writeFileSync(file, JSON.stringify({ objective: 'Original', paused: true, updated: new Date(500).toISOString(), extra: 'preserved' }), { mode: 0o600 });
  let time = 1000;
  const store = createGoalControl({ data, room: binding.room, self: binding.self, now: () => time, ...options });
  const bind = () => store.bindOperators({ operators: binding.operators, snapshot, caller: 'operator' });
  return { data, file, store, bind, read: () => JSON.parse(readFileSync(file, 'utf8')), time: n => { time = n; } };
}
test('normal chat, goal-looking text and names never authorize controls', () => {
  for (const message of [{ channel:'dm', text:'/goal gather iron' }, { channel:'room', kind:'agent-control', control:{action:'resume'} }]) assert.equal(authorizeGoalRequest({...envelope(),message},binding).authorized,false);
  assert.equal(authorizeGoalRequest(envelope(),null).authorized,false);
});
test('requires trusted exact room/self/recipient/target and explicit sender player ID', () => {
  for (const change of [{authenticated:false},{room:'OTHER'},{self:'other'},{recipient:'other'}]) assert.equal(authorizeGoalRequest({...envelope(),...change},binding).authorized,false);
  for (const change of [{sender:'crew_stranger'},{target:'other'}]) assert.equal(authorizeGoalRequest(envelope(undefined,change),binding).authorized,false);
  assert.equal(authorizeGoalRequest(envelope(),binding).authorized,true);
});
test('bind-time baseline and every already-observed ID exclude historic requests', () => {
  for (const change of [{at:999},{at:1000},{id:'old'},{id:'seen_future',at:9000}]) assert.equal(authorizeGoalRequest(envelope(undefined,change),binding).authorized,false);
});
test('strict controls and bounded single-line objectives', () => {
  for (const text of ['', ' ', 'x'.repeat(401), 'a\nb','a\rb','a\u2028b','a\0b']) assert.equal(authorizeGoalRequest(envelope({action:'set-goal',objective:text}),binding).authorized,false);
  assert.equal(authorizeGoalRequest(envelope({action:'set-goal',objective:'x'.repeat(400)}),binding).authorized,true);
  for (const control of [{action:'eval'},{action:'bind-operator'},{action:'pause',objective:'hidden'},{action:'resume',script:'no'}]) assert.equal(authorizeGoalRequest(envelope(control),binding).authorized,false);
});
test('set-goal preserves paused and unrelated fields; only explicit resume unpauses', () => {
  const goal={objective:'Old',paused:true,extra:'retained'};
  const next=requestedGoal(goal,authorizeGoalRequest(envelope(),binding).request,2000);
  assert.equal(next.paused,true);assert.equal(next.extra,'retained');assert.equal(next.sourceMessageId,'request_one');
  assert.equal(requestedGoal(goal,{id:'two',sender:'crew_operator',at:2000,action:'resume'},2000).paused,false);
});
test('binding is operator-only with fresh trusted snapshot; empty inbox is valid', t => {
  const f=fixture(t);
  assert.throws(()=>f.store.bindOperators({operators:binding.operators,snapshot,caller:'agent'}),/operator/);
  assert.throws(()=>f.store.bindOperators({operators:binding.operators,snapshot:{...snapshot,authenticated:false},caller:'operator'}),/authenticated/);
  assert.throws(()=>f.store.bindOperators({operators:['Name With Spaces'],snapshot,caller:'operator'}),/player-ID/);
  f.time(50000);assert.throws(f.bind,/stale/);f.time(1000);
  f.store.bindOperators({operators:binding.operators,snapshot:{...snapshot,observedMessageIds:[]},caller:'operator'});
  assert.equal(f.store.status().binding.operators[0],'crew_operator');
});
test('binding baseline uses current time rather than old retained message time', t => {
  const f=fixture(t);f.time(1200);f.bind();
  assert.equal(f.store.status().binding.baseline.at,1200);
  assert.equal(f.store.apply(envelope(undefined,{at:1100})).reason,'before-operator-binding');
});
test('durable dedup and ID collision protection survive reopening', t => {
  const f=fixture(t);f.bind();f.time(2000);assert.equal(f.store.apply(envelope()).applied,true);
  const reopened=createGoalControl({data:f.data,room:binding.room,self:binding.self,now:()=>2500});
  assert.equal(reopened.apply(envelope()).ack.outcome,'previously-applied');
  assert.equal(reopened.apply(envelope({action:'resume'})).reason,'message-id-collision');
  assert.equal(lstatSync(f.file).mode&0o777,0o600);assert.equal(lstatSync(path.join(f.data,'goal-control.sqlite')).mode&0o777,0o600);
});
test('newer request and operator override bar delayed old messages', t => {
  const f=fixture(t);f.bind();f.time(3000);f.store.apply(envelope({action:'pause'},{id:'newer',at:3000}));
  assert.equal(f.store.apply(envelope()).reason,'superseded-message');
  f.time(4000);f.store.applyOperatorGoal({objective:'Human priority'},{caller:'operator'});
  assert.equal(f.store.apply(envelope({action:'resume'},{id:'late',at:3500})).reason,'superseded-message');
  assert.equal(f.read().objective,'Human priority');assert.equal(f.read().paused,true);
});
test('crash after durable intent never reapplies uncertain request', t => {
  let crash=true;const f=fixture(t,{onStage:stage=>{if(stage==='intent-durable'&&crash){crash=false;throw Error('crash')}}});
  f.bind();f.time(2000);assert.throws(()=>f.store.apply(envelope()),/crash/);assert.equal(f.read().objective,'Original');
  assert.equal(f.store.apply(envelope()).ack.outcome,'not-reapplied');assert.equal(f.read().objective,'Original');
});
test('crash after goal rename recovers exact outcome without second write', t => {
  let crash=true;const f=fixture(t,{onStage:stage=>{if(stage==='goal-durable'&&crash){crash=false;throw Error('crash')}}});
  f.bind();f.time(2000);assert.throws(()=>f.store.apply(envelope()),/crash/);const exact=readFileSync(f.file,'utf8');
  assert.equal(f.store.apply(envelope()).ack.outcome,'previously-applied');assert.equal(readFileSync(f.file,'utf8'),exact);
});
test('legacy CLI override after interrupted write survives even with old source ID', t => {
  const f=fixture(t,{onStage:stage=>{if(stage==='goal-durable')throw Error('crash')}});f.bind();f.time(2000);assert.throws(()=>f.store.apply(envelope()),/crash/);
  writeFileSync(f.file,JSON.stringify({...f.read(),objective:'Human supersedes',updated:new Date(3000).toISOString()}));f.time(4000);
  assert.equal(f.store.apply(envelope()).ack.outcome,'not-reapplied');assert.equal(f.read().objective,'Human supersedes');
});
test('resume emits durable idempotent campaign intent, never auto-clears newer incidents', t => {
  const f=fixture(t);f.bind();f.time(2000);const request=envelope({action:'resume'});
  const applied=f.store.apply(request);assert.equal(applied.goal.paused,false);assert.equal(applied.campaignIntent.neverAcknowledgeIncidentsAfter,2000);
  assert.equal(f.store.apply(request).campaignIntent.sourceMessageId,'request_one');
  f.store.acknowledgeResumeIntent('request_one',{caller:'operator'});assert.equal(f.store.apply(request).campaignIntent,null);
});
test('operator override suppresses pending campaign intent from older resume', t => {
  const f=fixture(t);f.bind();f.time(2000);const request=envelope({action:'resume'});f.store.apply(request);
  f.time(3000);f.store.applyOperatorGoal({paused:true},{caller:'operator'});
  assert.equal(f.store.apply(request).campaignIntent,null);assert.equal(f.read().paused,true);
});
test('revocation and rebind never newly authorize historical IDs', t => {
  const f=fixture(t);f.bind();f.time(2000);f.store.apply(envelope());f.time(3000);
  f.store.bindOperators({operators:[],snapshot:{...snapshot,serverAt:3000},caller:'operator'});
  assert.equal(f.store.apply(envelope({action:'resume'},{id:'fresh',at:4000})).reason,'sender-not-bound');
  f.store.bindOperators({operators:binding.operators,snapshot:{...snapshot,serverAt:3000},caller:'operator'});
  assert.equal(f.store.apply(envelope()).reason,'before-operator-binding');
});
test('SIGKILL lock recovery does not replay pending command', t => {
  const f=fixture(t);f.bind();
  const source=`import {createGoalControl} from ${JSON.stringify(new URL('./goal-control.mjs',import.meta.url).href)};const s=createGoalControl({data:${JSON.stringify(f.data)},room:'EWDSSUWB',self:'crew_agent',now:()=>2000,onStage:stage=>{if(stage==='intent-durable')process.kill(process.pid,'SIGKILL')}});s.apply(${JSON.stringify(envelope())});`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',source],{encoding:'utf8',timeout:5000});assert.equal(child.signal,'SIGKILL',child.stderr);
  f.time(3000);assert.equal(f.store.apply(envelope()).ack.outcome,'not-reapplied');assert.equal(f.read().objective,'Original');
});
test('private store rejects cross-world/symlink reuse and preserves existing ledger/profile', t => {
  const f=fixture(t);f.bind();writeFileSync(path.join(f.data,'research.sqlite'),'untouched');mkdirSync(path.join(f.data,'browser'),{mode:0o700});
  const other=createGoalControl({data:f.data,room:'OTHER',self:binding.self});assert.throws(()=>other.status(),/another world/);
  const link=path.join(f.data,'linked');symlinkSync(f.data,link);assert.throws(()=>createGoalControl({data:link,room:binding.room,self:binding.self}),/symlinks/);
  assert.equal(readFileSync(path.join(f.data,'research.sqlite'),'utf8'),'untouched');assert.ok(existsSync(path.join(f.data,'browser')));
});


test('async goal lease holds until settlement and releases on success', async t => {
  const f=fixture(t); f.bind();
  const result=await withGoalWriteLock(f.data,async()=>{
    assert.throws(()=>f.store.status(),/writer is active/);
    await Promise.resolve();
    assert.throws(()=>f.store.status(),/writer is active/);
    return 'settled';
  });
  assert.equal(result,'settled');assert.equal(f.store.status().self,binding.self);
});
test('async and sync failures release goal lease without masking the original error', async t => {
  const f=fixture(t);f.bind();
  await assert.rejects(withGoalWriteLock(f.data,async()=>{await Promise.resolve();throw Error('async fault')}),/async fault/);
  assert.equal(f.store.status().self,binding.self);
  assert.throws(()=>withGoalWriteLock(f.data,()=>{throw Error('sync fault')}),/sync fault/);
  assert.equal(f.store.status().self,binding.self);
});


test('agent self ID cannot be bound or authorize itself even through a legacy allowlist',t=>{
  const f=fixture(t);
  assert.throws(()=>f.store.bindOperators({operators:[binding.self],snapshot,caller:'operator'}),/excluding this agent self ID/);
  const legacy={...binding,operators:[binding.self]};
  assert.equal(authorizeGoalRequest(envelope({action:'resume'},{sender:binding.self}),legacy).reason,'self-cannot-control');
});


test('private pending resumes recover after DM history is pruned without new wire authority',t=>{
  const f=fixture(t);f.bind();f.time(2000);
  const applied=f.store.apply(envelope({action:'resume'}));
  const exact=readFileSync(f.file,'utf8');
  // New process/store has no original envelope or message history.
  const reopened=createGoalControl({data:f.data,room:binding.room,self:binding.self,now:()=>2500});
  assert.deepEqual(reopened.pendingResumeIntents(),[applied.campaignIntent]);
  assert.equal(readFileSync(f.file,'utf8'),exact);
  reopened.acknowledgeResumeIntent('request_one',{caller:'operator'});
  assert.deepEqual(reopened.pendingResumeIntents(),[]);
});
test('private outbox excludes changed goal, revoked sender and newer binding baseline',t=>{
  const changed=fixture(t);changed.bind();changed.time(2000);changed.store.apply(envelope({action:'resume'}));
  changed.time(2500);changed.store.applyOperatorGoal({objective:'Human override'},{caller:'operator'});
  assert.deepEqual(changed.store.pendingResumeIntents(),[]);
  for(const operators of [[],binding.operators]){
    const f=fixture(t);f.bind();f.time(2000);f.store.apply(envelope({action:'resume'}));f.time(2500);
    f.store.bindOperators({operators,snapshot:{...snapshot,serverAt:2500,observedMessageIds:[]},caller:'operator'});
    assert.deepEqual(f.store.pendingResumeIntents(),[]);
  }
});
test('pending-intent query never invents applied authority from interrupted writes',t=>{
  const f=fixture(t,{onStage:stage=>{if(stage==='goal-durable')throw Error('interrupted')}});
  f.bind();f.time(2000);assert.throws(()=>f.store.apply(envelope({action:'resume'})),/interrupted/);
  assert.deepEqual(f.store.pendingResumeIntents(),[],'pending receipt alone is insufficient');
  f.store.recover();assert.equal(f.store.pendingResumeIntents()[0].sourceMessageId,'request_one');
  const earlier=fixture(t,{onStage:stage=>{if(stage==='intent-durable')throw Error('interrupted')}});
  earlier.bind();earlier.time(2000);assert.throws(()=>earlier.store.apply(envelope({action:'resume'})),/interrupted/);
  earlier.store.recover();assert.deepEqual(earlier.store.pendingResumeIntents(),[]);
});
