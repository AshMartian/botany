#!/usr/bin/env node
// A scheduler for the existing bounded worker, never a model host or harness.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { localURL } from './contract.mjs';
import { withGoalWriteLock } from './goal-control.mjs';

const workerUnit = 'terraform-colony-research.service';
const playerUnit = 'terraform-colony-player.service';
const busy = service => ['active', 'activating', 'reloading', 'deactivating'].includes(service?.ActiveState);
const execute = promisify(execFile);
const schema = 'terraform-campaign/v1';

export function campaignDecision({ campaign, goal, worker, incident = false, noProgress = false, playerReady = false, modelReady = false, now = Date.now() }) {
  if (!campaign?.enabled) return { action: 'idle', reason: 'disabled' };
  if (campaign.hold) return { action: 'hold', reason: campaign.hold };
  if (incident || noProgress) return { action: 'hold', reason: incident ? 'new-incident' : 'no-measured-progress' };
  if (busy(worker)) return { action: 'idle', reason: 'worker-active' };
  if (goal?.paused !== false) return { action: 'blocked', reason: 'goal-paused' };
  if ((campaign.nextAttemptAt ?? 0) > now) return { action: 'blocked', reason: 'backoff' };
  if (!playerReady) return { action: 'blocked', reason: 'own-player-not-ready' };
  if (!modelReady) return { action: 'blocked', reason: 'model-unavailable' };
  return { action: 'start', reason: 'ready' };
}

