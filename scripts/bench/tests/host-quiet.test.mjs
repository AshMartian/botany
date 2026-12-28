import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile, readFile, stat, unlink, rm, readdir } from 'node:fs/promises';
import { main as profileMain, closeLiveMapTrial } from '../../profile-live-map.mjs';
import {
  HOST_QUIET_POLICY,
  acquireBenchmarkHostLock,
  classifyHostProcess,
  parseProcStat,
  scanHostProcesses,
  HostQuietMonitor,
  validHostQuietEvidence,
} from '../host-quiet.mjs';

const proc = (pid, ppid, kind = null, startTime = pid * 10, cpuTicks = 0) => ({
  pid,
  ppid,
  kind,
  startTime,
  cpuTicks,
});
function fixture() {
  let time = 0,
    rows = [proc(10, 5), proc(5, 1, 'profile')],
    timer;
  const guard = new HostQuietMonitor({
    pid: 10,
    scan: async () => ({ hz: 100, processes: rows }),
    now: () => time,
    wait: async (ms) => {
      time += ms;
    },
    schedule: (fn, delay) => {
      timer = { fn, delay };
      return 1;
    },
    cancel: () => {
      timer = null;
    },
  });
  return {
    guard,
    setRows: (v) => {
      rows = v;
    },
    setTime: (v) => {
      time = v;
    },
    getTimer: () => timer,
  };
}
const lock = (proof) => ({ ...proof, lock: { acquired: true, released: true } });
function procText(pid, ppid, start, ticks, comm = 'node (runner)') {
  const fields = Array(30).fill('0');
  fields[0] = 'R';
  fields[1] = String(ppid);
  fields[11] = String(ticks);
  fields[19] = String(start);
  return `${pid} (${comm}) ${fields.join(' ')}`;
}

test('shares the exact per-UID exclusive lock contract and releases only its own lock', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'host-quiet-lock-'));
  try {
    const file = path.join(directory, 'terraform-benchmark-1234.lock');
    const release = await acquireBenchmarkHostLock({ directory, uid: 1234 });
    assert.equal(JSON.parse(await readFile(file, 'utf8')).pid, process.pid);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    await assert.rejects(
      acquireBenchmarkHostLock({ directory, uid: 1234 }),
      /Another benchmark lock/
    );
    assert.equal(await release(), true);
    assert.equal(await release(), true);
    const second = await acquireBenchmarkHostLock({ directory, uid: 1234 });
    await unlink(file);
    await writeFile(file, JSON.stringify({ pid: 9999, startedAt: 'another owner' }));
    assert.equal(await second(), false);
    assert.equal(JSON.parse(await readFile(file, 'utf8')).pid, 9999);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test('runner releases its own lock and signal listeners when artifact preparation fails before any browser', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'host-quiet-runner-'));
  const previousTmp = process.env.TMPDIR,
    previousRepeats = process.env.LIVE_MAP_REPEATS;
  const sigint = process.listeners('SIGINT'),
    sigterm = process.listeners('SIGTERM');
  try {
    process.env.TMPDIR = directory;
    process.env.LIVE_MAP_REPEATS = '3';
    const missing = path.join(directory, 'missing-build');
    await assert.rejects(profileMain([missing, missing, path.join(directory, 'output')]), {
      code: 'ENOENT',
    });
    assert.equal(
      (await readdir(directory)).some((name) => name.endsWith('.lock')),
      false
    );
    assert.deepEqual(process.listeners('SIGINT'), sigint);
    assert.deepEqual(process.listeners('SIGTERM'), sigterm);
  } finally {
    if (previousTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTmp;
    if (previousRepeats === undefined) delete process.env.LIVE_MAP_REPEATS;
    else process.env.LIVE_MAP_REPEATS = previousRepeats;
    await rm(directory, { recursive: true, force: true });
  }
});

