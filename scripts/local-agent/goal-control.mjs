// Private goal application only. Transport authentication belongs to the caller;
// never pass arbitrary chat JSON as an authenticated envelope. No network/UI/MCP.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const timestamp = value => Number.isSafeInteger(value) && value >= 0;
const objective = value => typeof value === 'string' && value.length >= 1 && value.length <= 400 && value.trim().length > 0 && !/[\u0000-\u001f\u007f\u0085\u2028\u2029]/u.test(value);
const reject = reason => ({ authorized: false, reason });

/** Trusted envelope: authenticated:true, room,self,recipient,message. Server-issued
 * message fields: id,at (Unix ms),sender,target,kind,control. channel:'dm' required. No name fallback. authenticated is ONLY a private
 * adapter attestation, never a wire/model-controlled field. */
export function authorizeGoalRequest(envelope, binding) {
  if (envelope?.authenticated !== true) return reject('unauthenticated-envelope');
  if (!binding || envelope.room !== binding.room || envelope.self !== binding.self || envelope.recipient !== binding.self) return reject('wrong-world-or-recipient');
  const message = envelope.message;
  if (message?.channel !== 'dm' || message?.kind !== 'agent-control') return reject('not-agent-control');
  if (!id(message.id) || !id(message.sender) || message.target !== binding.self || !timestamp(message.at)) return reject('invalid-message');
  if (message.sender === binding.self) return reject('self-cannot-control');
  if (!binding.operators.includes(message.sender)) return reject('sender-not-bound');
  if (message.at <= binding.baseline.at || binding.baseline.ids.includes(message.id)) return reject('before-operator-binding');
  const control = message.control;
  if (!control || !['set-goal', 'pause', 'resume'].includes(control.action)) return reject('unsupported-control');
  if (control.action === 'set-goal' ? !objective(control.objective) : Object.hasOwn(control, 'objective')) return reject('invalid-control-objective');
  if (Object.keys(control).some(key => !['action', ...(control.action === 'set-goal' ? ['objective'] : [])].includes(key))) return reject('unexpected-control-field');
  return { authorized: true, request: { id: message.id, at: message.at, sender: message.sender, target: message.target, action: control.action, ...(control.action === 'set-goal' ? { objective: control.objective } : {}) } };
}

export function requestedGoal(goal, request, updatedAt) {
  if (typeof goal?.paused !== 'boolean' || typeof goal.objective !== 'string') throw Error('Invalid current goal.');
  const next = { ...goal, updated: new Date(updatedAt).toISOString(), sourceMessageId: request.id, controlSource: { kind: 'agent-control', sender: request.sender, at: request.at, action: request.action } };
  if (request.action === 'set-goal') next.objective = request.objective;
  else if (request.action === 'pause') next.paused = true;
  else if (request.action === 'resume') next.paused = false;
  else throw Error('Unsupported goal action.');
  return next;
}

function privateDirectory(directory) {
  if (!path.isAbsolute(directory)) throw Error('Use an absolute private agent data directory.');
  let at = path.parse(directory).root;
  for (const part of directory.slice(at.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    if (fs.lstatSync(at).isSymbolicLink()) throw Error('Private goal-control paths must not contain symlinks.');
  }
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) throw Error('Existing agent data directory must be private and owned.');
}
function regular(file, privateMode = true) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 || (privateMode && (info.mode & 0o077))) throw Error('Unsafe private goal-control file: ' + path.basename(file));
  return info;
}
function durableDirectory(directory) {
  const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function atomicGoal(file, goal) {
  const temporary = file + '.' + randomUUID() + '.next';
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, JSON.stringify(goal, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file); durableDirectory(path.dirname(file));
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
function processIdentity(pid) {
  const text = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
  const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
  return { start: fields[19], zombie: fields[0] === 'Z' };
}
function lockOwner() {
  return { pid: process.pid, start: processIdentity(process.pid).start, boot: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), token: randomUUID() };
}
function lock(data, callback) {
  const file = path.join(data, 'goal-control.lock');
  const owner = lockOwner();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(owner)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt) throw error;
      const info = regular(file), bytes = fs.readFileSync(file, 'utf8');
      let previous;
      try { previous = JSON.parse(bytes); } catch { throw Error('Incomplete goal lock requires operator review.'); }
      if (!Number.isSafeInteger(previous.pid) || previous.pid < 1 || !/^\d+$/.test(previous.start) || !id(previous.token)) throw Error('Invalid goal lock requires operator review.');
      let dead = previous.boot !== owner.boot;
      if (!dead) {
        try { const current = processIdentity(previous.pid); dead = current.zombie || current.start !== previous.start; }
        catch (cause) { if (cause.code === 'ENOENT' || cause.code === 'ESRCH') dead = true; else throw Error('Goal lock owner cannot be inspected.'); }
      }
      if (!dead) throw Error('Another goal writer is active.');
      if (fs.lstatSync(file).ino !== info.ino || fs.readFileSync(file, 'utf8') !== bytes) throw Error('Goal lock changed during recovery.');
      fs.unlinkSync(file);
    }
  }
  const release = () => {
    if (fs.readFileSync(file, 'utf8') === JSON.stringify(owner)) fs.unlinkSync(file);
    else throw Error('Goal lock ownership changed; retained for review.');
  };
  let result;
  try { result = callback(); } catch (error) { release(); throw error; }
  if (result && typeof result.then === 'function') return Promise.resolve(result).finally(release);
  release();
  return result;

}

