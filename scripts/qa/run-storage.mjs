// Evidence and profiles are durable; only positively owned scratch is disposable.
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const uid = process.getuid?.();
const ashbox = process.platform === 'linux' && hostname().split('.')[0].toLowerCase() === 'ashbox';
const schema = 'terraform-qa-run/v1';
const slug = (s) =>
  typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(s) && !s.includes('..');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
function boot() {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  } catch {
    return null;
  }
}
function identity(pid) {
  const text = readFileSync(`/proc/${pid}/stat`, 'utf8');
  const fields = text
    .slice(text.lastIndexOf(')') + 2)
    .trim()
    .split(/\s+/);
  return { start: fields[19], zombie: fields[0] === 'Z' };
}
function currentOwner() {
  return {
    pid: process.pid,
    start: process.platform === 'linux' ? identity(process.pid).start : null,
    boot: boot(),
    uid,
  };
}
function within(base, p) {
  const rel = path.relative(base, p);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
function noLinks(p) {
  const absolute = path.resolve(p);
  let at = path.parse(absolute).root;
  for (const part of absolute.slice(at.length).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) throw Error(`Symlink QA path: ${at}`);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return absolute;
}
function privateDir(p, create = false) {
  noLinks(p);
  if (create) mkdirSync(p, { recursive: true, mode: 0o700 });
  const s = lstatSync(p);
  if (!s.isDirectory() || (uid != null && s.uid !== uid) || s.mode & 0o077)
    throw Error(`Unsafe private QA directory: ${p}`);
  return s;
}
function privateFile(p) {
  noLinks(p);
  const s = lstatSync(p);
  if (!s.isFile() || s.nlink !== 1 || (uid != null && s.uid !== uid) || s.mode & 0o077)
    throw Error(`Unsafe QA manifest: ${p}`);
  return s;
}
export function qaStorageRoot(override = process.env.TERRAFORM_QA_ROOT, { scratch = true } = {}) {
  const candidate =
    override ||
    (ashbox
      ? path.join('/mnt/TeeBee/agent-sandboxes', `tqa-${uid}`)
      : path.join(
          process.env.XDG_STATE_HOME || path.join(homedir(), '.local/state'),
          'terraform-qa'
        ));
  if (!path.isAbsolute(candidate)) throw Error('TERRAFORM_QA_ROOT must be absolute.');
  const root = noLinks(candidate);
  if (ashbox && within(path.resolve(homedir()), root))
    throw Error('Ashbox QA storage must be outside the home drive.');
  let parent = root;
  while (!existsSync(parent)) parent = path.dirname(parent);
  if ([0x01021994, 0x858458f6].includes(Number(statfsSync(parent).type) >>> 0))
    throw Error('QA storage must not use RAM-backed storage.');
  if (scratch && Buffer.byteLength(path.join(root, 's', '0'.repeat(12))) > 60)
    throw Error(
      'QA root is too long for Chromium IPC scratch (maximum 60 bytes); choose a short private disk-backed directory without symlink components.'
    );
  return root;
}
export function validateQaEvidenceRoot(value) {
  const root = qaStorageRoot(value, { scratch: false });
  privateDir(root);
  return root;
}
function atomic(file, value) {
  noLinks(file);
  const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) rmSync(tmp);
  }
}
function manifestPath(run) {
  const p = typeof run === 'string' ? run : run?.manifestPath;
  if (!p || !path.isAbsolute(p)) throw Error('Use an absolute managed run manifest path.');
  return noLinks(p);
}
export function readQaRun(run) {
  const file = manifestPath(run);
  privateFile(file);
  const m = json(file),
    root = qaStorageRoot(m.root);
  privateDir(root);
  if (
    m.schema !== schema ||
    !slug(m.task) ||
    !slug(m.id) ||
    !slug(m.label) ||
    !/^[a-f0-9]{12}$/.test(m.nonce)
  )
    throw Error('Unknown QA run manifest.');
  const evidence = path.join(root, 'runs', m.task, m.id);
  if (
    file !== path.join(evidence, 'run.json') ||
    m.evidence !== evidence ||
    m.scratch !== path.join(root, 's', m.nonce) ||
    !m.id.endsWith('-' + m.nonce)
  )
    throw Error('Unsafe QA run paths.');
  for (const p of [
    path.join(root, 'runs'),
    path.join(root, 'runs', m.task),
    evidence,
    path.join(root, 's'),
  ])
    privateDir(p);
  if (
    !Number.isInteger(m.owner?.pid) ||
    m.owner.pid < 1 ||
    m.owner.uid !== uid ||
    (process.platform === 'linux' && !/^\d+$/.test(m.owner.start))
  )
    throw Error('Invalid QA owner identity.');
  return m;
}
function mutate(run, change) {
  const file = manifestPath(run);
  readQaRun(file);
  const lock = file + '.lock',
    fd = openSync(lock, 'wx', 0o600);
  try {
    const m = readQaRun(file);
    change(m);
    atomic(file, m);
    return m;
  } finally {
    closeSync(fd);
    rmSync(lock);
  }
}
export function qaOwnerState(owner) {
  if (owner.boot && boot() && owner.boot !== boot()) return 'previous-boot';
  try {
    process.kill(owner.pid, 0);
    if (process.platform !== 'linux') return 'live';
    const now = identity(owner.pid);
    return now.start !== owner.start ? 'reused-pid' : now.zombie ? 'dead' : 'live';
  } catch (e) {
    return e.code === 'ESRCH' ? 'dead' : 'unknown';
  }
}
function scratchIdentity(m) {
  const s = privateDir(m.scratch);
  if (s.dev !== m.scratchIdentity?.device || s.ino !== m.scratchIdentity?.inode)
    throw Error('Scratch identity changed; retaining it.');
  const marker = path.join(m.scratch, '.qa-owner.json');
  privateFile(marker);
  const record = json(marker);
  if (
    record.id !== m.id ||
    record.nonce !== m.nonce ||
    record.pid !== m.owner.pid ||
    record.start !== m.owner.start
  )
    throw Error('Scratch ownership changed; retaining it.');
}
function cleanupScratch(m) {
  if (!existsSync(m.scratch)) return;
  scratchIdentity(m);
  rmSync(m.scratch, { recursive: true });
}
export function finishQaRun(run, status, details = {}) {
  const states = {
    pass: 'passed',
    fail: 'failed',
    success: 'passed',
    failure: 'failed',
    passed: 'passed',
    failed: 'failed',
    interrupted: 'interrupted',
  };
  if (!states[status]) throw Error('Use passed, failed or interrupted.');
  return mutate(run, (m) => {
    const owner = currentOwner();
    if (m.owner.pid !== owner.pid || m.owner.start !== owner.start || m.owner.boot !== owner.boot)
      throw Error('Only the original owner may finish a run.');
    if (m.status === 'running') {
      m.status = states[status];
      m.finishedAt = new Date().toISOString();
      m.details = details;
    }
    const reference = existsSync(m.scratch) ? liveScratchReference(m.scratch) : null;
    if (reference) {
      m.scratchCleanup = { retained: true, reason: reference };
      return;
    }
    cleanupScratch(m);
    m.scratchRemovedAt = new Date().toISOString();
    m.scratchCleanup = { retained: false };
  });
}
export function createQaRun({ task, label, owner, root: override } = {}) {
  if (!slug(task) || !slug(label))
    throw Error('Use short task and label slugs without path traversal.');
  const root = qaStorageRoot(override);
  privateDir(root, true);
  for (const p of [path.join(root, 'runs'), path.join(root, 's'), path.join(root, 'runs', task)])
    privateDir(p, true);
  collectQaScratch({ root, apply: true });
  const nonce = randomBytes(6).toString('hex'),
    id = `${Date.now()}-${label}-${nonce}`;
  if (id.length > 80) throw Error('QA label is too long.');
  const evidence = path.join(root, 'runs', task, id),
    scratch = path.join(root, 's', nonce);
  mkdirSync(evidence, { mode: 0o700 });
  mkdirSync(scratch, { mode: 0o700 });
  const ownerIdentity = currentOwner(),
    s = lstatSync(scratch),
    file = path.join(evidence, 'run.json');
  const m = {
    schema,
    root,
    id,
    nonce,
    task,
    label,
    evidence,
    scratch,
    owner: { ...ownerIdentity, description: owner ?? process.env.CODEX_THREAD_ID ?? null },
    createdAt: new Date().toISOString(),
    status: 'running',
    scratchIdentity: { device: s.dev, inode: s.ino },
    retention: {
      pinned: false,
      pins: [],
      protectedPaths: ['profiles', 'saves', 'checkpoints'],
      release: null,
    },
  };
  atomic(path.join(scratch, '.qa-owner.json'), {
    id,
    nonce,
    pid: ownerIdentity.pid,
    start: ownerIdentity.start,
  });
  atomic(file, m);
  const run = {
    id,
    root,
    evidence,
    scratch,
    manifestPath: file,
    env: {
      TMPDIR: scratch,
      TMP: scratch,
      TEMP: scratch,
      TERRAFORM_QA_RUN: file,
      TERRAFORM_QA_EVIDENCE: evidence,
    },
  };
  run.finish = (status, details) => finishQaRun(run, status, details);
  return run;
}