export function measuredProgress(state) {
  if (!Number.isFinite(state?.position?.x) || !Number.isFinite(state?.position?.z) || !Array.isArray(state?.pack) || !Array.isArray(state?.owned)) return null;
  // UI, clock, shared XP and ambient production cannot keep a campaign alive.
  return createHash('sha256').update(JSON.stringify({
    position: [state.position.x, state.position.z].map(n => Math.round(n * 2) / 2),
    pack: state.pack.map(i => [i.id, i.quantity]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    owned: [...state.owned].sort(),
    identity: [state.identity?.name ?? null, state.identity?.agentNamedAt ?? null],
  })).digest('hex');
}

export function ledgerConstraint(events) {
  let idle = 0;
  let blockedAction = false;
  for (const event of events) {
    const value = typeof event.value === 'string' ? JSON.parse(event.value) : event.value;
    if (event.kind === 'incident' || event.kind === 'startup-error') return 'new-incident';
    if (event.kind === 'model-turn') {
      if (value.intentional === true && ['operator-paused', 'interrupted'].includes(value.outcome)) { idle = 0; continue; }
      if ((value.code !== 0 && !(value.outcome === 'budget-progress' && value.continuable === true)) || value.incidents > 0) return 'worker-error';
      idle = value.actions === 0 ? idle + 1 : 0;
      if (idle >= 3) return 'no-progress-turns';
    }
    if (event.kind === 'action' && value.source !== 'operator') {
      if (value.unchanged >= 3) return 'no-progress-action';
      const result = value.result;
      if (result?.status === 'blocked') blockedAction = true;
      else if (['progress', 'arrived'].includes(result?.status) &&
          (result.gained > 0 || result.metresCloser > 0 || result.reached === true || result.changed === true))
        blockedAction = false;
    }
  }
  return blockedAction ? 'no-progress-action' : null;
}

// Pure resume gate. The consumer below supplies authenticated private identities,
// ledger rows and the exact currently applied goal; this never starts anything.
export function campaignResumeDecision({ intent, goal, campaign, events, identity, room, now = Date.now() }) {
  const held = reason => ({ status: 'held', reason, clearedHold: false });
  if (intent?.action !== 'acknowledge-campaign-hold' || typeof intent.sourceMessageId !== 'string' || typeof intent.operatorPlayerId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(intent.sourceMessageId ?? '') || !/^[a-zA-Z0-9_-]{1,128}$/.test(intent.operatorPlayerId ?? '') || !Number.isSafeInteger(intent.requestedAt) || intent.requestedAt < 0 || intent.neverAcknowledgeIncidentsAfter !== intent.requestedAt || intent.requestedAt > now + 30000) return held('invalid-resume-intent');
  if (goal?.paused !== false || goal.sourceMessageId !== intent.sourceMessageId || goal.controlSource?.kind !== 'agent-control' || goal.controlSource.action !== 'resume' || goal.controlSource.sender !== intent.operatorPlayerId || goal.controlSource.at !== intent.requestedAt) return held('goal-superseded');
  if (!identity?.self || identity.room !== room || (campaign && campaign.ack?.playerId !== identity.self)) return held('player-or-room-changed');
  if (!campaign) return held('scheduler-not-configured');
  if (!campaign.enabled) return { status: 'consumed', reason: 'scheduler-disabled', clearedHold: false };
  if (!Number.isFinite(Date.parse(campaign.ack.at))) return held('acknowledgment-time-unverified');
  if (Date.parse(campaign.ack.at) >= intent.requestedAt) return held('newer-acknowledgment');
  const eligible = new Set(['new-incident','worker-error','no-progress-turns','no-progress-action','no-measured-progress']);
  if (campaign.hold) {
    if (!eligible.has(campaign.hold)) return held('hold-requires-private-review');
    const at = Date.parse(campaign.holdAt ?? campaign.last?.at);
    if (!Number.isFinite(at) || at > intent.requestedAt) return held('newer-or-unverified-hold');
  }
  let idle = 0;
  for (const event of events) {
    const at = typeof event.at === 'number' ? event.at : Date.parse(event.at);
    if (!Number.isFinite(at)) return held('ledger-time-unverified');
    const value = typeof event.value === 'string' ? JSON.parse(event.value) : event.value;
    if (event.kind === 'model-turn') {
      if (value.intentional === true && ['operator-paused', 'interrupted'].includes(value.outcome)) { idle = 0; continue; }
      idle = value.actions === 0 ? idle + 1 : 0;
    }
    if (at >= intent.neverAcknowledgeIncidentsAfter) {
      if (event.kind === 'page-error' || ledgerConstraint([{ ...event, value }]) || (event.kind === 'model-turn' && value.actions === 0 && idle >= 3)) return held('newer-constraint');
    }
  }
  return { status: 'consumed', reason: 'older-constraints-acknowledged', clearedHold: !!campaign.hold };
}

async function privateDirectory(data) {
  let at = path.parse(data).root;
  for (const part of data.slice(at.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    if ((await fs.lstat(at)).isSymbolicLink()) throw Error('Campaign data path must not contain symlinks.');
  }
  const info = await fs.lstat(data);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw Error('Use the existing private player data directory.');
}
async function readState(file) {
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o077)) throw Error('Campaign state must be an owned private regular file.');
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    if (state.schema !== schema || typeof state.enabled !== 'boolean' || !Number.isSafeInteger(state.ack?.eventId) || typeof state.ack.playerId !== 'string') throw Error('Invalid campaign state.');
    return state;
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function atomic(file, state) {
  const temporary = file + '.' + randomUUID() + '.next';
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(JSON.stringify(state, null, 2) + '\n'); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temporary, file);
    const directory = await fs.open(path.dirname(file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
async function unit(name) {
  const result = await execute('systemctl', ['--user', 'show', name, '-p', 'ActiveState', '-p', 'InvocationID', '-p', 'MainPID', '-p', 'Result', '-p', 'Environment'], { timeout: 4000, maxBuffer: 65536 });
  const fields = Object.fromEntries(result.stdout.trim().split('\n').map(line => { const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)]; }));
  // Keep only the configured data path; never persist or print unit environment.
  const assignment = fields.Environment?.match(/(?:^|\s)"?TERRAFORM_AGENT_DATA=([^"\s]+)"?(?:\s|$)/);
  delete fields.Environment;
  return { ...fields, data: assignment?.[1] ?? null };
}
async function service(action) { await execute('systemctl', ['--user', action, workerUnit], { timeout: action === 'stop' ? 100000 : 10000, maxBuffer: 65536 }); }
async function observe(data) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path.join(data, 'control.sock'), path: '/command', method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; if (text.length > 1024 * 1024) req.destroy(Error('Observation too large.')); });
      res.on('end', () => { try { if (res.statusCode !== 200) throw Error('Controller unavailable.'); resolve(JSON.parse(text)); } catch (error) { reject(error); } });
    });
    const timer = setTimeout(() => req.destroy(Error('Controller timeout.')), 4000);
    req.on('close', () => clearTimeout(timer)); req.on('error', reject);
    req.end('{"command":"observe"}');
  });
}
async function modelReady(config) {
  if (config.modelHost !== 'existing-llama-swap' || typeof config.model !== 'string' || !config.model) return false;
  try {
    const url = localURL(config.modelURL);
    url.pathname = url.pathname.replace(/\/$/, '') + '/models'; url.search = ''; url.hash = '';
    const reply = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    if (!reply.ok) return false;
    const reader = reply.body.getReader(); let text = '', bytes = 0;
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 1024 * 1024) return false; text += Buffer.from(value).toString('utf8'); }
    } finally { await reader.cancel().catch(() => {}); }
    return JSON.parse(text).data?.some(model => model.id === config.model) === true;
  } catch { return false; }
}
function ledger(data, after = null) {
  const db = new DatabaseSync(path.join(data, 'research.sqlite'), { readOnly: true });
  try {
    const eventId = db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM events').get().id;
    const playerId = db.prepare("SELECT json_extract(value,'$.player') AS id FROM events WHERE kind='start' ORDER BY id DESC LIMIT 1").get()?.id;
    const events = after == null ? [] : db.prepare("SELECT kind,value FROM events WHERE id>? AND kind IN ('incident','startup-error','model-turn','action') ORDER BY id LIMIT 10001").all(after);
    if (events.length > 10000) throw Error('Campaign acknowledgment is too old; operator review required.');
    return { eventId, playerId, constraint: ledgerConstraint(events) };
  } finally { db.close(); }
}
async function locked(data, operation) {
  // Atomic mkdir prevents simultaneous ticks; stale locks require deliberate review.
  const lock = path.join(data, 'campaign.lock');
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch (error) { if (error.code === 'EEXIST') return { status: 'blocked', reason: 'campaign-lock-held', review: 'After verifying no supervisor is running, inspect the lock owner before removing a stale lock.' }; throw error; }
  try { await fs.writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, started: new Date().toISOString() }), { flag: 'wx', mode: 0o600 }); return await operation(); }
  finally { await fs.unlink(path.join(lock, 'owner.json')).catch(() => {}); await fs.rmdir(lock); }
}