test('classifies competing build/test/compiler/browser/profile/encoder without emitting arguments', () => {
  for (const [argv, kind] of [
    [['node', '/private/vite/bin/vite.js', 'build'], 'build'],
    [['node', '--test', 'secret-case.mjs'], 'test'],
    [['node', '/tools/playwright/cli.js', 'test'], 'test'],
    [['/usr/bin/rustc', 'private-project.rs'], 'compiler'],
    [['/usr/bin/chromium-browser', '--headless=new', '--token=PRIVATE'], 'browser'],
    [['node', '/tmp/profile-game.mjs', 'secret'], 'profile'],
    [['node', '/tmp/screenshot-frame.mjs'], 'automation'],
    [['ffmpeg', '-i', 'private-media'], 'encoder'],
  ])
    assert.equal(classifyHostProcess(argv), kind);
  assert.equal(classifyHostProcess(['chrome_crashpad_handler', '--database=private']), null);
  assert.equal(classifyHostProcess(['gnome-shell']), null);
  assert.equal(classifyHostProcess(['node', '/tmp/profile.mjs']), 'profile');
  assert.equal(classifyHostProcess(['node', '/tmp/capture.mjs']), 'automation');
});

test('reads bounded same-user fixture proc counters, including parenthesized names; discards argv and paths', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'host-quiet-proc-'));
  try {
    await mkdir(path.join(folder, '42'));
    await writeFile(path.join(folder, '42/stat'), procText(42, 1, 300, 125));
    await writeFile(
      path.join(folder, '42/cmdline'),
      'node\0/private/vitest/cli.js\0--secret=PRIVATE\0'
    );
    assert.deepEqual(parseProcStat(procText(42, 1, 300, 125)), {
      pid: 42,
      ppid: 1,
      startTime: 300,
      cpuTicks: 125,
      comm: 'node (runner)',
    });
    const result = await scanHostProcesses({ procRoot: folder, uid: process.getuid(), hz: 100 });
    assert.deepEqual(result, { hz: 100, processes: [proc(42, 1, 'test', 300, 125)] });
    assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
    assert.deepEqual(
      (await scanHostProcesses({ procRoot: folder, uid: process.getuid() + 1, hz: 100 })).processes,
      []
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('requires two clean preflight samples, excludes only own tree and ancestors, and links coverage', async () => {
  const f = fixture();
  f.setRows([proc(10, 5), proc(5, 1, 'profile'), proc(11, 10, 'browser'), proc(12, 11, 'test')]);
  assert.equal(await f.guard.start(), true);
  assert.equal(f.getTimer().delay, 1000);
  f.setTime(2000);
  await f.guard.poll();
  f.setRows([proc(10, 5), proc(5, 1)]);
  const closure = await f.guard.verifyTrialClosed();
  const proof = lock(await f.guard.finish());
  assert.equal(validHostQuietEvidence(proof, [{ start: 1100, end: closure.time }]), true);
  assert.deepEqual(
    proof.samples.map((s) => s.processes),
    [[], [], [], []]
  );
  assert.equal(f.getTimer(), null);
  assert.equal(validHostQuietEvidence(proof, [{ start: 1100, end: 3000 }]), false);
});

test('a reparented prior-trial process prevents closure; verified disappearance retires old exemptions', async () => {
  const f = fixture();
  f.setRows([proc(10, 5), proc(5, 1), proc(11, 10, 'browser')]);
  await f.guard.start();
  f.setRows([proc(10, 5), proc(5, 1), proc(11, 1, 'browser')]);
  f.setTime(2000);
  assert.equal((await f.guard.verifyTrialClosed()).closed, false);
  assert(f.guard.findings.includes('OWNED_PROCESSES_REMAIN'));
  assert.equal(f.guard.closures[0].processes[0].pid, 11);
  const clean = fixture();
  await clean.guard.start();
  clean.setTime(2000);
  assert.equal((await clean.guard.verifyTrialClosed()).closed, true);
  assert.equal(clean.guard.owned.size, 1);
  await f.guard.finish();
  await clean.guard.finish();
});

test('fresh closure joins an in-flight timer poll, scans again serially and cancels stale timer callbacks', async () => {
  const f = fixture();
  await f.guard.start();
  const stale = f.getTimer();
  let release,
    active = 0,
    peak = 0,
    calls = 0;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  f.guard.scan = async () => {
    calls++;
    active++;
    peak = Math.max(peak, active);
    await gate;
    active--;
    return { hz: 100, processes: [proc(10, 5), proc(5, 1)] };
  };
  f.setTime(2000);
  const pending = f.guard.poll();
  const closure = f.guard.verifyTrialClosed();
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  await pending;
  assert.equal((await closure).closed, true);
  assert.equal(peak, 1);
  assert.equal(calls, 2);
  await stale.fn();
  assert.equal(calls, 2);
  await f.guard.finish();
});

test('scan failure latches unusable state and cannot certify cleanup or race another scan', async () => {
  const f = fixture();
  await f.guard.start();
  let calls = 0;
  f.guard.scan = async () => {
    calls++;
    throw Error('private');
  };
  f.setTime(2000);
  await f.guard.poll();
  assert.equal((await f.guard.verifyTrialClosed()).closed, false);
  await f.guard.poll();
  await f.guard.finish();
  assert.equal(calls, 1);
});

function cleanupFixture(browserClose = async () => undefined, connected = false, closed = true) {
  const findings = [],
    registrations = [],
    row = { complete: true };
  const guard = {
    fail: (code) => findings.push(code),
    verifyTrialClosed: async () => ({ closed, time: 5000 }),
  };
  const browser = { close: browserClose, isConnected: () => connected };
  return {
    row,
    browser,
    hostGuard: guard,
    onBrowser: (b) => registrations.push(b),
    findings,
    registrations,
  };
}
test('cleanup requires API disconnect and passive process closure before clearing active registration', async () => {
  const f = cleanupFixture();
  assert.equal(await closeLiveMapTrial(f), true);
  assert.equal(f.row.complete, true);
  assert.deepEqual(f.registrations, [null]);
  assert.equal(f.row.cleanup.processesClosedAt, 5000);
  for (const bad of [
    cleanupFixture(async () => {
      throw Error('close failed');
    }),
    cleanupFixture(async () => undefined, true),
    cleanupFixture(async () => undefined, false, false),
  ]) {
    assert.equal(await closeLiveMapTrial(bad), false);
    assert.equal(bad.row.complete, false);
    assert.deepEqual(bad.registrations, []);
    assert(bad.findings.includes('TRIAL_CLEANUP_FAILED'));
  }
});
test('a retained browser may receive final cleanup retry but its failed trial can never become complete', async () => {
  let attempts = 0;
  const f = cleanupFixture(async () => {
    if (++attempts === 1) throw Error('first close failed');
  });
  assert.equal(await closeLiveMapTrial(f), false);
  assert.equal(await closeLiveMapTrial(f), true);
  assert.equal(f.row.complete, false);
  assert.equal(f.row.cleanupAttempts.length, 2);
  assert(f.findings.includes('BROWSER_CLEANUP_FAILED'));
  assert.deepEqual(f.registrations, [null]);
});
test('context cleanup failure is invalid even if owned browser closure subsequently succeeds', async () => {
  const f = cleanupFixture();
  f.context = {
    close: async () => {
      throw Error('context failed');
    },
  };
  assert.equal(await closeLiveMapTrial(f), false);
  assert.equal(f.row.complete, false);
  assert(f.findings.includes('CONTEXT_CLEANUP_FAILED'));
});
test('hanging browser close is bounded and retains its owned handle without any foreign signals', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = cleanupFixture(async () => new Promise(() => undefined));
  const pending = closeLiveMapTrial(f);
  t.mock.timers.tick(5000);
  assert.equal(await pending, false);
  assert.equal(f.row.complete, false);
  assert.deepEqual(f.registrations, []);
});

test('a sibling job under an excluded ancestor is external, and CPU is per-core delta', async () => {
  const f = fixture();
  f.setRows([proc(10, 5), proc(5, 1), proc(20, 5, 'compiler', 200, 10)]);
  assert.equal(await f.guard.start(), false);
  f.setRows([proc(10, 5), proc(5, 1), proc(20, 5, 'compiler', 200, 35)]);
  f.setTime(2000);
  await f.guard.poll();
  const proof = await f.guard.finish();
  assert.equal(proof.valid, false);
  assert(proof.findings.includes('EXTERNAL_JOB'));
  assert.deepEqual(proof.samples.at(-1).processes, [{ pid: 20, kind: 'compiler', cpuPercent: 25 }]);
  assert.deepEqual(Object.keys(proof.samples.at(-1).processes[0]).sort(), [
    'cpuPercent',
    'kind',
    'pid',
  ]);
  assert.equal(validHostQuietEvidence(lock(proof)), false);
});

test('retains owned process identity after reparenting but never excludes an unrelated reused PID', async () => {
  const f = fixture();
  f.setRows([proc(10, 5), proc(5, 1), proc(11, 10, 'browser', 100)]);
  await f.guard.start();
  f.setRows([proc(10, 5), proc(5, 1), proc(11, 1, 'browser', 100)]);
  f.setTime(2000);
  await f.guard.poll();
  assert.equal(f.guard.valid, true);
  f.setRows([proc(10, 5), proc(5, 1), proc(11, 1, 'test', 999)]);
  f.setTime(3000);
  await f.guard.poll();
  const proof = await f.guard.finish();
  assert.equal(proof.valid, false);
  assert.equal(proof.samples.at(-1).processes[0].pid, 11);
});

test('observes unexpected mid-run work and stops scheduling, without stopping the external process', async () => {
  const f = fixture();
  await f.guard.start();
  const scheduled = f.getTimer();
  f.setTime(2000);
  f.setRows([proc(10, 5), proc(5, 1), proc(99, 1, 'browser')]);
  await scheduled.fn();
  assert.equal(f.guard.valid, false);
  const proof = await f.guard.finish();
  assert.equal(proof.samples.at(-1).processes[0].pid, 99);
  assert(proof.findings.includes('EXTERNAL_JOB'));
});

test('missed polls and scan failures invalidate even when all sampled processes are quiet; errors stay private', async () => {
  const f = fixture();
  await f.guard.start();
  f.setTime(4000);
  await f.guard.poll();
  const missed = await f.guard.finish();
  assert.equal(missed.valid, false);
  assert(missed.findings.includes('MISSED_POLL'));
  const g = fixture();
  await g.guard.start();
  g.guard.scan = async () => {
    throw Error('/private/SECRET --token=hidden');
  };
  g.setTime(2000);
  await g.guard.poll();
  const failed = await g.guard.finish();
  assert(failed.findings.includes('PROCESS_SCAN_FAILED'));
  assert.equal(JSON.stringify(failed).includes('SECRET'), false);
});

test('a hung scan has a bounded watchdog and cannot certify a clean preflight', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.guard.scan = async () => new Promise(() => undefined);
  const pending = f.guard.poll();
  t.mock.timers.tick(HOST_QUIET_POLICY.scanTimeoutMs);
  await pending;
  assert(f.guard.findings.includes('PROCESS_SCAN_FAILED'));
  assert.equal(f.guard.valid, false);
  f.guard.scan = async () => ({ hz: 100, processes: [proc(10, 5)] });
  await f.guard.finish();
});

test('missing proof, success flags without samples, missing lock cleanup and forged gaps never qualify', async () => {
  const f = fixture();
  await f.guard.start();
  const proof = lock(await f.guard.finish());
  assert.equal(validHostQuietEvidence(undefined), false);
  assert.equal(validHostQuietEvidence({ valid: true }), false);
  for (const change of [
    { preflightCleanSamples: 1 },
    { lock: { acquired: true, released: false } },
    {
      samples: [
        { time: 0, processes: [] },
        { time: 4000, processes: [] },
      ],
    },
    {
      samples: [
        { time: 0, processes: [] },
        { time: 1000, processes: [{ pid: 5, kind: 'test', cpuPercent: 0 }] },
      ],
    },
  ])
    assert.equal(validHostQuietEvidence({ ...proof, ...change }), false);
});