let scopedEnvironment = false;
/** Playwright allocates profiles/traces in Node before launching Chromium. */
export async function withQaRunEnvironment(run, callback) {
  if (scopedEnvironment) throw Error('A QA run environment is already active in this process.');
  const m = readQaRun(run),
    owner = currentOwner();
  if (m.owner.pid !== owner.pid || m.owner.start !== owner.start || m.owner.boot !== owner.boot)
    throw Error('Only the original owner may scope a run environment.');
  scratchIdentity(m);
  const environment = {
    TMPDIR: m.scratch,
    TMP: m.scratch,
    TEMP: m.scratch,
    TERRAFORM_QA_RUN: manifestPath(run),
    TERRAFORM_QA_EVIDENCE: m.evidence,
  };
  const previous = new Map(Object.keys(environment).map((key) => [key, process.env[key]]));
  scopedEnvironment = true;
  Object.assign(process.env, environment);
  try {
    return await callback();
  } finally {
    for (const [key, value] of previous)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    scopedEnvironment = false;
  }
}

export function inspectQaRuns({ root: override } = {}) {
  const root = qaStorageRoot(override),
    runs = [],
    warnings = [],
    known = new Set();
  if (!existsSync(root)) return { root, runs, warnings, unknownScratch: [] };
  privateDir(root);
  const runRoot = path.join(root, 'runs');
  if (existsSync(runRoot)) {
    privateDir(runRoot);
    for (const task of readdirSync(runRoot, { withFileTypes: true })) {
      if (!task.isDirectory() || !slug(task.name)) {
        warnings.push(`Unknown task entry: ${task.name}`);
        continue;
      }
      const taskRoot = path.join(runRoot, task.name);
      try {
        privateDir(taskRoot);
      } catch (e) {
        warnings.push(e.message);
        continue;
      }
      for (const entry of readdirSync(taskRoot, { withFileTypes: true })) {
        const file = path.join(taskRoot, entry.name, 'run.json');
        try {
          if (!entry.isDirectory()) throw Error('Unknown run entry.');
          const m = readQaRun(file);
          known.add(m.scratch);
          runs.push({
            manifestPath: file,
            ...m,
            ownerState: qaOwnerState(m.owner),
            scratchExists: existsSync(m.scratch),
          });
        } catch (e) {
          warnings.push(`${file}: ${e.message}`);
        }
      }
    }
  }
  const scratchRoot = path.join(root, 's');
  const unknownScratch = existsSync(scratchRoot)
    ? (privateDir(scratchRoot),
      readdirSync(scratchRoot)
        .map((s) => path.join(scratchRoot, s))
        .filter((p) => !known.has(p)))
    : [];
  return { root, runs, warnings, unknownScratch };
}
function liveScratchReference(scratch) {
  if (process.platform !== 'linux') return 'Cannot inspect helper references on this platform.';
  for (const pid of readdirSync('/proc').filter(
    (s) => /^\d+$/.test(s) && Number(s) !== process.pid
  )) {
    const proc = '/proc/' + pid;
    for (const name of ['cmdline', 'environ']) {
      try {
        if (readFileSync(path.join(proc, name)).includes(Buffer.from(scratch)))
          return `Live process ${pid} references scratch.`;
      } catch {
        /* Protected foreign system processes cannot be inspected. */
      }
    }
    const targets = [path.join(proc, 'cwd')];
    try {
      targets.push(...readdirSync(path.join(proc, 'fd')).map((fd) => path.join(proc, 'fd', fd)));
    } catch {}
    for (const p of targets) {
      try {
        const target = readlinkSync(p);
        if (target === scratch || target.startsWith(scratch + '/'))
          return `Live process ${pid} uses scratch.`;
      } catch {}
    }
  }
  return null;
}
export function collectQaScratch({ root, apply = false } = {}) {
  const state = inspectQaRuns({ root }),
    candidates = [],
    retained = [];
  for (const run of state.runs) {
    if (!run.scratchExists) continue;
    if (run.ownerState !== 'dead') {
      retained.push({ id: run.id, reason: run.ownerState });
      continue;
    }
    try {
      scratchIdentity(run);
      const reference = liveScratchReference(run.scratch);
      if (reference) throw Error(reference);
      const candidate = { id: run.id, scratch: run.scratch, applied: false };
      if (apply) {
        mutate(run, (m) => {
          if (qaOwnerState(m.owner) !== 'dead') throw Error('Owner is no longer provably dead.');
          cleanupScratch(m);
          if (m.status === 'running') m.status = 'interrupted';
          m.scratchRemovedAt = new Date().toISOString();
          m.recoveredAt = m.scratchRemovedAt;
        });
        candidate.applied = true;
      }
      candidates.push(candidate);
    } catch (e) {
      retained.push({ id: run.id, reason: e.message });
    }
  }
  return { ...state, candidates, retained, apply };
}

