import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createGoalControl } from './goal-control.mjs';
import { campaignDecision, measuredProgress, ledgerConstraint, campaignResumeDecision, consumeCampaignResumeIntent } from './campaign.mjs';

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


const resumeIntent = {action:'acknowledge-campaign-hold',sourceMessageId:'resume_one',operatorPlayerId:'crew_human',requestedAt:2000,neverAcknowledgeIncidentsAfter:2000};
const resumeGoal = {paused:false,objective:'Outpost',sourceMessageId:'resume_one',controlSource:{kind:'agent-control',action:'resume',sender:'crew_human',at:2000}};
const heldCampaign = {schema:'terraform-campaign/v1',enabled:true,hold:'new-incident',holdAt:new Date(1500).toISOString(),ack:{eventId:1,playerId:'crew_agent',at:new Date(1000).toISOString()}};
const resumeDecision = extra => campaignResumeDecision({intent:resumeIntent,goal:resumeGoal,campaign:heldCampaign,identity:{room:'EWDSSUWB',self:'crew_agent'},room:'EWDSSUWB',events:[],now:2500,...extra});
test('private resume clears only older eligible holds, preserving disabled scheduling',()=>{
  assert.equal(resumeDecision().clearedHold,true);
  assert.equal(resumeDecision({campaign:{...heldCampaign,enabled:false}}).reason,'scheduler-disabled');
  assert.equal(resumeDecision({campaign:{...heldCampaign,enabled:false}}).clearedHold,false);
  assert.equal(resumeDecision({campaign:null}).reason,'scheduler-not-configured');
  assert.equal(resumeDecision({campaign:{...heldCampaign,hold:'research-unit-data-mismatch'}}).reason,'hold-requires-private-review');
});
test('resume refuses changed goal/source/identity, newer holds and newer private acknowledgments',()=>{
  assert.equal(resumeDecision({goal:{...resumeGoal,paused:true}}).reason,'goal-superseded');
  assert.equal(resumeDecision({goal:{...resumeGoal,sourceMessageId:null}}).reason,'goal-superseded');
  assert.equal(resumeDecision({identity:{room:'OTHER',self:'crew_agent'}}).reason,'player-or-room-changed');
  assert.equal(resumeDecision({campaign:{...heldCampaign,holdAt:new Date(2200).toISOString()}}).reason,'newer-or-unverified-hold');
  assert.equal(resumeDecision({campaign:{...heldCampaign,ack:{...heldCampaign.ack,at:new Date(2200).toISOString()}}}).reason,'newer-acknowledgment');
});
test('newer incidents/errors/blocked actions and idle streaks refuse resume acknowledgment',()=>{
  const old={id:2,at:new Date(1500).toISOString(),kind:'incident',value:{}};
  assert.equal(resumeDecision({events:[old]}).status,'consumed');
  for(const event of [{kind:'incident',value:{}},{kind:'page-error',value:{}},{kind:'model-turn',value:{code:1,actions:1}},{kind:'action',value:{source:'agent',unchanged:3}}])
    assert.equal(resumeDecision({events:[old,{id:3,at:new Date(2100).toISOString(),...event}]}).reason,'newer-constraint');
  const turn=(id,at)=>({id,at:new Date(at).toISOString(),kind:'model-turn',value:{code:0,actions:0,incidents:0}});
  assert.equal(resumeDecision({events:[turn(2,1600),turn(3,1800),turn(4,2100)]}).reason,'newer-constraint');
  assert.equal(resumeDecision({events:[{id:2,at:'unknown',kind:'incident',value:{}}]}).reason,'ledger-time-unverified');
});
async function resumeFixture(t,options={}) {
  const data=await fs.mkdtemp(path.join(process.env.TERRAFORM_QA_TEST_ROOT||'/mnt/TeeBee/agent-sandboxes','campaign-resume-'));
  t.after(()=>fs.rm(data,{recursive:true,force:true}));
  const write=(name,value)=>fs.writeFile(path.join(data,name),JSON.stringify(value),{mode:0o600});
  await write('goal.json',{paused:true,objective:'Outpost'});await write('config.json',{code:'EWDSSUWB'});
  const database=new DatabaseSync(path.join(data,'research.sqlite'));
  database.exec('CREATE TABLE events(id INTEGER PRIMARY KEY,at TEXT,kind TEXT,value TEXT)');
  database.prepare('INSERT INTO events(at,kind,value)VALUES(?,?,?)').run(new Date(900).toISOString(),'start',JSON.stringify({code:'EWDSSUWB',player:'crew_agent'}));
  database.close();
  const control=createGoalControl({data,room:'EWDSSUWB',self:'crew_agent',now:()=>2000});
  control.bindOperators({operators:['crew_human'],caller:'operator',snapshot:{authenticated:true,room:'EWDSSUWB',self:'crew_agent',recipient:'crew_agent',serverAt:2000,observedMessageIds:[]}});
  // Bound at2000: issue the request strictly later than that binding baseline.
  const at=3000;
  const applied=control.apply({authenticated:true,room:'EWDSSUWB',self:'crew_agent',recipient:'crew_agent',message:{id:'resume_one',at,channel:'dm',sender:'crew_human',target:'crew_agent',kind:'agent-control',control:{action:'resume'}}});
  assert.equal(applied.applied,true);
  if(!options.missing)await write('campaign.json',{...structuredClone(heldCampaign),enabled:options.disabled?false:true});
  const consume=(extra={})=>consumeCampaignResumeIntent(applied.campaignIntent,{data,caller:'operator',now:()=>3500,...extra});
  const add=(at,kind,value)=>{const db=new DatabaseSync(path.join(data,'research.sqlite'));try{db.prepare('INSERT INTO events(at,kind,value)VALUES(?,?,?)').run(new Date(at).toISOString(),kind,JSON.stringify(value));}finally{db.close()}};
  return {data,control,intent:applied.campaignIntent,consume,add,write,read:async()=>JSON.parse(await fs.readFile(path.join(data,'campaign.json'),'utf8'))};
}
test('resume consumption is durable and replay never moves baseline or clears a newer hold',async t=>{
  const f=await resumeFixture(t);f.add(2500,'incident',{});
  const result=await f.consume();assert.equal(result.status,'consumed');assert.equal(result.clearedHold,true);
  const state=await f.read();assert.equal(state.ack.eventId,2);assert.equal(state.ack.sourceMessageId,'resume_one');
  f.add(4000,'incident',{});await f.write('campaign.json',{...state,hold:'new-incident',holdAt:new Date(4000).toISOString()});
  const replay=await f.consume();assert.equal(replay.replayed,true);assert.equal(replay.currentHold,'new-incident');
  assert.equal((await f.read()).ack.eventId,2);assert.equal((await f.read()).hold,'new-incident');
});
test('newer constraint and current CLI override are durably held rather than acknowledged',async t=>{
  const f=await resumeFixture(t);f.add(3100,'incident',{});
  const result=await f.consume();assert.equal(result.status,'held');assert.equal(result.reason,'newer-constraint');assert.equal((await f.read()).ack.eventId,1);
  const other=await resumeFixture(t);other.control.applyOperatorGoal({paused:true},{caller:'operator'});
  const superseded=await other.consume();assert.equal(superseded.status,'held');assert.equal((await other.read()).ack.eventId,1);
});
test('explicitly disabled and missing schedulers remain disabled without bootstrapping',async t=>{
  const disabled=await resumeFixture(t,{disabled:true});const original=await disabled.read();
  const result=await disabled.consume();assert.equal(result.reason,'scheduler-disabled');assert.deepEqual(await disabled.read(),original);
  await disabled.write('campaign.json',{...original,enabled:true});assert.equal((await disabled.consume()).replayed,true);assert.equal((await disabled.read()).ack.eventId,1);
  const missing=await resumeFixture(t,{missing:true});assert.equal((await missing.consume()).reason,'scheduler-not-configured');
  await assert.rejects(fs.access(path.join(missing.data,'campaign.json')),/ENOENT/);
});
test('consumer crash before campaign write is not retried and crash after write recovers prior result',async t=>{
  const before=await resumeFixture(t);await assert.rejects(before.consume({onStage:stage=>{if(stage==='intent-durable')throw Error('before')}}),/before/);
  assert.equal((await before.consume()).reason,'interrupted-resume-review-required');assert.equal((await before.read()).ack.eventId,1);
  const after=await resumeFixture(t);after.add(2500,'incident',{});
  await assert.rejects(after.consume({onStage:stage=>{if(stage==='campaign-durable')throw Error('after')}}),/after/);
  const saved=await after.read();const recovered=await after.consume();assert.equal(recovered.replayed,true);assert.equal(recovered.status,'consumed');assert.deepEqual(await after.read(),saved);
});
test('consumer holds campaign then goal lock across async work, and releases both after error',async t=>{
  const f=await resumeFixture(t);
  await assert.rejects(f.consume({onStage:async stage=>{if(stage==='intent-durable'){
    await fs.access(path.join(f.data,'campaign.lock','owner.json'));await fs.access(path.join(f.data,'goal-control.lock'));
    await Promise.resolve();assert.throws(()=>f.control.status(),/writer is active/);throw Error('lease test');
  }}}),/lease test/);
  await assert.rejects(fs.access(path.join(f.data,'campaign.lock')),/ENOENT/);
  await assert.rejects(fs.access(path.join(f.data,'goal-control.lock')),/ENOENT/);
  assert.equal(f.control.status().self,'crew_agent');
});