async function privateJson(file, optional = false) {
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || (info.mode & 0o077) || info.size > 16 * 1024 * 1024) throw Error('Unsafe private resume state.');
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
}
function resumeEvidence(data, campaign, goal, intent, room) {
  const database = path.join(data, 'goal-control.sqlite');
  const control = new DatabaseSync(database, { readOnly: true });
  let identity;
  try {
    const meta = JSON.parse(control.prepare('SELECT value FROM control_meta WHERE id=1').get()?.value ?? 'null');
    const record = control.prepare('SELECT status,desired,resumeHandled FROM requests WHERE id=?').get(intent.sourceMessageId);
    if (!meta || meta.room !== room || !meta.binding?.operators.includes(intent.operatorPlayerId) || meta.binding.baseline.at >= intent.requestedAt || meta.binding.baseline.ids.includes(intent.sourceMessageId) || !record || record.status !== 'applied' || record.resumeHandled || JSON.stringify(JSON.parse(record.desired)) !== JSON.stringify(goal)) throw Error('Resume source is no longer current.');
    identity = { room: meta.room, self: meta.self };
  } finally { control.close(); }
  const ledgerDb = new DatabaseSync(path.join(data, 'research.sqlite'), { readOnly: true });
  try {
    const observed = ledgerDb.prepare("SELECT json_extract(value,'$.code') AS room,json_extract(value,'$.player') AS self FROM events WHERE kind='start' ORDER BY id DESC LIMIT 1").get();
    if (!observed || observed.room !== identity.room || observed.self !== identity.self) throw Error('Observed player identity changed.');
    const after = campaign?.ack.eventId ?? 0;
    const events = ledgerDb.prepare('SELECT id,at,kind,value FROM events WHERE id>? ORDER BY id LIMIT 10001').all(after);
    if (events.length > 10000) throw Error('Too much unreviewed research.');
    const latest = ledgerDb.prepare('SELECT COALESCE(MAX(id),0) AS id FROM events').get().id;
    if (latest < after) throw Error('Research ledger moved backward.');
    return { identity, events };
  } finally { ledgerDb.close(); }
}

/** Private browser consumer only. Never exported through agent/MCP tools.
 * Lock order: campaign.lock -> goal-control.lock. Root calls this AFTER apply()
 * releases its goal lock, then acknowledges its outbox after this settles.
 * Disabled/missing scheduler stays disabled. A replay never resets a baseline. */
