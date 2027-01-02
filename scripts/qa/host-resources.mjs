// One lane across Ashbox worktrees. A transient systemd scope also contains
// detached helpers. The launcher stays outside it to supervise and clean up.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { constants as osConstants, hostname } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const ashbox = process.platform === 'linux' && hostname().split('.')[0].toLowerCase() === 'ashbox';
const home = `/run/user/${process.getuid?.()}/terraform-qa-host`;
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const signalCode = (signal) => 128 + osConstants.signals[signal];
const read = (path) => readFileSync(path, 'utf8');
const log = (message) => console.error(`[qa-host] ${message}`);

function identity(pid) {
  try {
    const stat = read(`/proc/${pid}/stat`);
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] !== 'Z') return { pid, parent: Number(fields[1]), start: fields[19] };
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
  }
}

function secureDirectory(dir) {
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw new Error(`Unsafe QA state directory ${dir}`);
}

function record(file) {
  try {
    return JSON.parse(read(file));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function save(file, entry) {
  const tmp = `${file}.${entry.id}.tmp`;
  writeFileSync(tmp, JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file);
}

function admitted(dir) {
  const id = process.env.TERRAFORM_QA_LEASE;
  if (!id) return false;
  secureDirectory(dir);
  const owner = record(join(dir, 'owner.json'));
  if (
    owner?.id !== id ||
    !read('/proc/self/cgroup')
      .trim()
      .endsWith('/' + scope(id))
  )
    return false;
  for (let pid = process.ppid; pid > 1; ) {
    const ancestor = identity(pid);
    if (!ancestor) return false;
    if (pid === owner.pid) return ancestor.start === owner.start && owner;
    pid = ancestor.parent;
  }
  return false;
}

export function assertQaAdmission() {
  if (ashbox && !admitted(home)) {
    throw Object.assign(
      new Error(
        'QA requires host admission on Ashbox. Use npm run qa:colony or node scripts/qa/host-resources.mjs run --kind=browser -- <command> [args...]'
      ),
      { exitCode: 75 }
    );
  }
}

// Swap occupancy and shared memory are informational only.
export function memorySnapshot(meminfo) {
  const gib = (pattern) => Number(meminfo.match(pattern)[1]) / 1024 ** 2;
  const swapFreeGiB = gib(/^SwapFree:\s+(\d+)/m);
  return {
    gib: gib(/^MemAvailable:\s+(\d+)/m),
    swapUsedGiB: gib(/^SwapTotal:\s+(\d+)/m) - swapFreeGiB,
    swapFreeGiB,
    shmemGiB: gib(/^Shmem:\s+(\d+)/m),
  };
}

function probe() {
  const memory = read('/proc/pressure/memory');
  return {
    ...memorySnapshot(read('/proc/meminfo')),
    some: Number(memory.match(/^some avg10=([\d.]+)/m)[1]),
    full: Number(memory.match(/^full avg10=([\d.]+)/m)[1]),
    cpu: Number(read('/proc/pressure/cpu').match(/^some avg10=([\d.]+)/m)[1]),
  };
}

function pressure({ gib, some, full, cpu }, running = false) {
  if (gib < (running ? 6 : 12)) return `${gib.toFixed(1)} GiB available`;
  if (some >= (running ? 15 : 5) || full >= (running ? 5 : 1))
    return `memory pressure ${some}% some / ${full}% full`;
  if (!running && cpu >= 60) return `CPU pressure ${cpu}%`;
}

function queue(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.wait'))
    .sort()
    .flatMap((file) => {
      const ticket = record(join(dir, file));
      if (ticket && identity(ticket.pid)?.start === ticket.start) return [ticket];
      rmSync(join(dir, file), { force: true });
      return [];
    });
}

function scope(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid QA scope id');
  return `terraform-qa-${id}.scope`;
}

function stopScope(id) {
  const unit = scope(id);
  const ctl = (...args) =>
    spawnSync('/usr/bin/systemctl', ['--user', ...args, unit], {
      timeout: 12000,
      encoding: 'utf8',
    });
  const result = ctl('stop');
  if (result.status === 0) return;
  // --collect normally discards the scope before the command even returns.
  if (ctl('show', '-p', 'LoadState', '--value').stdout?.trim() !== 'not-found')
    throw new Error(`Cannot confirm cleanup of ${unit}. ${result.stderr || result.error}`);
}

export function workerArgs([cmd, ...args]) {
  if (basename(cmd) === 'vitest') {
    if (!args.some((arg) => /^--min(?:-w|W)orkers(?:=|$)/.test(arg))) args.push('--minWorkers=1');
    if (!args.some((arg) => /^--max(?:-w|W)orkers(?:=|$)/.test(arg))) args.push('--maxWorkers=2');
  }
  return [cmd, ...args];
}

// Only pre-launch queue timeout can requeue a release, including nested runs.
const childCode = (code) => (code === 75 ? 1 : code);

async function execute([cmd, ...args], { env = process.env, check } = {}) {
  const child = spawn(cmd, args, { stdio: 'inherit', env });
  const forward = (signal) => child.kill(signal);
  for (const sig of signals) process.on(sig, forward);
  const monitor = check && setInterval(() => check(child), 1000);
  try {
    return await new Promise((resolve) => {
      child.once('error', (error) => {
        log(error.message);
        resolve(error.code === 'ENOENT' ? 127 : 126);
      });
      child.once('exit', (code, signal) => resolve(code ?? signalCode(signal)));
    });
  } finally {
    clearInterval(monitor);
    for (const sig of signals) process.off(sig, forward);
  }
}

// Chromium asks the desktop session bus to put itself in a separate scope.
// Isolate only browser workloads. Keep the original bus for systemd-run,
// the watchdog and cleanup. Nested browser runs need the same protection.
function workload(kind, command, check) {
  const env =
    kind === 'browser'
      ? { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/dev/null' }
      : process.env;
  return execute(command, { env, check });
}

// Desktop launchers can move a browser into its own scope. Record only
// observed descendants. Never signal the outside scope or a recycled PID.
function trackMoved(parent, ticket, file) {
  // Linux reports children under their spawning thread, including workers.
  const tasks = `/proc/${parent}/task`;
  const children = new Set();
  for (const tid of readdirSync(tasks)) {
    try {
      for (const pid of read(join(tasks, tid, 'children')).match(/\d+/g) ?? [])
        children.add(Number(pid));
    } catch (error) {
      if (!['ENOENT', 'ESRCH', 'EACCES'].includes(error.code)) throw error;
    }
  }
  for (const pid of children) {
    try {
      const proc = identity(pid);
      if (proc?.parent !== parent) continue;
      if (
        !read(`/proc/${pid}/cgroup`)
          .trim()
          .endsWith('/' + scope(ticket.id)) &&
        !ticket.moved.some((item) => item.pid === pid && item.start === proc.start)
      ) {
        ticket.moved.push(proc);
        save(file, ticket);
      }
      trackMoved(pid, ticket, file);
    } catch (error) {
      if (!['ENOENT', 'ESRCH', 'EACCES'].includes(error.code)) throw error;
    }
  }
}

// Node cannot atomically signal a verified PID. Pin it before rechecking
// identity, only for a surviving process that left our systemd scope.
const signalMoved = String.raw`
import os, signal, sys
pid, start, lease, sig = sys.argv[1:]
try:
    fd = os.pidfd_open(int(pid))
    with open(f"/proc/{pid}/stat") as f:
        fields = f.read().rsplit(") ", 1)[1].split()
    if fields[0] == "Z" or fields[19] != start:
        sys.exit(0)
    with open(f"/proc/{pid}/environ", "rb") as f:
        if b"TERRAFORM_QA_LEASE=" + lease.encode() not in f.read().split(b"\0"):
            sys.exit("lease mismatch")
    signal.pidfd_send_signal(fd, getattr(signal, sig))
except (FileNotFoundError, ProcessLookupError):
    pass
`;

async function stopMoved(ticket) {
  const live = ({ pid, start }) =>
    Number.isSafeInteger(pid) && pid > 1 && /^\d+$/.test(start) && identity(pid)?.start === start;
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    const remaining = ticket.moved?.filter(live);
    if (!remaining?.length) return;
    for (const proc of remaining) {
      const result = spawnSync(
        '/usr/bin/python3',
        ['-I', '-S', '-c', signalMoved, String(proc.pid), proc.start, ticket.id, signal],
        { timeout: 3000, encoding: 'utf8' }
      );
      if (result.status !== 0 && live(proc))
        throw new Error(
          `Cannot verify moved helper pid=${proc.pid}: ${result.error || result.stderr}`
        );
    }
    await delay(500);
  }
  if (ticket.moved.some(live)) throw new Error('Moved QA helpers still active');
}

// Refuse to start if the launcher died while systemd was registering the
// scope. Also stop the scope on launcher SIGKILL, even with nobody queued.
async function scoped(dir, command) {
  const parent = process.ppid;
  const lease = admitted(dir);
  if (!lease) return 1;
  let cleanup;
  async function stopOrphans() {
    log('Launcher lost, stopping this job');
    const id = process.env.TERRAFORM_QA_LEASE;
    try {
      const owner = record(join(dir, 'owner.json'));
      if (owner?.id === id) await stopMoved(owner);
    } catch (error) {
      log(error.message);
    }
    spawnSync('/usr/bin/systemctl', ['--user', '--no-block', 'stop', scope(id)], { timeout: 5000 });
  }
  function check() {
    if (process.ppid !== parent && !cleanup) cleanup = stopOrphans();
    return cleanup;
  }
  try {
    return await workload(lease.kind, command, check);
  } finally {
    // A fast runner may exit, leaving detached helpers, before the first tick.
    await check();
  }
}

async function recover(file) {
  const old = record(file);
  if (old) {
    if (identity(old.pid)?.start === old.start) throw new Error('Live QA owner without lock');
    log(`Recovering abandoned ${old.kind} scope ${old.id}`);
    stopScope(old.id);
    await stopMoved(old);
    rmSync(file, { force: true });
  }
}

function diskScratchBase() {
  for (const candidate of [
    process.env.TERRAFORM_RELEASE_SCRATCH,
    process.env.TERRAFORM_RELEASE_HOME && join(process.env.TERRAFORM_RELEASE_HOME, 'scratch'),
    '/mnt/sammy/Terraform-Together/scratch',
    '/mnt/TeeBee/agent-sandboxes/terraform-tmp',
  ]) {
    if (!candidate) continue;
    try {
      mkdirSync(candidate, { recursive: true });
      return candidate;
    } catch {
      /* Try next disk-backed scratch root. */
    }
  }
  return null;
}

function isRamBackedTemp(dir) {
  if (!dir) return true;
  return (
    dir === '/tmp' ||
    dir.startsWith('/tmp/') ||
    dir === '/dev/shm' ||
    dir.startsWith('/dev/shm/') ||
    dir.startsWith('/run/user/')
  );
}

async function managed(dir, ticket, command, timeout, sample) {
  const file = join(dir, 'owner.json');
  ticket.moved = [];
  save(file, ticket);
  const unit = scope(ticket.id);
  log(`Admitted ${ticket.kind} pid=${ticket.pid} unit=${unit}`);
  const start = performance.now();
  let emergency = 0;
  let blocked = false;
  let interrupted;
  let ticks = 0;
  let jobTmp = null;
  const childEnv = { ...process.env, TERRAFORM_QA_LEASE: ticket.id, GOMAXPROCS: '2' };
  if (ashbox && isRamBackedTemp(process.env.TMPDIR)) {
    const scratchBase = diskScratchBase();
    if (scratchBase) {
      jobTmp = join(scratchBase, `qa-${ticket.id}`);
      mkdirSync(jobTmp, { recursive: true });
      childEnv.TMPDIR = jobTmp;
      childEnv.TMP = jobTmp;
      childEnv.TEMP = jobTmp;
      childEnv.NODE_COMPILE_CACHE = join(jobTmp, 'node-compile-cache');
      if (!childEnv.npm_config_cache || childEnv.npm_config_cache.startsWith('/home/')) {
        const npmCache = join(
          process.env.TERRAFORM_RELEASE_HOME || '/mnt/sammy/Terraform-Together',
          'npm-cache'
        );
        try {
          mkdirSync(npmCache, { recursive: true });
          childEnv.npm_config_cache = npmCache;
        } catch {
          /* Keep existing npm cache if disk target is unavailable. */
        }
      }
    }
  }
  const interrupt = (sig) => {
    if (!interrupted) interrupted = sig;
  };
  for (const sig of signals) process.on(sig, interrupt);
  try {
    const code = await execute(
      [
        '/usr/bin/systemd-run',
        '--user',
        '--scope',
        '--quiet',
        '--collect',
        '--expand-environment=no',
        '--unit=' + unit,
        '--property=TimeoutStopSec=5s',
        '--property=CPUQuota=600%',
        '--property=MemoryHigh=12G',
        '--property=MemoryMax=16G',
        `--property=RuntimeMaxSec=${Math.ceil(timeout / 1000) + 15}s`,
        '--',
        process.execPath,
        script,
        '_scoped',
        dir,
        ...command,
      ],
      {
        env: childEnv,
        check(child) {
          let reason;
          try {
            reason = process.ppid !== ticket.parent ? 'parent exit' : pressure(sample(), true);
            trackMoved(child.pid, ticket, file);
          } catch (error) {
            reason = error.message;
          }
          emergency = reason ? emergency + 1 : 0;
          if (!interrupted && (performance.now() - start >= timeout || emergency >= 2)) {
            log(`Stopping ${unit} for ${reason || 'runtime limit'}`);
            blocked = true;
            interrupted = 'SIGTERM';
            child.kill(interrupted);
          }
          if (interrupted && ++ticks >= 5) child.kill('SIGKILL');
        },
      }
    );
    if (blocked) return 124;
    if (interrupted) return signalCode(interrupted);
    return childCode(code);
  } finally {
    for (const sig of signals) process.off(sig, interrupt);
    stopScope(ticket.id);
    await stopMoved(ticket);
    rmSync(file, { force: true });
    if (jobTmp) rmSync(jobTmp, { recursive: true, force: true });
  }
}

// flock is held by this Node process via the inherited open file description.
// No stale-lock deletion race and no child inherits the descriptor.
function tryLock(fd) {
  const result = spawnSync('/usr/bin/flock', ['-n', '3'], {
    stdio: ['ignore', 'ignore', 'inherit', fd],
  });
  if (result.status === 1) return false;
  if (result.status !== 0) throw new Error('Cannot reserve QA lane');
  return true;
}

export async function hostCommand(argv, { dir = home, sample = probe } = {}) {
  secureDirectory(dir);
  const owner = join(dir, 'owner.json');
  if (argv[0] === 'status') {
    const resources = sample();
    const current = record(owner);
    if (current) current.alive = identity(current.pid)?.start === current.start;
    console.log(
      JSON.stringify(
        {
          dir,
          resources,
          blocked: pressure(resources) || null,
          owner: current || null,
          waiting: queue(dir),
        },
        null,
        2
      )
    );
    return 0;
  }
  const split = argv.indexOf('--');
  const opts = argv.slice(1, split);
  const kind = opts.find((opt) => opt.startsWith('--kind='))?.slice(7);
  const number = (name, fallback) =>
    Number(opts.find((opt) => opt.startsWith(name))?.slice(name.length) ?? fallback);
  const wait = number('--wait-ms=', 600000);
  const timeout = number('--timeout-ms=', 2700000);
  if (
    argv[0] !== 'run' ||
    !['browser', 'test', 'build', 'types', 'install'].includes(kind) ||
    split < 2 ||
    !argv[split + 1] ||
    !Number.isSafeInteger(wait) ||
    wait < 0 ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    opts.some((opt) => !/^--(kind|wait-ms|timeout-ms)=/.test(opt))
  )
    throw new Error(
      'Expected status or run --kind=browser|test|build|types|install [--wait-ms=N] [--timeout-ms=N] -- command ...'
    );
  const command = workerArgs(argv.slice(split + 1));
  if (admitted(dir)) return childCode(await workload(kind, command));
  const ticket = {
    ...identity(process.pid),
    id: randomUUID(),
    kind,
    command: basename(command[0]),
    cwd: process.cwd(),
    queued: Date.now(),
  };
  const label = command.find((arg) => arg.startsWith('--label='));
  if (label) ticket.label = label.slice(8, 128);
  const file = join(dir, `${ticket.queued}-${ticket.id}.wait`);
  const fd = openSync(
    join(dir, 'lock'),
    constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW,
    0o600
  );
  const start = performance.now();
  let nextLog = 0;
  let locked = false;
  let cancelled;
  const interrupt = (sig) => {
    cancelled = sig;
  };
  for (const sig of signals) process.on(sig, interrupt);
  try {
    save(file, ticket);
    while (!cancelled) {
      const line = queue(dir);
      const position = line.findIndex((item) => item.id === ticket.id) + 1;
      if (process.ppid !== ticket.parent) return signalCode('SIGTERM');
      const active = record(owner);
      if (!locked && position === 1 && (!active || identity(active.pid)?.start !== active.start)) {
        locked = tryLock(fd);
        // Abandoned jobs can themselves prevent recovery of memory headroom.
        if (locked) await recover(owner);
      }
      if (cancelled) break;
      const reason = locked && pressure(sample());
      if (locked && !reason) {
        rmSync(file);
        for (const sig of signals) process.off(sig, interrupt);
        return await managed(dir, ticket, command, timeout, sample);
      }
      const remaining = wait - (performance.now() - start);
      if (remaining <= 0 || performance.now() >= nextLog) {
        log(
          `${remaining <= 0 ? 'Blocked' : 'Waiting'} #${position} for ${reason || (active ? `${active.kind} pid=${active.pid} ${active.cwd}` : 'QA lane')}`
        );
        nextLog = performance.now() + 30000;
      }
      if (remaining <= 0) return 75;
      await delay(Math.min(remaining, 500));
    }
    return signalCode(cancelled);
  } finally {
    closeSync(fd);
    for (const sig of signals) process.off(sig, interrupt);
    rmSync(file, { force: true });
  }
}

// Windows npm .cmd shims require a shell. Invoke their JS entry directly
// instead so user arguments retain their literal values.
function portableCommand([cmd, ...args]) {
  if (
    process.platform === 'win32' &&
    ['vite', 'prettier', 'vitest', 'playwright', 'vite-node', 'tsc', 'eslint', 'tauri'].includes(
      cmd
    )
  ) {
    const pkg =
      { tsc: 'typescript', playwright: '@playwright/test', tauri: '@tauri-apps/cli' }[cmd] || cmd;
    const root = join('node_modules', pkg);
    const { bin } = record(join(root, 'package.json'));
    return [process.execPath, join(root, typeof bin === 'string' ? bin : bin[cmd]), ...args];
  }
  return [cmd, ...args];
}

async function main(argv) {
  try {
    if (argv[0] === '_scoped') process.exitCode = await scoped(argv[1], argv.slice(2));
    else if (ashbox) process.exitCode = await hostCommand(argv);
    else if (argv[0] === 'status') console.log('Host admission is active only on Ashbox.');
    else if (argv[0] === 'run' && argv.includes('--'))
      process.exitCode = await execute(portableCommand(argv.slice(argv.indexOf('--') + 1)));
    else process.exitCode = 2;
  } catch (error) {
    log(error.message);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(script)
) {
  main(process.argv.slice(2));
}