test('older idle streak does not turn a newer successful action into a new constraint',()=>{
  const turns=[1200,1400,1600].map((at,i)=>({id:i+2,at:new Date(at).toISOString(),kind:'model-turn',value:{code:0,actions:0,incidents:0}}));
  assert.equal(resumeDecision({events:[...turns,{id:5,at:new Date(2100).toISOString(),kind:'action',value:{source:'agent',unchanged:0,result:{status:'progress',metresCloser:5}}}]}).status,'consumed');
});
test('consumer refuses a different observed player and agent callers',async t=>{
  const f=await resumeFixture(t);f.add(2500,'start',{code:'EWDSSUWB',player:'crew_other'});
  assert.equal((await f.consume()).status,'held');assert.equal((await f.read()).ack.eventId,1);
  await assert.rejects(f.consume({caller:'agent'}),/operator/);
});


test('private intentional pauses and interruptions reset idle streak without masking unmarked errors',()=>{
  const idle={kind:'model-turn',value:{code:0,actions:0,incidents:0}};
  for(const outcome of ['operator-paused','interrupted']) {
    const stopped={kind:'model-turn',value:{intentional:true,outcome,code:143,actions:0,incidents:0}};
    assert.equal(ledgerConstraint([idle,idle,stopped,idle,idle]),null);
    assert.equal(ledgerConstraint([idle,idle,stopped,idle,idle,idle]),'no-progress-turns');
    assert.equal(ledgerConstraint([{kind:'model-turn',value:{...stopped.value,intentional:false}}]),'worker-error');
    const newer={...stopped,id:4,at:new Date(2100).toISOString()};
    assert.equal(resumeDecision({events:[newer]}).status,'consumed');
  }
  assert.equal(ledgerConstraint([{kind:'model-turn',value:{intentional:true,outcome:'model-says-paused',code:1,actions:0}}]),'worker-error');
});