/** Private async lease. Lock order: campaign.lock -> this goal lock. Do not
 * call another lock-taking goal-control API inside operation. No agent tool. */
export function withGoalWriteLock(data, operation) {
  privateDirectory(data);
  if (typeof operation !== 'function') throw Error('A private goal operation is required.');
  return lock(data, operation);
}

/** All cooperating operator CLI writers MUST use applyOperatorGoal below. A legacy
 * uncoordinated writer is detected by goal hashes, but no lock can make that writer
 * atomic. Pending requests are consumed conservatively after interruption: they
 * are NEVER reapplied to a different goal. No transport/model calls are made.
 * bindOperators snapshot: {authenticated:true,room,self,recipient,serverAt,
 * observedMessageIds:[every ID already observed]}. Use a fresh private adapter
 * snapshot during the operator's explicit binding action, not a cached inbox.
 * Campaign intents are an at-least-once outbox: the private consumer must dedup
 * sourceMessageId durably and NEVER acknowledge newer incidents. Call
 * acknowledgeResumeIntent only after that durable consumption. This module
 * does not clear supervisor holds or emit/send acknowledgments itself.
 * Same-millisecond/out-of-order requests are conservatively rejected.
 * `onStage` is a private fault-injection hook for tests, not an agent interface. */
export function createGoalControl({ data, room, self, now = Date.now, onStage = () => {} }) {
  if (!id(room) || !id(self)) throw Error('Explicit world and own player ID required.');
  privateDirectory(data);
  const goalFile = path.join(data, 'goal.json'), database = path.join(data, 'goal-control.sqlite');
  const readGoal = () => {
    const info = regular(goalFile, false);
    if (info.size > 1024 * 1024) throw Error('Goal file is unexpectedly large.');
    const goal = JSON.parse(fs.readFileSync(goalFile, 'utf8'));
    if (typeof goal.objective !== 'string' || typeof goal.paused !== 'boolean') throw Error('Invalid operator goal.');
    return goal;
  };
  const withStore = operation => lock(data, () => {
    if (!fs.existsSync(database)) { const fd = fs.openSync(database, 'wx', 0o600); fs.closeSync(fd); }
    regular(database);
    for (const suffix of ['-wal', '-shm', '-journal']) {
      try { regular(database + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const db = new DatabaseSync(database);
    try {
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS control_meta (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, digest TEXT NOT NULL, sender TEXT NOT NULL, at INTEGER NOT NULL, status TEXT NOT NULL, desired TEXT NOT NULL, reason TEXT, resumeHandled INTEGER NOT NULL DEFAULT 0);');
      const row = db.prepare('SELECT value FROM control_meta WHERE id=1').get();
      const meta = row ? JSON.parse(row.value) : { room, self, binding: null, lastAt: 0, operatorBarrier: 0, observedGoalHash: hash(readGoal()) };
      if (meta.room !== room || meta.self !== self) throw Error('Private control store belongs to another world/player.');
      const save = () => db.prepare('INSERT INTO control_meta(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(meta));
      return operation({ db, meta, save });
    } finally { db.close(); }
  });
  const acknowledge = (request, outcome, reason, currentMatches = false) => ({ kind: 'agent-control-ack', target: request.sender, replyTo: request.id, action: request.action, outcome, reason, currentMatches });
  const resumeIntent = request => request.action === 'resume' ? { action: 'acknowledge-campaign-hold', sourceMessageId: request.id, operatorPlayerId: request.sender, requestedAt: request.at, idempotencyRequired: true, neverAcknowledgeIncidentsAfter: request.at } : null;
  const recoverPending = ({ db, meta, save }) => {
    const goal = readGoal(), currentHash = hash(goal);
    const pending = db.prepare("SELECT id,desired FROM requests WHERE status='pending'").all();
    for (const row of pending) {
      const matches = hash(JSON.parse(row.desired)) === currentHash;
      db.prepare('UPDATE requests SET status=?,reason=? WHERE id=?').run(matches ? 'applied' : 'uncertain', matches ? 'recovered-exact-goal' : 'not-replayed-after-interruption', row.id);
    }
    if (currentHash !== meta.observedGoalHash) {
      const recoveredOwn = pending.some(row => hash(JSON.parse(row.desired)) === currentHash);
      if (!recoveredOwn) meta.operatorBarrier = Math.max(meta.operatorBarrier, Number.isFinite(Date.parse(goal.updated)) ? Date.parse(goal.updated) : now());
      meta.observedGoalHash = currentHash;
      save();
    }
    return goal;
  };
  const operator = caller => {
    if (caller !== 'operator' || process.env.TERRAFORM_AGENT_CALLER === 'agent') throw Error('Explicit private operator authorization required.');
  };
  return {
    bindOperators({ operators, snapshot, caller }) {
      operator(caller);
      if (!Array.isArray(operators) || operators.length > 16 || operators.some(value => !id(value) || value === self) || new Set(operators).size !== operators.length) throw Error('Use an explicit unique operator player-ID allowlist excluding this agent self ID.');
      if (snapshot?.authenticated !== true || snapshot.room !== room || snapshot.self !== self || snapshot.recipient !== self || !timestamp(snapshot.serverAt) || !Array.isArray(snapshot.observedMessageIds) || snapshot.observedMessageIds.length > 10000 || snapshot.observedMessageIds.some(value => !id(value))) throw Error('Fresh authenticated room/self snapshot and current message/time baseline required.');
      if (Math.abs(now() - snapshot.serverAt) > 30000) throw Error('Operator binding snapshot is stale; refresh it.');
      return withStore(store => {
        recoverPending(store);
        store.meta.binding = { room, self, operators: [...operators], revision: randomUUID(), baseline: { at: Math.max(now(), snapshot.serverAt), ids: [...new Set(snapshot.observedMessageIds)] }, boundAt: now() };
        store.meta.lastAt = Math.max(store.meta.lastAt, store.meta.binding.baseline.at);
        store.save(); return store.meta.binding;
      });
    },
    apply(envelope) {
      return withStore(store => {
        const goal = recoverPending(store);
        const permission = authorizeGoalRequest(envelope, store.meta.binding);
        if (!permission.authorized) return { applied: false, reason: permission.reason, ack: null };
        const request = permission.request, fingerprint = hash(request);
        if (request.at > now() + 30000) return { applied: false, reason: 'future-message', ack: null };
        const previous = store.db.prepare('SELECT * FROM requests WHERE id=?').get(request.id);
        if (previous) {
          if (previous.digest !== fingerprint) return { applied: false, reason: 'message-id-collision', ack: null };
          return { applied: false, reason: 'duplicate', ack: acknowledge(request, previous.status === 'applied' ? 'previously-applied' : 'not-reapplied', previous.reason, hash(goal) === hash(JSON.parse(previous.desired))), campaignIntent: previous.status === 'applied' && !previous.resumeHandled && hash(goal) === hash(JSON.parse(previous.desired)) ? resumeIntent(request) : null };
        }
        if (request.at <= Math.max(store.meta.lastAt, store.meta.operatorBarrier)) return { applied: false, reason: 'superseded-message', ack: acknowledge(request, 'rejected', 'superseded-message') };
        const desired = requestedGoal(goal, request, now());
        store.db.prepare("INSERT INTO requests(id,digest,sender,at,status,desired) VALUES(?,?,?,?,'pending',?)").run(request.id, fingerprint, request.sender, request.at, JSON.stringify(desired));
        // Persist the message watermark before the file operation; a crash may
        // reject a command, but cannot turn it into a newly authorized retry.
        store.meta.lastAt = request.at; store.save(); onStage('intent-durable');
        if (hash(readGoal()) !== hash(goal)) {
          store.db.prepare("UPDATE requests SET status='uncertain',reason='operator-superseded' WHERE id=?").run(request.id);
          return { applied: false, reason: 'operator-superseded', ack: acknowledge(request, 'not-applied', 'operator-superseded') };
        }
        atomicGoal(goalFile, desired); onStage('goal-durable');
        store.db.prepare("UPDATE requests SET status='applied',reason='applied' WHERE id=?").run(request.id);
        store.meta.observedGoalHash = hash(desired); store.save();
        return { applied: true, goal: desired, ack: acknowledge(request, 'applied', 'applied', true), campaignIntent: resumeIntent(request) };
      });
    },
    applyOperatorGoal(change, { caller } = {}) {
      operator(caller);
      if (!change || Object.keys(change).some(key => !['objective', 'paused'].includes(key)) || (!Object.hasOwn(change, 'objective') && !Object.hasOwn(change, 'paused')) || (Object.hasOwn(change, 'objective') && !objective(change.objective)) || (Object.hasOwn(change, 'paused') && typeof change.paused !== 'boolean')) throw Error('Use a bounded operator objective and/or explicit paused boolean.');
      return withStore(store => {
        const goal = recoverPending(store), at = now();
        const desired = { ...goal, ...change, updated: new Date(at).toISOString(), sourceMessageId: null, controlSource: { kind: 'operator-cli' } };
        // Barrier is durable BEFORE goal replacement; pending/old DMs stay stale
        // even if this operator write is itself interrupted.
        store.meta.operatorBarrier = Math.max(store.meta.operatorBarrier, at); store.save();
        store.db.prepare('UPDATE requests SET resumeHandled=1').run();
        atomicGoal(goalFile, desired); store.meta.observedGoalHash = hash(desired); store.save(); return desired;
      });
    },
    // Startup recovery from private durable receipts, independent of retained
    // wire history. Call recover() first for interrupted exact-goal writes.
    pendingResumeIntents() {
      return withStore(({ db, meta }) => {
        const binding = meta.binding, goal = readGoal();
        if (!binding?.operators?.length || binding.room !== room || binding.self !== self || !timestamp(binding.baseline?.at) || !Array.isArray(binding.baseline.ids) || !timestamp(meta.operatorBarrier) || !timestamp(meta.lastAt) || goal.paused !== false) return [];
        const currentHash = hash(goal);
        return db.prepare("SELECT * FROM requests WHERE status='applied' AND resumeHandled=0 ORDER BY at,id").all().flatMap(row => {
          if (!id(row.id) || !id(row.sender) || row.sender === self || !timestamp(row.at) || !binding.operators.includes(row.sender) || row.at <= Math.max(binding.baseline.at, meta.operatorBarrier) || binding.baseline.ids.includes(row.id) || row.at < meta.lastAt) return [];
          const desired = JSON.parse(row.desired), source = desired.controlSource;
          if (desired.paused !== false || desired.sourceMessageId !== row.id || source?.kind !== 'agent-control' || source.action !== 'resume' || source.sender !== row.sender || source.at !== row.at || hash(desired) !== currentHash) return [];
          const original = { id: row.id, at: row.at, sender: row.sender, target: self, action: 'resume' };
          if (hash(original) !== row.digest) return [];
          return [resumeIntent(original)];
        });
      });
    },
    acknowledgeResumeIntent(messageId, { caller } = {}) {
      operator(caller);
      return withStore(({ db }) => {
        const row = db.prepare("SELECT desired,status FROM requests WHERE id=?").get(messageId);
        if (!row || row.status !== 'applied' || JSON.parse(row.desired).controlSource?.action !== 'resume') throw Error('No applied resume intent.');
        db.prepare('UPDATE requests SET resumeHandled=1 WHERE id=?').run(messageId);
      });
    },
    recover() { return withStore(store => { recoverPending(store); return store.db.prepare('SELECT id,status,reason FROM requests ORDER BY at,id').all(); }); },
    status() { return withStore(({ meta }) => ({ room, self, binding: meta.binding, lastAt: meta.lastAt, operatorBarrier: meta.operatorBarrier })); },
  };
}