function evidencePath(m, value, base = m.evidence) {
  if (typeof value !== 'string' || !value || value.split(/[\\/]/).includes('..'))
    throw Error('Unsafe evidence reference.');
  const p = path.resolve(base, value);
  if (!within(m.evidence, p) || p === m.evidence)
    throw Error('Evidence reference must stay inside this run.');
  return noLinks(p);
}
export function pinQaRun(run, { reason, paths = [] } = {}) {
  if (typeof reason !== 'string' || !reason.trim()) throw Error('Pinning requires a reason.');
  return mutate(run, (m) => {
    const protectedPaths = paths.map((p) => path.relative(m.evidence, evidencePath(m, p)));
    m.retention.pinned = true;
    m.retention.pins.push({ reason, paths: protectedPaths, at: new Date().toISOString() });
  });
}
export function unpinQaRun(run, { reason } = {}) {
  if (typeof reason !== 'string' || !reason.trim())
    throw Error('Unpinning requires an explicit reason.');
  return mutate(run, (m) => {
    m.retention.pinned = false;
    m.retention.unpinned = { reason, at: new Date().toISOString() };
  });
}
function artifact(m, proof) {
  if (!proof || !/^[a-f0-9]{64}$/.test(proof.sha256))
    throw Error('Every retained artifact requires its SHA256 proof.');
  const p = evidencePath(m, proof.path),
    s = lstatSync(p);
  if (!s.isFile() || s.nlink !== 1 || (uid != null && s.uid !== uid))
    throw Error('Artifacts must be owned regular files.');
  const digest = createHash('sha256'),
    fd = openSync(p, 'r'),
    buffer = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = readSync(fd, buffer, 0, buffer.length, null))) digest.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  if (digest.digest('hex') !== proof.sha256) throw Error(`Artifact hash mismatch: ${p}`);
  return p;
}
function retainedProtectedArtifact(ref) {
  if (
    !ref?.retain ||
    typeof ref.path !== 'string' ||
    !path.isAbsolute(ref.path) ||
    !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')
  )
    throw Error(
      'Every protected replay reference must be an absolute retained file with a SHA256 proof.'
    );
  const p = noLinks(ref.path),
    s = lstatSync(p);
  if (!s.isFile() || s.nlink !== 1)
    throw Error('Protected replay references must be regular files.');
  const digest = createHash('sha256'),
    fd = openSync(p, 'r'),
    buffer = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = readSync(fd, buffer, 0, buffer.length, null))) digest.update(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  if (digest.digest('hex') !== ref.sha256) throw Error(`Protected replay artifact changed: ${p}`);
  return p;
}
function validateRelease(m, proof) {
  if (!['passed', 'failed', 'interrupted'].includes(m.status))
    throw Error('Only closed iterations can release raw footage.');
  if (m.retention.pinned || proof?.pins?.heroMaster || proof?.pins?.unresolvedTimingBug)
    throw Error('Pinned runs retain their raw footage.');
  if (typeof proof?.reason !== 'string' || !proof.reason.trim())
    throw Error('A raw release requires an explicit reason.');
  if (proof.export?.reviewed !== true || proof.replay?.validated !== true)
    throw Error('Reviewed export and validated replay are required.');
  const raw = artifact(m, proof.raw),
    exported = artifact(m, proof.export),
    replay = artifact(m, proof.replay),
    timelapse = artifact(m, proof.timelapse);
  if (new Set([raw, exported, replay, timelapse]).size !== 4)
    throw Error('Raw, export metadata, replay and timelapse must be distinct.');
  const data = json(exported),
    replayData = json(replay);
  const retained = replayData.sharedWorld?.protectedState ?? [];
  if (
    !Array.isArray(retained) ||
    replayData.schema !== 'terraform-qa-replay/v1' ||
    replayData.complete !== true ||
    replayData.missing?.length
  )
    throw Error('A complete replay bundle is required before raw release.');
  const protectedState = retained.map(retainedProtectedArtifact).sort();
  const absoluteProtectedPath = (p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p))
      throw Error('Protected replay paths must be absolute.');
    return noLinks(p);
  };
  const listedProtected = (data.replay?.protectedPaths ?? []).map(absoluteProtectedPath).sort();
  const proofProtected = (proof.protectedPaths ?? []).map(absoluteProtectedPath).sort();
  if (
    new Set(protectedState).size !== protectedState.length ||
    protectedState.join('\0') !== listedProtected.join('\0') ||
    protectedState.join('\0') !== proofProtected.join('\0')
  )
    throw Error('Protected replay state references do not match the validated replay proof.');
  const relative = path.relative(m.evidence, raw),
    parts = relative.split(path.sep);
  const protectedPaths = [
    ...m.retention.protectedPaths.map((p) => evidencePath(m, p)),
    ...protectedState,
  ];
  if (
    parts.some((p) => /^(profiles?|saves?|checkpoints?)$/i.test(p)) ||
    /(?:-save\.json|\.(?:sqlite|db)(?:-wal|-shm)?)$/i.test(raw) ||
    protectedPaths.some((p) => within(p, raw))
  )
    throw Error(
      'Profiles, checkpoints, saves and protected paths cannot be raw pruning candidates.'
    );
  if (
    data.schema !== 'terraform-qa-footage/v1' ||
    data.source?.fullRange !== true ||
    data.review?.status !== 'approved' ||
    !data.review.reviewedBy ||
    !data.review.reviewedAt ||
    !['probe', 'fullDecode', 'duration', 'frames'].every(
      (key) => data.validation?.[key] === true
    ) ||
    data.replay?.complete !== true ||
    !Array.isArray(data.replay.missing) ||
    data.replay.missing.length ||
    data.pins?.heroMaster !== false ||
    data.pins?.unresolvedTimingBug !== false
  )
    throw Error(
      'Full-range reviewed footage, complete replay and cleared timing/hero pins are required.'
    );
  const base = path.dirname(exported);
  if (
    evidencePath(m, data.source.path, base) !== raw ||
    data.source.sha256 !== proof.raw.sha256 ||
    evidencePath(m, data.output?.path, base) !== timelapse ||
    data.output.sha256 !== proof.timelapse.sha256 ||
    evidencePath(m, data.replay.artifact, base) !== replay ||
    data.replay.sha256 !== proof.replay.sha256
  )
    throw Error('Footage metadata does not match retained artifacts.');
  return raw;
}
export function releaseQaRun(run, proof) {
  return mutate(run, (m) => {
    validateRelease(m, proof);
    m.retention.release = { ...proof, at: new Date().toISOString() };
  });
}
export function rawPruneCandidates(run) {
  const m = readQaRun(run);
  if (!m.retention.release)
    return {
      eligible: false,
      candidates: [],
      reason: 'Raw evidence is retained; no validated release.',
    };
  try {
    return {
      eligible: true,
      candidates: [validateRelease(m, m.retention.release)],
      reason: m.retention.release.reason,
    };
  } catch (e) {
    return { eligible: false, candidates: [], reason: e.message };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command = 'status', ...args] = process.argv.slice(2),
    root = args.find((s) => s.startsWith('--root='))?.slice(7);
  if (
    !['status', 'gc'].includes(command) ||
    args.some((s) => s !== '--apply' && !s.startsWith('--root='))
  )
    throw Error('Use status|gc [--root=/absolute/path] [--apply]. GC defaults to dry-run.');
  console.log(
    JSON.stringify(
      command === 'gc'
        ? collectQaScratch({ root, apply: args.includes('--apply') })
        : inspectQaRuns({ root }),
      null,
      2
    )
  );
}
