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
    await fs.writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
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
      if (decision.action === 'hold') state.hold = decision.reason;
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