export async function consumeCampaignResumeIntent(intent, { data = process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent'), caller, now = Date.now, onStage = () => {} } = {}) {
  if (caller !== 'operator' || process.env.TERRAFORM_AGENT_CALLER === 'agent') throw Error('Private operator resume consumer required.');
  if (intent?.action !== 'acknowledge-campaign-hold' || typeof intent.sourceMessageId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(intent.sourceMessageId) || typeof intent.operatorPlayerId !== 'string' || !Number.isSafeInteger(intent.requestedAt) || intent.neverAcknowledgeIncidentsAfter !== intent.requestedAt) throw Error('Invalid private resume intent.');
  data = path.resolve(data); await privateDirectory(data);
  return locked(data, () => withGoalWriteLock(data, async () => {
    const campaignFile = path.join(data, 'campaign.json'), receiptsFile = path.join(data, 'campaign-resume.json');
    const state = await readState(campaignFile);
    const receipts = await privateJson(receiptsFile, true) ?? { schema: 'terraform-campaign-resume/v1', records: {} };
    if (receipts.schema !== 'terraform-campaign-resume/v1' || !receipts.records || typeof receipts.records !== 'object' || Array.isArray(receipts.records)) throw Error('Invalid private resume receipts.');
    const normalized = { action: intent.action, sourceMessageId: intent.sourceMessageId, operatorPlayerId: intent.operatorPlayerId, requestedAt: intent.requestedAt, neverAcknowledgeIncidentsAfter: intent.neverAcknowledgeIncidentsAfter };
    const digest = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    const previous = Object.hasOwn(receipts.records, intent.sourceMessageId) ? receipts.records[intent.sourceMessageId] : null;
    const put = record => Object.defineProperty(receipts.records, intent.sourceMessageId, { value: record, enumerable: true, configurable: true, writable: true });
    const report = (result, replayed = false) => ({ ...result, replayed, currentEnabled: state?.enabled === true, currentHold: state?.hold ?? null });
    if (previous) {
      if (previous.digest !== digest) return report({ status: 'held', reason: 'resume-id-collision', sourceMessageId: intent.sourceMessageId, clearedHold: false });
      if (previous.phase === 'terminal') {
        if (!['consumed', 'held'].includes(previous.result?.status)) throw Error('Invalid resume result receipt.');
        return report(previous.result, true);
      }
      if (previous.phase !== 'pending') throw Error('Invalid resume receipt phase.');
      const applied = state?.resumeConsumption;
      const result = applied?.sourceMessageId === intent.sourceMessageId && applied.digest === digest && applied.result?.status === 'consumed' ? applied.result : { status: 'held', reason: 'interrupted-resume-review-required', sourceMessageId: intent.sourceMessageId, enabled: state?.enabled === true, clearedHold: false };
      put({ digest, phase: 'terminal', result }); await atomic(receiptsFile, receipts);
      return report(result, true);
    }
    const finish = async result => { put({ digest, phase: 'terminal', result }); await atomic(receiptsFile, receipts); return report(result); };
    const goal = await privateJson(path.join(data, 'goal.json'));
    let evidence, decision;
    try {
      const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
      const controlInfo = await fs.lstat(path.join(data, 'goal-control.sqlite'));
      if (!controlInfo.isFile() || controlInfo.uid !== process.getuid() || controlInfo.nlink !== 1 || (controlInfo.mode & 0o077)) throw Error('Unsafe goal-control ledger.');
      evidence = resumeEvidence(data, state, goal, intent, config.code);
      decision = campaignResumeDecision({ intent, goal, campaign: state, ...evidence, room: config.code, now: now() });
    } catch { decision = { status: 'held', reason: 'resume-evidence-unverified', clearedHold: false }; }
    const result = { ...decision, sourceMessageId: intent.sourceMessageId, enabled: state?.enabled === true };
    if (result.status !== 'consumed' || !state?.enabled) return finish(result);
    // Advance only through the contiguous prefix at/before the request boundary.
    // Newer progress remains visible to tick; newer constraints were rejected above.
    let baseline = state.ack.eventId;
    for (const event of evidence.events) {
      const at = typeof event.at === 'number' ? event.at : Date.parse(event.at);
      if (!Number.isFinite(at) || at > intent.requestedAt) break;
      baseline = event.id;
    }
    result.ackEventId = baseline;
    put({ digest, phase: 'pending' }); await atomic(receiptsFile, receipts); await onStage('intent-durable');
    state.ack = { ...state.ack, eventId: baseline, at: new Date(intent.requestedAt).toISOString(), source: 'operator-dm-resume', sourceMessageId: intent.sourceMessageId };
    state.hold = null; state.holdAt = null; state.batchProgress = null; state.failures = 0; state.nextAttemptAt = 0;
    state.resumeConsumption = { sourceMessageId: intent.sourceMessageId, digest, result };
    state.last = { action: 'resume-acknowledged', at: new Date(now()).toISOString(), sourceMessageId: intent.sourceMessageId };
    await atomic(campaignFile, state); await onStage('campaign-durable');
    return finish(result);
  }));
}

export async function campaignCommand(command, { data = process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent') } = {}) {
  if (!['start', 'pause', 'status', 'tick'].includes(command)) throw Error('Use campaign.mjs start|pause|status|tick. Start acknowledges all current recorded constraints.');
  if (command === 'start' && process.env.TERRAFORM_AGENT_CALLER === 'agent') throw Error('Campaign acknowledgment requires the operator.');
  data = path.resolve(data); await privateDirectory(data);
  const file = path.join(data, 'campaign.json');
  if (command === 'status') return { status: 'status', campaign: await readState(file) };
  return locked(data, async () => {
    let state = await readState(file);
    if (command === 'start') {
      const baseline = ledger(data);
      if (!baseline.playerId) throw Error('No existing player identity in research ledger; do not create a new profile.');
      state = { schema, enabled: true, ack: { eventId: baseline.eventId, playerId: baseline.playerId, at: new Date().toISOString(), source: 'operator-start' }, ownedInvocation: state?.ownedInvocation ?? null, batchProgress: null, hold: null, failures: 0, nextAttemptAt: 0, last: { action: 'enabled', reason: 'operator-acknowledged' } };
      await atomic(file, state); return state;
    }
    if (command === 'pause') {
      if (!state) return { status: 'disabled', reason: 'not-started' };
      state.enabled = false; state.nextAttemptAt = 0; state.last = { action: 'paused', at: new Date().toISOString() }; await atomic(file, state);
      const worker = await unit(workerUnit);
      if (busy(worker) && worker.data === data && state.ownedInvocation && worker.InvocationID === state.ownedInvocation) { await service('stop'); state.last.stoppedOwnedWorker = true; await atomic(file, state); }
      else state.last.stoppedOwnedWorker = false;
      await atomic(file, state);
      return state;
    }
    if (!state?.enabled) return { status: 'disabled' };
    const now = Date.now();
    const persist = async decision => {
      if (decision.action === 'hold') {
        if (state.hold !== decision.reason || !state.holdAt) state.holdAt = new Date().toISOString();
        state.hold = decision.reason;
      }
      if (decision.action === 'blocked' && decision.reason !== 'backoff') { state.failures = Math.min((state.failures ?? 0) + 1, 8); state.nextAttemptAt = now + Math.min(300000, 15000 * 2 ** (state.failures - 1)); }
      state.last = { ...decision, at: new Date().toISOString() }; await atomic(file, state); return state;
    };
    const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
    const worker = await unit(workerUnit);
    let facts;
    try { facts = ledger(data, state.ack.eventId); }
    catch { return persist({ action: 'hold', reason: 'ledger-review-required' }); }
    if (facts.eventId < state.ack.eventId || facts.playerId !== state.ack.playerId) return persist({ action: 'hold', reason: 'ledger-or-player-changed' });
    if (facts.constraint) return persist({ action: 'hold', reason: facts.constraint });
    let decision = campaignDecision({ campaign: state, goal, worker, now });
    if (decision.reason !== 'own-player-not-ready') return persist(decision);
    if (worker.data !== data) return persist({ action: 'hold', reason: 'research-unit-data-mismatch' });
    if (state.ownedInvocation && worker.Result !== 'success') return persist({ action: 'hold', reason: 'previous-worker-failed' });
    const player = await unit(playerUnit);
    let observed;
    if (player.ActiveState === 'active' && player.data === data && player.MainPID !== '0') observed = await observe(data).catch(() => null);
    const progress = measuredProgress(observed);
    const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
    const ready = observed?.identity?.id === state.ack.playerId && observed?.code === config.code && !!progress && Array.isArray(observed?.missingTerrain) && observed.missingTerrain.length === 0;
    if (!ready) return persist({ action: 'blocked', reason: 'own-player-not-ready' });
    if (state.batchProgress && state.batchProgress === progress) return persist({ action: 'hold', reason: 'no-measured-progress' });
    decision = campaignDecision({ campaign: state, goal, worker, playerReady: true, modelReady: await modelReady(config), now });
    if (decision.action !== 'start') return persist(decision);
    // Re-read operator/service state after probes; never override a pause or adopt a foreign run.
    const latestGoal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
    const latestWorker = await unit(workerUnit);
    if (latestGoal.paused !== false || busy(latestWorker)) return persist({ action: 'blocked', reason: 'state-changed-during-probes' });
    state.batchProgress = progress; state.ownedInvocation = null;
    state.last = { action: 'starting', at: new Date().toISOString() }; await atomic(file, state);
    try {
      await service('start'); const started = await unit(workerUnit);
      if (!busy(started) || !started.InvocationID || started.data !== data) return persist({ action: 'hold', reason: 'worker-start-not-confirmed' });
      state.ownedInvocation = started.InvocationID; state.failures = 0; state.nextAttemptAt = 0;
      return persist({ action: 'started', reason: 'ready' });
    } catch { return persist({ action: 'hold', reason: 'worker-start-failed-review' }); }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await campaignCommand(process.argv[2]), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
